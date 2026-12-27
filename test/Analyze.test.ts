import { anchors, emit } from "#internal/Emit";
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
  zeroOrMore,
  type Analysis,
  type Attack,
  type GrammarData,
  type PatternOptions,
  type RuleNames,
} from "@ghostry/aster";
import { anyCharacter } from "@ghostry/aster/unicode";
import type { Expr } from "@ghostry/aster/unstable-ir";
import { checkSync } from "recheck";
import { deep } from "./fixtures/deep.ts";
import { enter } from "./fixtures/entry.ts";
import { growth, machine } from "./fixtures/runs.ts";
import { attest, describe, expect, test } from "./index.ts";
import { realistic } from "./stress/Realistic.ts";

/**
 * Every `anchored` a call accepts. Indexing an optional property adds
 * `undefined`, which `exactOptionalPropertyTypes` will not pass back.
 */
type Anchored = Exclude<PatternOptions["anchored"], undefined>;

const { analyze, toPattern, toRegExp, toParser } = initialize({
  allowedComplexity: "exponential",
});

const a = literal("a");
const b = literal("b");

const shapes = grammar()
  .define("letters", () => oneOrMore(range("a", "z")))
  .define("separated", () => sequence([zeroOrMore(a), b, zeroOrMore(a)]))
  .define("anchoredTail", () => sequence([zeroOrMore(a), b]))
  .define("collapsed", () =>
    zeroOrMore(either(range("a", "c"), range("b", "d"))),
  )
  .define("same", () => zeroOrMore(either(a, a)))
  .define("counted", () =>
    zeroOrMore(
      sequence([repeat(literal("ab"), { min: 0, max: 2 }), literal("c")]),
    ),
  )
  .define("twoLoops", () => sequence([zeroOrMore(a), zeroOrMore(a)]))
  .define("threeLoops", () =>
    sequence([zeroOrMore(a), zeroOrMore(a), zeroOrMore(a)]),
  )
  .define("nested", () => oneOrMore(oneOrMore(a)))
  .define("overlapping", () =>
    sequence([zeroOrMore(either(a, literal("aa"))), b]),
  )
  .define("emptyAlternatives", () =>
    zeroOrMore(sequence([either(literal(""), literal("")), a])),
  )
  .define("word", () => oneOrMore(range("a", "z")))
  .define("words", ({ word }) => zeroOrMore(either(word, literal(" "))))
  .define("line", ({ words }) => sequence([literal(">"), words]))
  /**
   * Exponential work before an empty match: the optional body is tried first,
   * so even a search, which succeeds with the empty match, pays for it.
   */
  .define("early", () => optional(sequence([oneOrMore(oneOrMore(a)), b])))
  /**
   * The same behind a `>`. From the `>`, the engine succeeds, by the empty
   * match, but only after the exponential work: a branch that succeeds is still
   * explored up to its success.
   */
  .define("prefixed", () =>
    sequence([literal(">"), optional(sequence([oneOrMore(oneOrMore(a)), b]))]),
  )
  /**
   * Safe only as a search: wherever the slow branch could start, the first
   * branch matches first. Anchored, the first branch fails at the end and the
   * engine falls through to the slow one.
   */
  .define("guarded", () =>
    either(a, sequence([zeroOrMore(either(a, literal("aa"))), b])),
  )
  /**
   * As a search on `aⁿ(ba)ⁿ`, every offset before the first `b` runs the
   * failing first branch in full, quadratic in the `(ba)` loops, before the
   * search moves on and matches the `b`: cubic, though the search loop itself
   * succeeds. Every input that makes the search loop fail lacks a `b`, so the
   * degree is only visible through a loop that succeeds.
   */
  .define("retried", () =>
    either(
      sequence([
        zeroOrMore(a),
        zeroOrMore(literal("ba")),
        zeroOrMore(literal("ba")),
        literal("c"),
      ]),
      b,
    ),
  )
  /**
   * A quoted string whose escapes are `\\` and any character. Excluding the
   * backslash from the plain characters keeps the two alternatives apart;
   * without it, `\\x` is both one escape and two plain characters.
   */
  .define("strict", () =>
    sequence([
      literal('"'),
      zeroOrMore(
        either(
          except(literal('"'), literal("\\")),
          sequence([literal("\\"), except(literal("\n"))]),
        ),
      ),
      literal('"'),
    ]),
  )
  .define("loose", () =>
    sequence([
      literal('"'),
      zeroOrMore(
        either(
          except(literal('"')),
          sequence([literal("\\"), except(literal("\n"))]),
        ),
      ),
      literal('"'),
    ]),
  )
  /**
   * Accepts every code point, so no single character makes it fail: the
   * attack's suffix has to come from the look-ahead.
   */
  .define("anything", () =>
    sequence([
      zeroOrMore(either(a, literal("aa"))),
      range("\u0000", "\u{10FFFF}"),
    ]),
  )
  /**
   * Two rules with the same text, which the pattern folds together:
   * `(?:\.[a-z]+){2}` and `(?:[a-z]+){4}`. The copies cost what they would
   * written out, so only the second, with nothing between its loops, is slow.
   */
  .define("label", () => sequence([literal("."), oneOrMore(range("a", "z"))]))
  .define("suffix", () => sequence([literal("."), oneOrMore(range("a", "z"))]))
  .define("foldedApart", ({ label, suffix }) => sequence([label, suffix]))
  .define("foldedTogether", ({ word, letters }) =>
    sequence([word, letters, word, letters]),
  )
  .compose();

type Shape = RuleNames<typeof shapes>;

describe("verdicts", () => {
  const cases: readonly (readonly [
    Shape,
    Analysis["complexity"],
    number,
    string,
  ])[] = [
    /** A single loop, or loops a separator keeps apart. */
    ["letters", "linear", 0, ""],
    ["separated", "linear", 0, ""],
    ["anchoredTail", "linear", 0, ""],
    /**
     * Overlapping alternatives of one character collapse into one class, so the
     * engine has one path; `same` is `a*`.
     */
    ["collapsed", "linear", 0, ""],
    ["same", "linear", 0, ""],
    /**
     * A counter takes each count one way: `(?:ab){0,2}` is `(?:ab(?:ab)?)?`,
     * never `(?:ab)?(?:ab)?`, which would split `ab` two ways per iteration.
     */
    ["counted", "linear", 0, ""],
    /** Adjacent loops over the same characters. */
    ["twoLoops", "polynomial", 2, "twoLoops"],
    ["threeLoops", "polynomial", 3, "threeLoops"],
    /** Loops that can split one run of input many ways. */
    ["nested", "exponential", 0, "nested"],
    ["overlapping", "exponential", 0, "overlapping"],
    /** Two empty alternatives are two paths the engine tries. */
    ["emptyAlternatives", "exponential", 0, "emptyAlternatives"],
    /** The finding names the innermost rule holding the ambiguity. */
    ["line", "exponential", 0, "words"],
    ["early", "exponential", 0, "early"],
    ["prefixed", "exponential", 0, "prefixed"],
    ["guarded", "exponential", 0, "guarded"],
    ["anything", "exponential", 0, "anything"],
    /** An except is the class the engine runs, overlaps included. */
    ["strict", "linear", 0, ""],
    ["loose", "exponential", 0, "loose"],
    /** A run the pattern folds is as many loops as it has copies. */
    ["foldedApart", "linear", 0, ""],
    ["foldedTogether", "polynomial", 4, "foldedTogether"],
  ];

  test.each(cases)("%s is %s", ({ row: [rule, complexity, degree, where] }) => {
    const found = analyze(shapes.rules[rule]);
    expect(found.complexity).toBe(complexity);
    if (found.complexity === "linear") return;
    expect(found.rule).toBe(where);
    if (found.complexity === "polynomial") expect(found.degree).toBe(degree);
  });

  /**
   * A search stops at its first match, so an ambiguity only costs time where
   * every path through it fails. A search also retries at every offset, which
   * adds a degree where nothing matches: `a*b` is linear anchored and quadratic
   * as a search.
   */
  const searches: readonly (readonly [
    Shape,
    Analysis["complexity"],
    number,
  ])[] = [
    ["letters", "linear", 0],
    ["twoLoops", "linear", 0],
    ["nested", "linear", 0],
    ["guarded", "linear", 0],
    ["anything", "linear", 0],
    ["anchoredTail", "polynomial", 2],
    ["early", "exponential", 0],
    ["prefixed", "exponential", 0],
    ["retried", "polynomial", 3],
  ];

  test.each(searches)(
    "as a search, %s is %s",
    ({ row: [rule, complexity, degree] }) => {
      const found = analyze(shapes.rules[rule], { anchored: false });
      expect(found.complexity).toBe(complexity);
      if (found.complexity === "linear") return;
      expect(found.exact).toBe(true);
      if (found.complexity === "polynomial") expect(found.degree).toBe(degree);
    },
  );

  /**
   * Pinned only at the start, a pattern is tried once and stops at its first
   * match, so it is never slower than as a search, and loses the search's extra
   * degree. Pinned only at the end, it is retried at every offset and succeeds
   * only at the end, so every loop that can fail to reach it costs a degree: a
   * single `[a-z]+` is quadratic.
   */
  const pinned: readonly (readonly [
    Shape,
    "start" | "end",
    Analysis["complexity"],
    number,
  ])[] = [
    ["twoLoops", "start", "linear", 0],
    ["nested", "start", "linear", 0],
    ["guarded", "start", "linear", 0],
    ["anchoredTail", "start", "linear", 0],
    ["retried", "start", "polynomial", 2],
    ["early", "start", "exponential", 0],
    ["letters", "end", "polynomial", 2],
    ["anchoredTail", "end", "polynomial", 2],
    ["twoLoops", "end", "polynomial", 3],
    ["guarded", "end", "exponential", 0],
    ["nested", "end", "exponential", 0],
  ];

  test.each(pinned)(
    "anchored: %p, %s is %s",
    ({ row: [rule, anchored, complexity, degree] }) => {
      const found = analyze(shapes.rules[rule], { anchored });
      expect(found.complexity).toBe(complexity);
      if (found.complexity === "linear") return;
      expect(found.exact).toBe(true);
      if (found.complexity === "polynomial") expect(found.degree).toBe(degree);
    },
  );

  test("the folded shapes are folded", () => {
    expect(toPattern(shapes.rules.foldedApart)).toBe("^(?:\\.[a-z]+){2}$");
    expect(toPattern(shapes.rules.foldedTogether)).toBe("^(?:[a-z]+){4}$");
  });

  test("every rule of the realistic grammar is linear", () => {
    const slow = realistic.definitions
      .filter(
        ({ name }) => analyze(realistic.rules[name]).complexity !== "linear",
      )
      .map(({ name }) => name);
    expect(slow).toEqual([]);
  });
});

/**
 * Run `regex` on the attack with the pump repeated `n` times, growing `n` until
 * one match takes longer than `threshold` milliseconds or `n` passes `limit`.
 * `grow` is how `n` increases: by a little for an exponential pattern, so one
 * step can never hang the test, and by doubling for a polynomial one.
 */
function slowsAt(
  regex: Pick<RegExp, "test">,
  { prefix, pump, suffix }: Attack,
  grow: (n: number) => number,
  limit: number,
  threshold = 25,
): number | undefined {
  for (let n = 1; n <= limit; n = grow(n)) {
    const input = prefix + pump.repeat(n) + suffix;
    const started = performance.now();
    regex.test(input);
    if (performance.now() - started > threshold) return n;
  }
  return undefined;
}

/**
 * The attack strings are real: the engine's time blows up on them, at sizes
 * where a linear pattern would take microseconds, and the parser stays fast.
 */
describe("attacks", () => {
  const vulnerable = (rule: Shape, anchored: Anchored = true): Attack => {
    const found = analyze(shapes.rules[rule], { anchored });
    if (found.complexity === "linear") throw new Error(`${rule} is linear`);
    return found.attack;
  };

  test.each([
    "nested",
    "overlapping",
    "emptyAlternatives",
    "line",
    "early",
    "anything",
  ] as const)("%s is exponential in the engine", ({ row: rule }) => {
    const attack = vulnerable(rule);
    const regex = toRegExp(shapes.rules[rule]);
    expect(slowsAt(regex, attack, (n) => n + 1, 60)).toBeDefined();
    const parse = toParser(shapes.rules[rule]);
    const started = performance.now();
    parse(attack.prefix + attack.pump.repeat(10_000) + attack.suffix);
    expect(performance.now() - started).toBeLessThan(1_000);
  });

  test("twoLoops is superlinear in the engine", () => {
    const attack = vulnerable("twoLoops");
    expect(
      slowsAt(toRegExp(shapes.rules.twoLoops), attack, (n) => n * 2, 1 << 20),
    ).toBeDefined();
  });

  test("as a search, early is exponential in the engine", () => {
    const attack = vulnerable("early", false);
    const regex = toRegExp(shapes.rules.early, { anchored: false });
    expect(slowsAt(regex, attack, (n) => n + 1, 60)).toBeDefined();
  });

  test("as a search, retried is superlinear in the engine", () => {
    const attack = vulnerable("retried", false);
    const regex = toRegExp(shapes.rules.retried, { anchored: false });
    expect(slowsAt(regex, attack, (n) => n * 2, 1 << 20)).toBeDefined();
  });

  test("as a search, anchoredTail is superlinear in the engine", () => {
    const attack = vulnerable("anchoredTail", false);
    const regex = toRegExp(shapes.rules.anchoredTail, { anchored: false });
    expect(slowsAt(regex, attack, (n) => n * 2, 1 << 20)).toBeDefined();
  });

  test('anchored: "start", early is exponential in the engine', () => {
    const attack = vulnerable("early", "start");
    const regex = toRegExp(shapes.rules.early, { anchored: "start" });
    expect(slowsAt(regex, attack, (n) => n + 1, 60)).toBeDefined();
  });

  test('anchored: "end", letters is superlinear in the engine', () => {
    const attack = vulnerable("letters", "end");
    const regex = toRegExp(shapes.rules.letters, { anchored: "end" });
    expect(slowsAt(regex, attack, (n) => n * 2, 1 << 20)).toBeDefined();
    expect(
      slowsAt(toRegExp(shapes.rules.letters), attack, (n) => n * 2, 1 << 20),
    ).toBeUndefined();
  });

  test("a linear pattern does not slow on the same input", () => {
    const attack = vulnerable("twoLoops");
    expect(
      slowsAt(toRegExp(shapes.rules.letters), attack, (n) => n * 2, 1 << 20),
    ).toBeUndefined();
  });
});

/**
 * recheck is an independent ReDoS checker, with an automaton-based mode that
 * models match priority the way the analysis does, so the two must agree
 * exactly, anchored at either end, both, or neither. As a search the
 * priority-free fallback disagrees: an unanchored `[a-z]+` stops at its first
 * match, and only priority shows it, so the fallback reports the search loop's
 * extra degree.
 *
 * recheck takes seconds on patterns of several hundred characters, so the
 * realistic grammar is compared on its shorter rules.
 */
describe("agreement with recheck", () => {
  const severity = (complexity: string): number =>
    complexity === "exponential" ? 2 : complexity === "polynomial" ? 1 : 0;

  /**
   * `[ours, recheck's]` as severity and degree, or `undefined` if recheck gave
   * no answer.
   */
  const compare = (
    grammar: GrammarData,
    rule: string,
    anchored: Anchored,
    instance = initialize({ allowedComplexity: "exponential" }),
  ) => {
    const mine: Analysis = instance.analyze(enter(grammar, rule), { anchored });
    const pattern = toPattern(enter(grammar, rule), { anchored });
    const theirs = checkSync(pattern, "u", { checker: "automaton" });
    if (theirs.status === "unknown") return undefined;
    return {
      rule,
      anchored,
      ours: [
        severity(mine.complexity),
        mine.complexity === "polynomial" ? mine.degree : 0,
      ],
      theirs: [
        severity(theirs.complexity.type),
        theirs.complexity.type === "polynomial" ? theirs.complexity.degree : 0,
      ],
    };
  };
  const differs = (result: ReturnType<typeof compare>): boolean =>
    result !== undefined
    && JSON.stringify(result.ours) !== JSON.stringify(result.theirs);
  const unsound = (result: ReturnType<typeof compare>): boolean =>
    result !== undefined
    && (result.ours[0] ?? 0) * 100 + (result.ours[1] ?? 0)
      < (result.theirs[0] ?? 0) * 100 + (result.theirs[1] ?? 0);

  test.each([true, false, "start", "end"] as const)(
    "anchored: %p, every shape agrees",
    ({ row }) => {
      const results = shapes.definitions.map(({ name }) =>
        compare(shapes, name, row),
      );
      expect(results.filter(differs)).toEqual([]);
    },
  );

  /**
   * One test per anchoring, since recheck takes most of a second on some of
   * these rules, and all four anchorings together can outlast the default
   * timeout on CI.
   */
  test.each([true, false, "start", "end"] as const)(
    "anchored: %p, the realistic grammar's shorter rules agree",
    ({ row }) => {
      const results = realistic.definitions
        .filter(({ name }) => toPattern(realistic.rules[name]).length < 200)
        .map(({ name }) => compare(realistic, name, row));
      expect(results.filter(differs)).toEqual([]);
      expect(
        results.filter((result) => result !== undefined).length,
      ).toBeGreaterThan(20);
    },
  );

  test("without the exact pass, a search is at least as severe", () => {
    const sound = initialize({
      allowedComplexity: "exponential",
      analysisBudget: 0,
    });
    const results = shapes.definitions.map(({ name }) =>
      compare(shapes, name, false, sound),
    );
    expect(results.filter(unsound)).toEqual([]);
    expect(results.filter(differs).length).toBeGreaterThan(0);
  });
});

describe("allowedComplexity", () => {
  test("by default, any superlinear pattern throws", () => {
    const strict = initialize();
    const error = attest.throws(AsterError.VulnerablePatternError, () =>
      strict.toPattern(shapes.rules.twoLoops),
    );
    expect(error.name).toBe("@ghostry/aster:VulnerablePatternError");
    expect(error.rule).toBe("twoLoops");
    expect(error.analysis).toMatchObject({
      complexity: "polynomial",
      degree: 2,
    });
    expect(error.message).toContain('rule "twoLoops"');
    expect(error.message).toContain("toParser()");
    attest.throws(AsterError.VulnerablePatternError, () =>
      strict.toRegExp(shapes.rules.nested),
    );
    attest.throws(AsterError.VulnerablePatternError, () =>
      strict.toRegExpArguments(shapes.rules.nested),
    );
    expect(strict.toPattern(shapes.rules.letters)).toBe("^[a-z]+$");
  });

  test("the message names an inner rule where the ambiguity is", () => {
    const error = attest.throws(AsterError.VulnerablePatternError, () =>
      initialize().toPattern(shapes.rules.line),
    );
    expect(error.message).toContain("exponential time");
    expect(error.message).toContain('in rule "words"');
  });

  test('"polynomial" allows polynomial patterns but not exponential ones', () => {
    const relaxed = initialize({ allowedComplexity: "polynomial" });
    expect(relaxed.toPattern(shapes.rules.twoLoops)).toBe("^a*a*$");
    attest.throws(AsterError.VulnerablePatternError, () =>
      relaxed.toPattern(shapes.rules.nested),
    );
  });

  test('"exponential" allows everything, and analyze reports either way', () => {
    const open = initialize({ allowedComplexity: "exponential" });
    expect(open.toPattern(shapes.rules.nested)).toBe("^(?:a+)+$");
    expect(initialize().analyze(shapes.rules.nested).complexity).toBe(
      "exponential",
    );
  });

  test("a search is judged as a search", () => {
    const strict = initialize();
    expect(strict.toPattern(shapes.rules.anchoredTail)).toBe("^a*b$");
    attest.throws(AsterError.VulnerablePatternError, () =>
      strict.toPattern(shapes.rules.anchoredTail, { anchored: false }),
    );
  });

  test("the parser is available for every grammar", () => {
    const parse = initialize().toParser(shapes.rules.nested);
    expect(parse("aaa").ok).toBe(true);
  });

  test("an unknown setting throws rather than falling back", () => {
    const error = attest.throws(AsterError.InvalidConfigError, () =>
      // @ts-expect-error `sometimes` is not a setting
      initialize({ allowedComplexity: "sometimes" }),
    );
    expect(error.name).toBe("@ghostry/aster:InvalidConfigError");
    expect([error.option, error.value]).toEqual([
      "allowedComplexity",
      "sometimes",
    ]);
  });
});

/**
 * `(?:a[ab]{n}a|a|b)*`: whether a state inside the counter succeeds depends on
 * which of the next `n` characters are `a`, so the look-ahead needs about 2ⁿ
 * states. Exact for `n = 10` takes about 420,000 steps.
 */
const blowup = (n: number) =>
  grammar()
    .define("blowup", () =>
      zeroOrMore(either(sequence([a, repeat(either(a, b), n), a]), a, b)),
    )
    .compose();

/**
 * `[ab]{0,n}` before that loop. Any of its `n` states can succeed along with
 * the loop, so every look-ahead holds hundreds of states.
 */
const crowded = (n: number) =>
  grammar().compose("crowded", () =>
    sequence([
      repeat(either(a, b), { min: 0, max: n }),
      zeroOrMore(either(sequence([a, repeat(either(a, b), 40), a]), a, b)),
    ]),
  );

/**
 * Three loops and an `either` to a unit, all overlapping the ones after them.
 * Four units have about 1,600 look-aheads, and with them 960 loops in the graph
 * the exact pass searches, few pairs of which can be linked.
 */
const crossing = (units: number) => {
  const high = "\u{D83D}";
  const step = [except(range("b", high)), zeroOrMore(range(".", high))];
  const choice = either(
    b,
    literal("b."),
    literal("abb"),
    repeat(either(literal("a.a"), literal(`.${high}b`)), { min: 1, max: 3 }),
    except(range("a", high)),
    repeat(literal(`${high}.`), { min: 1, max: 2 }),
    optional(range("a", high)),
  );
  return grammar().compose("crossing", () =>
    sequence(
      Array.from({ length: units }, () => [
        ...step,
        ...step,
        ...step,
        choice,
      ]).flat(),
    ),
  );
};

describe("analysisBudget", () => {
  /**
   * Each of these takes ten seconds or more when the budget misses some of the
   * work, and well under one when it counts all of it.
   */
  const bounded: ReadonlyArray<
    readonly [
      string,
      ReturnType<typeof crowded> | ReturnType<typeof crossing>,
      Anchored,
      object,
    ]
  > = [
    [
      "hundreds of states in a look-ahead",
      crowded(300),
      true,
      { complexity: "exponential", exact: false },
    ],
    [
      "many loops in a row",
      crossing(4),
      "end",
      { complexity: "polynomial", degree: 13 },
    ],
    ["many loops in a search", crossing(6), false, { complexity: "linear" }],
  ];

  test.each(bounded)(
    "bounds the time %s take",
    ({ row: [, grammar, anchored, finding] }) => {
      const started = performance.now();
      const found = analyze(grammar, { anchored });
      expect(performance.now() - started).toBeLessThan(3_000);
      expect(found).toMatchObject(finding);
    },
  );

  test("many loops in a row are exact with enough budget, quickly", () => {
    const unbounded = initialize({ analysisBudget: Infinity });
    const started = performance.now();
    expect(unbounded.analyze(crossing(4))).toMatchObject({
      complexity: "polynomial",
      degree: 12,
      exact: true,
    });
    expect(performance.now() - started).toBeLessThan(5_000);
  });

  test("past the default budget, the priority-free finding stands, quickly", () => {
    const started = performance.now();
    const found = analyze(blowup(16).rules.blowup);
    expect(performance.now() - started).toBeLessThan(2_000);
    expect(found).toMatchObject({ complexity: "exponential", exact: false });
    const error = attest.throws(AsterError.VulnerablePatternError, () =>
      initialize().toPattern(blowup(16).rules.blowup),
    );
    expect(error.analysis.exact).toBe(false);
    expect(error.message).toContain("analysisBudget");
  });

  test("a larger budget makes the same finding exact", () => {
    const grammar = blowup(10);
    const small = initialize({ analysisBudget: 50_000 });
    const large = initialize({ analysisBudget: 600_000 });
    expect(small.analyze(grammar.rules.blowup)).toMatchObject({ exact: false });
    expect(large.analyze(grammar.rules.blowup)).toMatchObject({ exact: true });
    expect(
      initialize({ analysisBudget: Infinity }).analyze(grammar.rules.blowup),
    ).toMatchObject({ exact: true });
  });

  test("an exact finding's message does not mention the budget", () => {
    const error = attest.throws(AsterError.VulnerablePatternError, () =>
      initialize().toPattern(shapes.rules.nested),
    );
    expect(error.analysis.exact).toBe(true);
    expect(error.message).not.toContain("analysisBudget");
  });

  test("0 skips the exact pass", () => {
    const sound = initialize({ analysisBudget: 0 });
    expect(
      sound.analyze(shapes.rules.letters, { anchored: false }),
    ).toMatchObject({ complexity: "polynomial", degree: 2, exact: false });
    expect(analyze(shapes.rules.letters, { anchored: false }).complexity).toBe(
      "linear",
    );
  });

  test.each([-1, 1.5, Number.NaN, -Infinity, "10"] as const)(
    "%p throws rather than falling back",
    ({ row }) => {
      const error = attest.throws(AsterError.InvalidConfigError, () =>
        // @ts-expect-error a string is not a budget
        initialize({ analysisBudget: row }),
      );
      expect(error.option).toBe("analysisBudget");
      expect(error.value).toBe(row);
    },
  );

  const cycle: { self?: unknown } = {};
  cycle.self = cycle;

  /**
   * `JSON.stringify` throws on a bigint or a cycle, which would replace this
   * error with a `TypeError`, and `String` prints a function's source.
   */
  const shown: ReadonlyArray<readonly [unknown, string]> = [
    [5n, "5n"],
    [cycle, "an object"],
    [[10], "an array"],
    [() => 10, "a function"],
    [Symbol("budget"), "Symbol(budget)"],
    ["10", '"10"'],
    [Number.NaN, "NaN"],
    [true, "true"],
  ];

  test.each(shown)("%p is reported as %s", ({ row: [value, text] }) => {
    const error = attest.throws(AsterError.InvalidConfigError, () =>
      // @ts-expect-error none of these is a budget
      initialize({ analysisBudget: value }),
    );
    expect(error.message).toBe(
      `initialize() does not accept ${text} for "analysisBudget".`,
    );
  });
});

/**
 * A regex with `g` or `y` runs one match after another: `replace` and
 * `matchAll` search again from where each match ended, and a tokenizer calls
 * `exec` at `lastIndex` in a loop. The safety check covers the whole run. The
 * verdicts are checked against `cost` in `fixtures/runs.ts`, which counts the
 * steps a backtracking engine takes on the emitted structure: on a finding's
 * attack it grows with the degree found, and where the analysis says linear, it
 * grows linearly even on the priority-free analysis's attack, the input most
 * likely to be slow.
 */
const repeats = grammar()
  .define("scan", () =>
    sequence([a, optional(sequence([zeroOrMore(anyCharacter), b]))]),
  )
  .define("letters", () => oneOrMore(range("a", "z")))
  .define("maybeLetters", () => zeroOrMore(range("a", "z")))
  .define("tail", () => sequence([zeroOrMore(a), b]))
  .define("twoRuns", () => sequence([oneOrMore(a), oneOrMore(a)]))
  .define("inner", () => sequence([zeroOrMore(a), zeroOrMore(a), b]))
  .define("cubic", ({ inner }) => sequence([a, optional(inner)]))
  .compose();

type Repeat = RuleNames<typeof repeats>;
type Repetition = "once" | "global" | "sticky";

const repetitionOptions = (repetition: Repetition) => ({
  global: repetition === "global",
  sticky: repetition === "sticky",
});

describe("repeated runs", () => {
  const sound = initialize({
    allowedComplexity: "exponential",
    analysisBudget: 0,
  });
  /**
   * Each rule's degree once, global, and sticky, `1` for linear, with the start
   * unpinned (a pinned start matches once whatever the flags).
   */
  const verdicts: readonly (readonly [
    Repeat,
    "end" | false,
    readonly [number, number, number],
  ])[] = [
    ["scan", false, [1, 2, 2]],
    ["scan", "end", [2, 2, 1]],
    ["letters", false, [1, 1, 1]],
    ["letters", "end", [2, 2, 1]],
    ["maybeLetters", false, [1, 1, 1]],
    ["maybeLetters", "end", [2, 2, 1]],
    ["tail", false, [2, 2, 1]],
    ["tail", "end", [2, 2, 1]],
    ["twoRuns", false, [1, 1, 1]],
    ["twoRuns", "end", [3, 3, 2]],
    ["cubic", false, [2, 3, 3]],
    ["cubic", "end", [3, 3, 2]],
  ];

  test.each(verdicts)(
    "%s, anchored: %p, is %p once, global, and sticky",
    ({ row: [rule, anchored, expected] }) => {
      const found = (["once", "global", "sticky"] as const).map(
        (repetition) => {
          const verdict = analyze(repeats.rules[rule], {
            anchored,
            ...repetitionOptions(repetition),
          });
          return verdict.complexity === "polynomial"
            ? verdict.degree
            : verdict.complexity === "linear"
              ? 1
              : Infinity;
        },
      );
      expect(found).toEqual([...expected]);
    },
  );

  test.each(verdicts)(
    "%s, anchored: %p, costs what the analysis says",
    ({ row: [rule, anchored] }) => {
      const run = machine(emit(repeats, rule).node);
      const ends = anchors(anchored);
      for (const repetition of ["once", "global", "sticky"] as const) {
        const options = { anchored, ...repetitionOptions(repetition) };
        const found = analyze(repeats.rules[rule], options);
        const witness =
          found.complexity === "linear"
            ? sound.analyze(repeats.rules[rule], options)
            : found;
        if (witness.complexity === "linear") continue;
        const measured = Math.round(
          growth(run, witness.attack, ends, repetition, 64),
        );
        /**
         * The priority-free attack can match quickly, so a linear verdict only
         * bounds its growth.
         */
        if (found.complexity === "linear")
          expect([repetition, measured <= 1]).toEqual([repetition, true]);
        else
          expect([repetition, measured]).toEqual([
            repetition,
            found.complexity === "polynomial" ? found.degree : Infinity,
          ]);
      }
    },
  );

  test("a pinned start matches once, whatever the flags", () => {
    for (const rule of ["scan", "cubic", "tail"] as const)
      for (const anchored of [true, "start"] as const) {
        const once = analyze(repeats.rules[rule], { anchored });
        for (const options of [
          { global: true },
          { sticky: true },
          { global: true, sticky: true },
        ])
          expect(analyze(repeats.rules[rule], { anchored, ...options })).toBe(
            once,
          );
      }
  });

  test("a global or sticky run is never faster than one match, nor slower than the priority-free bound", () => {
    const rank = (found: Analysis): number =>
      found.complexity === "exponential"
        ? 1_000
        : found.complexity === "polynomial"
          ? found.degree
          : 1;
    const out: unknown[] = [];
    for (const source of [shapes, repeats])
      for (const { name } of source.definitions)
        for (const anchored of [false, "end"] as const) {
          const rule = enter(source, name);
          const once = rank(analyze(rule, { anchored }));
          const bound = rank(sound.analyze(rule, { anchored }));
          const global = rank(analyze(rule, { anchored, global: true }));
          const sticky = rank(analyze(rule, { anchored, sticky: true }));
          if (!(once <= global && global <= bound && sticky <= bound))
            out.push({ name, anchored, once, global, sticky, bound });
        }
    expect(out).toEqual([]);
  });

  test("a finding through restarts names the rule the pattern is for", () => {
    const once = analyze(repeats.rules.cubic, { anchored: false });
    const global = analyze(repeats.rules.cubic, {
      anchored: false,
      global: true,
    });
    expect([once, global]).toMatchObject([
      { rule: "inner" },
      { rule: "cubic" },
    ]);
  });

  test("global attacks slow replace, and sticky ones an exec loop", () => {
    const options = { anchored: false, global: true } as const;
    const attack = (rule: Repeat, sticky = false) => {
      const found = analyze(repeats.rules[rule], { ...options, sticky });
      if (found.complexity === "linear") throw new Error(`${rule} is linear`);
      return found.attack;
    };
    /**
     * The whole run as one call, for `slowsAt` to time.
     */
    const replacing = (regex: RegExp) => ({
      test: (input: string) => input.replace(regex, "") !== input,
    });
    const looping = (regex: RegExp) => ({
      test: (input: string) => {
        regex.lastIndex = 0;
        while (regex.lastIndex < input.length && regex.exec(input) !== null);
        return true;
      },
    });
    const scan = toRegExp(repeats.rules.scan, options);
    expect(scan.flags).toBe("gv");
    expect(
      slowsAt(replacing(scan), attack("scan"), (n) => n * 2, 1 << 20),
    ).toBeDefined();
    expect(
      slowsAt(
        toRegExp(repeats.rules.scan, { anchored: false }),
        attack("scan"),
        (n) => n * 2,
        1 << 20,
      ),
    ).toBeUndefined();
    const cubic = toRegExp(repeats.rules.cubic, {
      anchored: false,
      sticky: true,
    });
    expect(cubic.flags).toBe("vy");
    expect(
      slowsAt(looping(cubic), attack("cubic", true), (n) => n * 2, 1 << 16),
    ).toBeDefined();
    expect(
      slowsAt(
        replacing(toRegExp(repeats.rules.letters, options)),
        attack("scan"),
        (n) => n * 2,
        1 << 20,
      ),
    ).toBeUndefined();
  });

  test("the default check refuses what is only slow repeated", () => {
    const strict = initialize();
    expect(strict.toPattern(repeats.rules.scan, { anchored: false })).toBe(
      "a(?:[^]*b)?",
    );
    for (const options of [{ global: true }, { sticky: true }]) {
      const error = attest.throws(AsterError.VulnerablePatternError, () =>
        strict.toRegExp(repeats.rules.scan, { anchored: false, ...options }),
      );
      expect(error.rule).toBe("scan");
    }
  });

  test.each([
    ["global", "yes"],
    ["global", 1],
    ["sticky", null],
    ["sticky", "true"],
  ] as const)("%s: %p throws", ({ row: [option, value] }) => {
    const options = { [option]: value } as unknown as PatternOptions;
    for (const call of [
      () => toPattern(repeats.rules.scan, options),
      () => toRegExp(repeats.rules.scan, options),
      () => initialize().toRegExpArguments(repeats.rules.scan, options),
      () => analyze(repeats.rules.scan, options),
    ]) {
      const error = attest.throws(AsterError.InvalidOptionError, call);
      expect(error.name).toBe("@ghostry/aster:InvalidOptionError");
      expect([error.option, error.value]).toEqual([option, value]);
      expect(error.message).toBe(
        `toPattern(), toRegExp(), toRegExpArguments(), and analyze() `
          + `do not accept ${JSON.stringify(value)} for "${option}".`,
      );
    }
  });
});

/**
 * Under `u` and `v`, a lone high surrogate written right before a lone low one
 * is read as one code point, so no input has the two in a row. A pattern that
 * needs them that way never matches there, and an ambiguity that needs them is
 * not one: the look-ahead rules the pair out, so verdicts and attacks are about
 * inputs that exist.
 */
describe("surrogates", () => {
  const high = literal("\uD83D");
  const low = literal("\uDE00");
  const halves = grammar()
    .define("highThenLow", () => oneOrMore(sequence([high, high, high, low])))
    .define("lowThenHigh", () => oneOrMore(sequence([low, high])))
    .define("pairs", () =>
      zeroOrMore(either(sequence([high, low]), sequence([high, low]))),
    )
    .define("highs", () => zeroOrMore(either(high, sequence([high, high]))))
    .define("lowsThenHigh", () =>
      sequence([zeroOrMore(either(low, sequence([low, low]))), high]),
    )
    .compose();
  type Half = RuleNames<typeof halves>;

  test.each([
    ["highThenLow", "end", "linear"],
    ["lowThenHigh", "end", "linear"],
    ["pairs", true, "linear"],
    ["pairs", "end", "linear"],
    ["highs", true, "exponential"],
    ["lowsThenHigh", true, "exponential"],
  ] as const satisfies readonly (readonly [Half, Anchored, string])[])(
    "%s, anchored: %p, is %s",
    ({ row: [rule, anchored, complexity] }) => {
      expect(analyze(halves.rules[rule], { anchored }).complexity).toBe(
        complexity,
      );
    },
  );

  test("a pair the engine reads as one code point never matches", () => {
    const regex = toRegExp(halves.rules.pairs);
    expect(regex.test("\uD83D\uDE00")).toBe(false);
    expect(regex.test("")).toBe(true);
  });

  test("attacks keep the halves apart, so they are slow in the engine", () => {
    for (const rule of ["highs", "lowsThenHigh"] as const) {
      const found = analyze(halves.rules[rule]);
      if (found.complexity === "linear") throw new Error(`${rule} is linear`);
      const { prefix, pump, suffix } = found.attack;
      const input = prefix + pump + pump + suffix;
      expect(/[\uD800-\uDBFF][\uDC00-\uDFFF]/.test(input)).toBe(false);
      expect(
        slowsAt(toRegExp(halves.rules[rule]), found.attack, (n) => n + 1, 60),
      ).toBeDefined();
    }
  });

  test("where every set takes all surrogates or none, nothing changes", () => {
    const any = grammar().compose("any", () =>
      sequence([zeroOrMore(anyCharacter), zeroOrMore(anyCharacter), b]),
    );
    expect(analyze(any)).toMatchObject({ complexity: "polynomial", degree: 2 });
  });
});

describe("caching", () => {
  test("a composed grammar's analysis is computed once", () => {
    const instance = initialize();
    expect(instance.analyze(shapes.rules.nested)).toBe(
      instance.analyze(shapes.rules.nested),
    );
  });

  test("a grammar and its rules share analyses", () => {
    const instance = initialize();
    const composed = grammar()
      .define("letter", () => range("a", "z"))
      .compose("word", ({ letter }) => oneOrMore(letter));
    expect(instance.analyze(composed)).toBe(
      instance.analyze(composed.rules.word),
    );
    expect(instance.analyze(composed.rules.letter)).toBe(
      instance.analyze(composed.rules.word.rules.letter),
    );
  });

  test("define freezes a hand-built body, so the cache cannot go stale", () => {
    const body = { kind: "literal", value: "a" } as const;
    const composed = grammar()
      .define("rule", () => body)
      .compose();
    expect(Object.isFrozen(composed.definitions[0]?.body)).toBe(true);
  });

  test("each anchoring is cached apart", () => {
    const instance = initialize({ allowedComplexity: "exponential" });
    const verdicts = () =>
      ([true, "start", "end", false] as const).map((anchored) => {
        const found = instance.analyze(shapes.rules.twoLoops, { anchored });
        return found.complexity === "polynomial"
          ? found.degree
          : found.complexity;
      });
    expect(verdicts()).toEqual([2, "linear", 3, "linear"]);
    expect(verdicts()).toEqual([2, "linear", 3, "linear"]);
  });

  test("each repetition is cached apart", () => {
    const instance = initialize({ allowedComplexity: "exponential" });
    const verdicts = () =>
      [{}, { global: true }, { sticky: true }].map((options) => {
        const found = instance.analyze(repeats.rules.cubic, {
          anchored: false,
          ...options,
        });
        return found.complexity === "polynomial"
          ? found.degree
          : found.complexity;
      });
    expect(verdicts()).toEqual([2, 3, 3]);
    expect(verdicts()).toEqual([2, 3, 3]);
    expect(
      instance.analyze(repeats.rules.cubic, { anchored: false, global: true }),
    ).toBe(
      instance.analyze(repeats.rules.cubic, { anchored: false, global: true }),
    );
  });

  test("a rule whose name starts with an anchor has its own entry", () => {
    const tail = () => sequence([zeroOrMore(a), b]);
    const composed = grammar()
      .define("tail", tail)
      .define("^tail", tail)
      .define("^$tail", tail)
      .compose();
    const instance = initialize();
    expect(instance.analyze(composed.rules.tail).complexity).toBe("linear");
    for (const anchored of [false, "end"] as const)
      expect(
        instance.analyze(composed.rules["^tail"], { anchored }),
      ).toMatchObject({ complexity: "polynomial", degree: 2 });
    expect(
      instance.analyze(composed.rules["^$tail"], { anchored: "end" }),
    ).toMatchObject({ complexity: "polynomial", degree: 2 });
  });

  test("a grammar that arrived as data is analyzed every time", () => {
    const instance = initialize({ allowedComplexity: "exponential" });
    const data = JSON.parse(JSON.stringify(shapes)) as GrammarData;
    expect(instance.analyze(enter(data, "letters")).complexity).toBe("linear");
    const letters = data.definitions.find(({ name }) => name === "letters");
    if (letters === undefined) throw new Error("no letters");
    Object.assign(letters, { body: oneOrMore(oneOrMore(range("a", "z"))) });
    expect(instance.analyze(enter(data, "letters")).complexity).toBe(
      "exponential",
    );
  });
});

/**
 * The analysis walks the pattern with explicit stacks and computes ε-closures
 * only where a search needs them, so a body nested 10⁵ levels deep analyzes,
 * and the run of 10⁵ optionals in `deep` costs linear time rather than the
 * quadratic number of skip edges it has.
 */
describe("size", () => {
  test("a body nested a hundred thousand levels deep is analyzed", () => {
    const body = deep(100_000);
    const composed = grammar()
      .define("deep", () => body)
      .compose();
    expect(initialize().analyze(composed.rules.deep).complexity).toBe("linear");
  });

  test("so is one nested a hundred thousand groups deep", () => {
    let body: Expr = literal("b");
    for (let level = 0; level < 100_000; level += 1)
      body = optional(sequence([a, body]));
    const nested = body;
    const composed = grammar()
      .define("nested", () => nested)
      .compose();
    expect(initialize().analyze(composed.rules.nested).complexity).toBe(
      "linear",
    );
  });
});
