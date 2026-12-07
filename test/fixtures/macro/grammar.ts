/**
 * Grammars for `Macro.test.ts`: `date` is linear, and `text` is exponential, so
 * a macro that reads it fails the build.
 *
 * @module
 */

import {
  either,
  grammar,
  literal,
  oneOrMore,
  range,
  sequence,
  zeroOrMore,
} from "@ghostry/aster";

export const date = grammar()
  .define("digit", () => range("0", "9"))
  .define("year", ({ digit }) => sequence([digit, digit, digit, digit]))
  .define("month", ({ digit }) => sequence([digit, digit]))
  .compose("date", ({ year, month }) => sequence([year, literal("-"), month]));

export const text = grammar()
  .define("word", () => oneOrMore(range("a", "z")))
  .compose("text", ({ word }) => zeroOrMore(either(word, literal(" "))));
