import {
  initialize,
  type Analysis,
  type GrammarData,
  type PatternOptions,
} from "@ghostry/aster";
import * as formats from "@ghostry/aster/formats";
import { subexpressions, type Expr } from "@ghostry/aster/unstable-ir";
import { attest, describe, expect, test } from "../index.ts";

const { toPattern, toRegExp } = initialize();
const { analyze } = initialize({ allowedComplexity: "exponential" });

type Name = keyof typeof formats;

/** A verdict as `linear`, or the complexity and degree, `~` when not exact. */
type Verdict = string;

/**
 * Every export's verdict in each anchoring: pinned at both ends, at the start,
 * at the end, and neither. Every one is linear pinned at both ends, so
 * `toRegExp` returns it under the default config. The other columns record
 * which searches a backtracking engine can take superlinear time on, so a
 * change that makes one slower shows here. `uri` and `uriReference` exhaust the
 * exact pass's budget as searches, so their findings are the sound pass's.
 */
const verdicts: readonly (readonly [
  Name,
  readonly [Verdict, Verdict, Verdict, Verdict],
])[] = [
  ["base64", ["linear", "linear", "polynomial2", "linear"]],
  ["base64url", ["linear", "linear", "polynomial2", "linear"]],
  ["date", ["linear", "linear", "linear", "linear"]],
  ["dateTime", ["linear", "linear", "linear", "linear"]],
  ["duration", ["linear", "linear", "linear", "linear"]],
  ["e164", ["linear", "linear", "linear", "linear"]],
  ["email", ["linear", "linear", "polynomial2", "polynomial2"]],
  ["hexColor", ["linear", "linear", "linear", "linear"]],
  ["hostname", ["linear", "linear", "polynomial2", "linear"]],
  ["ipv4", ["linear", "linear", "linear", "linear"]],
  ["ipv4Cidr", ["linear", "linear", "linear", "linear"]],
  ["ipv6", ["linear", "linear", "linear", "linear"]],
  ["ipv6Cidr", ["linear", "linear", "linear", "linear"]],
  ["jsonPointer", ["linear", "linear", "polynomial2", "linear"]],
  ["mac", ["linear", "linear", "linear", "linear"]],
  ["maxUuid", ["linear", "linear", "linear", "linear"]],
  ["nanoid", ["linear", "linear", "linear", "linear"]],
  ["nilUuid", ["linear", "linear", "linear", "linear"]],
  ["objectId", ["linear", "linear", "linear", "linear"]],
  ["port", ["linear", "linear", "linear", "linear"]],
  ["relativeJsonPointer", ["linear", "linear", "polynomial2", "linear"]],
  ["semver", ["linear", "linear", "polynomial2", "polynomial2"]],
  ["time", ["linear", "linear", "linear", "linear"]],
  ["ulid", ["linear", "linear", "linear", "linear"]],
  ["uri", ["linear", "linear", "polynomial2~", "polynomial2~"]],
  ["uriReference", ["linear", "linear", "polynomial2~", "polynomial2~"]],
  ["uuid", ["linear", "linear", "linear", "linear"]],
  ["uuidUrn", ["linear", "linear", "linear", "linear"]],
  ["uuidV1", ["linear", "linear", "linear", "linear"]],
  ["uuidV2", ["linear", "linear", "linear", "linear"]],
  ["uuidV3", ["linear", "linear", "linear", "linear"]],
  ["uuidV4", ["linear", "linear", "linear", "linear"]],
  ["uuidV5", ["linear", "linear", "linear", "linear"]],
  ["uuidV6", ["linear", "linear", "linear", "linear"]],
  ["uuidV7", ["linear", "linear", "linear", "linear"]],
  ["uuidV8", ["linear", "linear", "linear", "linear"]],
];

const ANCHORINGS: readonly NonNullable<PatternOptions["anchored"]>[] = [
  true,
  "start",
  "end",
  false,
];

function verdict(analysis: Analysis): Verdict {
  if (analysis.complexity === "linear") return "linear";
  const degree = analysis.complexity === "polynomial" ? analysis.degree : "";
  return `${analysis.complexity}${degree}${analysis.exact ? "" : "~"}`;
}

/**
 * The rules `grammar`'s entry reaches, walking each body with a stack of the
 * expressions still to visit and following references to rules not yet seen.
 */
function reachable(grammar: GrammarData): Set<string> {
  const bodies = new Map(
    grammar.definitions.map(({ name, body }) => [name, body]),
  );
  const entry = attest.definitely(grammar.entry, "entry");
  const seen = new Set([entry]);
  const stack: Expr[] = [attest.definitely(bodies.get(entry), entry)];
  while (stack.length > 0) {
    const expr = attest.definitely(stack.pop(), "expression");
    if (expr.kind === "reference" && !seen.has(expr.name)) {
      seen.add(expr.name);
      stack.push(attest.definitely(bodies.get(expr.name), expr.name));
    }
    stack.push(...subexpressions(expr));
  }
  return seen;
}

const names = Object.keys(formats).sort() as Name[];

test("every export is checked here", () => {
  expect(verdicts.map(([name]) => name)).toEqual(names);
});

describe("every export", () => {
  test.each(names.map((name) => [name] as const))(
    "%s is a grammar entered at a rule of its name",
    ({ row: [name] }) => {
      const grammar = formats[name];
      expect(grammar.entry).toBe(name);
      expect(Reflect.get(grammar.rules, name)).toBe(grammar);
      expect(Object.isFrozen(grammar.definitions)).toBe(true);
    },
  );

  test.each(names.map((name) => [name] as const))(
    "%s holds only the rules its entry reaches",
    ({ row: [name] }) => {
      const grammar = formats[name];
      expect([...reachable(grammar)].sort()).toEqual(
        grammar.definitions.map(({ name: rule }) => rule).sort(),
      );
    },
  );

  test.each(names.map((name) => [name] as const))(
    "%s survives a JSON round trip",
    ({ row: [name] }) => {
      const grammar = formats[name];
      const data = JSON.parse(JSON.stringify(grammar)) as GrammarData;
      expect(toPattern(data)).toBe(toPattern(grammar));
    },
  );

  test.each(verdicts)(
    "%s's analysis in every anchoring",
    ({ row: [name, expected] }) => {
      const grammar = formats[name];
      expect(toRegExp(grammar).source).toBe(toPattern(grammar));
      expect(
        ANCHORINGS.map((anchored) => verdict(analyze(grammar, { anchored }))),
      ).toEqual([...expected]);
    },
    10_000,
  );
});
