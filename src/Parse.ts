import { bounded, searcher } from "./Backtrack.ts";
import type { Anchors } from "./Emit.ts";
import { AsterError } from "./Error.ts";
import { failure } from "./Failure.ts";
import { compile } from "./NFA.ts";
import { Source, SourceSpan } from "./Source.ts";
import type { GrammarData, Node, Parser, Span } from "./Types.ts";
import { load, run, type Event } from "./VM.ts";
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
  const last = grammar.definitions.findIndex(
    (definition) => definition.name === rule,
  );
  const tables = tabulate(grammar, last);
  const root = tables[last];
  if (root === undefined) throw new AsterError.InternalError(`no rule ${rule}`);

  const search = searcher(machine);

  return (input) => {
    const source = new Source(input);
    const found = bounded(machine, input) ? search(input, anchors) : undefined;
    if (found !== undefined)
      return { ok: true, node: replay(root, tables, found, source) };
    const result = run(machine, input, anchors);
    if (!result.ok) return failure(source, result.offset, result.expected);
    return { ok: true, node: replay(root, tables, result, source) };
  };
}

const LITERAL = 0;
const RANGE = 1;
const REFERENCE = 2;
const SEQUENCE = 3;
const EITHER = 4;
const OPTIONAL = 5;
const REPEAT = 6;
const UNION = 7;
const EXCEPT = 8;

const KINDS = {
  literal: LITERAL,
  range: RANGE,
  reference: REFERENCE,
  sequence: SEQUENCE,
  either: EITHER,
  union: UNION,
  except: EXCEPT,
  optional: OPTIONAL,
  repeat: REPEAT,
} as const;

/**
 * One rule's body, flattened for the replay. Every array is indexed by a node's
 * post-order index within the body, which is the index the NFA's `choice` marks
 * carry, so a mark is matched to its node by comparing numbers. The body itself
 * is the last node.
 */
interface Table {
  readonly rule: string;
  readonly root: number;
  readonly kind: Uint8Array;
  /** The node's subexpressions, in order. Empty for a leaf. */
  readonly children: readonly (readonly number[])[];
  /** `literal`: its value. */
  readonly text: readonly (string | undefined)[];
  /** `reference`: the index of the referenced rule's table. */
  readonly target: Int32Array;
}

/**
 * Flatten every rule up to `last`, one fold per rule in definition order. A
 * reference always names an earlier rule, so its table index is already known.
 */
function tabulate(grammar: GrammarData, last: number): readonly Table[] {
  const tables: Table[] = [];
  const indices = new Map<string, number>();
  for (let index = 0; index <= last; index += 1) {
    const definition = grammar.definitions[index];
    if (definition === undefined) break;
    const kinds: number[] = [];
    const children: (readonly number[])[] = [];
    const text: (string | undefined)[] = [];
    const targets: number[] = [];
    const root = fold<number>(definition.body, ignore, (expr, own) => {
      kinds.push(KINDS[expr.kind]);
      children.push(own);
      text.push(expr.kind === "literal" ? expr.value : undefined);
      targets.push(
        expr.kind === "reference" ? (indices.get(expr.name) ?? -1) : -1,
      );
      return kinds.length - 1;
    });
    tables.push({
      rule: definition.name,
      root,
      kind: Uint8Array.from(kinds),
      children,
      text,
      target: Int32Array.from(targets),
    });
    indices.set(definition.name, index);
  }
  return tables;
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
 * A node being rebuilt from the trace: `node` in `table`, or the rule `table`
 * itself when `node` is {@link RULE}. One shape for every kind, and a frame is
 * pushed back rather than replaced when it opens its next child.
 *
 * - A rule keeps where it started in `start`.
 * - A sequence keeps its items so far in `values`, and the position of its next
 *   item in `index`.
 * - An either or a union keeps the alternative taken in `index`.
 * - A repetition keeps its iterations so far in `values`.
 */
interface Frame {
  readonly table: Table;
  readonly node: number;
  readonly values: unknown[];
  index: number;
  readonly start: number;
}

const RULE = -1;

/**
 * The `values` of a frame that never collects any: a rule, an either, a union,
 * or an optional. Shared, so opening one allocates no array.
 */
const NONE: unknown[] = [];

/**
 * Fold the winning trace into the root rule's node.
 *
 * The replay walks the rule tables forward with an explicit stack of open
 * frames, and lets the trace decide every choice: which alternative of an
 * `either` or a `union`, whether an `optional` was taken, how many times a
 * repetition ran. Between choices it advances a cursor over the input by what
 * each literal, range, and except consumed, which is where leaf text comes
 * from. A leaf never gets a frame: its value is known as soon as it is reached.
 * An except is a leaf here, though its excluded expressions are in its table as
 * children: the NFA compiled it to one `char` state, so the trace holds no
 * marks from inside it. `enter`/`exit` marks give each rule its span, and are
 * checked against the cursor, which starts where the match does and must end
 * where it ends.
 *
 * The loop alternates between two moves. Opening reaches a node and either
 * produces its value at once or pushes a frame and opens a child. Delivering
 * hands the value just produced to the frame on top, which either finishes and
 * delivers its own value or opens its next child.
 *
 * Every check here guards an invariant between the NFA and this replay, not a
 * property of the input, so a failure is a bug and throws
 * {@link AsterError.InternalError}.
 */
function replay(
  root: Table,
  tables: readonly Table[],
  match: {
    readonly events: readonly Event[];
    readonly start: number;
    readonly end: number;
  },
  source: Source,
): Node<string, unknown> {
  const { input } = source;
  const { events } = match;
  let cursor = match.start;
  let at = 0;

  const event = (): Event => {
    const next = events[at];
    if (next === undefined)
      throw new AsterError.InternalError("the trace ended early");
    at += 1;
    return next;
  };
  const rulemark = (kind: "enter" | "exit", rule: string): void => {
    const { mark, offset } = event();
    if (mark.kind !== kind || mark.rule !== rule || offset !== cursor)
      throw new AsterError.InternalError(
        `expected ${kind} ${rule} at ${cursor}`,
      );
  };
  const choice = (node: number): number => {
    const { mark } = event();
    if (mark.kind !== "choice" || mark.node !== node)
      throw new AsterError.InternalError(`expected a choice for node ${node}`);
    return mark.branch;
  };
  const child = (table: Table, node: number, position: number): number => {
    const found = table.children[node]?.[position];
    if (found === undefined)
      throw new AsterError.InternalError(
        `node ${node} of ${table.rule} has no child ${position}`,
      );
    return found;
  };

  const frames: Frame[] = [];
  let table = root;
  let node = RULE;
  let opening = true;
  let value: unknown;

  for (;;) {
    if (opening) {
      if (node === RULE) {
        rulemark("enter", table.rule);
        frames.push({ table, node, values: NONE, index: 0, start: cursor });
        node = table.root;
        continue;
      }
      switch (table.kind[node]) {
        case LITERAL: {
          const text = table.text[node] ?? "";
          value = text;
          cursor += text.length;
          opening = false;
          break;
        }
        case RANGE:
        case EXCEPT: {
          const point = input.codePointAt(cursor) ?? 0;
          const width = point > 0xffff ? 2 : 1;
          value = input.slice(cursor, cursor + width);
          cursor += width;
          opening = false;
          break;
        }
        case REFERENCE: {
          const target = tables[table.target[node] ?? -1];
          if (target === undefined)
            throw new AsterError.InternalError(
              `node ${node} of ${table.rule} names no rule`,
            );
          table = target;
          node = RULE;
          break;
        }
        case SEQUENCE:
          if ((table.children[node]?.length ?? 0) === 0) {
            value = [];
            opening = false;
          } else {
            frames.push({ table, node, values: [], index: 1, start: cursor });
            node = child(table, node, 0);
          }
          break;
        case EITHER:
        case UNION: {
          const branch = choice(node);
          frames.push({
            table,
            node,
            values: NONE,
            index: branch,
            start: cursor,
          });
          node = child(table, node, branch);
          break;
        }
        case OPTIONAL:
          if (choice(node) === 1) {
            frames.push({ table, node, values: NONE, index: 0, start: cursor });
            node = child(table, node, 0);
          } else {
            value = undefined;
            opening = false;
          }
          break;
        case REPEAT:
          if (choice(node) === 1) {
            frames.push({ table, node, values: [], index: 0, start: cursor });
            node = child(table, node, 0);
          } else {
            value = [];
            opening = false;
          }
          break;
        default:
          throw new AsterError.InternalError(
            `node ${node} of ${table.rule} has no kind`,
          );
      }
      continue;
    }

    const top = frames.pop();
    if (top === undefined) break;
    if (top.node === RULE) {
      rulemark("exit", top.table.rule);
      const span = new SourceSpan(source, top.start, cursor);
      value = new ParsedNode(source, top.table.rule, span, value);
      continue;
    }
    switch (top.table.kind[top.node]) {
      case SEQUENCE:
        top.values.push(value);
        if (top.index < (top.table.children[top.node]?.length ?? 0)) {
          frames.push(top);
          table = top.table;
          node = child(table, top.node, top.index);
          top.index += 1;
          opening = true;
        } else {
          value = top.values;
        }
        break;
      case EITHER:
        value = { alternative: top.index, value };
        break;
      case UNION:
      case OPTIONAL:
        break;
      case REPEAT:
        top.values.push(value);
        if (choice(top.node) === 1) {
          frames.push(top);
          table = top.table;
          node = child(table, top.node, 0);
          opening = true;
        } else {
          value = top.values;
        }
        break;
      default:
        throw new AsterError.InternalError(
          `node ${top.node} of ${top.table.rule} has no frame`,
        );
    }
  }

  if (at !== events.length || cursor !== match.end)
    throw new AsterError.InternalError("the trace was not fully replayed");
  if (!(value instanceof ParsedNode))
    throw new AsterError.InternalError("the replay did not end on a node");
  return value;
}
