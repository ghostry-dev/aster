import { check, type Summary } from "./Check.ts";
import { AsterError } from "./Error.ts";
import type {
  Expr,
  GrammarBuilder,
  RuleDefinition,
  RuleRef,
  Vocabulary,
} from "./Types.ts";
import { fold } from "./Walk.ts";

/**
 * Start a grammar. Rules are added with `.define()` and the grammar is finished
 * with `.compose()`.
 *
 * Every builder is immutable: `.define()` returns a new builder and leaves the
 * one it was called on unchanged, so two chains branching from a shared prefix
 * never see each other's rules.
 */
export function grammar(): GrammarBuilder {
  return builder([], new Map());
}

/**
 * `summaries` maps every rule defined so far to its {@link Summary}: whether it
 * can match the empty string, and which code points when it matches exactly
 * one. It is what `check` needs to resolve a reference, and it is carried
 * forward rather than recomputed because each rule only references earlier
 * ones: definition order is already the order to analyze in.
 */
function builder<$Rules extends RuleDefinition>(
  rules: readonly RuleDefinition[],
  summaries: ReadonlyMap<string, Summary>,
): GrammarBuilder<$Rules> {
  return {
    define(name, build) {
      if (summaries.has(name)) throw new AsterError.DuplicateRuleError(name);
      const body: Expr = build(references(rules) as Vocabulary<$Rules>);
      const summary = check(name, body, summaries);
      const definition: RuleDefinition = Object.freeze({
        name,
        body: freeze(body),
      });
      return builder(
        [...rules, definition],
        new Map(summaries).set(name, summary),
      );
    },
    compose() {
      return Object.freeze({
        rules: Object.freeze(rules.slice()) as readonly $Rules[],
      });
    },
  } satisfies GrammarBuilder<$Rules>;
}

/**
 * The vocabulary handed to a builder: a reference node for each earlier rule
 * and nothing else, so even an untyped caller cannot refer forward. Built with
 * `defineProperty` so a rule named `__proto__` becomes an own key rather than
 * replacing the object's prototype.
 */
function references(rules: readonly RuleDefinition[]): Vocabulary {
  const vocabulary: Record<string, RuleRef> = {};
  for (const { name } of rules) {
    Object.defineProperty(vocabulary, name, {
      value: Object.freeze({ kind: "reference", name }),
      enumerable: true,
    });
  }
  return Object.freeze(vocabulary);
}

/**
 * Freeze a checked body and everything in it. Combinators already return frozen
 * nodes, but a body built by hand need not be, and a composed grammar is frozen
 * all the way down: that is what lets `initialize`'s functions cache an
 * analysis per grammar.
 */
function freeze(body: Expr): Expr {
  return fold<Expr>(
    body,
    () => {},
    (expr) => {
      if (expr.kind === "sequence") Object.freeze(expr.items);
      if (expr.kind === "either" || expr.kind === "union")
        Object.freeze(expr.alternatives);
      if (expr.kind === "except") Object.freeze(expr.excluded);
      return Object.freeze(expr);
    },
  );
}
