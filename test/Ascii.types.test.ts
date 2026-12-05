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
  .define("byte", ({ hex }) => repeat(hex, 2))
  .define("gap", () => zeroOrMore(ascii.whitespace))
  .define("line", () => sequence([literal("x"), ascii.newline]))
  .define("indent", () => ascii.blank)
  .define("urn", () => ascii.caseless("urn:"))
  .define("runs", () => ascii.caseless("a😀--b"))
  .define("kelvin", () => ascii.caseless("\u212A"))
  .define("nothing", () => ascii.caseless(""))
  .define("wide", () => ascii.caseless(String(Date.now())))
  .compose();

type Lexicon = typeof lexicon;

/** Every class contributes its characters, never an `{ alternative }` record. */
export type AsciiAssertions = [
  Expect<
    Equal<
      AstOf<Lexicon["rules"]["identifier"]>["children"],
      readonly [string, readonly string[]]
    >
  >,
  Expect<Equal<AstOf<Lexicon["rules"]["hex"]>, Node<"hex", string>>>,
  Expect<
    Equal<
      AstOf<Lexicon["rules"]["byte"]>["children"],
      readonly Node<"hex", string>[]
    >
  >,
  Expect<
    Equal<
      AstOf<Lexicon["rules"]["gap"]>["children"],
      readonly ("\t" | "\n" | "\v" | "\f" | "\r" | " ")[]
    >
  >,
  Expect<
    Equal<
      AstOf<Lexicon["rules"]["line"]>["children"],
      readonly ["x", "\r\n" | "\n" | "\r"]
    >
  >,
  Expect<Equal<AstOf<Lexicon["rules"]["indent"]>["children"], "\t" | " ">>,
];

/**
 * `caseless` contributes one entry per letter, holding the case that matched,
 * and one per run of other characters. An astral character stays in its run,
 * which TypeScript 5 and 7 split differently.
 */
export type CaselessAssertions = [
  Expect<
    Equal<
      AstOf<Lexicon["rules"]["urn"]>["children"],
      readonly ["U" | "u", "R" | "r", "N" | "n", ":"]
    >
  >,
  Expect<
    Equal<
      AstOf<Lexicon["rules"]["runs"]>["children"],
      readonly ["A" | "a", "😀--", "B" | "b"]
    >
  >,
  Expect<
    Equal<AstOf<Lexicon["rules"]["kelvin"]>["children"], readonly ["\u212A"]>
  >,
  Expect<Equal<AstOf<Lexicon["rules"]["nothing"]>["children"], readonly []>>,
  Expect<Equal<AstOf<Lexicon["rules"]["wide"]>["children"], readonly string[]>>,
];
