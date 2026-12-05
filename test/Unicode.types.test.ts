import {
  except,
  grammar,
  oneOrMore,
  sequence,
  type AstOf,
} from "@ghostry/aster";
import * as unicode from "@ghostry/aster/unicode";

/**
 * Compile-time assertions — see `Grammar.types.test.ts` for why
 * `Equal`/`Expect` are shaped this way.
 */
type Equal<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2
    ? true
    : false;
type Expect<_ extends true> = true;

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
  Expect<Equal<AstOf<Text["rules"]["space"]>["children"], string>>,
  Expect<
    Equal<
      AstOf<Text["rules"]["end"]>["children"],
      "\n" | "\r" | "\u2028" | "\u2029"
    >
  >,
  Expect<Equal<AstOf<Text["rules"]["any"]>["children"], string>>,
  Expect<Equal<AstOf<Text["rules"]["word"]>["children"], readonly string[]>>,
  Expect<
    Equal<
      AstOf<Text["rules"]["line"]>["children"],
      readonly [string, "\n" | "\r" | "\u2028" | "\u2029"]
    >
  >,
];
