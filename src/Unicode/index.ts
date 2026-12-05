/**
 * The `@ghostry/aster/unicode` subpath: the character classes Unicode defines
 * and `@ghostry/aster/ascii` cannot, as ready-made expressions.
 *
 * Each export is a frozen expression, not a rule, so it goes anywhere a rule
 * body does, and contributes the matched text. Used inline, a class is
 * anonymous, so a parse that fails on it expects characters; define it as a
 * rule to have failures name it.
 *
 * The negated classes need no export of their own: `except(whitespace)` is
 * `\S`, and `except(lineTerminator)` is what `.` matches.
 *
 * Importing the module as a namespace, `import * as unicode`, keeps these names
 * apart from `@ghostry/aster/ascii`'s, which share some of them: this
 * `whitespace` is JS `\s`, and that one is the six ASCII whitespace
 * characters.
 *
 * Alternatives are in code point order, the order the emitted class lists them.
 * Each export's type is written out rather than inferred, because JSR rejects
 * an exported constant whose type depends on inference.
 *
 * @module
 */

import { literal, range, union } from "../Combinators.ts";
import type { Literal, Range, Union } from "../Types.ts";

/**
 * One whitespace character, exactly the set JS `\s` matches: tab, line feed,
 * vertical tab, form feed, carriage return, the space separators (space,
 * no-break space, ogham space mark, the spaces from en quad to hair space,
 * narrow no-break space, medium mathematical space, ideographic space), the
 * line and paragraph separators, and the byte order mark. A line break here is
 * one character, so `\r\n` is two of these.
 */
export const whitespace: Union<
  readonly [
    Range,
    Literal<" ">,
    Literal<"\u00a0">,
    Literal<"\u1680">,
    Range,
    Literal<"\u2028">,
    Literal<"\u2029">,
    Literal<"\u202f">,
    Literal<"\u205f">,
    Literal<"\u3000">,
    Literal<"\ufeff">,
  ]
> = union(
  range("\t", "\r"),
  literal(" "),
  literal("\u00a0"),
  literal("\u1680"),
  range("\u2000", "\u200a"),
  literal("\u2028"),
  literal("\u2029"),
  literal("\u202f"),
  literal("\u205f"),
  literal("\u3000"),
  literal("\ufeff"),
);

/**
 * One line terminator, as JS defines it: line feed, carriage return, line
 * separator, or paragraph separator. These are the characters `.` does not
 * match. `\r\n` is two of these; `@ghostry/aster/ascii`'s `newline` reads it as
 * one.
 */
export const lineTerminator: Union<
  readonly [Literal<"\n">, Literal<"\r">, Literal<"\u2028">, Literal<"\u2029">]
> = union(literal("\n"), literal("\r"), literal("\u2028"), literal("\u2029"));

/**
 * Any one code point, `[^]`: an astral character is one, and so is a lone
 * surrogate.
 */
export const anyCharacter: Range = range("\u{0}", "\u{10FFFF}");
