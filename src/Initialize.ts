import { analyze, type Repetition } from "./Analyze/index.ts";
import { anchor, anchors, emit, type Anchors, type Fragment } from "./Emit.ts";
import { AsterError } from "./Error.ts";
import { toParser } from "./Parse.ts";
import type {
  Analysis,
  AstOf,
  Config,
  Flags,
  GrammarData,
  Initialized,
  Parser,
  ParserOptions,
  PatternOptions,
  RuleDefinition,
} from "./Types.ts";

/**
 * The default `analysisBudget`, from measurements on the realistic grammar and
 * the fuzzer's random grammars (see AGENTS.md).
 */
const DEFAULT_BUDGET = 2_000_000;

/**
 * The flags a pattern is compiled with: `v`, with `g` for a global regex and
 * `y` for a sticky one, in the order `RegExp.prototype.flags` writes them, as
 * the `Flags` type spells them out. Patterns are written for `v` and mean the
 * same under `u`. `toRegExpArguments` is the one caller, so `toRegExp` cannot
 * drift from what a build-time macro inlines.
 */
function flagsOf({ global, sticky }: PatternOptions): string {
  return `${global ? "g" : ""}v${sticky ? "y" : ""}`;
}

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
    repetition: Repetition,
  ): Analysis => {
    const { definitions } = grammar;
    const frozen = Object.isFrozen(definitions);
    /**
     * The ends and the repetition take a fixed three characters before the
     * name, so no rule's key can be another's: a rule named `^x` is not `x`
     * anchored. A run pinned at the start matches at most once, so it shares
     * the key of one that is not repeated.
     */
    const repeated = ends.start ? "once" : repetition;
    const key = `${ends.start ? "^" : "-"}${ends.end ? "$" : "-"}${repeated[0]}${rule}`;
    const known = frozen ? cache.get(definitions)?.get(key) : undefined;
    if (known !== undefined) return known;
    const found = analyze(fragment.node, rule, ends, budget, repeated);
    if (frozen) {
      const entries = cache.get(definitions) ?? new Map<string, Analysis>();
      cache.set(definitions, entries.set(key, found));
    }
    return found;
  };

  const instance: Initialized = {
    toPattern(grammar: GrammarData, options = {}) {
      const ends = anchors(options.anchored);
      const repetition = repetitionOf(options);
      const rule = entryOf(grammar);
      const fragment = emit(grammar, rule);
      if (limit < SEVERITY.exponential) {
        const found = analysisOf(grammar, rule, fragment, ends, repetition);
        if (found.complexity !== "linear" && SEVERITY[found.complexity] > limit)
          throw new AsterError.VulnerablePatternError(rule, found);
      }
      return anchor(fragment, ends);
    },
    toRegExp(grammar: GrammarData, options) {
      return new RegExp(...instance.toRegExpArguments(grammar, options));
    },
    toRegExpArguments<$Options extends PatternOptions>(
      grammar: GrammarData,
      options?: $Options,
    ) {
      const pattern = instance.toPattern(grammar, options);
      /**
       * `toPattern` has already rejected anything but a boolean, so the flags
       * are the ones `Flags` computes from the options' type.
       */
      return Object.freeze([
        pattern,
        flagsOf(options ?? {}),
      ] as const) as readonly [string, Flags<$Options>];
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
      const repetition = repetitionOf(options);
      const rule = entryOf(grammar);
      return analysisOf(grammar, rule, emit(grammar, rule), ends, repetition);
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

/**
 * How many matches a regex with these options looks for, which is what its
 * safety check covers. A sticky regex is checked as a run of matches whether or
 * not it is global, since a tokenizer loops over `exec` on it. A value that is
 * not a boolean throws, so a misspelled `"true"` cannot leave the check
 * covering one match.
 */
function repetitionOf(options: PatternOptions): Repetition {
  const { global = false, sticky = false } = options;
  if (typeof global !== "boolean")
    throw new AsterError.InvalidOptionError("global", global);
  if (typeof sticky !== "boolean")
    throw new AsterError.InvalidOptionError("sticky", sticky);
  return sticky ? "sticky" : global ? "global" : "once";
}
