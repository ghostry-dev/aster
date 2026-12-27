import { emit } from "#internal/Emit";
import { write } from "#internal/Text";
import {
  AsterError,
  either,
  except,
  grammar,
  initialize,
  literal,
  oneOrMore,
  optional,
  range,
  repeat,
  sequence,
  union,
  zeroOrMore,
  type GrammarData,
  type PatternOptions,
  type RuleNames,
} from "@ghostry/aster";
import type { Expr } from "@ghostry/aster/unstable-ir";
import { attest, describe, expect, test } from "./index.ts";
import { deep } from "./fixtures/deep.ts";
import { enter } from "./fixtures/entry.ts";
import { realistic } from "./stress/Realistic.ts";

/**
 * Every `anchored` a call accepts. Indexing an optional property adds
 * `undefined`, which `exactOptionalPropertyTypes` will not pass back.
 */
type Anchored = Exclude<PatternOptions["anchored"], undefined>;

const { toPattern, toRegExp, toRegExpArguments } = initialize();

const shapes = grammar()
  .define("digit", () => range("0", "9"))
  .define("hex", ({ digit }) => either(digit, range("a", "f"), range("A", "F")))
  .define("sign", () => either(literal("+"), literal("-")))
  .define("word", () => either(literal("cat"), literal("dog")))
  .define("dotted", ({ word, digit }) => sequence([word, literal("."), digit]))
  .define("words", ({ word }) => oneOrMore(word))
  .define("maybeRun", () => optional(oneOrMore(literal("a"))))
  .define("pairs", () => repeat(literal("ab"), { min: 2, max: 4 }))
  .define("atLeast", ({ hex }) => repeat(hex, { min: 3 }))
  .define("exactly", ({ digit }) => repeat(digit, 4))
  .define("once", ({ word }) => repeat(word, 1))
  .define("upToOne", () => repeat(literal("x"), { min: 0, max: 1 }))
  .define("tail", () =>
    zeroOrMore(sequence([literal("x"), optional(literal("y"))])),
  )
  .define("single", () => either(literal("a")))
  .define("adjacent", () => either(literal("a"), literal("b"), range("c", "e")))
  .define("blank", () => sequence([literal(""), sequence([])]))
  .define("orBlank", () => either(literal("ab"), literal("")))
  .define("hexUnion", ({ digit }) =>
    union(digit, range("a", "f"), range("A", "F")),
  )
  .define("wordUnion", () => union(literal("cat"), literal("dog")))
  .define("mixedUnion", ({ hexUnion }) =>
    oneOrMore(either(union(hexUnion, literal("_")), literal("-"))),
  )
  .compose();

type Shape = RuleNames<typeof shapes>;
type Realistic = RuleNames<typeof realistic>;

describe("pattern shape", () => {
  const cases: readonly (readonly [Shape, string])[] = [
    ["digit", "^[0-9]$"],
    ["hex", "^[0-9A-Fa-f]$"],
    ["sign", "^[+\\-]$"],
    ["word", "^(?:cat|dog)$"],
    ["dotted", "^(?:cat|dog)\\.[0-9]$"],
    ["words", "^(?:cat|dog)+$"],
    ["maybeRun", "^(?:a+)?$"],
    ["pairs", "^(?:ab){2,4}$"],
    ["atLeast", "^[0-9A-Fa-f]{3,}$"],
    ["exactly", "^[0-9]{4}$"],
    ["once", "^(?:cat|dog)$"],
    ["upToOne", "^x?$"],
    ["tail", "^(?:xy?)*$"],
    ["single", "^a$"],
    ["adjacent", "^[a-e]$"],
    ["blank", "^$"],
    ["orBlank", "^(?:ab|)$"],
    ["hexUnion", "^[0-9A-Fa-f]$"],
    ["wordUnion", "^(?:cat|dog)$"],
    ["mixedUnion", "^[\\-0-9A-F_a-f]+$"],
  ];

  test.each(cases)("%s → %s", ({ row: [rule, expected] }) => {
    expect(toPattern(shapes.rules[rule])).toBe(expected);
  });

  test("anchored: false leaves the pattern bare", () => {
    expect(toPattern(shapes.rules.word, { anchored: false })).toBe("cat|dog");
    expect(toPattern(shapes.rules.digit, { anchored: false })).toBe("[0-9]");
    expect(toPattern(shapes.rules.blank, { anchored: false })).toBe("");
  });

  test("an unanchored regex finds a match inside a longer string", () => {
    const regex = toRegExp(shapes.rules.dotted, { anchored: false });
    expect(regex.exec("a dog.7 here")?.[0]).toBe("dog.7");
    expect(toRegExp(shapes.rules.dotted).test("a dog.7 here")).toBe(false);
  });

  test('"start" and "end" pin one end, grouping a top-level alternation', () => {
    expect(toPattern(shapes.rules.word, { anchored: "start" })).toBe(
      "^(?:cat|dog)",
    );
    expect(toPattern(shapes.rules.word, { anchored: "end" })).toBe(
      "(?:cat|dog)$",
    );
    expect(toPattern(shapes.rules.digit, { anchored: "start" })).toBe("^[0-9]");
    expect(toPattern(shapes.rules.digit, { anchored: "end" })).toBe("[0-9]$");
    expect(toPattern(shapes.rules.blank, { anchored: "start" })).toBe("^");
    expect(toPattern(shapes.rules.blank, { anchored: "end" })).toBe("$");
    expect(toPattern(shapes.rules.word, { anchored: true })).toBe(
      toPattern(shapes.rules.word),
    );
  });

  /**
   * `"start"` accepts an input that begins with a match, and `"end"` one that
   * ends with a match, under both flags.
   */
  const pinned: readonly (readonly [Anchored, string, boolean])[] = [
    ["start", "dog.7", true],
    ["start", "dog.7 here", true],
    ["start", "cat.12", true],
    ["start", "a dog.7", false],
    ["start", "dog.", false],
    ["end", "dog.7", true],
    ["end", "a dog.7", true],
    ["end", "hotdog.7", true],
    ["end", "dog.7 here", false],
    ["end", "dog.77x", false],
    [true, "dog.7 here", false],
    [false, "a dog.7 here", true],
  ];

  test.each(pinned)(
    "anchored: %p, dotted on %p is %p",
    ({ row: [anchored, input, expected] }) => {
      const source = toPattern(shapes.rules.dotted, { anchored });
      for (const flags of ["v", "u"])
        expect(new RegExp(source, flags).test(input)).toBe(expected);
    },
  );

  test.each(["both", "none", "Start", null, 0, 1] as const)(
    "anchored: %p throws rather than falling back",
    ({ row }) => {
      for (const call of [
        // @ts-expect-error not an anchoring
        () => toPattern(shapes.rules.word, { anchored: row }),
        // @ts-expect-error not an anchoring
        () => toRegExp(shapes.rules.word, { anchored: row }),
        // @ts-expect-error not an anchoring
        () => toRegExpArguments(shapes.rules.word, { anchored: row }),
        // @ts-expect-error not an anchoring
        () => initialize().analyze(shapes.rules.word, { anchored: row }),
        // @ts-expect-error not an anchoring
        () => initialize().toParser(shapes.rules.word, { anchored: row }),
      ]) {
        const error = attest.throws(AsterError.InvalidOptionError, call);
        expect(error.name).toBe("@ghostry/aster:InvalidOptionError");
        expect([error.option, error.value]).toEqual(["anchored", row]);
        expect(error.message).toBe(
          `toPattern(), toRegExp(), toRegExpArguments(), toParser(), `
            + `and analyze() do not accept `
            + `${JSON.stringify(row)} for "anchored".`,
        );
      }
    },
  );

  test("a grammar is read at its entry rule", () => {
    const date = grammar()
      .define("digit", () => range("0", "9"))
      .compose("date", ({ digit }) => sequence([digit, literal("-"), digit]));
    expect(toPattern(date)).toBe("^[0-9]-[0-9]$");
    expect(toPattern(date.rules.digit)).toBe("^[0-9]$");
    expect(toPattern(date, { anchored: false })).toBe("[0-9]-[0-9]");
  });

  test("toRegExp compiles the same source with the v flag", () => {
    const regex = toRegExp(shapes.rules.hex);
    expect(regex.flags).toBe("v");
    expect(regex.source).toBe(toPattern(shapes.rules.hex));
  });

  test.each([
    true,
    "start",
    "end",
    false,
  ] as const satisfies readonly Anchored[])(
    "toRegExpArguments, anchored: %p, is the source and flags toRegExp uses",
    ({ row: anchored }) => {
      const args = toRegExpArguments(shapes.rules.dotted, { anchored });
      expect(args).toEqual([toPattern(shapes.rules.dotted, { anchored }), "v"]);
      const regex = new RegExp(...args);
      const compiled = toRegExp(shapes.rules.dotted, { anchored });
      expect([regex.source, regex.flags]).toEqual([
        compiled.source,
        compiled.flags,
      ]);
    },
  );

  test.each([
    [{}, "v"],
    [{ global: true }, "gv"],
    [{ sticky: true }, "vy"],
    [{ global: true, sticky: true }, "gvy"],
    [{ global: false, sticky: false }, "v"],
  ] as const)(
    "%p adds its flags to v and leaves the pattern alone",
    ({ row: [options, flags] }) => {
      const pattern = toPattern(shapes.rules.dotted, { anchored: false });
      const searching: PatternOptions = { anchored: false, ...options };
      expect(toRegExpArguments(shapes.rules.dotted, searching)).toEqual([
        pattern,
        flags,
      ]);
      const regex = toRegExp(shapes.rules.dotted, searching);
      expect([regex.source, regex.flags]).toEqual([pattern, flags]);
    },
  );

  test("a global regex finds every match", () => {
    const regex = toRegExp(shapes.rules.dotted, {
      anchored: false,
      global: true,
    });
    expect("cat.1 dog.2 cow.3".match(regex)).toEqual(["cat.1", "dog.2"]);
    expect("cat.1|dog.2".split(regex)).toEqual(["", "|", ""]);
    const sticky = toRegExp(shapes.rules.dotted, {
      anchored: false,
      sticky: true,
    });
    sticky.lastIndex = 6;
    expect(sticky.exec("cat.1 dog.2")?.[0]).toBe("dog.2");
    sticky.lastIndex = 5;
    expect(sticky.exec("cat.1 dog.2")).toBeNull();
  });

  /**
   * A build-time macro inlines its return value by serializing it, so the
   * arguments must be plain data. A `RegExp` is not: Bun inlines one as its
   * string.
   */
  test("toRegExpArguments is frozen plain data that survives JSON", () => {
    const args = toRegExpArguments(realistic.rules.uri);
    expect(Object.isFrozen(args)).toBe(true);
    expect(Array.isArray(args)).toBe(true);
    expect(JSON.parse(JSON.stringify(args))).toStrictEqual([...args]);
  });
});

/**
 * Runs are folded into exact counts in the text alone: the grammar still says
 * `sequence`, so nothing here changes an AST.
 */
describe("repeated runs", () => {
  const runs = grammar()
    .define("digit", () => range("0", "9"))
    .define("numeral", () => range("0", "9"))
    .define("year", ({ digit }) => sequence([digit, digit, digit, digit]))
    .define("month", ({ digit }) => sequence([digit, digit]))
    .define("date", ({ year, month }) => sequence([year, literal("-"), month]))
    .define("number", ({ digit }) =>
      either(literal("0"), sequence([range("1", "9"), zeroOrMore(digit)])),
    )
    .define("version", ({ number, digit }) =>
      sequence([
        number,
        literal("."),
        number,
        literal("."),
        number,
        optional(
          sequence([literal("-"), oneOrMore(union(digit, range("a", "z")))]),
        ),
      ]),
    )
    .define("compact", ({ year, month }) => sequence([year, month, month]))
    .define("added", ({ digit }) =>
      sequence([digit, repeat(digit, 3), repeat(digit, { min: 1, max: 2 })]),
    )
    .define("addedGroups", () =>
      sequence([literal("ab"), repeat(literal("ab"), 2), literal("ab")]),
    )
    .define("mixedRules", ({ digit, numeral }) => sequence([digit, numeral]))
    .define("time", ({ month }) =>
      sequence([month, literal(":"), month, literal(":"), month]),
    )
    .define("trailing", ({ month }) =>
      sequence([month, literal(":"), month, literal(":"), literal("z")]),
    )
    .define("surrounded", ({ time }) =>
      sequence([literal("<"), time, literal(">")]),
    )
    .define("three", () => sequence([literal("a"), literal("a"), literal("a")]))
    .define("five", () =>
      sequence(Array.from({ length: 5 }, () => literal("a"))),
    )
    .define("pairs", () =>
      sequence([literal("a"), literal("b"), literal("a"), literal("b")]),
    )
    .define("choices", () =>
      sequence(
        Array.from({ length: 3 }, () => either(literal("cat"), literal("dog"))),
      ),
    )
    .define("counted", ({ month }) => repeat(month, { min: 1, max: 3 }))
    .define("maybes", () =>
      sequence(Array.from({ length: 4 }, () => optional(literal("word")))),
    )
    .define("maybePairs", () =>
      sequence(
        Array.from({ length: 6 }, (_, index) =>
          optional(literal(index % 2 === 0 ? "cat" : "dog")),
        ),
      ),
    )
    .define("orNothing", () =>
      sequence(
        Array.from({ length: 4 }, () => either(literal("word"), literal(""))),
      ),
    )
    .define("spelledOut", () =>
      sequence([..."abcdef"].map((character) => literal(character))),
    )
    .define("spelled", ({ spelledOut }) =>
      sequence([literal("abcdef"), spelledOut, literal("abcdef")]),
    )
    .define("misspelled", ({ spelledOut }) =>
      sequence([literal("abcdeg"), spelledOut, literal("abcdeg")]),
    )
    .compose();

  const cases: readonly (readonly [RuleNames<typeof runs>, string])[] = [
    ["year", "^[0-9]{4}$"],
    ["date", "^[0-9]{4}-[0-9]{2}$"],
    /** The last rotation is taken, so a separator leads its unit. */
    [
      "version",
      "^(?:0|[1-9][0-9]*)(?:\\.(?:0|[1-9][0-9]*)){2}(?:-[0-9a-z]+)?$",
    ],
    /** Counts of one operand add up, across rules and written repetitions. */
    ["compact", "^[0-9]{8}$"],
    ["added", "^[0-9]{4}[0-9]{1,2}$"],
    ["addedGroups", "^(?:ab){4}$"],
    ["mixedRules", "^[0-9]{2}$"],
    /** Shorter units fold first, so a longer one is made of folded terms. */
    ["time", "^[0-9]{2}(?::[0-9]{2}){2}$"],
    ["trailing", "^(?:[0-9]{2}:){2}z$"],
    ["surrounded", "^<[0-9]{2}(?::[0-9]{2}){2}>$"],
    /** Only when it is shorter. */
    ["three", "^aaa$"],
    ["five", "^a{5}$"],
    ["pairs", "^abab$"],
    ["choices", "^(?:cat|dog){3}$"],
    /** A fold is quantified as a group, never as `[0-9]{2}{1,3}`. */
    ["counted", "^(?:[0-9]{2}){1,3}$"],
    /** Never a unit that can match the empty string. */
    ["maybes", "^(?:word)?(?:word)?(?:word)?(?:word)?$"],
    ["maybePairs", "^(?:cat)?(?:dog)?(?:cat)?(?:dog)?(?:cat)?(?:dog)?$"],
    ["orNothing", "^(?:word|)(?:word|)(?:word|)(?:word|)$"],
    /**
     * Texts are compared as text, whatever pieces they were built from: one
     * literal and six in a row are the same unit.
     */
    ["spelled", "^(?:abcdef){3}$"],
    ["misspelled", "^abcdegabcdefabcdeg$"],
  ];

  test.each(cases)("%s → %s", ({ row: [rule, expected] }) => {
    const source = initialize({ allowedComplexity: "exponential" }).toPattern(
      runs.rules[rule],
    );
    expect(source).toBe(expected);
    for (const flags of ["u", "v"]) new RegExp(source, flags);
  });

  test("the structure the analysis reads names every copy's rule", () => {
    const { node } = emit(runs, "mixedRules");
    const body = attest.definitely(
      node.kind === "rule" && node.body.kind === "concat"
        ? node.body
        : undefined,
      "a rule holding a concat",
    );
    expect(
      body.parts.map((part) => (part.kind === "rule" ? part.name : part.kind)),
    ).toEqual(["digit", "numeral"]);
  });

  /**
   * Folding scans a sequence a fixed number of times, so a long one is no
   * slower per item, whether its run folds or is skipped for being nullable.
   */
  test("a sequence of a hundred thousand items emits", () => {
    const LENGTH = 100_000;
    const flat = (item: (index: number) => Expr): string => {
      const items = Array.from({ length: LENGTH }, (_, index) => item(index));
      const composed = grammar()
        .define("flat", () => sequence(items))
        .compose();
      return write(emit(composed, "flat").text);
    };
    expect(flat(() => literal("a"))).toBe(`a{${LENGTH}}`);
    expect(flat((index) => literal(index % 2 === 0 ? "a" : "b"))).toBe(
      `(?:ab){${LENGTH / 2}}`,
    );
    expect(flat(() => optional(literal("a")))).toBe("a?".repeat(LENGTH));
    expect(
      flat((index) => optional(literal(index % 2 === 0 ? "a" : "b"))),
    ).toBe("a?b?".repeat(LENGTH / 2));
  });
});

describe("the realistic grammar", () => {
  const accepts: readonly (readonly [Realistic, string])[] = [
    ["timestamp", "2026-11-15T09:30:00Z"],
    ["timestamp", "2026-11-15T09:30:00.123+05:30"],
    ["semver", "1.0.0"],
    ["semver", "10.20.30-alpha.1+build.5"],
    ["semver", "0.0.0-0"],
    ["ipv4", "192.168.0.1"],
    ["ipv4", "255.255.255.255"],
    ["ipv4", "0.0.0.0"],
    ["uri", "https://example.com/a/b?q=1#top"],
    ["uri", "s3+x://10.0.0.1:9000/bucket"],
    ["uri", "file:///"],
    [
      "logLine",
      "2026-11-15T09:30:00Z INFO 10.0.0.1 https://example.com/x 1.2.3 user=ada -- signed in",
    ],
  ];
  const rejects: readonly (readonly [Realistic, string])[] = [
    ["timestamp", "2026-11-15 09:30:00Z"],
    ["timestamp", "2026-11-15T09:30:00"],
    ["semver", "1.0"],
    ["semver", "01.0.0"],
    ["semver", "1.0.0-"],
    ["ipv4", "256.0.0.1"],
    ["ipv4", "1.2.3"],
    ["ipv4", "01.2.3.4"],
    ["uri", "https:/example.com"],
    ["uri", "1http://x"],
    ["logLine", "2026-11-15T09:30:00Z TRACE 10.0.0.1 https://x 1.2.3 -- hi"],
  ];

  test.each(accepts)("%s accepts %p", ({ row: [rule, input] }) => {
    expect(toRegExp(realistic.rules[rule]).test(input)).toBe(true);
    expect(new RegExp(toPattern(realistic.rules[rule]), "u").test(input)).toBe(
      true,
    );
  });

  test.each(rejects)("%s rejects %p", ({ row: [rule, input] }) => {
    expect(toRegExp(realistic.rules[rule]).test(input)).toBe(false);
    expect(new RegExp(toPattern(realistic.rules[rule]), "u").test(input)).toBe(
      false,
    );
  });

  test("no emitted pattern has a capturing group", () => {
    for (const { name } of realistic.definitions) {
      const match = new RegExp(
        `${toPattern(realistic.rules[name])}|`,
        "v",
      ).exec("");
      expect([name, attest.definitely(match, name).length]).toEqual([name, 1]);
    }
  });
});

describe("grammars that arrive as data", () => {
  test("a JSON round trip emits the same pattern", () => {
    const parsed = JSON.parse(JSON.stringify(realistic)) as GrammarData;
    expect(toPattern(parsed)).toBe(toPattern(realistic));
    expect(toPattern(enter(parsed, "uri"))).toBe(
      toPattern(realistic.rules.uri),
    );
  });

  test("a grammar with no entry rule throws NoEntryRuleError", () => {
    const data: GrammarData = { definitions: shapes.definitions };
    const instance = initialize();
    for (const call of [
      () => instance.toPattern(data),
      () => instance.toRegExp(data),
      () => instance.toRegExpArguments(data),
      () => instance.toParser(data),
      () => instance.analyze(data),
    ]) {
      const error = attest.throws(AsterError.NoEntryRuleError, call);
      expect(error.name).toBe("@ghostry/aster:NoEntryRuleError");
      expect(error.message).toBe(
        "The grammar has no entry rule. Compose it with one, as "
          + ".compose(name, build), or pass one of its rules, as "
          + "grammar.rules.name.",
      );
    }
  });

  test("an entry that names no rule throws UnknownRuleError", () => {
    const error = attest.throws(AsterError.UnknownRuleError, () =>
      toPattern(enter(shapes, "nope")),
    );
    expect(error.name).toBe("@ghostry/aster:UnknownRuleError");
    expect(error.rule).toBe("nope");
  });

  test("an invalid rule is rejected as .define() would reject it", () => {
    const broken: GrammarData = {
      entry: "loop",
      definitions: [
        { name: "a", body: { kind: "literal", value: "a" } },
        {
          name: "loop",
          body: {
            kind: "repeat",
            min: 0,
            body: { kind: "optional", body: { kind: "reference", name: "a" } },
          },
        },
      ],
    };
    const error = attest.throws(AsterError.NullableQuantifierError, () =>
      toPattern(broken),
    );
    expect(error.rule).toBe("loop");
  });

  test("a duplicate name is rejected", () => {
    const duplicated: GrammarData = {
      entry: "b",
      definitions: [
        { name: "a", body: { kind: "literal", value: "a" } },
        { name: "a", body: { kind: "literal", value: "b" } },
        { name: "b", body: { kind: "reference", name: "a" } },
      ],
    };
    attest.throws(AsterError.DuplicateRuleError, () => toPattern(duplicated));
  });

  test("rules after the entry are not read", () => {
    const later: GrammarData = {
      entry: "a",
      definitions: [
        { name: "a", body: { kind: "literal", value: "a" } },
        { name: "bad", body: { kind: "range", from: "z", to: "a" } },
      ],
    };
    expect(toPattern(later)).toBe("^a$");
  });
});

describe("except", () => {
  const excepts = grammar()
    .define("quote", () => literal('"'))
    .define("char", ({ quote }) => except(quote, literal("\\")))
    .define("string", ({ quote, char }) =>
      sequence([quote, zeroOrMore(char), quote]),
    )
    .define("letters", () => except(union(range("a", "z"), range("A", "Z"))))
    .define("twice", () => except(except(range("a", "c"))))
    .define("any", () => either(except(literal("a")), literal("a")))
    .define("narrow", () => except(range("\u{80}", "\u{10FFFF}")))
    .define("allButQuote", () =>
      either(range("\u{0}", "!"), range("#", "\u{10FFFF}")),
    )
    .define("tail", () => except(literal("\u{10FFFF}")))
    .define("group", () =>
      oneOrMore(either(except(literal("a")), literal("ab"))),
    )
    .compose();

  const cases: readonly (readonly [RuleNames<typeof excepts>, string])[] = [
    ["char", '^[^"\\\\]$'],
    ["string", '^"[^"\\\\]*"$'],
    ["letters", "^[^A-Za-z]$"],
    /** Written as whichever form is shorter, decided by the set alone. */
    ["twice", "^[a-c]$"],
    ["narrow", "^[\\u{0}-\\u{7F}]$"],
    ["allButQuote", '^[^"]$'],
    /** Every code point. */
    ["any", "^[^]$"],
    ["tail", "^[^\\u{10FFFF}]$"],
    ["group", "^(?:[^a]|ab)+$"],
  ];

  test.each(cases)("%s → %s", ({ row: [rule, expected] }) => {
    expect(toPattern(excepts.rules[rule])).toBe(expected);
  });

  const members: readonly (readonly [
    RuleNames<typeof excepts>,
    readonly string[],
    readonly string[],
  ])[] = [
    [
      "char",
      ["a", "😀", "\uD800", "\uDE00", "\n", "\u{0}", "\u{10FFFF}"],
      ['"', "\\", "", "ab", "😀😀"],
    ],
    ["letters", ["0", "_", "é", "😀"], ["a", "Z"]],
    ["any", ["a", "\uD800", "\u{10FFFF}"], ["", "aa"]],
    ["tail", ["\u{10FFFE}", "a"], ["\u{10FFFF}"]],
  ];

  test.each(members)(
    "%s accepts and rejects the same under v and u",
    ({ row: [rule, accepted, rejected] }) => {
      const source = toPattern(excepts.rules[rule]);
      for (const regex of [new RegExp(source, "v"), new RegExp(source, "u")]) {
        for (const input of accepted)
          expect([input, regex.test(input)]).toEqual([input, true]);
        for (const input of rejected)
          expect([input, regex.test(input)]).toEqual([input, false]);
      }
    },
  );

  test("a hundred thousand nested excepts emit one class", () => {
    const DEPTH = 100_000;
    let body: Expr = literal("a");
    for (let level = 0; level < DEPTH; level += 1) body = except(body);
    const composed = grammar()
      .define("deep", () => body)
      .compose();
    expect(toPattern(composed.rules.deep)).toBe("^a$");
  });
});

/**
 * Lowering uses the same explicit-stack fold as the checks, so a body nested
 * far past any call stack still emits. The pattern is not compiled here: a
 * regex engine's own parser is not this library's to bound.
 */
test("a body nested a hundred thousand levels deep emits", () => {
  const DEPTH = 100_000;
  const body = deep(DEPTH);
  const composed = grammar()
    .define("deep", () => body)
    .compose();

  const pattern = toPattern(composed.rules.deep, { anchored: false });
  expect(pattern).toBe(`${"x?".repeat(DEPTH)}ab`);
});
