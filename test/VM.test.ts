import type { Anchors } from "#internal/Emit";
import { compile, type Program } from "#internal/NFA";
import { load, run, type Machine } from "#internal/VM";
import {
  either,
  grammar,
  initialize,
  literal,
  oneOrMore,
  optional,
  range,
  repeat,
  sequence,
  zeroOrMore,
  type GrammarData,
  type RuleNames,
} from "@ghostry/aster";
import type { Expr } from "@ghostry/aster/unstable-ir";
import { describe, expect, test } from "./index.ts";
import {
  ANCHORINGS,
  WHOLE,
  backtrack,
  furthest,
} from "./fixtures/backtrack.ts";
import { deep } from "./fixtures/deep.ts";
import { nearMisses, strings } from "./fixtures/inputs.ts";
import { unpack } from "./fixtures/trace.ts";
import { realistic } from "./stress/Realistic.ts";

const { toRegExp } = initialize({ allowedComplexity: "exponential" });

type Realistic = RuleNames<typeof realistic>;

const machines = new WeakMap<Program, Machine>();

/**
 * The packed machine the VM runs, loaded once per program. The oracle reads the
 * program itself, so the tests keep both.
 */
function machineOf(program: Program): Machine {
  const known = machines.get(program);
  if (known !== undefined) return known;
  const machine = load(program);
  machines.set(program, machine);
  return machine;
}

/**
 * The VM's answer in the oracle's shape: the winning events, or `undefined`.
 */
function events(program: Program, input: string, anchors = WHOLE) {
  const machine = machineOf(program);
  const result = run(machine, input, anchors);
  return result.ok ? unpack(machine, result) : undefined;
}

/**
 * Same inputs and derivations as the backtracking oracle, which explores the
 * program depth-first in priority order exactly as JS regex does. Equal traces
 * mean the VM picked the derivation backtracking would, mark for mark and
 * offset for offset.
 */
describe("the VM picks the derivation backtracking picks", () => {
  const accepted: readonly (readonly [Realistic, string])[] = [
    ["timestamp", "2026-11-15T09:30:00Z"],
    ["timestamp", "2026-11-15T09:30:00.123+05:30"],
    ["semver", "1.0.0"],
    ["semver", "10.20.30-alpha.1+build.5"],
    ["semver", "0.0.0-0"],
    ["semver", "1.0.0-0a.10.x-y"],
    ["ipv4", "192.168.0.1"],
    ["ipv4", "255.255.255.255"],
    ["uri", "https://example.com/a/b?q=1#top"],
    ["uri", "s3+x://10.0.0.1:9000/bucket"],
    [
      "logLine",
      "2026-11-15T09:30:00Z INFO 10.0.0.1 https://ex.com/x 1.2.3 -- ok",
    ],
  ];

  test.each(accepted)("%s on %p", ({ row: [rule, input] }) => {
    const program = compile(realistic, rule);
    const found = events(program, input);
    expect(found).toBeDefined();
    expect(found).toEqual(backtrack(program, input));
  });

  /**
   * Grammars that are ambiguous on purpose, checked on every short string over
   * their alphabet: overlapping alternatives, loops over them, optionals that
   * compete with what follows, and bounded loops next to unbounded ones.
   */
  const a = literal("a");
  const b = literal("b");
  const ab = literal("ab");
  const ambiguous: readonly (readonly [string, Expr])[] = [
    ["overlapping loop", sequence([zeroOrMore(either(a, ab, b)), optional(b)])],
    ["loop then same", sequence([zeroOrMore(a), a, zeroOrMore(either(a, b))])],
    ["nested loops", oneOrMore(sequence([oneOrMore(a), optional(b)]))],
    [
      "bounded beside unbounded",
      sequence([repeat(either(a, ab), { min: 1, max: 3 }), zeroOrMore(b)]),
    ],
    [
      "optional against loop",
      sequence([optional(ab), zeroOrMore(either(a, b))]),
    ],
    ["alternatives of sequences", either(sequence([a, b]), sequence([ab]), b)],
  ];

  test.each(ambiguous)("%s, on every string up to length 7", ({ row }) => {
    const [, body] = row;
    const composed: GrammarData = { definitions: [{ name: "rule", body }] };
    const program = compile(composed, "rule");
    for (const input of strings(["a", "b"], 7)) {
      expect([input, events(program, input)]).toEqual([
        input,
        backtrack(program, input),
      ]);
      expect([input, failure(program, input)]).toEqual([
        input,
        furthest(program, input),
      ]);
    }
  });

  /**
   * The other anchorings, with a `c` no grammar matches, so there is input
   * before and after every match. With the start unpinned the VM runs every
   * attempt at once, and with the end unpinned it stops at the first match the
   * oracle's depth-first search reaches.
   */
  const pinned = ambiguous.flatMap(([name, body]) =>
    ANCHORINGS.slice(1).map(
      ([anchoring, anchors]) => [name, anchoring, body, anchors] as const,
    ),
  );

  test.each(pinned)(
    "%s, %s, on every string over a, b, and c up to length 6",
    ({ row: [, , body, anchors] }) => {
      const composed: GrammarData = { definitions: [{ name: "rule", body }] };
      const program = compile(composed, "rule");
      for (const input of strings(["a", "b", "c"], 6)) {
        expect([input, events(program, input, anchors)]).toEqual([
          input,
          backtrack(program, input, anchors),
        ]);
        expect([input, failure(program, input, anchors)]).toEqual([
          input,
          furthest(program, input, anchors),
        ]);
      }
    },
  );

  test("a search finds the earliest match, then the one preferred there", () => {
    const composed: GrammarData = {
      definitions: [
        {
          name: "rule",
          body: either(literal("a"), literal("ab"), literal("b")),
        },
      ],
    };
    const machine = machineOf(compile(composed, "rule"));
    expect(run(machine, "xabx", { start: false, end: false })).toMatchObject({
      ok: true,
      start: 1,
      end: 2,
    });
    expect(run(machine, "xab", { start: false, end: true })).toMatchObject({
      ok: true,
      start: 1,
      end: 3,
    });
    expect(run(machine, "abx", { start: true, end: false })).toMatchObject({
      ok: true,
      start: 0,
      end: 1,
    });
  });
});

/**
 * The VM's failure in the oracle's shape, or `undefined` if it accepted.
 */
function failure(program: Program, input: string, anchors = WHOLE) {
  const result = run(machineOf(program), input, anchors);
  return result.ok
    ? undefined
    : { offset: result.offset, expected: result.expected };
}

/**
 * The oracle explores every path and replays each one forward to find its open
 * rules, sharing nothing with the VM's lockstep threads or its backward,
 * memoized stacks. Equal reports mean the VM fails at the furthest offset any
 * derivation reached, and expects there what the surviving threads expected.
 */
describe("failures match the oracle", () => {
  test.each(ANCHORINGS)(
    "with named rules, %s, on every string up to length 6",
    ({ row: [, anchors] }) => {
      const composed = grammar()
        .define("a", () => literal("a"))
        .define("b", () => literal("b"))
        .define("pair", ({ a, b }) => sequence([a, b]))
        .define("rule", ({ a, b, pair }) =>
          sequence([
            zeroOrMore(either(a, pair, b)),
            optional(pair),
            literal("c"),
            either(b, sequence([a, a]), literal("")),
          ]),
        )
        .compose();
      const program = compile(composed, "rule");
      for (const input of strings(["a", "b", "c"], 6))
        expect([input, failure(program, input, anchors)]).toEqual([
          input,
          furthest(program, input, anchors),
        ]);
    },
  );

  const accepted: readonly (readonly [Realistic, string])[] = [
    ["timestamp", "2026-11-15T09:30:00.123+05:30"],
    ["semver", "10.20.30-alpha.1+build.5"],
    ["ipv4", "192.168.0.1"],
    ["uri", "s3+x://10.0.0.1:9000/bucket"],
  ];

  test.each(accepted)(
    "%s, on the near misses of %p, in every anchoring",
    ({ row: [rule, input] }) => {
      const program = compile(realistic, rule);
      for (const [, anchors] of ANCHORINGS)
        for (const candidate of nearMisses(input))
          expect([candidate, failure(program, candidate, anchors)]).toEqual([
            candidate,
            furthest(program, candidate, anchors),
          ]);
    },
  );
});

describe("membership agrees with the emitted regex", () => {
  test.each([true, "start", "end", false] as const)(
    "anchored: %p, on every short string over a grammar's alphabet",
    ({ row: anchored }) => {
      const composed = grammar()
        .define("digit", () => range("0", "2"))
        .define("number", ({ digit }) =>
          sequence([optional(literal("-")), oneOrMore(digit)]),
        )
        .define("list", ({ number }) =>
          sequence([number, zeroOrMore(sequence([literal(","), number]))]),
        )
        .compose();
      const program = compile(composed, "list");
      const regex = toRegExp(composed.rules.list, { anchored });
      const anchors: Anchors = {
        start: anchored === true || anchored === "start",
        end: anchored === true || anchored === "end",
      };
      for (const input of strings(["0", "1", "-", ","], 6))
        expect([input, run(machineOf(program), input, anchors).ok]).toEqual([
          input,
          regex.test(input),
        ]);
    },
  );
});

describe("failure offsets", () => {
  const composed = grammar()
    .define("word", () => either(literal("cat"), literal("car")))
    .define("words", ({ word }) =>
      sequence([word, zeroOrMore(sequence([literal(" "), word]))]),
    )
    .compose();
  const program = compile(composed, "words");

  const cases: readonly (readonly [string, number])[] = [
    ["", 0],
    ["x", 0],
    ["cab", 2],
    ["ca", 2],
    ["cat cars", 7],
    ["cat cow", 5],
    ["cat car ", 8],
    ["catx", 3],
  ];

  test.each(cases)("%p fails at %d", ({ row: [input, offset] }) => {
    expect(run(machineOf(program), input, WHOLE)).toMatchObject({
      ok: false,
      offset,
    });
  });
});

describe("code points", () => {
  const composed = grammar()
    .define("face", () => range("😀", "😿"))
    .define("faces", ({ face }) => oneOrMore(face))
    .compose();
  const program = compile(composed, "faces");

  test("an astral character is one step, and offsets count code units", () => {
    const found = events(program, "😀😺");
    expect(found?.map(({ offset }) => offset)).toEqual([
      0, 0, 0, 2, 2, 2, 4, 4, 4,
    ]);
  });

  test("a lone surrogate is one code point, outside an astral range", () => {
    expect(run(machineOf(program), "😀\uD83D", WHOLE)).toMatchObject({
      ok: false,
      offset: 2,
    });
  });
});

/**
 * The VM visits each state at most once per input position, so inputs that send
 * a backtracker into exponential time cost it linear time.
 */
describe("linear time", () => {
  test("a catastrophic-backtracking shape rejects quickly", () => {
    const composed = grammar()
      .define("rule", () =>
        sequence([
          oneOrMore(either(literal("a"), literal("a"), literal("aa"))),
          literal("b"),
        ]),
      )
      .compose();
    const program = compile(composed, "rule");
    const input = "a".repeat(20_000);
    expect(run(machineOf(program), input, WHOLE)).toMatchObject({
      ok: false,
      offset: input.length,
    });
    expect(run(machineOf(program), `${input}b`, WHOLE).ok).toBe(true);
  });

  test("a body nested a hundred thousand levels deep accepts and rejects", () => {
    const DEPTH = 100_000;
    const body = deep(DEPTH);
    const program = compile(
      grammar()
        .define("deep", () => body)
        .compose(),
      "deep",
    );
    expect(events(program, "ab")).toHaveLength(DEPTH + 2);
    expect(events(program, "xxab")).toHaveLength(DEPTH + 2);
    expect(run(machineOf(program), "abx", WHOLE)).toMatchObject({
      ok: false,
      offset: 2,
    });
    expect(run(machineOf(program), "xa", WHOLE)).toMatchObject({
      ok: false,
      offset: 2,
    });
    expect(run(machineOf(program), "", WHOLE)).toMatchObject({
      ok: false,
      offset: 0,
    });
  });
});
