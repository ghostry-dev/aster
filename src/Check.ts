import {
  codePoint,
  complement,
  merge,
  type CodePointSet,
} from "./CodePoints.ts";
import { AsterError } from "./Error.ts";
import type { Kind } from "./IR/index.ts";
import type { Expr, RuleDefinition } from "./Types.ts";
import { fold } from "./Walk.ts";

/**
 * Every kind, as an object rather than an array so that adding a kind to the
 * union without adding it here is a compile error.
 */
const KINDS: Readonly<Record<Kind, true>> = {
  literal: true,
  range: true,
  sequence: true,
  either: true,
  union: true,
  except: true,
  optional: true,
  repeat: true,
  reference: true,
};

/**
 * What later checks need to know about an expression: whether it can match the
 * empty string, and, when it matches exactly one code point, which ones. An
 * `except` needs the set of each expression it excludes, and an `optional` or a
 * repetition needs its body's nullability.
 */
export interface Summary {
  readonly nullable: boolean;
  readonly set: CodePointSet | undefined;
}

/**
 * Validate one rule body at definition time and return its {@link Summary}.
 * `rules` holds the summary of every rule defined before this one; because a
 * body can only reference earlier rules, that is all the information a
 * reference needs, and the rules are checked in one forward pass with no graph
 * search.
 *
 * The body is walked with {@link fold}. A node is validated when first reached,
 * so the walk only ever descends into well-formed nodes; its summary is
 * computed on the way back up, from its subexpressions' summaries.
 */
export function check(
  rule: string,
  body: Expr,
  rules: ReadonlyMap<string, Summary>,
): Summary {
  return fold<Summary>(
    body,
    (expr) => validate(rule, expr, rules),
    (expr, own) => close(rule, expr, own, rules),
  );
}

/**
 * Check every rule from the first through `rules[last]` as `.define()` would
 * have, in definition order. A grammar from `.compose()` always passes; this is
 * for one that arrived as data, such as a JSON round trip or a hand-built
 * object, before anything compiles it.
 */
export function checkThrough(
  rules: readonly RuleDefinition[],
  last: number,
): void {
  const summaries = new Map<string, Summary>();
  for (let index = 0; index <= last; index += 1) {
    const rule = rules[index];
    if (rule === undefined) return;
    if (summaries.has(rule.name)) {
      throw new AsterError.DuplicateRuleError(rule.name);
    }
    summaries.set(rule.name, check(rule.name, rule.body, summaries));
  }
}

/**
 * Validate a node's own fields. Everything checked here is local to the node,
 * so the error can name the rule but needs no path.
 */
function validate(
  rule: string,
  expr: Expr,
  rules: ReadonlyMap<string, Summary>,
): void {
  const value: unknown = expr;
  if (
    typeof value !== "object"
    || value === null
    || !Object.prototype.hasOwnProperty.call(KINDS, (value as Expr).kind)
  ) {
    throw new AsterError.InvalidExpressionError(rule, value);
  }

  switch (expr.kind) {
    case "range": {
      const from = codePoint(expr.from);
      const to = codePoint(expr.to);
      if (from === undefined || to === undefined) {
        throw new AsterError.InvalidRangeError(
          rule,
          expr.from,
          expr.to,
          "endpoint",
        );
      }
      if (from > to) {
        throw new AsterError.InvalidRangeError(
          rule,
          expr.from,
          expr.to,
          "order",
        );
      }
      break;
    }
    case "repeat": {
      const { min, max } = expr;
      const minimum = Number.isSafeInteger(min) && min >= 0;
      const maximum =
        max === undefined
        || (Number.isSafeInteger(max) && max >= 1 && max >= min);
      if (!minimum || !maximum) {
        throw new AsterError.InvalidRepetitionError(rule, min, max);
      }
      break;
    }
    case "either":
    case "union":
      if (expr.alternatives.length === 0) {
        throw new AsterError.NoAlternativesError(rule, expr.kind);
      }
      break;
    case "except":
      if (expr.excluded.length === 0) {
        throw new AsterError.NoAlternativesError(rule, expr.kind);
      }
      break;
    case "reference":
      if (!rules.has(expr.name)) {
        throw new AsterError.UnknownReferenceError(rule, expr.name);
      }
      break;
    case "literal":
    case "sequence":
    case "optional":
      break;
  }
}

/**
 * A node's summary, given its subexpressions' summaries in order. An `optional`
 * or a repetition of a nullable body, and an `except` of something other than
 * single code points, are rejected here, since this is the first point the
 * subexpressions' summaries are known.
 */
function close(
  rule: string,
  expr: Expr,
  own: readonly Summary[],
  rules: ReadonlyMap<string, Summary>,
): Summary {
  switch (expr.kind) {
    case "literal": {
      const only = codePoint(expr.value);
      return {
        nullable: expr.value === "",
        set: only === undefined ? undefined : [[only, only]],
      };
    }
    case "range":
      return {
        nullable: false,
        set: [[codePoint(expr.from) ?? 0, codePoint(expr.to) ?? 0]],
      };
    case "reference":
      return rules.get(expr.name) ?? NEVER;
    case "sequence":
      return { nullable: own.every((part) => part.nullable), set: undefined };
    case "either":
    case "union":
      return { nullable: own.some((part) => part.nullable), set: union(own) };
    case "except": {
      const excluded = union(own);
      if (excluded === undefined)
        throw new AsterError.InvalidExclusionError(rule, "character");
      const set = complement(excluded);
      if (set.length === 0)
        throw new AsterError.InvalidExclusionError(rule, "everything");
      return { nullable: false, set };
    }
    case "optional":
      if (own[0]?.nullable === true)
        throw new AsterError.NullableQuantifierError(rule, "optional");
      return { nullable: true, set: undefined };
    case "repeat":
      if (own[0]?.nullable === true)
        throw new AsterError.NullableQuantifierError(rule, "repeat");
      return { nullable: expr.min === 0, set: undefined };
  }
}

/**
 * A reference that `validate` already found unknown never reaches `close`.
 */
const NEVER: Summary = { nullable: false, set: undefined };

/**
 * The code points matched by any of `parts`, when each matches exactly one;
 * otherwise `undefined`.
 */
function union(parts: readonly Summary[]): CodePointSet | undefined {
  const ranges: (readonly [number, number])[] = [];
  for (const { set } of parts) {
    if (set === undefined) return undefined;
    ranges.push(...set);
  }
  return merge(ranges);
}
