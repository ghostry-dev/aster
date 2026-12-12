import { bounded, searcher } from "./Backtrack.ts";
import type { Anchors } from "./Emit.ts";
import { AsterError } from "./Error.ts";
import { failure } from "./Failure.ts";
import { compile } from "./NFA.ts";
import { Source, SourceSpan } from "./Source.ts";
import type { GrammarData, Node, Parser, Span } from "./Types.ts";
import {
  CHOICE,
  ENTER,
  EXIT,
  load,
  run,
  type Machine,
  type Match,
} from "./VM.ts";
import { fold } from "./Walk.ts";

/**
 * Compile a parser for `rule`, pinned to the ends `anchors` asks for. It
 * accepts exactly the strings the rule's pattern with the same anchors accepts
 * and, where an input has several derivations or several matches, returns the
 * one JS regex backtracking would find. It runs in time linear in the input for
 * every grammar and every anchoring.
 *
 * Compilation happens once, here, so build a parser once and call it many
 * times. The grammar is checked as `toPattern` checks it.
 */
export function toParser(
  grammar: GrammarData,
  rule: string,
  anchors: Anchors,
): Parser<Node<string, unknown>> {
  const machine = load(compile(grammar, rule));
  const replay = replayer(machine, arrange(grammar, rule, machine));
  const search = searcher(machine);

  return (input) => {
    const source = new Source(input);
    const found = bounded(machine, input) ? search(input, anchors) : undefined;
    if (found !== undefined) return { ok: true, node: replay(found, source) };
    const result = run(machine, input, anchors);
    if (!result.ok) return failure(source, result.offset, result.expected);
    return { ok: true, node: replay(result, source) };
  };
}

const LITERAL = 0;
/** A range or an except: one code point, read from the input. */
const CHARACTER = 1;
const SEQUENCE = 2;
const EITHER = 3;
const UNION = 4;
const OPTIONAL = 5;
const REPEAT = 6;
const RULE = 7;

const KINDS = {
  literal: LITERAL,
  range: CHARACTER,
  except: CHARACTER,
  sequence: SEQUENCE,
  either: EITHER,
  union: UNION,
  optional: OPTIONAL,
  repeat: REPEAT,
} as const;

/**
 * The body of every rule up to the one parsed, flattened for the replay into
 * one set of arrays indexed by node. A rule is a node too, whose one child is
 * its body, and a reference is not: whatever would point to it points to the
 * rule it names. A child always comes before its parent, across rules as well
 * as within one, because a reference names an earlier rule.
 */
interface Layout {
  readonly kind: Uint8Array;
  /**
   * What the trace calls the node, to be compared with {@link Machine.subject}:
   * the machine's index for a rule, and for any other node its post-order index
   * within its rule's body.
   */
  readonly subject: Int32Array;
  /**
   * A node's subexpressions are the `count` elements of `children` from
   * `first`. A leaf has none, and neither does an except: the NFA compiled it
   * to one `char` state, so the trace holds nothing from inside it.
   */
  readonly first: Int32Array;
  readonly count: Int32Array;
  readonly children: Int32Array;
  /** A literal's value, or a rule's name. */
  readonly text: readonly string[];
}

/**
 * Lay out every rule up to and including `rule`, one fold per rule in
 * definition order. The rule's own node is the last.
 */
function arrange(grammar: GrammarData, rule: string, machine: Machine): Layout {
  const kind: number[] = [];
  const subject: number[] = [];
  const first: number[] = [];
  const count: number[] = [];
  const children: number[] = [];
  const text: string[] = [];
  const add = (
    nodeKind: number,
    nodeSubject: number,
    own: readonly number[],
    nodeText: string,
  ): number => {
    kind.push(nodeKind);
    subject.push(nodeSubject);
    first.push(children.length);
    count.push(own.length);
    for (const node of own) children.push(node);
    text.push(nodeText);
    return kind.length - 1;
  };

  const names = new Map(machine.rules.map((name, index) => [name, index]));
  const rules = new Map<string, number>();
  for (const { name, body } of grammar.definitions) {
    let position = -1;
    const root = fold<number>(body, ignore, (expr, own) => {
      position += 1;
      if (expr.kind === "reference") return rules.get(expr.name) ?? -1;
      return add(
        KINDS[expr.kind],
        position,
        expr.kind === "except" ? [] : own,
        expr.kind === "literal" ? expr.value : "",
      );
    });
    rules.set(name, add(RULE, names.get(name) ?? -1, [root], name));
    if (name === rule) break;
  }
  return {
    kind: Uint8Array.from(kind),
    subject: Int32Array.from(subject),
    first: Int32Array.from(first),
    count: Int32Array.from(count),
    children: Int32Array.from(children),
    text,
  };
}

function ignore(): void {}

/**
 * A node of the AST. `text` is read from the input only when asked for, and the
 * input is a private field, so a node's own properties are `rule`, `span`, and
 * `children`.
 */
class ParsedNode implements Node<string, unknown> {
  readonly #source: Source;

  constructor(
    source: Source,
    readonly rule: string,
    readonly span: Span,
    readonly children: unknown,
  ) {
    this.#source = source;
  }

  get text(): string {
    return this.#source.input.slice(this.span.start, this.span.end);
  }
}

/**
 * Fold a winning trace into the root rule's node.
 *
 * The replay walks the layout forward with an explicit stack of open frames,
 * and lets the trace decide every choice: which alternative of an `either` or a
 * `union`, whether an `optional` was taken, how many times a repetition ran.
 * Between choices it advances a cursor over the input by what each literal,
 * range, and except consumed, which is where leaf text comes from.
 * `enter`/`exit` marks give each rule its span, and are checked against the
 * cursor, which starts where the match does and must end where it ends.
 *
 * The loop alternates between two moves. Opening reaches a node and either
 * produces its value at once or opens a child, pushing a frame if there is
 * anything left to do once the child's value is known. A leaf has no child, and
 * a union or a taken optional has the value of its child, so none of them gets
 * a frame. Delivering hands the value just produced to the frame on top, which
 * either finishes and delivers its own value or opens its next child.
 *
 * A frame is two integers in `frames`, its node and one number:
 *
 * - A rule keeps where it started.
 * - A sequence keeps the position of its next item.
 * - An either keeps the alternative taken.
 * - A repetition needs nothing.
 *
 * A sequence's items and a repetition's iterations are collected in the array
 * that becomes their value, on a stack of its own. That stack is made per call,
 * so a parser never holds on to an AST it returned.
 *
 * Every check here guards an invariant between the NFA and this replay, not a
 * property of the input, so a failure is a bug and throws
 * {@link AsterError.InternalError}.
 */
function replayer(
  machine: Machine,
  layout: Layout,
): (match: Match, source: Source) => Node<string, unknown> {
  const { next, mark: marks, subject: subjects, branch: branches } = machine;
  const { kind: kinds, subject, first, count, children, text } = layout;
  const root = kinds.length - 1;
  /**
   * Each open frame is for a node inside the one below it, and a child's index
   * is always lower than its parent's, so no more frames than nodes are ever
   * open. Kept between calls, as a replay is synchronous.
   */
  const frames = new Int32Array(kinds.length * 2);

  return (match, source) => {
    const { input } = source;
    const { trace, length } = match;
    const lists: unknown[][] = [];
    let depth = 0;
    let cursor = match.start;
    /** The trace entry being read, and the next mark in its run. */
    let at = 0;
    let state = length === 0 ? -1 : (trace[0] ?? -1);

    /**
     * Pass the trace's next mark, which has to be `kind` about `node`, and
     * return the branch it records.
     */
    const take = (kind: number, node: number): number => {
      if (
        marks[state] !== kind
        || subjects[state] !== subject[node]
        || (kind !== CHOICE && trace[at + 1] !== cursor)
      )
        throw new AsterError.InternalError(
          `the trace does not match node ${node} at ${cursor}`,
        );
      const branch = branches[state] ?? -1;
      state = next[state] ?? -1;
      if (marks[state] === 0) {
        at += 2;
        state = at < length ? (trace[at] ?? -1) : -1;
      }
      return branch;
    };
    const child = (node: number, position: number): number => {
      if (position >= (count[node] ?? 0))
        throw new AsterError.InternalError(
          `node ${node} has no child ${position}`,
        );
      return children[(first[node] ?? 0) + position] ?? -1;
    };

    let node = root;
    let opening = true;
    let value: unknown;

    for (;;) {
      if (opening) {
        switch (kinds[node]) {
          case LITERAL: {
            const literal = text[node] ?? "";
            value = literal;
            cursor += literal.length;
            opening = false;
            break;
          }
          case CHARACTER: {
            const point = input.codePointAt(cursor) ?? 0;
            const width = point > 0xffff ? 2 : 1;
            value = input.slice(cursor, cursor + width);
            cursor += width;
            opening = false;
            break;
          }
          case RULE:
            take(ENTER, node);
            frames[depth] = node;
            frames[depth + 1] = cursor;
            depth += 2;
            node = child(node, 0);
            break;
          case SEQUENCE:
            if (count[node] === 0) {
              value = [];
              opening = false;
            } else {
              frames[depth] = node;
              frames[depth + 1] = 1;
              depth += 2;
              lists.push([]);
              node = child(node, 0);
            }
            break;
          case EITHER: {
            const branch = take(CHOICE, node);
            frames[depth] = node;
            frames[depth + 1] = branch;
            depth += 2;
            node = child(node, branch);
            break;
          }
          case UNION:
            node = child(node, take(CHOICE, node));
            break;
          case OPTIONAL:
            if (take(CHOICE, node) === 1) {
              node = child(node, 0);
            } else {
              value = undefined;
              opening = false;
            }
            break;
          case REPEAT:
            if (take(CHOICE, node) === 1) {
              frames[depth] = node;
              depth += 2;
              lists.push([]);
              node = child(node, 0);
            } else {
              value = [];
              opening = false;
            }
            break;
          default:
            throw new AsterError.InternalError(`node ${node} has no kind`);
        }
        continue;
      }

      if (depth === 0) break;
      const top = frames[depth - 2] ?? -1;
      const kept = frames[depth - 1] ?? 0;
      switch (kinds[top]) {
        case RULE:
          take(EXIT, top);
          value = new ParsedNode(
            source,
            text[top] ?? "",
            new SourceSpan(source, kept, cursor),
            value,
          );
          depth -= 2;
          break;
        case EITHER:
          value = { alternative: kept, value };
          depth -= 2;
          break;
        case SEQUENCE: {
          const items = lists[lists.length - 1] ?? [];
          items.push(value);
          if (kept < (count[top] ?? 0)) {
            frames[depth - 1] = kept + 1;
            node = child(top, kept);
            opening = true;
          } else {
            value = items;
            lists.pop();
            depth -= 2;
          }
          break;
        }
        case REPEAT: {
          const iterations = lists[lists.length - 1] ?? [];
          iterations.push(value);
          if (take(CHOICE, top) === 1) {
            node = child(top, 0);
            opening = true;
          } else {
            value = iterations;
            lists.pop();
            depth -= 2;
          }
          break;
        }
        default:
          throw new AsterError.InternalError(`node ${top} has no frame`);
      }
    }

    if (at !== length || cursor !== match.end)
      throw new AsterError.InternalError("the trace was not fully replayed");
    if (!(value instanceof ParsedNode))
      throw new AsterError.InternalError("the replay did not end on a node");
    return value;
  };
}
