import {
  either,
  except,
  grammar,
  initialize,
  literal,
  oneOrMore,
  optional,
  range,
  repeat,
  sequence,
  union,
  zeroOrMore,
  type AstOf,
  type Grammar as AnyGrammar,
  type GrammarData,
  type Node,
  type ParseResult,
  type RuleNames,
  type RuleRef,
} from "@ghostry/aster";

const { toParser } = initialize();

/**
 * Compile-time assertions. `Equal` compares through deferred generic
 * signatures, which distinguishes `any`, `readonly` and optional modifiers that
 * a mutual `extends` check would let through.
 */
type Equal<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2
    ? true
    : false;
type Expect<_ extends true> = true;

const date = grammar()
  .define("digit", () => range("0", "9"))
  .define("dash", () => literal("-"))
  .define("year", ({ digit }) => sequence([digit, digit, digit, digit]))
  .define("month", ({ digit }) => sequence([digit, digit]))
  .define("sign", () => either(literal("+"), literal("-")))
  .define("offset", ({ sign, month }) => optional(sequence([sign, month])))
  .define("digits", ({ digit }) => oneOrMore(digit))
  .define("padding", () => zeroOrMore(literal(" ")))
  .define("date", ({ year, dash, month, offset }) =>
    sequence([year, dash, month, offset]),
  )
  .define("time", ({ month }) => sequence([month, literal(":"), month]))
  .compose();

const runtime: string = "w";

const dynamic = grammar()
  .define("word", () => literal(runtime))
  .compose();

const entered = grammar()
  .define("digit", () => range("0", "9"))
  .compose("pair", ({ digit }) => sequence([digit, digit]));
const parsePair = toParser(entered);

const counted = grammar()
  .define("digit", () => range("0", "9"))
  .define("exact", ({ digit }) => repeat(digit, 4))
  .define("bounded", ({ digit }) => repeat(digit, { min: 4, max: 4 }))
  .compose();

type Grammar = typeof date;
type DigitNode = Node<"digit", string>;
const parseDate = toParser(date.rules.date);

export type Assertions = [
  Expect<
    Equal<
      RuleNames<Grammar>,
      | "digit"
      | "dash"
      | "year"
      | "month"
      | "sign"
      | "offset"
      | "digits"
      | "padding"
      | "date"
      | "time"
    >
  >,
  /** a range → the matched text; a literal → its value. */
  Expect<Equal<AstOf<Grammar["rules"]["digit"]>, DigitNode>>,
  Expect<Equal<AstOf<Grammar["rules"]["dash"]>, Node<"dash", "-">>>,
  /** a literal whose value is only known at runtime → any string. */
  Expect<Equal<AstOf<typeof dynamic.rules.word>, Node<"word", string>>>,
  /** sequence → a tuple; a reference → that rule's node. */
  Expect<
    Equal<
      AstOf<Grammar["rules"]["year"]>,
      Node<"year", readonly [DigitNode, DigitNode, DigitNode, DigitNode]>
    >
  >,
  /** either → the alternative's index beside its value. */
  Expect<
    Equal<
      AstOf<Grammar["rules"]["sign"]>,
      Node<
        "sign",
        | { readonly alternative: 0; readonly value: "+" }
        | { readonly alternative: 1; readonly value: "-" }
      >
    >
  >,
  /** an either of literals → their union, narrowed by the index. */
  Expect<
    Equal<AstOf<Grammar["rules"]["sign"]>["children"]["value"], "+" | "-">
  >,
  Expect<
    Equal<
      Extract<
        AstOf<Grammar["rules"]["sign"]>["children"],
        { alternative: 1 }
      >["value"],
      "-"
    >
  >,
  /** optional → the value or undefined. */
  Expect<
    Equal<
      AstOf<Grammar["rules"]["offset"]>["children"],
      | readonly [
          AstOf<Grammar["rules"]["sign"]>,
          AstOf<Grammar["rules"]["month"]>,
        ]
      | undefined
    >
  >,
  /** repetition → every iteration. */
  Expect<
    Equal<AstOf<Grammar["rules"]["digits"]>["children"], readonly DigitNode[]>
  >,
  Expect<Equal<AstOf<Grammar["rules"]["padding"]>["children"], readonly " "[]>>,
  /** an exact count → the same iterations as equal bounds. */
  Expect<
    Equal<
      AstOf<typeof counted.rules.exact>["children"],
      AstOf<typeof counted.rules.bounded>["children"]
    >
  >,
  Expect<
    Equal<AstOf<typeof counted.rules.exact>["children"], readonly DigitNode[]>
  >,
  /** references compose through several levels. */
  Expect<
    Equal<
      AstOf<Grammar["rules"]["date"]>["children"],
      readonly [
        AstOf<Grammar["rules"]["year"]>,
        Node<"dash", "-">,
        AstOf<Grammar["rules"]["month"]>,
        AstOf<Grammar["rules"]["offset"]>,
      ]
    >
  >,
  /** a literal inline in a sequence → its value. */
  Expect<
    Equal<
      AstOf<Grammar["rules"]["time"]>["children"],
      readonly [
        AstOf<Grammar["rules"]["month"]>,
        ":",
        AstOf<Grammar["rules"]["month"]>,
      ]
    >
  >,
  /** a parser returns the rule's node. */
  Expect<
    Equal<
      ReturnType<typeof parseDate>,
      ParseResult<AstOf<Grammar["rules"]["date"]>>
    >
  >,
  /** a grammar whose shape is not known statically has unknown children. */
  Expect<Equal<AstOf<AnyGrammar["rules"][string]>, Node<string, unknown>>>,
  Expect<Equal<AstOf<GrammarData>, Node<string, unknown>>>,
  /** compose(name, build) → the grammar's entry, read by AstOf and toParser. */
  Expect<Equal<(typeof entered)["entry"], "pair">>,
  Expect<Equal<RuleNames<typeof entered>, "digit" | "pair">>,
  Expect<
    Equal<AstOf<typeof entered>, Node<"pair", readonly [DigitNode, DigitNode]>>
  >,
  Expect<
    Equal<ReturnType<typeof parsePair>, ParseResult<AstOf<typeof entered>>>
  >,
  /** each rule is the grammar entered there. */
  Expect<Equal<(typeof entered.rules.digit)["entry"], "digit">>,
  Expect<Equal<AstOf<typeof entered.rules.digit>, DigitNode>>,
  Expect<Equal<typeof entered.rules.pair, typeof entered>>,
  /** compose() → no entry rule. */
  Expect<Equal<(typeof date)["entry"], never>>,
];

const unions = grammar()
  .define("digit", () => range("0", "9"))
  .define("pair", () => sequence([literal("a"), literal("b")]))
  .define("sign", () => union(literal("+"), literal("-")))
  .define("hex", () => union(range("0", "9"), range("a", "f")))
  .define("mixed", ({ digit, pair }) =>
    union(digit, pair, sequence([literal("x"), literal("y")])),
  )
  .define("nested", () =>
    union(
      either(literal("a"), literal("b")),
      union(literal("c"), literal("d")),
    ),
  )
  .define("tagged", () =>
    either(union(literal("a"), literal("b")), literal("c")),
  )
  .define("hexes", () => oneOrMore(union(range("0", "9"), range("a", "f"))))
  .compose();

type Unions = typeof unions;

export type UnionAssertions = [
  /** a union of literals → their values, with no index. */
  Expect<Equal<AstOf<Unions["rules"]["sign"]>["children"], "+" | "-">>,
  /** a union of ranges → the matched text. */
  Expect<Equal<AstOf<Unions["rules"]["hex"]>["children"], string>>,
  /** references and sequences keep their own shapes, untagged. */
  Expect<
    Equal<
      AstOf<Unions["rules"]["mixed"]>["children"],
      | Node<"digit", string>
      | Node<"pair", readonly ["a", "b"]>
      | readonly ["x", "y"]
    >
  >,
  /** an either inside a union stays tagged, and a union inside a union is flat. */
  Expect<
    Equal<
      AstOf<Unions["rules"]["nested"]>["children"],
      | { readonly alternative: 0; readonly value: "a" }
      | { readonly alternative: 1; readonly value: "b" }
      | "c"
      | "d"
    >
  >,
  /** a union inside an either is that alternative's value. */
  Expect<
    Equal<
      AstOf<Unions["rules"]["tagged"]>["children"],
      | { readonly alternative: 0; readonly value: "a" | "b" }
      | { readonly alternative: 1; readonly value: "c" }
    >
  >,
  /** each iteration of a repeated union is its value. */
  Expect<Equal<AstOf<Unions["rules"]["hexes"]>["children"], readonly string[]>>,
];

const excepts = grammar()
  .define("quote", () => literal('"'))
  .define("char", ({ quote }) => except(quote, literal("\\")))
  .define("chars", ({ char }) => oneOrMore(char))
  .define("inline", () => sequence([literal("<"), except(literal(">"))]))
  .define("untagged", () => union(except(literal("a")), literal("a")))
  .define("tagged", () => either(except(literal("a")), literal("a")))
  .compose();

type Excepts = typeof excepts;

export type ExceptAssertions = [
  /** an except → the matched text, whatever it excludes. */
  Expect<Equal<AstOf<Excepts["rules"]["char"]>["children"], string>>,
  Expect<
    Equal<
      AstOf<Excepts["rules"]["chars"]>["children"],
      readonly Node<"char", string>[]
    >
  >,
  Expect<
    Equal<AstOf<Excepts["rules"]["inline"]>["children"], readonly ["<", string]>
  >,
  /** in a union, its text absorbs a literal beside it. */
  Expect<Equal<AstOf<Excepts["rules"]["untagged"]>["children"], string>>,
  Expect<
    Equal<
      AstOf<Excepts["rules"]["tagged"]>["children"],
      | { readonly alternative: 0; readonly value: string }
      | { readonly alternative: 1; readonly value: "a" }
    >
  >,
];

/**
 * Each case here must fail to compile. They sit in a function that never runs,
 * because `bun test` executes this file too and the duplicate would throw.
 */
export function rejected(wide: string): void {
  /** A builder sees only the rules before it, so the graph stays a DAG. */
  grammar()
    .define("early", (rules) => {
      // @ts-expect-error `late` is defined after `early`
      void rules.late;
      return literal("e");
    })
    .define("late", () => literal("l"));

  grammar()
    .define("digit", () => range("0", "9"))
    // @ts-expect-error `digit` is already defined
    .define("digit", () => range("0", "9"));

  // @ts-expect-error a rule name must be a string literal
  grammar().define(wide, () => literal("w"));

  grammar()
    .define("digit", () => range("0", "9"))
    // @ts-expect-error the entry rule's name is already defined
    .compose("digit", () => range("0", "9"));

  // @ts-expect-error an entry rule needs a body
  grammar().compose("entry");

  // @ts-expect-error `nope` is not a rule of this grammar
  void entered.rules.nope;

  const { toPattern, toRegExp, analyze } = initialize();
  // @ts-expect-error a grammar composed without an entry rule has nothing to read
  toParser(date);
  // @ts-expect-error a grammar composed without an entry rule has nothing to read
  toPattern(date);
  // @ts-expect-error a grammar composed without an entry rule has nothing to read
  toRegExp(date);
  // @ts-expect-error a grammar composed without an entry rule has nothing to read
  analyze(date);
  toParser(date.rules.date);

  // @ts-expect-error a union needs at least one alternative
  void union();

  // @ts-expect-error an except needs at least one expression to exclude
  void except();

  // @ts-expect-error a count is a number, not a string
  void repeat(literal("a"), "4");
}

/**
 * The vocabulary after many links is still one flat object type, not an
 * intersection chain, and each reference is its name alone.
 */
const chain = grammar()
  .define("r0", () => literal("0"))
  .define("r1", ({ r0 }) => sequence([r0, r0]))
  .define("r2", ({ r1 }) => sequence([r1, r1]))
  .define("r3", ({ r2 }) => sequence([r2, r2]))
  .define("r4", ({ r3 }) => sequence([r3, r3]));

type ChainVocabulary = Parameters<Parameters<typeof chain.define>[1]>[0];

/**
 * `Equal` tells `{ a } & { b }` apart from `{ a; b }`, so matching the flat
 * literal below is what shows no intersection built up.
 */
export type FlatAssertions = [
  Expect<
    Equal<
      ChainVocabulary,
      {
        readonly r0: RuleRef<"r0">;
        readonly r1: RuleRef<"r1">;
        readonly r2: RuleRef<"r2">;
        readonly r3: RuleRef<"r3">;
        readonly r4: RuleRef<"r4">;
      }
    >
  >,
];
