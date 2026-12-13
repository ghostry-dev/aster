import { anchors, emit, type Anchors } from "#internal/Emit";
import { compile, type Program } from "#internal/NFA";
import {
  AsterError,
  initialize,
  type Analysis,
  type GrammarData,
} from "@ghostry/aster";
import { checkSync } from "recheck";
import { ANCHORINGS, furthest } from "./fixtures/backtrack.ts";
import { enter } from "./fixtures/entry.ts";
import {
  captured,
  capturing,
  derived,
  plain,
  randomGrammar,
  sample,
  unionTwin,
  untagged,
} from "./fixtures/fuzz.ts";
import { nearMisses, strings } from "./fixtures/inputs.ts";
import { Random } from "./fixtures/random.ts";
import { growth, machine as machineOf } from "./fixtures/runs.ts";
import { expect, test } from "./index.ts";

const { analyze, toPattern, toRegExp, toParser } = initialize({
  allowedComplexity: "exponential",
});

/**
 * Differential fuzzing: random grammars, random inputs, and the regex and the
 * parser must agree on both questions.
 *
 * - **Membership.** `toRegExp` (the `v` flag), the same pattern under `u`, and
 *   the parser accept exactly the same inputs.
 * - **Failure.** Where they reject, the parser fails where the backtracking
 *   oracle's furthest path ended, expecting what the oracle expects there.
 * - **Derivation.** Where they accept, the parser's AST and JS's own captures
 *   describe the same derivation. {@link capturing} builds a regex with a group
 *   around every subexpression, independently of the emitter, and JS's match
 *   indices are compared with the spans read off the AST, including inside
 *   repetitions, where JS keeps the last iteration.
 * - **Union.** Every grammar has a twin with some `either` nodes written as
 *   `union`. It must emit the same pattern, fail the same way, and parse to the
 *   original's AST with those nodes' records replaced by their values. The
 *   derivation check runs on the tagged original, which records every choice.
 *
 * Every grammar is checked pinned at both ends, the default, and in one other
 * anchoring chosen by its seed, so each anchoring covers a third of the seeds.
 * There, membership is the regex pinned the same way, failures are the oracle's
 * nearest miss, and the derivation includes which match JS chose.
 *
 * The oracle here is the JS engine itself, not the NFA, so a bug shared by the
 * NFA and the parser still shows. `FUZZ_RUNS` and `FUZZ_SEED` widen a run: `bun
 * run fuzz` runs many more seeds than CI does. A failure prints its seed,
 * grammar, rule, and input, and `FUZZ_SEED=<seed> FUZZ_RUNS=1` replays it.
 */
const RUNS = Number(process.env["FUZZ_RUNS"] ?? 300);
const SEED = Number(process.env["FUZZ_SEED"] ?? 1);

/**
 * The oracle's failure report, unless it would take too long: it explores every
 * path, which on a random ambiguous grammar can be exponential. Those inputs
 * still get the membership and derivation checks.
 */
function furthestWithin(
  program: Program,
  input: string,
  anchors: Anchors,
): ReturnType<typeof furthest> | "too slow" {
  try {
    return furthest(program, input, anchors, 200_000);
  } catch {
    return "too slow";
  }
}

interface Failure {
  readonly seed: number;
  readonly grammar: string;
  readonly rule: string;
  readonly anchored: unknown;
  readonly input: string;
  readonly problem: string;
  readonly expected: unknown;
  readonly actual: unknown;
}

/**
 * Draw grammars until one passes the definition-time checks. Most rejections
 * are a repetition of a nullable body, which the generator does not avoid.
 */
function draw(random: Random): ReturnType<typeof randomGrammar> {
  for (;;) {
    const drawn = randomGrammar(random);
    const last =
      drawn.grammar.definitions[drawn.grammar.definitions.length - 1];
    try {
      if (last !== undefined) toPattern(enter(drawn.grammar, last.name));
      return drawn;
    } catch (error) {
      if (!(error instanceof AsterError)) throw error;
    }
  }
}

/**
 * Whether the emitter folded a run into a count: the pattern has an exact one,
 * and the grammar no repetition that asks for one. It misses a fold in a
 * grammar that has both, so it only undercounts.
 */
function folds(grammar: GrammarData, pattern: string): boolean {
  return (
    /(?<!\\|\\u)\{[0-9]+\}/u.test(pattern)
    && !/"min":([0-9]+),"max":\1\}/u.test(JSON.stringify(grammar))
  );
}

/**
 * Likely members (random derivations written out), their near misses, two of
 * them inside other text, for the anchorings that look for a match within the
 * input, and every short string over the grammar's alphabet.
 */
function inputs(
  grammar: GrammarData,
  rule: string,
  alphabet: readonly string[],
  random: Random,
): { readonly samples: ReadonlySet<string>; readonly all: readonly string[] } {
  const samples = new Set(
    Array.from({ length: 8 }, () => sample(grammar, rule, random)),
  );
  const misses = [...samples].slice(0, 2).flatMap(nearMisses);
  const around = (): string =>
    Array.from({ length: random.int(0, 2) }, () => random.pick(alphabet)).join(
      "",
    );
  const embedded = [...samples]
    .slice(0, 2)
    .map((sample) => `${around()}${sample}${around()}`);
  const shorts = strings(alphabet, 3);
  return {
    samples,
    all: [...new Set([...samples, ...misses, ...embedded, ...shorts])],
  };
}

test(
  `regex and parser agree on ${RUNS} random grammars`,
  () => {
    const failures: Failure[] = [];
    let samples = 0;
    let accepted = 0;
    /**
     * How many derivations each anchoring compared, so one whose matches all
     * went unchecked cannot pass.
     */
    const compared = new Map<unknown, number>();
    /**
     * How many patterns write a run as a count the grammar does not have.
     */
    let folded = 0;

    for (let run = 0; run < RUNS && failures.length < 5; run += 1) {
      const seed = SEED + run;
      const random = new Random(seed);
      const { grammar, alphabet } = draw(random);
      const twin = unionTwin(grammar, new Random(seed + 0x9e3779b9));

      const anchorings = [
        ANCHORINGS[0],
        ANCHORINGS[1 + (seed % (ANCHORINGS.length - 1))],
      ].filter((entry) => entry !== undefined);
      for (const { name: rule } of grammar.definitions) {
        const program = compile(grammar, rule);
        const drawn = inputs(grammar, rule, alphabet, random);
        samples += drawn.samples.size;
        for (const [anchored, anchors] of anchorings) {
          compared.set(anchored, compared.get(anchored) ?? 0);
          const pattern = toPattern(enter(grammar, rule), { anchored });
          const v = toRegExp(enter(grammar, rule), { anchored });
          const u = new RegExp(pattern, "u");
          if (folds(grammar, pattern)) folded += 1;
          const parse = toParser(enter(grammar, rule), { anchored });
          const parseTwin = toParser(enter(twin, rule), { anchored });
          const oracle = capturing(grammar, rule, anchors);
          const fail = (
            input: string,
            problem: string,
            expected: unknown,
            actual: unknown,
          ): void => {
            failures.push({
              seed,
              grammar: JSON.stringify(grammar),
              rule,
              anchored,
              input: JSON.stringify(input),
              problem,
              expected,
              actual,
            });
          };

          if (toPattern(enter(twin, rule), { anchored }) !== pattern)
            fail(
              "",
              "the union twin emits another pattern",
              pattern,
              toPattern(enter(twin, rule), { anchored }),
            );

          for (const input of drawn.all) {
            const result = parse(input);
            const twinned = parseTwin(input);
            if (twinned.ok !== result.ok)
              fail(input, "the union twin disagrees", result.ok, twinned.ok);
            else if (result.ok && twinned.ok) {
              const expected = JSON.stringify(
                untagged(twin, rule, result.node),
              );
              const actual = JSON.stringify(plain(twinned.node));
              if (actual !== expected)
                fail(
                  input,
                  "the union twin parses differently",
                  expected,
                  actual,
                );
            } else if (!result.ok && !twinned.ok) {
              const report = (failure: typeof result) =>
                JSON.stringify([failure.span.start, failure.expected]);
              if (report(twinned) !== report(result))
                fail(
                  input,
                  "the union twin fails differently",
                  report(result),
                  report(twinned),
                );
            }
            const matches = v.test(input);
            if (u.test(input) !== matches)
              fail(input, "the u and v regexes disagree", matches, !matches);
            if (result.ok !== matches) {
              fail(input, "regex and parser disagree", matches, result.ok);
              continue;
            }
            if (!result.ok) {
              const reached = furthestWithin(program, input, anchors);
              const reported = {
                offset: result.span.start,
                expected: result.expected,
              };
              if (
                reached !== "too slow"
                && JSON.stringify(reported) !== JSON.stringify(reached)
              )
                fail(input, "a different failure", reached, reported);
            }
            const spans = captured(oracle, input);
            if ((spans !== undefined) !== matches) {
              fail(input, "the capturing regex disagrees", matches, !matches);
              continue;
            }
            if (!result.ok || spans === undefined) continue;
            /**
             * The capturing regex writes every run out, so this also compares
             * which match a folded pattern finds, not only whether it does.
             */
            const match = v.exec(input);
            const found = match && [match.index, match.index + match[0].length];
            if (JSON.stringify(found) !== JSON.stringify(spans[0]))
              fail(input, "the regex finds another match", spans[0], found);
            if (anchored === true && drawn.samples.has(input)) accepted += 1;
            compared.set(anchored, (compared.get(anchored) ?? 0) + 1);
            const parsed = derived(grammar, rule, result.node);
            const at = parsed.findIndex(
              (span, index) =>
                JSON.stringify(span) !== JSON.stringify(spans[index]),
            );
            if (at !== -1)
              fail(
                input,
                `different derivations at occurrence ${at}`,
                spans[at] ?? null,
                parsed[at] ?? null,
              );
          }
        }
      }
    }

    expect(failures).toEqual([]);
    /**
     * Guards the generator: if its samples stopped being members, agreement
     * would hold trivially and test nothing about derivations. A sample can
     * miss when adjacent lone surrogates join into one astral character.
     */
    expect(accepted).toBeGreaterThan(samples * 0.8);
    expect([...compared].filter(([, count]) => count === 0)).toEqual([]);
    if (RUNS >= 100) expect(folded).toBeGreaterThan(RUNS / 10);
  },
  Math.max(60_000, RUNS * 100),
);

/**
 * The ReDoS analysis is exact: on random grammars, anchored at either end,
 * both, or neither, it agrees with recheck's automaton checker, which models
 * match priority the same way. A finding that fell back to the priority-free
 * analysis, past the budget, only has to be at least as severe. recheck is
 * slower than everything else here, so this covers a third of the seeds, and
 * skips a pattern recheck cannot decide in two seconds. Fewer than one in a
 * hundred takes a tenth of one.
 */
test(
  `the analysis agrees with recheck on ${Math.ceil(RUNS / 3)} random grammars`,
  () => {
    const rank = (complexity: string, degree: number): number =>
      complexity === "exponential"
        ? 1_000
        : complexity === "polynomial"
          ? degree
          : 0;
    const different: unknown[] = [];
    let decided = 0;
    for (
      let run = 0;
      run < Math.ceil(RUNS / 3) && different.length < 5;
      run += 1
    ) {
      const seed = SEED + run;
      const { grammar } = draw(new Random(seed));
      for (const { name: rule } of grammar.definitions)
        for (const anchored of [true, false, "start", "end"] as const) {
          const ours = analyze(enter(grammar, rule), { anchored });
          const pattern = toPattern(enter(grammar, rule), { anchored });
          const theirs = checkSync(pattern, "u", {
            checker: "automaton",
            timeout: 2_000,
          });
          if (theirs.status === "unknown") continue;
          decided += 1;
          const mine = rank(
            ours.complexity,
            ours.complexity === "polynomial" ? ours.degree : 1,
          );
          const reference = rank(
            theirs.complexity.type,
            theirs.complexity.type === "polynomial"
              ? theirs.complexity.degree
              : 1,
          );
          const exact = ours.complexity === "linear" || ours.exact;
          if (exact ? mine !== reference : mine < reference)
            different.push({
              seed,
              rule,
              anchored,
              pattern,
              ours,
              theirs: theirs.complexity,
            });
        }
    }
    expect(different).toEqual([]);
    expect(decided).toBeGreaterThan(0);
  },
  Math.max(60_000, RUNS * 300),
);

/**
 * A repeated run, global or sticky, is checked against `cost` in
 * `fixtures/runs.ts`, a backtracking matcher that shares nothing with the
 * analysis but the emitted structure, since recheck only models one match. On a
 * finding's attack the cost grows superlinearly, and no faster than the degree
 * found: an attack pumps the first link of a chain, so it shows a degree of at
 * least 2, not all of it. A long pattern's fixed cost hides the growth on a
 * short input, so an attack that looks linear is measured again on longer ones.
 * Where the analysis says linear, the cost grows linearly on the priority-free
 * analysis's attack. Every verdict also sits between one match's and the
 * priority-free bound. Degrees past 3 and exponential findings get only the
 * bounds, since measuring them would take too long.
 */
test(
  `repeated runs cost what the analysis says on ${Math.ceil(RUNS / 3)} random grammars`,
  () => {
    const sound = initialize({
      allowedComplexity: "exponential",
      analysisBudget: 0,
    });
    const rank = (found: Analysis): number =>
      found.complexity === "exponential"
        ? 1_000
        : found.complexity === "polynomial"
          ? found.degree
          : 1;
    const different: unknown[] = [];
    let measured = 0;
    for (
      let run = 0;
      run < Math.ceil(RUNS / 3) && different.length < 5;
      run += 1
    ) {
      const seed = SEED + run;
      const { grammar } = draw(new Random(seed));
      for (const { name: rule } of grammar.definitions) {
        const entered = enter(grammar, rule);
        const machine = machineOf(emit(grammar, rule).node);
        for (const anchored of [false, "end"] as const) {
          const ends = anchors(anchored);
          const once = analyze(entered, { anchored });
          const bound = sound.analyze(entered, { anchored });
          for (const repetition of ["global", "sticky"] as const) {
            const found = analyze(entered, { anchored, [repetition]: true });
            const report = (problem: string, extra: object = {}) =>
              different.push({
                seed,
                rule,
                anchored,
                repetition,
                problem,
                pattern: toPattern(entered, { anchored }),
                found,
                ...extra,
              });
            if (
              rank(found) > rank(bound)
              || (repetition === "global" && rank(found) < rank(once))
            ) {
              report("outside its bounds", { once, bound });
              continue;
            }
            if (found.complexity !== "linear" && !found.exact) continue;
            const witness = found.complexity === "linear" ? bound : found;
            if (witness.complexity !== "polynomial" || witness.degree > 3)
              continue;
            let slope: number;
            try {
              slope = growth(machine, witness.attack, ends, repetition, 16);
              for (
                let pumps = 32;
                found.complexity === "polynomial"
                && slope < 1.4
                && pumps <= 128;
                pumps *= 2
              )
                slope = growth(
                  machine,
                  witness.attack,
                  ends,
                  repetition,
                  pumps,
                );
            } catch {
              continue;
            }
            measured += 1;
            if (found.complexity === "linear") {
              if (slope > 1.6) report("linear, but grows", { slope, witness });
            } else if (
              found.complexity === "polynomial"
              && (slope < 1.4 || slope > found.degree + 0.6)
            )
              report("grows at another degree", { slope });
          }
        }
      }
    }
    expect(different).toEqual([]);
    expect(measured).toBeGreaterThan(0);
  },
  Math.max(60_000, RUNS * 300),
);
