/**
 * Every combinator returns frozen plain data: no closures, no class instances,
 * nothing that would stop a rule body from being serialized or walked by a
 * consumer that knows only the `kind` union.
 *
 * @module
 */

import type {
  Either,
  Except,
  Expr,
  Literal,
  Optional,
  Range,
  Repeat,
  Sequence,
  Union,
} from "./Types.ts";

/**
 * Match `value` exactly.
 */
export function literal<const $Value extends string>(
  value: $Value,
): Literal<$Value> {
  return Object.freeze({ kind: "literal", value });
}

/**
 * Match one code point from `from` to `to`, inclusive.
 */
export function range(from: string, to: string): Range {
  return Object.freeze({ kind: "range", from, to });
}

/**
 * Match one code point that none of `excluded` matches, as a negated character
 * class does: `except(literal('"'), literal("\\"))` is `[^"\\]`. Each excluded
 * expression must match exactly one code point, which is checked when the rule
 * is defined, so the error names the rule.
 */
export function except(...excluded: readonly [Expr, ...Expr[]]): Except {
  return Object.freeze({
    kind: "except",
    excluded: Object.freeze(excluded.slice()),
  });
}

/**
 * Match each item in order.
 */
export function sequence<const $Items extends readonly Expr[]>(
  items: $Items,
): Sequence<$Items> {
  return Object.freeze({
    kind: "sequence",
    items: Object.freeze(items.slice()) as $Items,
  });
}

/**
 * Match any one alternative. Where several lead to a match, the earliest is
 * preferred: the parser returns that derivation, as JS regex would.
 */
export function either<const $Alternatives extends readonly [Expr, ...Expr[]]>(
  ...alternatives: $Alternatives
): Either<$Alternatives> {
  return Object.freeze({
    kind: "either",
    alternatives: Object.freeze(alternatives.slice()) as $Alternatives,
  });
}

/**
 * Match any one alternative, exactly as {@link either} does, but contribute the
 * matched alternative's value alone, `A | B`, with no record of its index. Use
 * it where the value already says which alternative matched, as the characters
 * of a class or distinct literals do.
 */
export function union<const $Alternatives extends readonly [Expr, ...Expr[]]>(
  ...alternatives: $Alternatives
): Union<$Alternatives> {
  return Object.freeze({
    kind: "union",
    alternatives: Object.freeze(alternatives.slice()) as $Alternatives,
  });
}

/**
 * Match `body` or nothing, preferring `body`.
 */
export function optional<const $Body extends Expr>(
  body: $Body,
): Optional<$Body> {
  return Object.freeze({ kind: "optional", body });
}

/**
 * Match `body` any number of times, greedily.
 */
export function zeroOrMore<const $Body extends Expr>(
  body: $Body,
): Repeat<$Body> {
  return Object.freeze({ kind: "repeat", body, min: 0 });
}

/**
 * Match `body` at least once, greedily.
 */
export function oneOrMore<const $Body extends Expr>(
  body: $Body,
): Repeat<$Body> {
  return Object.freeze({ kind: "repeat", body, min: 1 });
}

/**
 * Match `body` exactly `count` times, as `repeat(digit, 4)`, or from `min` to
 * `max` times, greedily, as `repeat(digit, { min: 1, max: 3 })`; leave out
 * `max` for no upper bound. A count is the same node as equal bounds. The
 * bounds are checked when the rule is defined, not here, so every check names
 * the rule it failed in.
 */
export function repeat<const $Body extends Expr>(
  body: $Body,
  count: number | { readonly min: number; readonly max?: number },
): Repeat<$Body> {
  if (typeof count === "number")
    return Object.freeze({ kind: "repeat", body, min: count, max: count });
  return Object.freeze(
    count.max === undefined
      ? { kind: "repeat", body, min: count.min }
      : { kind: "repeat", body, min: count.min, max: count.max },
  );
}
