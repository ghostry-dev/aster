import {
  except,
  grammar,
  oneOrMore,
  sequence,
  type AstOf,
} from "@ghostry/aster";
import * as unicode from "@ghostry/aster/unicode";
import type { Equals, Expect } from "@ghostry/harness";

const text = grammar()
  .define("space", () => unicode.whitespace)
  .define("end", () => unicode.lineTerminator)
  .define("any", () => unicode.anyCharacter)
  .define("word", () => oneOrMore(except(unicode.whitespace)))
  .define("line", () =>
    sequence([unicode.anyCharacter, unicode.lineTerminator]),
  )
  .compose();

type Text = typeof text;

/** Every class contributes its characters, never an `{ alternative }` record. */
export type UnicodeAssertions = [
  Expect<Equals<AstOf<Text["rules"]["space"]>["children"], string>>,
  Expect<
    Equals<
      AstOf<Text["rules"]["end"]>["children"],
      "\n" | "\r" | "\u2028" | "\u2029"
    >
  >,
  Expect<Equals<AstOf<Text["rules"]["any"]>["children"], string>>,
  Expect<Equals<AstOf<Text["rules"]["word"]>["children"], readonly string[]>>,
  Expect<
    Equals<
      AstOf<Text["rules"]["line"]>["children"],
      readonly [string, "\n" | "\r" | "\u2028" | "\u2029"]
    >
  >,
];
