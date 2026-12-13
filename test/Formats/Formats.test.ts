import {
  grammar,
  initialize,
  literal,
  sequence,
  type Analysis,
  type GrammarData,
  type PatternOptions,
} from "@ghostry/aster";
import * as formats from "@ghostry/aster/formats";
import { subexpressions, type Expr } from "@ghostry/aster/unstable-ir";
import { disagreements, named, table } from "../fixtures/formats.ts";
import { attest, describe, expect, test } from "../index.ts";

const { toPattern, toRegExp, toParser } = initialize();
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

  /**
   * Only the exact pass can tell, and it takes over half the default budget.
   * Past the budget, `toRegExp` would refuse this.
   */
  test("uri is linear as a sticky run pinned at the end", () => {
    const options = { anchored: "end", sticky: true } as const;
    expect(verdict(analyze(formats.uri, options))).toBe("linear");
    expect(toRegExp(formats.uri, options).flags).toBe("vy");
  });
});

describe("including formats", () => {
  const line = grammar()
    .include("ip", formats.ipv4)
    .include("id", formats.uuid)
    .compose("line", ({ ip, id }) => sequence([ip, literal(" "), id]));
  const address = "192.0.2.1";
  const id = "123e4567-e89b-12d3-a456-426614174000";
  const sample = `${address} ${id}`;
  const parse = toParser(line);

  test("a grammar of two formats accepts exactly what both do", () => {
    const ipv4 = toRegExp(formats.ipv4);
    const uuid = toRegExp(formats.uuid);
    const oracle = (input: string): boolean => {
      const parts = input.split(" ");
      return (
        parts.length === 2
        && ipv4.test(parts[0] ?? "")
        && uuid.test(parts[1] ?? "")
      );
    };
    const { inputs, expected } = table(
      [
        [sample, true],
        [`10.0.0.255 ${id.toUpperCase()}`, true],
        [`192.0.2.256 ${id}`, false],
        [`${address}  ${id}`, false],
        [`${id} ${address}`, false],
        [address, false],
      ],
      oracle,
    );
    expect(disagreements(line, inputs, expected)).toEqual([]);
  });

  test("a parse names each format's rules under its prefix", () => {
    const result = parse(sample);
    attest.variant(result, "ok", true);
    const renamed =
      (prefix: string, entry: string) =>
      ([rule, text]: readonly [string, string]) =>
        [rule === entry ? prefix : `${prefix}.${rule}`, text] as const;
    const alone = (
      format: typeof formats.ipv4 | typeof formats.uuid,
      text: string,
    ) => {
      const standalone = toParser(format)(text);
      attest.variant(standalone, "ok", true);
      return named(standalone.node);
    };

    expect(named(result.node)).toEqual([
      ["line", sample],
      ...alone(formats.ipv4, address).map(renamed("ip", "ipv4")),
      ...alone(formats.uuid, id).map(renamed("id", "uuid")),
    ]);
  });

  test("a failure names the included rule", () => {
    const first = parse("x");
    attest.variant(first, "ok", false);
    expect(first.message).toBe('Expected ip at 1:1, found "x".');

    const inner = parse("192.0.2.x");
    attest.variant(inner, "ok", false);
    expect(inner.message).toBe('Expected ip.decOctet at 1:9, found "x".');
  });

  test("the combined pattern is still linear", () => {
    expect(verdict(analyze(line))).toBe("linear");
    expect(toRegExp(line).test(sample)).toBe(true);
  });

  test("formats whose rules share names are included side by side", () => {
    const endpoint = grammar()
      .include("link", formats.uri)
      .include("port", formats.port)
      .compose("endpoint", ({ link, port }) =>
        sequence([link, literal(" "), port]),
      );
    const names = endpoint.definitions.map(({ name }) => name);
    expect(names).toContain("link.port");
    expect(names).toContain("port");

    const accepts = toParser(endpoint);
    expect(accepts("http://a:99999 65535").ok).toBe(true);
    expect(accepts("http://a:1 65536").ok).toBe(false);
  });
});
