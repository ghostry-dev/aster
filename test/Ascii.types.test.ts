import {
  grammar,
  literal,
  repeat,
  sequence,
  zeroOrMore,
  type AstOf,
  type Node,
} from "@ghostry/aster";
import * as ascii from "@ghostry/aster/ascii";

/**
 * Compile-time assertions — see `Grammar.types.test.ts` for why
 * `Equal`/`Expect` are shaped this way.
 */
type Equal<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2
    ? true
    : false;
type Expect<_ extends true> = true;

const lexicon = grammar()
  .define("identifier", () => sequence([ascii.letter, zeroOrMore(ascii.word)]))
  .define("hex", () => ascii.hexDigit)
  .define("byte", ({ hex }) => repeat(hex, { min: 2, max: 2 }))
  .define("gap", () => zeroOrMore(ascii.whitespace))
  .define("line", () => sequence([literal("x"), ascii.newline]))
  .define("indent", () => ascii.blank)
  .compose();

type Lexicon = typeof lexicon;

/** Every class contributes its characters, never an `{ alternative }` record. */
export type AsciiAssertions = [
  Expect<
    Equal<
      AstOf<Lexicon, "identifier">["children"],
      readonly [string, readonly string[]]
    >
  >,
  Expect<Equal<AstOf<Lexicon, "hex">, Node<"hex", string>>>,
  Expect<
    Equal<AstOf<Lexicon, "byte">["children"], readonly Node<"hex", string>[]>
  >,
  Expect<
    Equal<
      AstOf<Lexicon, "gap">["children"],
      readonly ("\t" | "\n" | "\v" | "\f" | "\r" | " ")[]
    >
  >,
  Expect<
    Equal<
      AstOf<Lexicon, "line">["children"],
      readonly ["x", "\r\n" | "\n" | "\r"]
    >
  >,
  Expect<Equal<AstOf<Lexicon, "indent">["children"], "\t" | " ">>,
];
