import {
  grammar,
  initialize,
  literal,
  oneOrMore,
  repeat,
  sequence,
  union,
} from "@ghostry/aster";
import * as ascii from "@ghostry/aster/ascii";
import type { Expr } from "@ghostry/aster/unstable-ir";
import { describe, expect, test } from "./index.ts";

const { toPattern, toRegExp, toParser, analyze } = initialize();

type Name = keyof typeof ascii;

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
 * Every single-character class beside a hand-written regex for the same set,
 * which shares nothing with the emitter. `word` is checked against `\w`
 * itself.
 */
const classes: readonly (readonly [
  Exclude<Name, "newline" | "caseless">,
  RegExp,
  string,
])[] = [
  ["digit", /^[0-9]$/u, "^[0-9]$"],
  ["nonZeroDigit", /^[1-9]$/u, "^[1-9]$"],
  ["binaryDigit", /^[01]$/u, "^[01]$"],
  ["octalDigit", /^[0-7]$/u, "^[0-7]$"],
  ["hexDigit", /^[0-9A-Fa-f]$/u, "^[0-9A-Fa-f]$"],
  ["lowerHexDigit", /^[0-9a-f]$/u, "^[0-9a-f]$"],
  ["upperHexDigit", /^[0-9A-F]$/u, "^[0-9A-F]$"],
  ["lower", /^[a-z]$/u, "^[a-z]$"],
  ["upper", /^[A-Z]$/u, "^[A-Z]$"],
  ["letter", /^[A-Za-z]$/u, "^[A-Za-z]$"],
  ["alphanumeric", /^[0-9A-Za-z]$/u, "^[0-9A-Za-z]$"],
  ["word", /^\w$/u, "^[0-9A-Z_a-z]$"],
  ["blank", /^[\t ]$/u, "^[\\t ]$"],
  ["whitespace", /^[\t\n\v\f\r ]$/u, "^[\\t-\\r ]$"],
];

/**
 * Every ASCII code point, then lookalikes from outside ASCII that a Unicode-
 * aware class would accept: a Latin letter, an Arabic-Indic digit, a no-break
 * space, a line separator, the long s and Kelvin sign that `\w` matches under
 * `iu`, and an astral character. Then the empty string and two characters,
 * which no single-character class accepts.
 */
const inputs: readonly string[] = [
  ...Array.from({ length: 128 }, (_, point) => String.fromCodePoint(point)),
  "é",
  "٣",
  " ",
  " ",
  "ſ",
  "K",
  "😀",
  "",
  "aa",
];

test("every export is checked here", () => {
  expect(Object.keys(ascii).sort()).toEqual(
    [...classes.map(([name]) => name), "newline", "caseless"].sort(),
  );
});

describe("membership", () => {
  test.each(classes)(
    "%s accepts exactly its set",
    ({ row: [name, reference] }) => {
      const composed = alone(ascii[name]);
      const regex = toRegExp(composed.rules.class);
      const unicode = new RegExp(toPattern(composed.rules.class), "u");
      const parse = toParser(composed.rules.class);
      for (const input of inputs) {
        const expected = reference.test(input);
        expect([input, regex.test(input)]).toEqual([input, expected]);
        expect([input, unicode.test(input)]).toEqual([input, expected]);
        const result = parse(input);
        expect([input, result.ok]).toEqual([input, expected]);
        if (result.ok) expect(result.node.children).toBe(input);
      }
    },
  );

  test("newline accepts each line ending once", () => {
    const composed = alone(ascii.newline);
    const regex = toRegExp(composed.rules.class);
    const parse = toParser(composed.rules.class);
    for (const input of ["\r\n", "\n", "\r"]) {
      expect(regex.test(input)).toBe(true);
      const result = parse(input);
      expect(result.ok && result.node.children).toBe(input);
    }
    for (const input of ["", "\n\r", "\r\r\n", "\r\n\n", " ", " "]) {
      expect(regex.test(input)).toBe(false);
      expect(parse(input).ok).toBe(false);
    }
  });

  test("newline prefers \\r\\n over a lone \\r", () => {
    const composed = grammar()
      .define("breaks", () => oneOrMore(ascii.newline))
      .compose();
    const parse = toParser(composed.rules.breaks);
    const children = (input: string) => {
      const result = parse(input);
      return result.ok ? result.node.children : result.message;
    };
    expect(children("\r\n")).toEqual(["\r\n"]);
    expect(children("\n\r")).toEqual(["\n", "\r"]);
    expect(children("\r\r\n")).toEqual(["\r", "\r\n"]);
  });
});

describe("patterns", () => {
  test.each(classes)("%s", ({ row: [name, , expected] }) => {
    const composed = alone(ascii[name]);
    expect(toPattern(composed.rules.class)).toBe(expected);
    expect(() => new RegExp(expected, "u")).not.toThrow();
  });

  test("newline", () => {
    expect(toPattern(alone(ascii.newline).rules.class)).toBe(
      "^(?:\\r\\n|\\n|\\r)$",
    );
  });

  test("classes merge with each other and with literals into one class", () => {
    const composed = alone(
      oneOrMore(union(ascii.letter, ascii.digit, literal("-"))),
    );
    expect(toPattern(composed.rules.class)).toBe("^[\\-0-9A-Za-z]+$");
  });
});

describe("in a grammar", () => {
  test("a class used inline is expected as characters", () => {
    const composed = grammar()
      .define("color", () =>
        sequence([literal("#"), repeat(ascii.hexDigit, 6)]),
      )
      .compose();
    const parse = toParser(composed.rules.color);
    const result = parse("#00ff00");
    expect(result.ok && result.node.children).toEqual([
      "#",
      ["0", "0", "f", "f", "0", "0"],
    ]);
    const failed = parse("#00fg00");
    expect(failed.ok || failed.message).toBe(
      'Expected [0-9A-Fa-f] at 1:5, found "g".',
    );
  });

  test("a class defined as a rule is expected by name", () => {
    const composed = grammar()
      .define("hex", () => ascii.hexDigit)
      .define("color", ({ hex }) => sequence([literal("#"), repeat(hex, 6)]))
      .compose();
    const failed = toParser(composed.rules.color)("#00fg00");
    expect(failed.ok || failed.message).toBe('Expected hex at 1:5, found "g".');
  });

  test("one class serves several rules and grammars", () => {
    const date = grammar()
      .define("year", () => repeat(ascii.digit, 4))
      .define("month", () => repeat(ascii.digit, 2))
      .define("date", ({ year, month }) =>
        sequence([year, literal("-"), month]),
      )
      .compose();
    const time = grammar()
      .define("pair", () => repeat(ascii.digit, 2))
      .define("time", ({ pair }) => sequence([pair, literal(":"), pair]))
      .compose();

    const day = toParser(date.rules.date)("2026-11");
    expect(day.ok && day.node.children[0].children).toEqual([
      "2",
      "0",
      "2",
      "6",
    ]);
    expect(toParser(time.rules.time)("09:30").ok).toBe(true);
    expect(JSON.parse(JSON.stringify(date))).toStrictEqual(date);
  });

  test("identifiers built from classes analyze as linear", () => {
    const composed = grammar()
      .define("identifier", () =>
        sequence([
          union(ascii.letter, literal("_")),
          oneOrMore(union(ascii.word, literal("-"))),
        ]),
      )
      .compose();
    expect(analyze(composed.rules.identifier)).toEqual({
      complexity: "linear",
    });
    expect(analyze(composed.rules.identifier, { anchored: false })).toEqual({
      complexity: "linear",
    });
  });
});

describe("caseless", () => {
  test("a letter is a union of both cases, other characters runs of literals", () => {
    expect(ascii.caseless("urn:uuid:")).toStrictEqual(
      sequence([
        union(literal("U"), literal("u")),
        union(literal("R"), literal("r")),
        union(literal("N"), literal("n")),
        literal(":"),
        union(literal("U"), literal("u")),
        union(literal("U"), literal("u")),
        union(literal("I"), literal("i")),
        union(literal("D"), literal("d")),
        literal(":"),
      ]),
    );
    expect(ascii.caseless("A--b😀")).toStrictEqual(
      sequence([
        union(literal("A"), literal("a")),
        literal("--"),
        union(literal("B"), literal("b")),
        literal("😀"),
      ]),
    );
    expect(ascii.caseless("")).toStrictEqual(sequence([]));
  });

  test("its pattern is one class per letter", () => {
    const composed = alone(ascii.caseless("urn:uuid:"));
    expect(toPattern(composed.rules.class)).toBe(
      "^[Uu][Rr][Nn]:[Uu][Uu][Ii][Dd]:$",
    );
    expect(analyze(composed.rules.class)).toEqual({ complexity: "linear" });
  });

  test("only ASCII letters fold, unlike the i flag under u", () => {
    const composed = alone(ascii.caseless("kiss-é"));
    const regex = toRegExp(composed.rules.class);
    const unicode = new RegExp(toPattern(composed.rules.class), "u");
    const parse = toParser(composed.rules.class);
    const accepted = ["kiss-é", "KISS-é", "kIsS-é", "Kiss-é"];
    const rejected = [
      "\u212Aiss-é",
      "ki\u017Fs-é",
      "kiss-É",
      "kiss_é",
      "kis-é",
      "",
    ];
    for (const input of accepted) {
      expect([input, regex.test(input)]).toEqual([input, true]);
      expect([input, unicode.test(input)]).toEqual([input, true]);
      const result = parse(input);
      expect(result.ok && result.node.text).toBe(input);
    }
    for (const input of rejected) {
      expect([input, regex.test(input)]).toEqual([input, false]);
      expect([input, unicode.test(input)]).toEqual([input, false]);
      expect([input, parse(input).ok]).toEqual([input, false]);
    }
    expect(/^kiss-é$/iu.test("\u212Ai\u017Fs-é")).toBe(true);
  });

  test("each letter contributes the case that matched", () => {
    const result = toParser(alone(ascii.caseless("urn:uuid:")).rules.class)(
      "URN:Uuid:",
    );
    expect(result.ok && result.node.children).toEqual([
      "U",
      "R",
      "N",
      ":",
      "U",
      "u",
      "i",
      "d",
      ":",
    ]);
  });

  test("a failure expects both cases", () => {
    const parse = toParser(alone(ascii.caseless("urn:uuid:")).rules.class);
    const letter = parse("urx:uuid:");
    expect(letter.ok || letter.message).toBe(
      'Expected [Nn] at 1:3, found "x".',
    );
    const other = parse("urn;uuid:");
    expect(other.ok || other.message).toBe('Expected ":" at 1:4, found ";".');
  });

  test("what it returns is frozen all the way down", () => {
    const stack: unknown[] = [ascii.caseless("urn:uuid:")];
    for (let value = stack.pop(); value !== undefined; value = stack.pop()) {
      if (typeof value !== "object" || value === null) continue;
      expect(Object.isFrozen(value)).toBe(true);
      stack.push(...Object.values(value));
    }
  });
});

test("every export is frozen all the way down", () => {
  const stack: unknown[] = Object.values(ascii);
  for (let value = stack.pop(); value !== undefined; value = stack.pop()) {
    if (typeof value !== "object" || value === null) continue;
    expect(Object.isFrozen(value)).toBe(true);
    stack.push(...Object.values(value));
  }
});
