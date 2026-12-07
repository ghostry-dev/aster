import { analyze } from "./Analyze.ts";
import { anchor, anchors, emit, type Anchors, type Fragment } from "./Emit.ts";
import { AsterError } from "./Error.ts";
import { toParser } from "./Parse.ts";
import type {
  Analysis,
  AstOf,
  Config,
  GrammarData,
  Initialized,
  Parser,
  ParserOptions,
  RuleDefinition,
} from "./Types.ts";

/**
 * The default `analysisBudget`, from measurements on the realistic grammar and
 * the fuzzer's random grammars (see AGENTS.md).
 */
const DEFAULT_BUDGET = 1_000_000;

/**
 * The flags every pattern is compiled with. Patterns are written for `v` and
 * mean the same under `u`; `toRegExpArguments` is the one place that names
 * them, so `toRegExp` cannot drift from what a build-time macro inlines.
 */
const FLAGS = "v";

/**
 * How severe each complexity is. A pattern is rejected when it is more severe
 * than `allowedComplexity`, so allowing `"exponential"`, the worst there is,
 * turns the check off.
 */
const SEVERITY: Readonly<Record<Analysis["complexity"], number>> = {
  linear: 0,
  polynomial: 1,
  exponential: 2,
};

/**
 * Build the functions that consume a grammar, configured by `config`. With no
 * config, `toPattern` and `toRegExp` refuse any pattern a backtracking engine
 * can take superlinear time on, so the safe choice is the default.
 *
 * Defining a grammar does not depend on configuration, so `grammar()` and the
 * combinators are top-level exports rather than members of the result.
 */
export function initialize(config: Config = {}): Initialized {
  const allowed = config.allowedComplexity ?? "linear";
  if (!Object.prototype.hasOwnProperty.call(SEVERITY, allowed))
    throw new AsterError.InvalidConfigError("allowedComplexity", allowed);
  const limit = SEVERITY[allowed];
  const budget = config.analysisBudget ?? DEFAULT_BUDGET;
  if (
    typeof budget !== "number"
    || !(budget === Infinity || (Number.isSafeInteger(budget) && budget >= 0))
  )
    throw new AsterError.InvalidConfigError("analysisBudget", budget);

  /**
   * Analyses of grammars from `.compose()`, keyed by their definitions, which
   * are deeply frozen, so a result can never go stale. Every grammar in a
   * composed grammar's `rules` shares its definitions, so they share analyses
   * too. A grammar that arrived as data may be mutated later and is analyzed
   * every time.
   */
  const cache = new WeakMap<readonly RuleDefinition[], Map<string, Analysis>>();
  const analysisOf = (
    grammar: GrammarData,
    rule: string,
    fragment: Fragment,
    ends: Anchors,
  ): Analysis => {
    const { definitions } = grammar;
    const frozen = Object.isFrozen(definitions);
    /**
     * The ends take a fixed two characters before the name, so no rule's key
     * can be another's: a rule named `^x` is not `x` anchored.
     */
    const key = `${ends.start ? "^" : "-"}${ends.end ? "$" : "-"}${rule}`;
    const known = frozen ? cache.get(definitions)?.get(key) : undefined;
    if (known !== undefined) return known;
    const found = analyze(fragment.node, rule, ends, budget);
    if (frozen) {
      const entries = cache.get(definitions) ?? new Map<string, Analysis>();
      cache.set(definitions, entries.set(key, found));
    }
    return found;
  };

  const instance: Initialized = {
    toPattern(grammar: GrammarData, options = {}) {
      const ends = anchors(options.anchored);
      const rule = entryOf(grammar);
      const fragment = emit(grammar, rule);
      if (limit < SEVERITY.exponential) {
        const found = analysisOf(grammar, rule, fragment, ends);
        if (found.complexity !== "linear" && SEVERITY[found.complexity] > limit)
          throw new AsterError.VulnerablePatternError(rule, found);
      }
      return anchor(fragment, ends);
    },
    toRegExp(grammar: GrammarData, options) {
      return new RegExp(...instance.toRegExpArguments(grammar, options));
    },
    toRegExpArguments(grammar: GrammarData, options) {
      return Object.freeze([
        instance.toPattern(grammar, options),
        FLAGS,
      ] as const);
    },
    toParser<$Grammar extends GrammarData>(
      grammar: $Grammar,
      options: ParserOptions = {},
    ) {
      const ends = anchors(options.anchored);
      return toParser(grammar, entryOf(grammar), ends) as Parser<
        AstOf<$Grammar>
      >;
    },
    analyze(grammar: GrammarData, options = {}) {
      const ends = anchors(options.anchored);
      const rule = entryOf(grammar);
      return analysisOf(grammar, rule, emit(grammar, rule), ends);
    },
  };
  return instance;
}

/**
 * The rule a grammar is read at. The types reject a grammar with no entry rule;
 * this covers grammars that arrived as data. An entry naming no rule is left to
 * the compilers, which look the rule up and throw `UnknownRuleError`.
 */
function entryOf(grammar: GrammarData): string {
  const { entry } = grammar;
  if (entry === undefined) throw new AsterError.NoEntryRuleError();
  return entry;
}
