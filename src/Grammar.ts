import { check, type Summary } from "./Check.ts";
import { AsterError } from "./Error.ts";
import type {
  Expr,
  Grammar,
  GrammarBuilder,
  GrammarData,
  RuleDefinition,
  RuleRef,
  Vocabulary,
} from "./Types.ts";
import { fold } from "./Walk.ts";

/**
 * Start a grammar. Rules are added with `.define()`, another grammar's rules
 * with `.include()`, and the grammar is finished with `.compose()`, which can
 * define its entry rule.
 *
 * Every builder is immutable: `.define()` returns a new builder and leaves the
 * one it was called on unchanged, so two chains branching from a shared prefix
 * never see each other's rules.
 */
export function grammar(): GrammarBuilder {
  return builder([], new Map(), new Set());
}

/**
 * `summaries` maps every rule defined so far to its {@link Summary}: whether it
 * can match the empty string, and which code points when it matches exactly
 * one. It is what `check` needs to resolve a reference, and it is carried
 * forward rather than recomputed because each rule only references earlier
 * ones: definition order is already the order to analyze in. `prefixes` holds
 * the prefix of every `.include()` so far, which no later name may take, even
 * when the included grammar had no entry rule to give it.
 */
function builder<$Rules extends RuleDefinition>(
  rules: readonly RuleDefinition[],
  summaries: ReadonlyMap<string, Summary>,
  prefixes: ReadonlySet<string>,
): GrammarBuilder<$Rules> {
  /**
   * Reject a name a new rule or prefix cannot have. `.` is reserved for
   * included rules, so a name without one never collides with an included
   * rule's name, and a prefix nothing has taken never collides with anything.
   */
  const claim = (name: string): void => {
    if (name.includes(".")) throw new AsterError.InvalidRuleNameError(name);
    if (summaries.has(name) || prefixes.has(name)) {
      throw new AsterError.DuplicateRuleError(name);
    }
  };
  /**
   * Check a new rule against the rules so far and return the builder state with
   * it added. Nothing is shared with this builder's state, so a rule that
   * throws leaves the builder as it was.
   */
  const add = (name: string, build: (rules: Vocabulary<$Rules>) => Expr) => {
    claim(name);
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
      return builder(next.rules, next.summaries, prefixes);
    },
    include(prefix: string, included: GrammarData) {
      claim(prefix);
      const { definitions, entry } = included;
      if (
        entry !== undefined
        && !definitions.some(({ name }) => name === entry)
      )
        throw new AsterError.UnknownRuleError(entry);
      const rename = (name: string): string =>
        name === entry ? prefix : `${prefix}.${name}`;
      /**
       * Each body is checked as the included grammar wrote it, against that
       * grammar's own rules so far, so a reference can only ever resolve to a
       * rule of the same grammar, and the renaming walk only meets well-formed
       * nodes. Errors name the rule as this grammar will.
       */
      const own = new Map<string, Summary>();
      const next = new Map(summaries);
      const added: RuleDefinition[] = [];
      for (const { name, body } of definitions) {
        const renamed = rename(name);
        if (own.has(name)) throw new AsterError.DuplicateRuleError(renamed);
        const summary = check(renamed, body, own);
        own.set(name, summary);
        next.set(renamed, summary);
        added.push(
          Object.freeze({ name: renamed, body: relabel(body, rename) }),
        );
      }
      return builder([...rules, ...added], next, new Set(prefixes).add(prefix));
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
 * A frozen copy of a checked body with every reference renamed, built bottom-up
 * by `fold`, so a body of any depth is copied without recursion.
 */
function relabel(body: Expr, rename: (name: string) => string): Expr {
  return fold<Expr>(
    body,
    () => {},
    (expr, own) => {
      const [first] = own;
      switch (expr.kind) {
        case "literal":
          return Object.freeze({ kind: "literal", value: expr.value });
        case "range":
          return Object.freeze({ kind: "range", from: expr.from, to: expr.to });
        case "reference":
          return Object.freeze({ kind: "reference", name: rename(expr.name) });
        case "sequence":
          return Object.freeze({ kind: "sequence", items: Object.freeze(own) });
        case "either":
        case "union":
          return Object.freeze({
            kind: expr.kind,
            alternatives: Object.freeze(own),
          });
        case "except":
          return Object.freeze({
            kind: "except",
            excluded: Object.freeze(own),
          });
        case "optional":
        case "repeat": {
          if (first === undefined) {
            throw new AsterError.InternalError(`${expr.kind} without a body`);
          }
          if (expr.kind === "optional") {
            return Object.freeze({ kind: "optional", body: first });
          }
          return Object.freeze(
            expr.max === undefined
              ? { kind: "repeat", body: first, min: expr.min }
              : { kind: "repeat", body: first, min: expr.min, max: expr.max },
          );
        }
      }
    },
  );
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
