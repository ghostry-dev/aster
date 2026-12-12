/**
 * `bun run bench:parse`: times the parser against the native regex on the
 * realistic grammar, the measurements AGENTS.md quotes.
 *
 * For each rule it reports the regex's `test`, a whole `parse`, the VM alone,
 * and the parse of a near miss whose last character is replaced, so every
 * thread runs to the end before failing. Each figure is the mean over a fixed
 * stretch of wall time after a warm-up, in microseconds. A long input over a
 * one-character rule checks that the parser stays linear. Requires a current
 * `dist/`, since it imports `@ghostry/aster` by self-reference like the tests
 * do.
 */
import { searcher } from "#internal/Backtrack";
import { compile } from "#internal/NFA";
import { load, run } from "#internal/VM";
import {
  grammar,
  initialize,
  range,
  zeroOrMore,
  type RuleNames,
} from "@ghostry/aster";
import { realistic } from "../test/stress/Realistic.ts";

const { toParser, toRegExp } = initialize();

const CASES: readonly (readonly [RuleNames<typeof realistic>, string])[] = [
  ["ipv4", "192.168.0.1"],
  ["timestamp", "2026-11-15T09:30:00.123+05:30"],
  ["semver", "10.20.30-alpha.1+build.5"],
  ["uri", "https://example.com/a/b?q=1#top"],
  [
    "logLine",
    "2026-11-15T09:30:00Z INFO 10.0.0.1 https://example.com/x 1.2.3 user=ada -- signed in",
  ],
];

/**
 * Mean microseconds per call, after a warm-up long enough for the JIT to
 * settle.
 */
function measure(work: () => unknown, milliseconds = 300): number {
  const until = (budget: number): number => {
    const start = Bun.nanoseconds();
    let calls = 0;
    while (Bun.nanoseconds() - start < budget * 1e6) {
      work();
      calls += 1;
    }
    return (Bun.nanoseconds() - start) / calls / 1000;
  };
  until(milliseconds / 2);
  return until(milliseconds);
}

function format(microseconds: number): string {
  if (microseconds >= 1000) return `${(microseconds / 1000).toFixed(1)}ms`;
  if (microseconds >= 10) return `${microseconds.toFixed(1)}µs`;
  return `${microseconds.toFixed(2)}µs`;
}

const rows: Record<string, Record<string, string | number>> = {};
for (const [rule, input] of CASES) {
  const regex = toRegExp(realistic.rules[rule]);
  const parse = toParser(realistic.rules[rule]);
  const machine = load(compile(realistic, rule));
  const search = searcher(machine);
  const missed = `${input.slice(0, -1)}\u0000`;
  if (!regex.test(input) || !parse(input).ok || parse(missed).ok)
    throw new Error(`${rule} does not accept its sample`);
  rows[rule] = {
    characters: input.length,
    regex: format(measure(() => regex.test(input))),
    parse: format(measure(() => parse(input))),
    vm: format(measure(() => run(machine, input, { start: true, end: true }))),
    search: format(measure(() => search(input, { start: true, end: true }))),
    rejected: format(measure(() => parse(missed))),
  };
}
console.table(rows);

const letters = grammar()
  .define("letter", () => range("a", "z"))
  .compose("text", ({ letter }) => zeroOrMore(letter));
const parseText = toParser(letters);
const long = "x".repeat(1_000_000);
console.log(
  `1,000,000 characters of one-character rules: ${format(measure(() => parseText(long), 3000))} per parse`,
);
