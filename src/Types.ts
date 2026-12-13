/**
 * Type-only: the expression vocabulary combinators build, the flat union of
 * rule definitions `.define()` accumulates, and the AST types inferred from
 * them. No runtime code lives here; a value export is a module-kind change.
 *
 * @module
 */

/**
 * An exact string. Its children are the matched text, which is always `value`,
 * so they are typed as `$Value`: `"-"` for `literal("-")`, and `string` for a
 * literal built from a value only known at runtime.
 */
export interface Literal<$Value extends string = string> {
  readonly kind: "literal";
  readonly value: $Value;
}

/**
 * One code point between `from` and `to`, inclusive. Its children are the
 * matched text.
 */
export interface Range {
  readonly kind: "range";
  readonly from: string;
  readonly to: string;
}

/**
 * One code point that none of the `excluded` expressions matches, as a negated
 * character class does. Each excluded expression must match exactly one code
 * point: a literal of one code point, a range, an `either` or a `union` of
 * those, a reference to a rule that is one, or another `except`. Its children
 * are the matched text, as a range's are.
 *
 * The excluded expressions are its subexpressions, so a walker reaches them,
 * but they never match input of their own: a consumer computing what an
 * `except` matches reads them as the set it leaves out.
 */
export interface Except {
  readonly kind: "except";
  readonly excluded: readonly Expr[];
}

/**
 * Each item in order. Its children are a tuple with one entry per item.
 */
export interface Sequence<$Items extends readonly Expr[] = readonly Expr[]> {
  readonly kind: "sequence";
  readonly items: $Items;
}

/**
 * Any alternative that leads to a match. Where several do, the earliest is
 * preferred, as in JS regex. Its children record which alternative matched,
 * since two alternatives with the same child type could not otherwise be told
 * apart. {@link Union} is the same alternation without that record.
 */
export interface Either<
  $Alternatives extends readonly Expr[] = readonly Expr[],
> {
  readonly kind: "either";
  readonly alternatives: $Alternatives;
}

/**
 * The same alternation as {@link Either}, matching the same strings with the
 * same preference, whose children are the matched alternative's children
 * directly: `A | B` rather than `{ alternative, value }`. For alternatives
 * whose children already say which one matched, such as the code points of a
 * character class or distinct literals.
 *
 * A kind of its own rather than a flag on `either`, so a consumer that only
 * reads the AST shape can tell from `kind` alone, and the two stay separate
 * branches of {@link Children}.
 */
export interface Union<
  $Alternatives extends readonly Expr[] = readonly Expr[],
> {
  readonly kind: "union";
  readonly alternatives: $Alternatives;
}

/**
 * The body or nothing, preferring the body.
 */
export interface Optional<$Body extends Expr = Expr> {
  readonly kind: "optional";
  readonly body: $Body;
}

/**
 * The body at least `min` and at most `max` times, greedily; no `max` means
 * unbounded. Every iteration is kept in the children, unlike a regex capture
 * inside a loop.
 *
 * One kind with bounds rather than a kind per quantifier, so `{m,n}` needs no
 * new kind and a consumer handles every quantifier in one branch. `optional`
 * stays its own kind, because its children (`A | undefined`) differ from a
 * repetition's (`A[]`). An absent `max` is omitted rather than `undefined`, so
 * the node survives a JSON round trip unchanged.
 */
export interface Repeat<$Body extends Expr = Expr> {
  readonly kind: "repeat";
  readonly body: $Body;
  readonly min: number;
  readonly max?: number;
}

/**
 * A reference to a named rule defined earlier in the same grammar: its name and
 * nothing else, at the type level as at runtime.
 *
 * Carrying the referenced body as a type argument would make every reference's
 * type contain the bodies of everything it reaches, so a grammar whose rules
 * each reference two earlier ones grows types shaped like the reference DAG
 * unfolded into a tree. At a hundred such rules that costs seconds of checking
 * for the `.define()` chain alone; by name, it costs milliseconds. Bodies are
 * looked up by name from the grammar's {@link RuleDefinition} union when an AST
 * type is asked for.
 */
export interface RuleRef<$Name extends string = string> {
  readonly kind: "reference";
  readonly name: $Name;
}

/**
 * Every expression a rule body can be built from. Closed, so a consumer can
 * switch on `kind` exhaustively.
 */
export type Expr =
  | Literal
  | Range
  | Except
  | Sequence
  | Either
  | Union
  | Optional
  | Repeat
  | RuleRef;

/**
 * One defined rule. At runtime a grammar stores these in definition order; at
 * the type level a grammar is the union of them.
 */
export interface RuleDefinition<
  $Name extends string = string,
  $Body extends Expr = Expr,
> {
  readonly name: $Name;
  readonly body: $Body;
}

/**
 * The rules a builder can see: a reference for each rule defined so far, keyed
 * by name.
 *
 * A grammar accumulates a flat **union** of definitions, never a chain of
 * object types. A union is flattened as it is built, so the hundredth rule's
 * vocabulary is one key-remapped mapped type over a hundred members, one level
 * deep. Accumulating `{ [K in keyof Previous | Name]: … }` instead looks flat
 * but is represented as a chain of deferred mapped types, one per link, and
 * reading the keys of the last one walks every link: about fifty rules is
 * enough to overrun the checker's instantiation depth limit (TS2589).
 */
export type Vocabulary<$Rules extends RuleDefinition = RuleDefinition> = {
  readonly [R in $Rules as R["name"]]: RuleRef<R["name"]>;
};

/**
 * What `.define()`, `.compose()`, and `.include()` accept as a name: a string
 * literal without a `.`, which is not already a rule or the prefix of included
 * rules. A rejected name intersects the argument with a message, which is what
 * the compiler then shows.
 *
 * `.` is reserved because `.include()` names a grammar's rules under a prefix,
 * `ip.decOctet`: no name written by hand can then be the name of an included
 * rule, and no two includes can share one.
 *
 * Whether a name is a prefix is an intersection of the names with ``
 * `${$Name}.${string}` ``, which the checker reduces without instantiating
 * anything per rule. Extracting each name's prefix with a distributive
 * conditional cost about a third more instantiations on the realistic grammar,
 * since every `.define()` redoes it over every earlier name.
 */
export type RuleName<
  $Name extends string,
  $Rules extends RuleDefinition,
> = string extends $Name
  ? "rule names must be string literals"
  : $Name extends `${string}.${string}`
    ? `rule names cannot contain ".", which separates an included grammar's prefix from its rules`
    : $Name extends $Rules["name"]
      ? `rule "${$Name}" is already defined`
      : [$Rules["name"] & `${$Name}.${string}`] extends [never]
        ? unknown
        : `"${$Name}" is already the prefix of included rules`;

/**
 * An included rule's definition, as the type level sees it: its new name, any
 * {@link Expr} as its body, and, carried beside them, what {@link Children} needs
 * to infer its AST: the definition as the included grammar wrote it, with
 * references by their names there, that grammar's rules, and the renaming.
 * Renaming the references in the body's type instead would walk every body at
 * every `.include()`; this defers the work to the AST types that ask for it.
 *
 * The body is typed as `Expr`, not as the included grammar's body, because its
 * references are renamed at runtime: a consumer reading the IR must not be told
 * a reference's old name. What is carried sits on the definition, not the body:
 * `Expr` is a union, and intersecting it would make every body a union of
 * intersections for {@link Children} to take apart node by node.
 *
 * The carried type is not there at runtime: the definition is plain data. The
 * key is a string, not a unique symbol, so a consumer's declarations can write
 * out an included grammar's inferred type, where a symbol this package does not
 * export at runtime could not be named. It is optional, so plain data of the
 * same shape is still assignable. A definition with no property in common with
 * an all-optional type is not assignable to it, which is how
 * {@link RuleChildren} tells an included definition from any other.
 */
type Scoped<
  $Definition extends RuleDefinition,
  $Rules extends RuleDefinition,
  $Prefix extends string,
  $Entry extends string,
> = RuleDefinition<
  Renamed<$Definition["name"], readonly [$Prefix, $Entry, readonly []]>,
  Expr
> & {
  readonly "@ghostry/aster:included"?: {
    readonly definition: $Definition;
    readonly rules: $Rules;
    readonly prefix: $Prefix;
    readonly entry: $Entry;
  };
};

/**
 * The renamings from rule names in an included grammar to names in the grammar
 * that includes it, innermost first, as nested triples: `[]`, or `[prefix,
 * entry, rest]`, where the included grammar's entry takes the prefix as its
 * whole name. Typed loosely: constrained to its own recursive shape, the
 * checker explores that shape while checking {@link Children}'s declaration, and
 * gives up with TS2589.
 */
type Path = readonly unknown[];

/**
 * A name as the grammar at the outer end of `$Path` knows it. Where an included
 * grammar's entry is only known as `string`, as for a grammar that arrived as
 * data, a name may be its entry or not, so it is either.
 */
type Renamed<
  $Name extends string,
  $Path extends Path,
> = $Path extends readonly [
  infer $Prefix extends string,
  infer $Entry extends string,
  infer $Rest extends readonly unknown[],
]
  ? Renamed<
      string extends $Entry
        ? $Prefix | `${$Prefix}.${$Name}`
        : $Name extends $Entry
          ? $Prefix
          : `${$Prefix}.${$Name}`,
      $Rest
    >
  : $Name;

/**
 * The definitions `.include($Prefix, grammar)` adds: each of the grammar's
 * definitions, {@link Scoped}. One conditional per rule of the included grammar,
 * and nothing per expression.
 */
type Included<
  $Prefix extends string,
  $Rules extends RuleDefinition,
  $Entry extends string,
> = IncludedEach<$Prefix, $Rules, $Entry, $Rules>;

type IncludedEach<
  $Prefix extends string,
  $Each extends RuleDefinition,
  $Entry extends string,
  $Rules extends RuleDefinition,
> = $Each extends RuleDefinition
  ? Scoped<$Each, $Rules, $Prefix, $Entry>
  : never;

/**
 * The chain `grammar()` starts. Each builder sees only the rules defined before
 * it, so the rule graph is a DAG and every grammar is regular.
 */
export interface GrammarBuilder<$Rules extends RuleDefinition = never> {
  /**
   * Add a rule. `build` receives references to every earlier rule and returns
   * the new rule's body.
   */
  define<$Name extends string, $Body extends Expr>(
    name: $Name & RuleName<$Name, $Rules>,
    build: (rules: Vocabulary<$Rules>) => $Body,
  ): GrammarBuilder<$Rules | RuleDefinition<$Name, $Body>>;

  /**
   * Add every rule of another grammar, named under `prefix`: its entry rule
   * becomes `prefix` itself, and each other rule `name` becomes `prefix.name`,
   * with the references inside the bodies renamed to match. Later rules refer
   * to them by those names, and so do nodes and failure messages.
   *
   * Every rule of the grammar is added, in its order, and checked as
   * `.define()` checks a body, so a grammar that arrived as data is validated
   * here. The prefix is a rule name: it cannot contain `.`, and cannot be a
   * rule or the prefix of included rules already.
   */
  include<
    $Prefix extends string,
    $Included extends RuleDefinition,
    $Entry extends string = never,
  >(
    prefix: $Prefix & RuleName<$Prefix, $Rules>,
    grammar: GrammarData<$Included, $Entry>,
  ): GrammarBuilder<$Rules | Included<$Prefix, $Included, $Entry>>;

  /**
   * Finish the grammar with no entry rule, for a grammar whose rules are each
   * used on their own. The functions `initialize` returns take one of its
   * rules, as `grammar.rules.name`.
   */
  compose(): Grammar<$Rules, never>;

  /**
   * Finish the grammar with an entry rule: `build` receives references to every
   * earlier rule and returns the entry rule's body, which is checked as
   * `.define()` checks a body. The functions `initialize` returns read the
   * entry rule when given the grammar itself.
   */
  compose<$Name extends string, $Body extends Expr>(
    name: $Name & RuleName<$Name, $Rules>,
    build: (rules: Vocabulary<$Rules>) => $Body,
  ): Grammar<$Rules | RuleDefinition<$Name, $Body>, $Name>;
}

/**
 * A grammar as plain data: its rules in definition order and, if it has one,
 * the name of its entry rule. This is what the functions `initialize` returns
 * read, and all that a JSON round trip of a {@link Grammar} keeps, so a grammar
 * that arrived as data is one of these.
 *
 * `definitions` is in definition order, which is also a topological order of
 * the reference graph, so any per-rule pass is one forward loop. Its element
 * type is the union of every definition, which is all the type level knows
 * about the rules. `entry` is omitted, not `undefined`, when there is none, so
 * the object survives a JSON round trip unchanged.
 */
export interface GrammarData<
  $Rules extends RuleDefinition = RuleDefinition,
  $Entry extends string = string,
> {
  readonly definitions: readonly $Rules[];
  readonly entry?: $Entry;
}

/**
 * A grammar from `.compose()`: {@link GrammarData}, frozen, with `rules`, the
 * same grammar entered at each of its rules.
 *
 * Every rule only references earlier rules, so the same definitions entered at
 * any rule are a complete grammar: `grammar.rules.year` is the grammar whose
 * entry is `year`, with the same `definitions` and the same `rules`. A grammar
 * composed with an entry rule is its own entry in `rules`. `$Entry` is `never`
 * for a grammar composed without one.
 *
 * `rules` is not enumerable, so `JSON.stringify` writes only the data. It holds
 * every rule's grammar, each of which holds `rules` again, so written out it
 * would be a cycle.
 */
export interface Grammar<
  $Rules extends RuleDefinition = RuleDefinition,
  $Entry extends string = string,
> extends GrammarData<$Rules, $Entry> {
  readonly entry: $Entry;
  readonly rules: {
    readonly [R in $Rules as R["name"]]: Grammar<$Rules, R["name"]>;
  };
}

/**
 * A place in the input as a person counts it: a 1-based line, ending at `\n`,
 * `\r\n`, or a lone `\r`, and a 1-based column counted in code points, so an
 * astral character is one column.
 */
export interface Position {
  readonly line: number;
  readonly column: number;
}

/**
 * A half-open range in the input, as UTF-16 offsets. `position()` gives both
 * ends as lines and columns, computed on demand, so the common case pays
 * nothing for them.
 */
export interface Span {
  readonly start: number;
  readonly end: number;

  /**
   * Where the span starts and ends. `end` is just past the last code point, as
   * the offset is, so a span that ends with a line break ends at column 1 of
   * the next line, and an empty span starts and ends at the same place.
   */
  position(): { readonly start: Position; readonly end: Position };
}

/**
 * A parsed occurrence of a named rule. Offsets are UTF-16 code unit offsets
 * into the original input, so `input.slice(start, end)` is O(1).
 */
export interface Node<$Name extends string, $Children> {
  readonly rule: $Name;
  readonly span: Span;
  readonly text: string;
  readonly children: $Children;
}

/**
 * Each rule's definition by name. One mapped type per grammar, so looking a
 * rule up is a property read rather than a distribution over every definition.
 */
type Definitions<$Rules extends RuleDefinition> = {
  readonly [R in $Rules as R["name"]]: R;
};

/**
 * The definition of the rule named `$Name`. The `infer` restates what
 * `.define()` already guaranteed, which the checker cannot see through the
 * mapped type.
 */
type DefinitionOf<
  $Rules extends RuleDefinition,
  $Name extends string,
> = Definitions<$Rules>[$Name
  & keyof Definitions<$Rules>] extends infer $Definition extends RuleDefinition
  ? $Definition
  : never;

/**
 * The children a rule's body contributes to its node. An included rule's are
 * inferred from the definition it carries, against its own grammar's rules,
 * with one more renaming on the path; an included grammar that included others
 * carries their definitions in turn. The check is wrapped in a tuple so it does
 * not distribute, and it is made once per rule, not per expression.
 */
type RuleChildren<
  $Definition extends RuleDefinition,
  $Rules extends RuleDefinition,
  $Path extends Path = readonly [],
> = [$Definition] extends [
  { readonly "@ghostry/aster:included"?: infer $Scope extends Scope },
]
  ? RuleChildren<
      $Scope["definition"],
      $Scope["rules"],
      readonly [$Scope["prefix"], $Scope["entry"], $Path]
    >
  : Children<$Definition["body"], $Rules, $Path>;

/**
 * The children an expression contributes to the nearest enclosing named rule,
 * with references resolved against `$Rules`. Anonymous combinators produce no
 * node of their own; a reference produces the referenced rule's node.
 *
 * An expression typed as the whole {@link Expr} union, as a body built in a
 * loop or a grammar that arrived as data is, has `unknown` children. Its shape
 * is not known statically, and inferring through `Sequence<readonly Expr[]>`
 * would never terminate.
 *
 * `$Path` renames the nodes of an included grammar's rules, which its
 * references name as that grammar does; see {@link RuleChildren}.
 */
export type Children<
  $Expr extends Expr,
  $Rules extends RuleDefinition,
  $Path extends Path = readonly [],
> = Expr extends $Expr
  ? unknown
  : $Expr extends RuleRef<infer $Name>
    ? Node<
        Renamed<$Name, $Path>,
        RuleChildren<DefinitionOf<$Rules, $Name>, $Rules, $Path>
      >
    : $Expr extends Literal<infer $Value>
      ? $Value
      : $Expr extends Range | Except
        ? string
        : $Expr extends Sequence<infer $Items>
          ? {
              readonly [I in keyof $Items]: Children<$Items[I], $Rules, $Path>;
            }
          : $Expr extends Optional<infer $Body>
            ? Children<$Body, $Rules, $Path> | undefined
            : $Expr extends Repeat<infer $Body>
              ? readonly Children<$Body, $Rules, $Path>[]
              : $Expr extends Either<infer $Alternatives>
                ? Alternative<$Alternatives, $Rules, $Path>
                : $Expr extends Union<infer $Alternatives>
                  ? {
                      [I in keyof $Alternatives]: Children<
                        $Alternatives[I],
                        $Rules,
                        $Path
                      >;
                    }[number]
                  : never;

/**
 * What a {@link Scoped} definition carries for {@link RuleChildren}.
 */
interface Scope {
  readonly definition: RuleDefinition;
  readonly rules: RuleDefinition;
  readonly prefix: string;
  readonly entry: string;
}

/**
 * `{ alternative: i, value }` for each alternative `i`, as one union.
 */
type Alternative<
  $Alternatives extends readonly Expr[],
  $Rules extends RuleDefinition,
  $Path extends Path,
> = {
  [I in keyof $Alternatives]: {
    readonly alternative: I extends `${infer $Index extends number}`
      ? $Index
      : never;
    readonly value: Children<$Alternatives[I], $Rules, $Path>;
  };
}[number];

/**
 * The names of a grammar's rules.
 */
export type RuleNames<$Grammar extends GrammarData> =
  $Grammar extends GrammarData<infer $Rules> ? $Rules["name"] : never;

/**
 * The name of a grammar's entry rule, `never` if it has none.
 */
type EntryOf<$Grammar extends GrammarData> =
  $Grammar extends GrammarData<RuleDefinition, infer $Entry> ? $Entry : never;

/**
 * What the functions `initialize` returns accept as a grammar: one with an
 * entry rule. A grammar composed without one intersects the argument with a
 * message, which is what the compiler then shows.
 */
export type HasEntry<$Grammar extends GrammarData> = [
  EntryOf<$Grammar>,
] extends [never]
  ? "this grammar has no entry rule: pass one of its rules, as grammar.rules.name"
  : unknown;

/**
 * The AST node a rule produces, inferred only when asked.
 *
 * {@link Children} and {@link AstOf} spell out `Node<…>` rather than naming
 * this alias. The checker prints a type through the alias it was reached by,
 * and this alias's first argument is the grammar's entire definition union, so
 * hovers and emitted declarations would show that union instead of the tree.
 */
export type Ast<$Rules extends RuleDefinition, $Name extends string> = Node<
  $Name,
  RuleChildren<DefinitionOf<$Rules, $Name>, $Rules>
>;

/**
 * The AST node a grammar's entry rule produces. For another rule, ask for the
 * grammar entered there: `AstOf<typeof grammar.rules.year>`.
 */
export type AstOf<$Grammar extends GrammarData> =
  $Grammar extends GrammarData<infer $Rules, infer $Entry>
    ? Node<$Entry, RuleChildren<DefinitionOf<$Rules, $Entry>, $Rules>>
    : never;

/**
 * A successful parse: the root rule's node. Its span is the match, which is the
 * whole input unless the parser was built to pin only one end, or neither.
 */
export interface ParseSuccess<$Node> {
  readonly ok: true;
  readonly node: $Node;
}

/**
 * Something a parse could have continued with at the point it failed.
 *
 * - `rule`: a named rule that would have started there. Where several rules start
 *   at that offset, one inside another, the outermost is reported: a date's
 *   `month`, not the `digit` that begins it.
 * - `characters`: one code point from these inclusive ranges, where no named rule
 *   starts at that offset, such as the `-` between a year and a month. Ranges
 *   are sorted and merged across everything anonymous that was expected, so
 *   there is at most one such entry.
 * - `end`: the end of the input. A complete match was found, but the input
 *   continues.
 */
export type Expectation =
  | { readonly kind: "rule"; readonly rule: string }
  | {
      readonly kind: "characters";
      readonly ranges: readonly (readonly [string, string])[];
    }
  | { readonly kind: "end" };

/**
 * A failed parse, reported at the nearest miss. A parser pinned at the start
 * makes one attempt, from the start of the input, and fails at the furthest
 * offset any derivation reached. One that is not makes an attempt at every
 * offset, and reports the attempt that consumed the most input before it
 * failed, the earliest if several tie.
 *
 * `span` starts there and covers the code point found, so it is empty when the
 * input ran out. `expected` lists what could have come next, in the order the
 * grammar prefers them, without duplicates. `message` says the same for a
 * person, with a 1-based line and a column counted in code points.
 */
export interface ParseFailure {
  readonly ok: false;
  readonly span: Span;
  readonly expected: readonly Expectation[];
  readonly message: string;
}

/**
 * What a {@link Parser} returns. A failure is a value, not an exception: an
 * input that does not match is an expected outcome, not an error.
 */
export type ParseResult<$Node> = ParseSuccess<$Node> | ParseFailure;

/**
 * A compiled parser for one rule. It accepts exactly the strings the rule's
 * regex accepts when pinned to the same ends, and picks the match and the
 * derivation that regex would.
 */
export type Parser<$Node> = (input: string) => ParseResult<$Node>;

/**
 * The flags `toRegExpArguments` returns for `$Options`: `"v"`, with `g` when
 * `global` may be `true` and `y` when `sticky` may be, so options known only as
 * `boolean` give every combination they allow.
 */
export type Flags<$Options extends PatternOptions> =
  `${Flag<$Options["global"], "g">}v${Flag<$Options["sticky"], "y">}`;

/** `$Flag` where `$Value` is `true`, distributed over a union of values. */
type Flag<$Value, $Flag extends string> = $Value extends true ? $Flag : "";

/**
 * Options for `toPattern`, `toRegExp`, `toRegExpArguments`, and `analyze`.
 */
export interface PatternOptions {
  /**
   * Which ends of the input the pattern is pinned to. `true`, the default, pins
   * both, `^(?:…)$`, so the whole input must match: that is what a parser
   * accepts by default, and what a JSON Schema `pattern` needs to mean "is a
   * valid X" rather than "contains a valid X". `"start"` pins only the start,
   * `^(?:…)`, to test whether the input begins with a match, and `"end"` only
   * the end, `(?:…)$`, to test whether it ends with one. `false` pins neither,
   * to search for a match anywhere in a longer string.
   *
   * A pattern not pinned at the start is retried at every offset, so it can be
   * slower than the anchored one: `[a-z]+` is linear anchored and quadratic as
   * `"end"`, on a long run of letters followed by anything else.
   */
  readonly anchored?: boolean | "start" | "end";

  /**
   * Whether the regex finds every match, with the `g` flag, as `replace`,
   * `replaceAll`, `matchAll`, and `split` need. `toRegExp` adds the flag, and
   * the safety check covers the whole run, not one match: after each match the
   * engine searches again from where it ended, so a search that is fast once
   * can be slow repeated. `a(?:[^]*b)?` finds its first match at once, but on a
   * long run of `a`s every match scans to the end, which is quadratic.
   *
   * Only a pattern not pinned at the start can match more than once, so with
   * `anchored` `true` or `"start"` the check is the same as without the flag.
   */
  readonly global?: boolean;

  /**
   * Whether the regex matches only where `lastIndex` points, with the `y` flag,
   * as a tokenizer that calls `exec` in a loop does. `toRegExp` adds the flag,
   * and the safety check covers that loop: each match starts where the last one
   * ended, so it is checked as a run of matches, as `global` is.
   */
  readonly sticky?: boolean;
}

/**
 * Options for `toParser`.
 */
export interface ParserOptions {
  /**
   * Which ends of the input the parser is pinned to, as for `toPattern`: it
   * accepts exactly what the regex pinned the same way accepts. `true`, the
   * default, parses the whole input. `"start"` parses the match at the start of
   * the input and `"end"` the match at its end, and `false` finds the first
   * match anywhere. Where the start is not pinned, the earliest match wins;
   * where the end is not, the parse stops at the first match the grammar
   * prefers, which need not be the longest: `either(literal("a"),
   * literal("ab"))` matches `a` at the start of `abc`. The root node's span is
   * the match.
   *
   * The parser is linear in the input for every grammar and every anchoring,
   * including the ones whose pattern is slow.
   */
  readonly anchored?: boolean | "start" | "end";
}

/**
 * An input that drives a pattern's worst case: `prefix`, then `pump` repeated,
 * then `suffix`. The suffix makes every path through the pumped part fail, so a
 * backtracking engine tries them all before giving up or finding a match.
 */
export interface Attack {
  readonly prefix: string;
  readonly pump: string;
  readonly suffix: string;
}

/**
 * How long a backtracking regex engine can take on a rule's pattern, as a
 * function of input length, from the static analysis `analyze` runs.
 *
 * - `linear`: no input makes the engine try more than a bounded number of paths
 *   per character.
 * - `polynomial`: some input makes it take time proportional to `nᵈᵉᵍʳᵉᵉ`.
 * - `exponential`: some input makes each repetition of `attack.pump` double the
 *   work.
 *
 * `rule` is the innermost named rule containing the ambiguity, which is where
 * to rewrite. `exact` says whether the finding accounts for the engine stopping
 * at the first match it finds: a search stops there, so an ambiguity costs time
 * only where every path through it fails. An exact finding is what a
 * backtracking engine does. One that is not, because the pattern was too large
 * to analyze exactly within `analysisBudget`, assumes every path fails: it
 * never misses a slow pattern, but it can report one a real engine always
 * matches quickly. A linear verdict is always exact.
 */
export type Analysis =
  | { readonly complexity: "linear" }
  | {
      readonly complexity: "polynomial";
      readonly degree: number;
      readonly rule: string;
      readonly attack: Attack;
      readonly exact: boolean;
    }
  | {
      readonly complexity: "exponential";
      readonly rule: string;
      readonly attack: Attack;
      readonly exact: boolean;
    };

/**
 * A finding: an {@link Analysis} that is not linear.
 */
export type Vulnerability = Exclude<
  Analysis,
  { readonly complexity: "linear" }
>;

/**
 * What `initialize` accepts. Every field is optional.
 */
export interface Config {
  /**
   * The slowest a pattern from `toPattern`, `toRegExp`, or `toRegExpArguments`
   * may be in a backtracking regex engine, on the scale `analyze` reports. A
   * slower one throws `VulnerablePatternError` instead. Defaults to `"linear"`,
   * which rejects any superlinear pattern. `"polynomial"` rejects only
   * exponential ones, and `"exponential"`, the worst there is, turns the check
   * off. `analyze` reports either way, and the parser is linear for every
   * grammar.
   */
  readonly allowedComplexity?: "linear" | "polynomial" | "exponential";

  /**
   * How many steps the analysis may take to account for the engine stopping at
   * its first match, after a pass that assumes every path fails finds a pattern
   * superlinear. The exact pass can need exponentially many steps in the size
   * of the pattern, as for `(?:a[ab]{20}a|a|b)*`, where what succeeds depends
   * on which of the next 20 characters are `a`. Past the budget that pass's
   * finding stands, with `exact: false`, which may over-report but never misses
   * a slow pattern. Defaults to 2,000,000, which takes half a second to a
   * second to run out. `0` skips the exact pass, and `Infinity` never falls
   * back.
   */
  readonly analysisBudget?: number;
}

/**
 * The functions that consume a grammar, built by `initialize` from a
 * {@link Config}. Each reads the grammar's entry rule: pass the grammar itself
 * for that, or `grammar.rules.name` for any other rule. A grammar that arrived
 * as data is checked as `.define()` checks a body, and throws
 * `NoEntryRuleError` if it has no entry rule or `UnknownRuleError` if its entry
 * names no rule.
 */
export interface Initialized {
  /**
   * The pattern source for the entry rule: pinned to both ends of the input
   * unless `anchored` says otherwise, written for the `v` flag and valid with
   * the same meaning under `u`, so it can serve as a JSON Schema `pattern`, and
   * free of capturing groups. Throws `VulnerablePatternError` if the pattern is
   * slower than `allowedComplexity`, and `InvalidOptionError` for an `anchored`
   * it does not accept.
   */
  toPattern<$Grammar extends GrammarData>(
    grammar: $Grammar & HasEntry<$Grammar>,
    options?: PatternOptions,
  ): string;

  /**
   * `toPattern`, compiled with the `v` flag, plus `g` for `global` and `y` for
   * `sticky`.
   */
  toRegExp<$Grammar extends GrammarData>(
    grammar: $Grammar & HasEntry<$Grammar>,
    options?: PatternOptions,
  ): RegExp;

  /**
   * What `toRegExp` passes to the `RegExp` constructor: the `toPattern` source
   * and its flags, so `new RegExp(...toRegExpArguments(grammar))` is
   * `toRegExp(grammar)`. It is plain data that survives a JSON round trip,
   * which is what a build-time macro can inline: computed at build time, it
   * leaves the bundle a `RegExp` constructed from two strings, with the safety
   * check already passed and no aster code. A macro cannot return the `RegExp`
   * itself, since Bun inlines one as its string. The flags are `v`, with `g`
   * for `global` and `y` for `sticky`, in the order `RegExp` writes them.
   * Throws as `toPattern` does.
   */
  toRegExpArguments<
    $Grammar extends GrammarData,
    const $Options extends PatternOptions = {},
  >(
    grammar: $Grammar & HasEntry<$Grammar>,
    options?: $Options,
  ): readonly [pattern: string, flags: Flags<$Options>];

  /**
   * A parser for the entry rule. It accepts exactly the strings `toRegExp`
   * accepts with the same `anchored`, returns the match and the derivation JS
   * regex backtracking would pick, and runs in time linear in the input for
   * every grammar, including ones whose pattern `toRegExp` refuses. Throws
   * `InvalidOptionError` for an `anchored` it does not accept.
   */
  toParser<$Grammar extends GrammarData>(
    grammar: $Grammar & HasEntry<$Grammar>,
    options?: ParserOptions,
  ): Parser<AstOf<$Grammar>>;

  /**
   * How long a backtracking engine can take on the entry rule's pattern, with
   * an attack string when it is superlinear. Never throws for a slow pattern.
   */
  analyze<$Grammar extends GrammarData>(
    grammar: $Grammar & HasEntry<$Grammar>,
    options?: PatternOptions,
  ): Analysis;
}
