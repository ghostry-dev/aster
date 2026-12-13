import type { Anchors } from "#internal/Emit";
import { escapeInside, escapeOutside } from "#internal/Escape";
import { fold } from "#internal/Walk";
import type { GrammarData, Node } from "@ghostry/aster";
import type { Expr } from "@ghostry/aster/unstable-ir";
import type { Random } from "./random.ts";

/**
 * Characters every random grammar draws from, and a pool of awkward ones it
 * adds one or two of: regex syntax, class syntax, an astral character, both
 * halves of a surrogate pair on their own, and a line break.
 */
const BASE = ["a", "b"];
const AWKWARD = [
  "-",
  "]",
  "^",
  "\\",
  ".",
  "|",
  "&",
  "(",
  "{",
  "$",
  "\n",
  "😀",
  "\uD83D",
  "\uDE00",
];

/**
 * Code points outside every alphabet, which only an `except` matches: one in
 * the BMP, one astral, and the last code point.
 */
const EXCEPTED = ["€", "𝄞", "\u{10FFFF}"];

/**
 * The most sequences of one random grammar that repeat their items.
 */
const RUNS = 2;

/**
 * A random grammar as data, with its alphabet. It may break a definition-time
 * rule (most often a repetition of a nullable body); the caller checks it and
 * draws again. Built top-down with an explicit stack of holes to fill, like
 * every walk in this repository.
 */
export function randomGrammar(random: Random): {
  readonly grammar: GrammarData;
  readonly alphabet: readonly string[];
} {
  const alphabet = [...BASE];
  for (let extra = random.int(1, 2); extra > 0; extra -= 1)
    alphabet.push(random.pick(AWKWARD));

  const rules: { name: string; body: Expr }[] = [];
  const characters: string[] = [];
  let runs = 0;
  const count = random.int(1, 5);
  for (let index = 0; index < count; index += 1) {
    const names = rules.map(({ name }) => name);
    let root: Expr | undefined;
    const holes: { depth: number; fill: (expr: Expr) => void }[] = [
      { depth: 0, fill: (expr) => (root = expr) },
    ];
    for (let hole = holes.pop(); hole !== undefined; hole = holes.pop()) {
      const { depth, fill } = hole;
      const leaf = depth >= 4 || random.chance(depth * 0.2);
      const kinds = leaf
        ? ["literal", "literal", "range", "reference", "except"]
        : [
            "literal",
            "range",
            "except",
            "reference",
            "sequence",
            "sequence",
            "either",
            "either",
            "optional",
            "repeat",
            "repeat",
          ];
      let kind = random.pick(kinds);
      if (kind === "reference" && names.length === 0) kind = "literal";
      const below = (assign: (expr: Expr) => void) =>
        holes.push({ depth: depth + 1, fill: assign });

      switch (kind) {
        case "literal": {
          let value = "";
          for (let length = random.int(0, 3); length > 0; length -= 1)
            value += random.pick(alphabet);
          fill({ kind: "literal", value });
          break;
        }
        case "range":
          fill(randomRange(random, alphabet));
          break;
        case "except": {
          const excluded: Expr[] = [];
          for (let item = random.int(1, 2); item > 0; item -= 1)
            excluded.push(character(random, alphabet, characters));
          fill({ kind: "except", excluded });
          break;
        }
        case "reference":
          fill({ kind: "reference", name: random.pick(names) });
          break;
        case "sequence": {
          /**
           * Now and then its items over again, for the runs the emitter folds
           * into a count. A copy is the same node, filled once for every place
           * it stands. Copies of copies multiply, and both analyses take
           * seconds on a pattern with a dozen loops in a row, so a grammar gets
           * at most {@link RUNS} of them.
           */
          const unit = random.int(0, 3);
          const copies =
            runs < RUNS && random.chance(0.4) ? random.int(2, 3) : 1;
          if (unit > 0 && copies > 1) runs += 1;
          const items: Expr[] = Array.from({ length: unit * copies }, () => ({
            kind: "literal",
            value: "",
          }));
          for (let at = 0; at < unit; at += 1)
            below((expr) => {
              for (let copy = at; copy < items.length; copy += unit)
                items[copy] = expr;
            });
          fill({ kind: "sequence", items });
          break;
        }
        case "either": {
          const alternatives: Expr[] = [];
          for (let item = random.int(1, 3); item > 0; item -= 1)
            alternatives.push({ kind: "literal", value: "" });
          alternatives.forEach((_, at) =>
            below((expr) => (alternatives[at] = expr)),
          );
          fill({ kind: "either", alternatives });
          break;
        }
        case "optional":
          below((body) => fill({ kind: "optional", body }));
          break;
        case "repeat": {
          const min = random.int(0, 2);
          const bounded = random.chance(0.5);
          const max = min + random.int(min === 0 ? 1 : 0, 2);
          below((body) =>
            fill(
              bounded
                ? { kind: "repeat", body, min, max }
                : { kind: "repeat", body, min },
            ),
          );
          break;
        }
      }
    }
    if (root === undefined) throw new Error("no root");
    rules.push({ name: `r${index}`, body: root });
    if (
      root.kind === "range"
      || root.kind === "except"
      || (root.kind === "literal" && [...root.value].length === 1)
    )
      characters.push(`r${index}`);
  }
  return { grammar: { definitions: rules }, alphabet };
}

function randomRange(random: Random, alphabet: readonly string[]): Expr {
  const [from, to] = [random.pick(alphabet), random.pick(alphabet)].sort(
    (left, right) => (left.codePointAt(0) ?? 0) - (right.codePointAt(0) ?? 0),
  );
  return { kind: "range", from: from ?? "a", to: to ?? "a" };
}

/**
 * An expression that matches exactly one code point, for an `except` to
 * exclude: a character or a range from the alphabet, a reference to an earlier
 * rule that is one, or an `either` or an `except` of those. Its depth is fixed,
 * so it is built directly rather than through holes.
 */
function character(
  random: Random,
  alphabet: readonly string[],
  characters: readonly string[],
): Expr {
  const leaf = (): Expr => {
    if (characters.length > 0 && random.chance(0.2))
      return { kind: "reference", name: random.pick(characters) };
    if (random.chance(0.5))
      return { kind: "literal", value: random.pick(alphabet) };
    return randomRange(random, alphabet);
  };
  switch (random.int(0, 5)) {
    case 0:
      return { kind: "either", alternatives: [leaf(), leaf()] };
    case 1:
      return { kind: "except", excluded: [leaf()] };
    default:
      return leaf();
  }
}

/**
 * A character expression written as a `v`-flag class: each literal and range
 * its own nested class, an `either` or a `union` the union of its members'
 * classes, and an `except` their negation, `[^[a][b-c]]`, with references
 * expanded. The JS engine computes every complement, so this shares nothing
 * with the emitter's merging but the escaper.
 */
export function classOf(grammar: GrammarData, expr: Expr): string {
  const lookup = bodies(grammar);
  const out: string[] = [];
  const pending: (Expr | string)[] = [expr];
  for (let item = pending.pop(); item !== undefined; item = pending.pop()) {
    if (typeof item === "string") {
      out.push(item);
      continue;
    }
    switch (item.kind) {
      case "literal":
        out.push(`[${[...item.value].map(point(escapeInside)).join("")}]`);
        break;
      case "range":
        out.push(
          `[${point(escapeInside)(item.from)}-${point(escapeInside)(item.to)}]`,
        );
        break;
      case "reference": {
        const body = lookup.get(item.name);
        if (body === undefined) throw new Error(`no rule ${item.name}`);
        pending.push(body);
        break;
      }
      case "either":
      case "union":
        out.push("[");
        pending.push("]", ...[...item.alternatives].reverse());
        break;
      case "except":
        out.push("[^");
        pending.push("]", ...[...item.excluded].reverse());
        break;
      default:
        throw new Error(`a ${item.kind} is not one code point`);
    }
  }
  return out.join("");
}

/**
 * The body of every rule, by name.
 */
function bodies(grammar: GrammarData): ReadonlyMap<string, Expr> {
  return new Map(grammar.definitions.map(({ name, body }) => [name, body]));
}

/**
 * A random string the rule probably accepts: one random derivation, written
 * out. Not always accepted, because adjacent lone surrogates from separate
 * leaves can join into one astral character. That is fine; it only has to be a
 * likely member.
 */
export function sample(
  grammar: GrammarData,
  rule: string,
  random: Random,
  limit = 16,
): string {
  const lookup = bodies(grammar);
  const classes = new Map<Expr, RegExp>();
  const pending: Expr[] = [{ kind: "reference", name: rule }];
  let text = "";
  for (let expr = pending.pop(); expr !== undefined; expr = pending.pop()) {
    if (text.length > limit) break;
    switch (expr.kind) {
      case "literal":
        text += expr.value;
        break;
      case "range": {
        const from = expr.from.codePointAt(0) ?? 0;
        const to = expr.to.codePointAt(0) ?? 0;
        const point = random.chance(0.5)
          ? random.pick([from, to])
          : random.int(from, Math.min(to, from + 64));
        text += String.fromCodePoint(point);
        break;
      }
      case "except": {
        const regex =
          classes.get(expr) ?? new RegExp(`^${classOf(grammar, expr)}$`, "v");
        classes.set(expr, regex);
        const candidates = [...EXCEPTED, ...BASE, ...AWKWARD].filter(
          (candidate) => regex.test(candidate),
        );
        text += candidates.length === 0 ? "a" : random.pick(candidates);
        break;
      }
      case "reference": {
        const body = lookup.get(expr.name);
        if (body !== undefined) pending.push(body);
        break;
      }
      case "sequence":
        for (let index = expr.items.length - 1; index >= 0; index -= 1) {
          const item = expr.items[index];
          if (item !== undefined) pending.push(item);
        }
        break;
      case "either":
      case "union":
        pending.push(random.pick(expr.alternatives));
        break;
      case "optional":
        if (random.chance(0.5)) pending.push(expr.body);
        break;
      case "repeat": {
        const times = random.int(expr.min, expr.max ?? expr.min + 3);
        for (let time = 0; time < times; time += 1) pending.push(expr.body);
        break;
      }
    }
  }
  return text;
}

/**
 * How many subexpression occurrences each expression stands for once references
 * are inlined: itself plus everything below it. Rules are folded in definition
 * order, so a reference reads its rule's size, already computed.
 */
function sizes(grammar: GrammarData): ReadonlyMap<Expr, number> {
  const known = new Map<Expr, number>();
  const rules = new Map<string, number>();
  for (const { name, body } of grammar.definitions) {
    rules.set(
      name,
      fold<number>(
        body,
        () => {},
        (expr, own) => {
          const size =
            expr.kind === "reference"
              ? 1 + (rules.get(expr.name) ?? 0)
              : expr.kind === "except"
                ? 1
                : own.reduce((total, part) => total + part, 1);
          known.set(expr, size);
          return size;
        },
      ),
    );
  }
  return known;
}

/**
 * The derivation as spans: entry `i` is the span of the `i`th subexpression
 * occurrence in pre-order, references inlined, or `undefined` where the
 * occurrence did not take part. Inside a repetition, only the last iteration
 * counts, and an occurrence the last iteration skipped is `undefined`, which is
 * how a JS regex reports a capture inside a quantifier.
 */
export type Spans = readonly (readonly [number, number] | undefined)[];

/**
 * A regex for `rule` in which every occurrence is its own capturing group, so
 * with the `d` flag a match reports the whole derivation JS chose.
 *
 * Deliberately independent of the emitter: every subexpression is wrapped in a
 * group, so no precedence reasoning is involved, and there is no class
 * collapsing. An `except` is one group around its {@link classOf} class, and
 * what it excludes is not an occurrence, since it matches no input of its own.
 * Groups open in pre-order, which numbers them the way {@link derived} numbers
 * occurrences. `anchors` pins the ends as `toPattern` would.
 */
export function capturing(
  grammar: GrammarData,
  rule: string,
  anchors: Anchors = { start: true, end: true },
): RegExp {
  const lookup = bodies(grammar);
  const out: string[] = [];
  const pending: (Expr | string)[] = [{ kind: "reference", name: rule }];
  for (let item = pending.pop(); item !== undefined; item = pending.pop()) {
    if (typeof item === "string") {
      out.push(item);
      continue;
    }
    switch (item.kind) {
      case "literal":
        out.push(`(${[...item.value].map(point(escapeOutside)).join("")})`);
        break;
      case "range":
        out.push(
          `([${point(escapeInside)(item.from)}-${point(escapeInside)(item.to)}])`,
        );
        break;
      case "except":
        out.push(`(${classOf(grammar, item)})`);
        break;
      case "reference": {
        const body = lookup.get(item.name);
        if (body === undefined) throw new Error(`no rule ${item.name}`);
        out.push("(");
        pending.push(")", body);
        break;
      }
      case "sequence":
        out.push("(");
        pending.push(")", ...[...item.items].reverse());
        break;
      case "either":
      case "union": {
        out.push("(");
        pending.push(")");
        for (let index = item.alternatives.length - 1; index >= 0; index -= 1) {
          const alternative = item.alternatives[index];
          if (alternative !== undefined) pending.push(alternative);
          if (index > 0) pending.push("|");
        }
        break;
      }
      case "optional":
        out.push("(");
        pending.push("?)", item.body);
        break;
      case "repeat": {
        const quantifier =
          item.max === undefined
            ? `{${item.min},}`
            : `{${item.min},${item.max}}`;
        out.push("(");
        pending.push(`${quantifier})`, item.body);
        break;
      }
    }
  }
  const start = anchors.start ? "^" : "";
  const end = anchors.end ? "$" : "";
  return new RegExp(`${start}${out.join("")}${end}`, "dv");
}

function point(escape: (point: number) => string) {
  return (character: string): string => escape(character.codePointAt(0) ?? 0);
}

/**
 * What a capturing regex from {@link capturing} reports for `input`, or
 * `undefined` if it does not match.
 */
export function captured(regex: RegExp, input: string): Spans | undefined {
  /**
   * `indices` is ES2022, past this project's `lib`; the `d` flag is set in
   * {@link capturing}.
   */
  const match = regex.exec(input) as
    | (RegExpExecArray & {
        readonly indices: readonly (readonly [number, number] | undefined)[];
      })
    | null;
  const indices = match?.indices;
  if (indices === undefined) return undefined;
  return indices
    .slice(1)
    .map((span) => (span === undefined ? span : [...span]));
}

/**
 * The same spans as {@link captured}, read off the parser's AST instead.
 *
 * The AST says which alternative each `either` took, whether each `optional`
 * did, and every iteration of each repetition. Walking it beside the rule
 * bodies, with a cursor advanced by each leaf's text, gives every occurrence's
 * span. Each iteration of a repetition first clears the occurrences inside its
 * body, as JS resets captures at the start of every iteration.
 */
export function derived(
  grammar: GrammarData,
  rule: string,
  node: Node<string, unknown>,
): Spans {
  const lookup = bodies(grammar);
  const known = sizes(grammar);
  const size = (expr: Expr): number => known.get(expr) ?? 1;
  const root: Expr = { kind: "reference", name: rule };
  const total = 1 + size(lookup.get(rule) ?? root);
  const spans: (readonly [number, number] | undefined)[] = Array.from(
    { length: total },
    () => undefined,
  );

  type Item =
    | {
        readonly kind: "open";
        readonly expr: Expr;
        readonly index: number;
        readonly value: unknown;
      }
    | { readonly kind: "close"; readonly index: number; readonly start: number }
    | { readonly kind: "clear"; readonly from: number; readonly to: number };

  /**
   * Offsets are summed from where the parser says the match starts, so the
   * root's span compares that start with the one JS found.
   */
  let cursor = node.span.start;
  const pending: Item[] = [{ kind: "open", expr: root, index: 0, value: node }];
  for (let item = pending.pop(); item !== undefined; item = pending.pop()) {
    if (item.kind === "close") {
      spans[item.index] = [item.start, cursor];
      continue;
    }
    if (item.kind === "clear") {
      spans.fill(undefined, item.from, item.to);
      continue;
    }
    const { expr, index, value } = item;
    pending.push({ kind: "close", index, start: cursor });
    const open = (child: Expr, at: number, inner: unknown): void => {
      pending.push({ kind: "open", expr: child, index: at, value: inner });
    };
    switch (expr.kind) {
      case "literal":
      case "range":
      case "except":
        cursor += String(value).length;
        break;
      case "reference": {
        const body = lookup.get(expr.name);
        if (body === undefined) throw new Error(`no rule ${expr.name}`);
        open(body, index + 1, (value as Node<string, unknown>).children);
        break;
      }
      case "sequence": {
        const values = value as readonly unknown[];
        let at = index + 1;
        const children = expr.items.map((child, position) => {
          const entry = { child, at, inner: values[position] };
          at += size(child);
          return entry;
        });
        for (const { child, at: start, inner } of children.reverse())
          open(child, start, inner);
        break;
      }
      case "either": {
        const { alternative, value: inner } = value as {
          alternative: number;
          value: unknown;
        };
        let at = index + 1;
        for (let position = 0; position < alternative; position += 1)
          at += size(expr.alternatives[position] ?? root);
        const child = expr.alternatives[alternative];
        if (child !== undefined) open(child, at, inner);
        break;
      }
      case "union":
        throw new Error(
          "derived reads which alternative matched, which a union drops; run it on the tagged grammar",
        );
      case "optional":
        if (value !== undefined) open(expr.body, index + 1, value);
        break;
      case "repeat": {
        const values = value as readonly unknown[];
        for (let position = values.length - 1; position >= 0; position -= 1) {
          open(expr.body, index + 1, values[position]);
          pending.push({
            kind: "clear",
            from: index + 1,
            to: index + size(expr),
          });
        }
        break;
      }
    }
  }
  return spans;
}

/**
 * The same grammar with a random subset of its `either` nodes written as
 * `union`. It compiles to the same pattern and the same program, so it accepts
 * the same strings with the same derivations, and its AST is the original's
 * with those nodes' `{ alternative, value }` records replaced by their values.
 */
export function unionTwin(grammar: GrammarData, random: Random): GrammarData {
  return {
    definitions: grammar.definitions.map(({ name, body }) => ({
      name,
      body: fold<Expr>(
        body,
        () => {},
        (expr, own) => {
          switch (expr.kind) {
            case "sequence":
              return { kind: "sequence", items: own };
            case "either":
            case "union":
              return {
                kind: random.chance(0.5) ? "union" : "either",
                alternatives: own,
              };
            case "except":
              return { kind: "except", excluded: own };
            case "optional":
              return { kind: "optional", body: own[0] ?? expr.body };
            case "repeat":
              return { ...expr, body: own[0] ?? expr.body };
            case "literal":
            case "range":
            case "reference":
              return expr;
          }
        },
      ),
    })),
  };
}

function isNode(value: unknown): value is Node<string, unknown> {
  return typeof value === "object" && value !== null && "rule" in value;
}

/**
 * A node as plain data, for comparing whole trees: each named node becomes an
 * object of its rule, its span's offsets as `at`, and its children. Missing
 * values follow JSON, so `undefined` is dropped from an object and `null` in an
 * array.
 */
export function plain(node: Node<string, unknown>): unknown {
  return JSON.parse(
    JSON.stringify(node, (_, inner: unknown) =>
      isNode(inner)
        ? {
            rule: inner.rule,
            at: [inner.span.start, inner.span.end],
            children: inner.children,
          }
        : inner,
    ),
  );
}

/**
 * What the union twin's parser must return, as {@link plain} data, given the
 * original grammar's AST for the same input: `tagged` walked beside the twin's
 * bodies with an explicit stack, each union's `{ alternative, value }` record
 * replaced in place by its value. Both grammars have the same shape, so the
 * original's record says which of the twin's alternatives to walk on.
 */
export function untagged(
  twin: GrammarData,
  rule: string,
  tagged: Node<string, unknown>,
): unknown {
  const lookup = bodies(twin);
  const root: { value: unknown } = { value: plain(tagged) };
  type Slot = {
    readonly holder: Record<string | number, unknown>;
    readonly key: string | number;
  };
  const pending: { readonly expr: Expr; readonly slot: Slot }[] = [
    {
      expr: { kind: "reference", name: rule },
      slot: { holder: root, key: "value" },
    },
  ];
  for (let item = pending.pop(); item !== undefined; item = pending.pop()) {
    const { expr, slot } = item;
    const value = slot.holder[slot.key];
    if (value === undefined || value === null) continue;
    const at = (key: string | number): Slot => ({
      holder: value as Record<string | number, unknown>,
      key,
    });
    switch (expr.kind) {
      case "literal":
      case "range":
      case "except":
        break;
      case "reference": {
        const body = lookup.get(expr.name);
        if (body === undefined) throw new Error(`no rule ${expr.name}`);
        pending.push({ expr: body, slot: at("children") });
        break;
      }
      case "sequence":
        expr.items.forEach((child, index) =>
          pending.push({ expr: child, slot: at(index) }),
        );
        break;
      case "either":
      case "union": {
        const record = value as { alternative: number; value: unknown };
        const child = expr.alternatives[record.alternative];
        if (child === undefined)
          throw new Error(`no alternative ${record.alternative}`);
        if (expr.kind === "union") {
          slot.holder[slot.key] = record.value;
          pending.push({ expr: child, slot });
        } else pending.push({ expr: child, slot: at("value") });
        break;
      }
      case "optional":
        pending.push({ expr: expr.body, slot });
        break;
      case "repeat":
        (value as readonly unknown[]).forEach((_, index) =>
          pending.push({ expr: expr.body, slot: at(index) }),
        );
        break;
    }
  }
  return root.value;
}
