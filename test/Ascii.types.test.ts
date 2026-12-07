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
import type { Equals, Expect } from "@ghostry/harness";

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
    Equals<
      AstOf<Lexicon["rules"]["identifier"]>["children"],
      readonly [string, readonly string[]]
    >
  >,
  Expect<Equals<AstOf<Lexicon["rules"]["hex"]>, Node<"hex", string>>>,
  Expect<
    Equals<
      AstOf<Lexicon["rules"]["byte"]>["children"],
      readonly Node<"hex", string>[]
    >
  >,
  Expect<
    Equals<
      AstOf<Lexicon["rules"]["gap"]>["children"],
      readonly ("\t" | "\n" | "\v" | "\f" | "\r" | " ")[]
    >
  >,
  Expect<
    Equals<
      AstOf<Lexicon["rules"]["line"]>["children"],
      readonly ["x", "\r\n" | "\n" | "\r"]
    >
  >,
  Expect<Equals<AstOf<Lexicon["rules"]["indent"]>["children"], "\t" | " ">>,
];

/**
 * `caseless` contributes one entry per letter, holding the case that matched,
 * and one per run of other characters. An astral character stays in its run,
 * which TypeScript 5 and 7 split differently.
 */
export type CaselessAssertions = [
  Expect<
    Equals<
      AstOf<Lexicon["rules"]["urn"]>["children"],
      readonly ["U" | "u", "R" | "r", "N" | "n", ":"]
    >
  >,
  Expect<
    Equals<
      AstOf<Lexicon["rules"]["runs"]>["children"],
      readonly ["A" | "a", "😀--", "B" | "b"]
    >
  >,
  Expect<
    Equals<AstOf<Lexicon["rules"]["kelvin"]>["children"], readonly ["\u212A"]>
  >,
  Expect<Equals<AstOf<Lexicon["rules"]["nothing"]>["children"], readonly []>>,
  Expect<
    Equals<AstOf<Lexicon["rules"]["wide"]>["children"], readonly string[]>
  >,
];
