import { check, type Summary } from "./Check.ts";
import { AsterError } from "./Error.ts";
import type {
  Expr,
  Grammar,
  GrammarBuilder,
  RuleDefinition,
  RuleRef,
  Vocabulary,
} from "./Types.ts";
import { fold } from "./Walk.ts";

/**
 * Start a grammar. Rules are added with `.define()` and the grammar is finished
 * with `.compose()`, which can define its entry rule.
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
  /**
   * Check a new rule against the rules so far and return the builder state with
   * it added. Nothing is shared with this builder's state, so a rule that
   * throws leaves the builder as it was.
   */
  const add = (name: string, build: (rules: Vocabulary<$Rules>) => Expr) => {
    if (summaries.has(name)) throw new AsterError.DuplicateRuleError(name);
    const body: Expr = build(references(rules) as Vocabulary<$Rules>);
    const summary = check(name, body, summaries);
    const definition: RuleDefinition = Object.freeze({
      name,
      body: freeze(body),
    });
    return {
      rules: [...rules, definition],
      summaries: new Map(summaries).set(name, summary),
    };
  };
  return {
    define(name: string, build: (rules: Vocabulary<$Rules>) => Expr) {
      const next = add(name, build);
      return builder(next.rules, next.summaries);
    },
    compose(
      ...entry: [] | [name: string, build: (rules: Vocabulary<$Rules>) => Expr]
    ) {
      if (entry.length === 0) return composed(rules, undefined);
      const [name, build] = entry;
      return composed(add(name, build).rules, name);
    },
  } as GrammarBuilder<$Rules>;
}

/**
 * Finish a grammar: the frozen definitions, and a grammar entered at each rule,
 * all sharing them and one `rules` record. A grammar with an entry rule is that
 * rule's own entry in `rules`, so `grammar.rules[grammar.entry] === grammar`.
 *
 * `rules` has no prototype, so a name that is not a rule reads as `undefined`
 * rather than as an `Object.prototype` member, and is added with
 * `defineProperty`, so a rule named `__proto__` is an own key. On each grammar
 * it is a non-enumerable property: every grammar in it holds `rules` again, so
 * `JSON.stringify` would otherwise meet a cycle.
 */
function composed(
  definitions: readonly RuleDefinition[],
  entry: string | undefined,
): Grammar {
  const frozen = Object.freeze(definitions.slice());
  const rules: Record<string, Grammar> = Object.create(null);
  const enter = (name: string | undefined): Grammar => {
    const data =
      name === undefined
        ? { definitions: frozen }
        : { definitions: frozen, entry: name };
    return Object.freeze(
      Object.defineProperty(data, "rules", { value: rules }),
    ) as Grammar;
  };
  let found: Grammar | undefined;
  for (const { name } of frozen) {
    const entered = enter(name);
    if (name === entry) found = entered;
    Object.defineProperty(rules, name, { value: entered, enumerable: true });
  }
  Object.freeze(rules);
  if (entry === undefined) return enter(undefined);
  if (found === undefined) {
    throw new AsterError.InternalError(`no rule ${entry} to enter at`);
  }
  return found;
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
