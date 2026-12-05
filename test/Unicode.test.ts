import {
  except,
  grammar,
  initialize,
  oneOrMore,
  sequence,
} from "@ghostry/aster";
import * as unicode from "@ghostry/aster/unicode";
import type { Expr } from "@ghostry/aster/unstable-ir";
import { describe, expect, test } from "./index.ts";

const { toPattern, toRegExp, toParser } = initialize();

type Name = keyof typeof unicode;

/**
 * A grammar whose only rule is `expr`, so each class can be emitted and parsed
 * on its own.
 */
function alone(expr: Expr) {
  return grammar()
    .define("class", () => expr)
    .compose();
}

/**
 * Every class beside the JS regex it stands for, which the engine evaluates
 * itself, so the reference shares nothing with the emitter.
 */
const classes: readonly (readonly [Name, RegExp])[] = [
  ["whitespace", /^\s$/u],
  ["lineTerminator", /^[\n\r\u2028\u2029]$/u],
  ["anyCharacter", /^[^]$/u],
];

/**
 * Every code point, as a string of one, lone surrogates included.
 */
const everyCodePoint: readonly string[] = Array.from(
  { length: 0x110000 },
  (_, point) => String.fromCodePoint(point),
);

/**
 * Parsing every code point takes a few seconds, and longer beside the rest of
 * the suite.
 */
const EVERY_CODE_POINT = 30_000;

test("every export is checked here", () => {
  expect(Object.keys(unicode).sort()).toEqual(
    classes.map(([name]) => name).sort(),
  );
});

describe("membership, on every code point", () => {
  test.each(classes)(
    "%s",
    ({ row: [name, reference] }) => {
      const composed = alone(unicode[name]);
      const v = toRegExp(composed.rules.class);
      const u = new RegExp(toPattern(composed.rules.class), "u");
      const parse = toParser(composed.rules.class);
      const disagree = everyCodePoint.filter((input) => {
        const expected = reference.test(input);
        if (v.test(input) !== expected || u.test(input) !== expected)
          return true;
        const result = parse(input);
        return (
          result.ok !== expected
          || (result.ok && result.node.children !== input)
        );
      });
      expect(disagree.map((input) => input.codePointAt(0))).toEqual([]);
      for (const input of ["", "  ", "\r\n"]) expect(v.test(input)).toBe(false);
    },
    EVERY_CODE_POINT,
  );

  test(
    "except(whitespace) is \\S, and except(lineTerminator) is .",
    () => {
      const pairs: readonly (readonly [Expr, RegExp])[] = [
        [except(unicode.whitespace), /^\S$/u],
        [except(unicode.lineTerminator), /^.$/u],
      ];
      for (const [expr, reference] of pairs) {
        const regex = toRegExp(alone(expr).rules.class);
        const disagree = everyCodePoint.filter(
          (input) => regex.test(input) !== reference.test(input),
        );
        expect(disagree.map((input) => input.codePointAt(0))).toEqual([]);
      }
    },
    EVERY_CODE_POINT,
  );
});

describe("patterns", () => {
  test.each([
    [
      "whitespace",
      "^[\\t-\\r \\u{A0}\\u{1680}\\u{2000}-\\u{200A}\\u{2028}\\u{2029}\\u{202F}\\u{205F}\\u{3000}\\u{FEFF}]$",
    ],
    ["lineTerminator", "^[\\n\\r\\u{2028}\\u{2029}]$"],
    ["anyCharacter", "^[^]$"],
  ] as const)("%s → %s", ({ row: [name, expected] }) => {
    expect(toPattern(alone(unicode[name]).rules.class)).toBe(expected);
  });
});

describe("in a grammar", () => {
  test("a class used inline is expected as characters, escaped", () => {
    const composed = grammar()
      .define("pair", () =>
        sequence([except(unicode.whitespace), unicode.lineTerminator]),
      )
      .compose();
    const result = toParser(composed.rules.pair)("a\u00a0");
    expect(result.ok ? undefined : result.message).toBe(
      'Expected [\\n\\r\\u2028-\\u2029] at 1:2, found "\\u00a0".',
    );
  });

  test("words split on any Unicode whitespace", () => {
    const composed = grammar()
      .define("word", () => oneOrMore(except(unicode.whitespace)))
      .define("gap", () => oneOrMore(unicode.whitespace))
      .define("words", ({ word, gap }) => sequence([word, gap, word]))
      .compose();
    const result = toParser(composed.rules.words)("one\u3000\u00a0two");
    expect(result.ok && result.node.children.map((node) => node.text)).toEqual([
      "one",
      "\u3000\u00a0",
      "two",
    ]);
  });
});

test("every export is frozen all the way down", () => {
  const stack: unknown[] = Object.values(unicode);
  for (let value = stack.pop(); value !== undefined; value = stack.pop()) {
    if (typeof value !== "object" || value === null) continue;
    expect(Object.isFrozen(value)).toBe(true);
    stack.push(...Object.values(value));
  }
});
