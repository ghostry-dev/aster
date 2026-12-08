/**
 * The `@ghostry/aster` package export. One grammar definition is meant to
 * produce two outputs that accept exactly the same strings: a `RegExp` for
 * validation and a parser that returns a typed AST with source spans.
 *
 * Grammars are regular by construction. Each `.define()` builder sees only the
 * rules defined before it, so the rule graph is a DAG and always has a regex
 * target.
 *
 * @module
 */

/**
 * Start a grammar: `grammar().define(name, (rules) => body)…compose(name,
 * (rules) => body)`. Each builder receives references to the earlier rules
 * only. Builders are immutable, so chains can branch from a shared prefix.
 * `.compose(name, build)` defines the grammar's entry rule, which the functions
 * `initialize` returns read; `.compose()` finishes a grammar without one. Every
 * rule is also reachable as a grammar entered there, `grammar.rules.name`.
 *
 * `.include(prefix, grammar)` adds another grammar's rules, such as a format
 * from `@ghostry/aster/formats`, named under a prefix: its entry rule takes the
 * prefix as its name, and each other rule `name` becomes `prefix.name`. `.` is
 * reserved for those names, so no rule written by hand, and no other include,
 * can collide with them.
 */
export { grammar } from "./Grammar.ts";

/**
 * The combinators a rule body is built from. Each returns frozen plain data.
 * `literal`, `range`, and `except` (a negated class) contribute the matched
 * text; `sequence` a tuple; `optional` a value or `undefined`;
 * `zeroOrMore`/`oneOrMore`/`repeat` an array holding every iteration; `either`
 * the index of the alternative that matched beside its value; `union` the same
 * alternation's value alone.
 *
 * Predefined ASCII classes, such as `digit` and `hexDigit`, are on the
 * `@ghostry/aster/ascii` subpath, and grammars for common formats, such as
 * `ipv4`, `uuid`, and `dateTime`, on `@ghostry/aster/formats`.
 */
export {
  either,
  except,
  literal,
  oneOrMore,
  optional,
  range,
  repeat,
  sequence,
  union,
  zeroOrMore,
} from "./Combinators.ts";

/**
 * Build the functions that consume a grammar: `toPattern`, `toRegExp`,
 * `toRegExpArguments`, `toParser`, and `analyze`. `initialize()` with no config
 * is safe by default: `toPattern`, `toRegExp`, and `toRegExpArguments` throw
 * `VulnerablePatternError` rather than return a pattern a backtracking engine
 * can take superlinear time on. `allowedComplexity` raises that limit to
 * polynomial patterns, or to exponential ones, which turns it off; `analyze`
 * reports either way, with an attack string, and the parser is linear for every
 * grammar. The analysis is exact, accounting for the engine stopping at its
 * first match, within `analysisBudget` steps.
 *
 * `global` and `sticky` add the `g` and `y` flags, and the analysis then covers
 * every match a `replace`, `matchAll`, `split`, or sticky `exec` loop finds,
 * not just the first.
 *
 * Patterns are pinned to both ends of the input unless `anchored` is `"start"`,
 * `"end"`, or `false`, written for the `v` flag and valid with the same meaning
 * under `u` (so they serve as a JSON Schema `pattern`), and capture-free. A
 * parser takes the same `anchored` and accepts exactly the strings the regex
 * pinned the same way accepts. It returns the match and the derivation JS regex
 * backtracking would pick as a typed {@link Node} tree with spans, and returns a
 * {@link ParseFailure} for an input that does not match: where the nearest miss
 * stopped, what was expected there, and a message with its line and column.
 *
 * `toRegExpArguments` returns the pattern and its flags as plain data, to
 * spread into `new RegExp(...)`. A build-time macro can return it, so the
 * safety check runs during the build and the bundle needs no aster code.
 */
export { initialize } from "./Initialize.ts";

/**
 * `AsterError` is the base, and `instanceof AsterError` catches everything the
 * library throws. Each subclass's `name` is `"@ghostry/aster:<Class>"`.
 * `.define()` and `.compose(name, build)` throw `DuplicateRuleError`,
 * `InvalidRuleNameError`, `UnknownReferenceError`, `InvalidRangeError`,
 * `InvalidRepetitionError`, `InvalidExclusionError`, `NoAlternativesError`,
 * `NullableQuantifierError`, and `InvalidExpressionError`, each naming the
 * rule. `.include()` throws the same, naming the rule as it is renamed, and
 * `UnknownRuleError` for a grammar whose entry names no rule. `initialize`
 * throws `InvalidConfigError` for an option it does not accept.
 * `toPattern`/`toRegExp`/`toRegExpArguments` throw `VulnerablePatternError` for
 * a pattern slower than `allowedComplexity`, and they, `toParser`, and
 * `analyze` throw `InvalidOptionError` for an `anchored` they do not accept.
 * Each of those five throws `NoEntryRuleError` for a grammar with no entry rule
 * and `UnknownRuleError` for an entry that names no rule, plus any of the
 * `.define()` errors, for a grammar that arrived as data.
 */
export { AsterError } from "./Error.ts";

/**
 * The expression types are what the combinators return, exported so inferred
 * grammar types can be named in a consumer's declarations. They are not yet a
 * stable introspection contract; `./unstable-ir` is the closest there is.
 *
 * A grammar's type is the flat union of its `RuleDefinition`s; a `RuleRef` is a
 * rule's name alone. `Vocabulary` is the by-name object a builder sees, derived
 * from that union, and `RuleName` what `.define()` accepts as a name.
 * `GrammarData` is a grammar as plain data, its definitions and entry rule, and
 * `Grammar` one from `.compose()`, which adds `rules`; `HasEntry` is what the
 * functions `initialize` returns accept. `Ast` infers the {@link Node} a rule
 * produces and `AstOf` the one a grammar's entry rule produces, and `Children`
 * what an expression contributes to its enclosing rule's node, resolving
 * references by name. Inference runs only when one of them is used, never at
 * each `.define()` link. `Parser` is what `toParser` returns, and `ParseResult`
 * what a parser returns: a `ParseSuccess` holding the root node or a
 * `ParseFailure`, whose `expected` entries are `Expectation`s. A `Span`'s
 * `position()` gives both ends as `Position`s.
 */
export type {
  Analysis,
  Ast,
  AstOf,
  Attack,
  Children,
  Config,
  Either,
  Except,
  Expectation,
  Expr,
  Grammar,
  GrammarBuilder,
  GrammarData,
  HasEntry,
  Initialized,
  Literal,
  Node,
  Optional,
  ParseFailure,
  Parser,
  ParseResult,
  ParseSuccess,
  ParserOptions,
  PatternOptions,
  Position,
  Range,
  Repeat,
  RuleDefinition,
  RuleName,
  RuleNames,
  RuleRef,
  Sequence,
  Span,
  Union,
  Vocabulary,
  Vulnerability,
} from "./Types.ts";
