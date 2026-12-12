import { BUDGET, bounded, searcher } from "#internal/Backtrack";
import type { Anchors } from "#internal/Emit";
import { compile, type Program } from "#internal/NFA";
import { load, run } from "#internal/VM";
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
import { ANCHORINGS, WHOLE, backtrack } from "./fixtures/backtrack.ts";
import { deep } from "./fixtures/deep.ts";
import { nearMisses, strings } from "./fixtures/inputs.ts";
import { unpack, type Event } from "./fixtures/trace.ts";
import { realistic } from "./stress/Realistic.ts";

type Realistic = RuleNames<typeof realistic>;

const searches = new WeakMap<
  Program,
  (input: string, anchors: Anchors) => readonly Event[] | undefined
>();

/**
 * The search's answer in the oracle's shape: the winning events, or
 * `undefined`. One searcher per program, so its buffers are reused between
 * calls as the parser reuses them.
 */
function events(program: Program, input: string, anchors = WHOLE) {
  let search = searches.get(program);
  if (search === undefined) {
    const machine = load(program);
    const find = searcher(machine);
    search = (input, anchors) => {
      const match = find(input, anchors);
      return match && unpack(machine, match);
    };
    searches.set(program, search);
  }
  return search(input, anchors);
}

/**
 * The oracle explores the program depth-first in priority order with no visited
 * set, as JS regex does. Equal traces mean the visited set prunes only paths
 * that cannot change the first accepting one.
 */
describe("the search picks the derivation backtracking picks", () => {
  const accepted: readonly (readonly [Realistic, string])[] = [
    ["timestamp", "2026-11-15T09:30:00.123+05:30"],
    ["semver", "10.20.30-alpha.1+build.5"],
    ["semver", "1.0.0-0a.10.x-y"],
    ["ipv4", "255.255.255.255"],
    ["uri", "https://example.com/a/b?q=1#top"],
  ];

  test("logLine, whole", () => {
    const program = compile(realistic, "logLine");
    const input =
      "2026-11-15T09:30:00Z INFO 10.0.0.1 https://ex.com/x 1.2.3 -- ok";
    const found = events(program, input);
    expect(found).toBeDefined();
    expect(found).toEqual(backtrack(program, input));
  });

  test.each(accepted)(
    "%s, on %p and its near misses, in every anchoring",
    ({ row: [rule, input] }) => {
      const program = compile(realistic, rule);
      for (const [, anchors] of ANCHORINGS)
        for (const candidate of [input, ...nearMisses(input)])
          expect([candidate, events(program, candidate, anchors)]).toEqual([
            candidate,
            backtrack(program, candidate, anchors),
          ]);
    },
  );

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

  const anchored = ambiguous.flatMap(([name, body]) =>
    ANCHORINGS.map(
      ([anchoring, anchors]) => [name, anchoring, body, anchors] as const,
    ),
  );

  test.each(anchored)(
    "%s, %s, on every string over a, b, and c up to length 6",
    ({ row: [, , body, anchors] }) => {
      const composed: GrammarData = { definitions: [{ name: "rule", body }] };
      const program = compile(composed, "rule");
      for (const input of strings(["a", "b", "c"], 6))
        expect([input, events(program, input, anchors)]).toEqual([
          input,
          backtrack(program, input, anchors),
        ]);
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
    const search = searcher(load(compile(composed, "rule")));
    expect(search("xabx", { start: false, end: false })).toMatchObject({
      start: 1,
      end: 2,
    });
    expect(search("xab", { start: false, end: true })).toMatchObject({
      start: 1,
      end: 3,
    });
    expect(search("abx", { start: true, end: false })).toMatchObject({
      start: 0,
      end: 1,
    });
  });

  test("offsets count code units, and a lone surrogate is one code point", () => {
    const composed = grammar()
      .define("face", () => range("😀", "😿"))
      .define("faces", ({ face }) => oneOrMore(face))
      .compose();
    const program = compile(composed, "faces");
    expect(events(program, "😀😺")?.map(({ offset }) => offset)).toEqual([
      0, 0, 0, 2, 2, 2, 4, 4, 4,
    ]);
    expect(events(program, "😀\uD83D")).toBeUndefined();
  });
});

describe("the budget", () => {
  test("bounds the visited set by program size times input length", () => {
    const machine = load(
      compile(
        grammar()
          .define("rule", () => oneOrMore(literal("a")))
          .compose(),
        "rule",
      ),
    );
    const size = machine.op.length;
    const most = Math.floor(BUDGET / size) - 1;
    expect(bounded(machine, "a".repeat(most))).toBe(true);
    expect(bounded(machine, "a".repeat(most + 1))).toBe(false);
  });

  test("a parse past it still gets the derivation backtracking picks", () => {
    const composed = grammar()
      .define("letter", () => range("a", "z"))
      .compose("text", ({ letter }) =>
        sequence([zeroOrMore(either(letter, literal("ab"))), literal("!")]),
      );
    const program = compile(composed, "text");
    const machine = load(program);
    const input = `${"ab".repeat(Math.ceil(BUDGET / machine.op.length))}!`;
    expect(bounded(machine, input)).toBe(false);
    const parsed = initialize().toParser(composed)(input);
    expect(parsed.ok).toBe(true);
    const short = `${"ab".repeat(8)}!`;
    expect(bounded(machine, short)).toBe(true);
    const vm = run(machine, short, WHOLE);
    expect(vm.ok).toBe(true);
    expect(events(program, short)).toEqual(
      vm.ok ? unpack(machine, vm) : undefined,
    );
  });
});

/**
 * Each (state, offset) pair is visited once, so inputs that send a plain
 * backtracker into exponential time cost the search linear time, and its walk
 * is a loop, so depth costs no stack.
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
    expect(bounded(load(program), input)).toBe(true);
    expect(events(program, input)).toBeUndefined();
    expect(events(program, `${input}b`)).toBeDefined();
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
    expect(bounded(load(program), "ab")).toBe(true);
    expect(events(program, "ab")).toHaveLength(DEPTH + 2);
    expect(events(program, "abx")).toBeUndefined();
    expect(events(program, "xa")).toBeUndefined();
    expect(events(program, "")).toBeUndefined();
  });
});
