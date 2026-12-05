/**
 * The `@ghostry/aster/ascii` subpath: the character classes most grammars would
 * otherwise define first, as ready-made expressions.
 *
 * Each class is a frozen expression, not a rule, so it goes anywhere a rule
 * body does: `repeat(hexDigit, 2)`. {@link caseless} builds one from text.
 * Every one contributes the matched text, a `string` or a union of its
 * characters, because the classes of several ranges are a `union`, not an
 * `either`. Used inline, a class is anonymous, so a parse that fails on it
 * expects characters. Define it as a rule to have failures name it instead:
 * `.define("hex", () => hexDigit)` reports `Expected hex at 1:3`.
 *
 * Every class is ASCII only. `letter` is `A-Z` and `a-z`, not every Unicode
 * letter, and `whitespace` is the six ASCII whitespace characters, not JS `\s`,
 * which `@ghostry/aster/unicode` has.
 *
 * Importing the module as a namespace, `import * as ascii`, keeps these names
 * apart from a builder's own `({ digit }) =>`.
 *
 * Alternatives are in code point order, the order the emitted class lists them.
 * The exception is {@link newline}, which must prefer `\r\n` over a lone `\r`.
 *
 * Each export's type is written out rather than inferred, because JSR rejects
 * an exported constant whose type depends on inference.
 *
 * @module
 */

import { literal, range, union } from "../Combinators.ts";
import type { Expr, Literal, Range, Sequence, Union } from "../Types.ts";

/** One decimal digit, `0` to `9`. */
export const digit: Range = range("0", "9");

/** One decimal digit other than `0`, as a number without leading zeros starts. */
export const nonZeroDigit: Range = range("1", "9");

/** `0` or `1`. */
export const binaryDigit: Range = range("0", "1");

/** One octal digit, `0` to `7`. */
export const octalDigit: Range = range("0", "7");

/** One hexadecimal digit, in either case: `0-9`, `A-F`, `a-f`. */
export const hexDigit: Union<readonly [Range, Range, Range]> = union(
  range("0", "9"),
  range("A", "F"),
  range("a", "f"),
);

/** One hexadecimal digit in lower case: `0-9`, `a-f`. */
export const lowerHexDigit: Union<readonly [Range, Range]> = union(
  range("0", "9"),
  range("a", "f"),
);

/** One hexadecimal digit in upper case: `0-9`, `A-F`. */
export const upperHexDigit: Union<readonly [Range, Range]> = union(
  range("0", "9"),
  range("A", "F"),
);

/** One lower-case ASCII letter, `a` to `z`. */
export const lower: Range = range("a", "z");

/** One upper-case ASCII letter, `A` to `Z`. */
export const upper: Range = range("A", "Z");

/** One ASCII letter in either case: `A-Z`, `a-z`. */
export const letter: Union<readonly [Range, Range]> = union(
  range("A", "Z"),
  range("a", "z"),
);

/** One ASCII letter or digit: `0-9`, `A-Z`, `a-z`. */
export const alphanumeric: Union<readonly [Range, Range, Range]> = union(
  range("0", "9"),
  range("A", "Z"),
  range("a", "z"),
);

/**
 * One word character, the set regex `\w` matches without the `i` flag: `0-9`,
 * `A-Z`, `_`, `a-z`.
 */
export const word: Union<readonly [Range, Range, Literal<"_">, Range]> = union(
  range("0", "9"),
  range("A", "Z"),
  literal("_"),
  range("a", "z"),
);

/** A tab or a space: whitespace within a line. */
export const blank: Union<readonly [Literal<"\t">, Literal<" ">]> = union(
  literal("\t"),
  literal(" "),
);

/**
 * One ASCII whitespace character: tab, line feed, vertical tab, form feed,
 * carriage return, or space. A line break here is one character, so `\r\n` is
 * two of these; {@link newline} reads it as one.
 */
export const whitespace: Union<
  readonly [
    Literal<"\t">,
    Literal<"\n">,
    Literal<"\v">,
    Literal<"\f">,
    Literal<"\r">,
    Literal<" ">,
  ]
> = union(
  literal("\t"),
  literal("\n"),
  literal("\v"),
  literal("\f"),
  literal("\r"),
  literal(" "),
);

/**
 * One line break: `\r\n`, `\n`, or a lone `\r`, the line endings a span's
 * `position()` counts. `\r\n` comes first so it is preferred: on `\r\n` this
 * matches once, not as `\r` and then `\n`.
 */
export const newline: Union<
  readonly [Literal<"\r\n">, Literal<"\n">, Literal<"\r">]
> = union(literal("\r\n"), literal("\n"), literal("\r"));

/** The characters of `$Text`, as a union. */
type Characters<$Text extends string> =
  $Text extends `${infer $First}${infer $Rest}`
    ? $First | Characters<$Rest>
    : never;

type LowerLetter = Characters<"abcdefghijklmnopqrstuvwxyz">;

type Letter = LowerLetter | Uppercase<LowerLetter>;

/**
 * What {@link caseless} returns for `$Text`: a sequence with a `union` of both
 * cases for each ASCII letter, and one literal for each run of other
 * characters. For a `$Text` known only as `string`, the items are any mix of
 * the two.
 *
 * Other characters are kept in runs, not split one by one, so the type splits
 * only at ASCII letters. TypeScript 5 splits a template literal into UTF-16
 * code units and TypeScript 7 into code points, and a run is the same string
 * either way.
 */
export type Caseless<$Text extends string> = Sequence<CaselessItems<$Text>>;

type CaselessItems<$Text extends string> = string extends $Text
  ? readonly (
      | Literal<string>
      | Union<readonly [Literal<string>, Literal<string>]>
    )[]
  : Split<$Text>;

type Split<
  $Text extends string,
  $Items extends readonly Expr[] = readonly [],
  $Run extends string = "",
> = $Text extends `${infer $First}${infer $Rest}`
  ? $First extends Letter
    ? Split<
        $Rest,
        readonly [
          ...Flush<$Items, $Run>,
          Union<
            readonly [Literal<Uppercase<$First>>, Literal<Lowercase<$First>>]
          >,
        ]
      >
    : Split<$Rest, $Items, `${$Run}${$First}`>
  : Flush<$Items, $Run>;

type Flush<
  $Items extends readonly Expr[],
  $Run extends string,
> = $Run extends "" ? $Items : readonly [...$Items, Literal<$Run>];

/**
 * Match `text` with ASCII letters in either case: `caseless("urn:uuid:")`
 * accepts `URN:uuid:` and is the pattern `[Uu][Rr][Nn]:[Uu][Uu][Ii][Dd]:`. Each
 * letter is a `union` of its two cases, so it contributes the letter that
 * matched, and each run of other characters is one literal, matched exactly.
 *
 * Only `A-Z` and `a-z` fold. A regex's `i` flag under `u` or `v` folds Unicode
 * case too, so there `k` also matches the Kelvin sign and `s` the long s; this
 * never does. It also needs no flag, which a JSON Schema `pattern` cannot
 * carry, and applies only where it is used, not to the whole pattern.
 */
export function caseless<const $Text extends string>(
  text: $Text,
): Caseless<$Text> {
  const items: Expr[] = [];
  let run = "";
  for (const character of text) {
    if (
      (character >= "a" && character <= "z")
      || (character >= "A" && character <= "Z")
    ) {
      if (run !== "") {
        items.push(literal(run));
        run = "";
      }
      items.push(
        union(
          literal(character.toUpperCase()),
          literal(character.toLowerCase()),
        ),
      );
    } else {
      run += character;
    }
  }
  if (run !== "") items.push(literal(run));
  return Object.freeze({
    kind: "sequence",
    items: Object.freeze(items) as CaselessItems<$Text>,
  });
}
