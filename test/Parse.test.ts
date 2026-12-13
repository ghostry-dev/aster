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
  sequence,
  union,
  zeroOrMore,
  type AstOf,
  type GrammarData,
  type Node,
  type ParseFailure,
  type ParseResult,
  type ParserOptions,
  type RuleNames,
} from "@ghostry/aster";
import type { Expr } from "@ghostry/aster/unstable-ir";
import { attest, describe, expect, test } from "./index.ts";
import { deep } from "./fixtures/deep.ts";
import { enter } from "./fixtures/entry.ts";
import { nearMisses } from "./fixtures/inputs.ts";
import { realistic } from "./stress/Realistic.ts";

const { toRegExp, toParser } = initialize();

/**
 * Patterns pinned at one end are often slow in a backtracking engine, so the
 * regexes these tests compare with come from an instance that allows them.
 */
const open = initialize({ allowedComplexity: "exponential" });

/**
 * Every `anchored` a parser accepts. Indexing an optional property adds
 * `undefined`, which `exactOptionalPropertyTypes` will not pass back.
 */
type Anchored = Exclude<ParserOptions["anchored"], undefined>;
const ANCHORED: readonly Anchored[] = [true, "start", "end", false];

/**
 * Where the regex pinned the same way matches, as `[start, end]`, or
 * `undefined` where it does not.
 */
function regexMatch(
  grammar: GrammarData,
  rule: string,
  anchored: Anchored,
  input: string,
): readonly [number, number] | undefined {
  const match = open.toRegExp(enter(grammar, rule), { anchored }).exec(input);
  return match === null
    ? undefined
    : [match.index, match.index + match[0].length];
}

/**
 * Where the parser pinned that way matches, in the same shape.
 */
function parseMatch(
  grammar: GrammarData,
  rule: string,
  anchored: Anchored,
  input: string,
): readonly [number, number] | undefined {
  const result = toParser(enter(grammar, rule), { anchored })(input);
  return result.ok ? [result.node.span.start, result.node.span.end] : undefined;
}

type Realistic = RuleNames<typeof realistic>;
type AnyNode = Node<string, unknown>;

function parsed<$Node>(result: ParseResult<$Node>): $Node {
  if (!result.ok) throw new Error(result.message);
  return result.node;
}

function rejected<$Node>(result: ParseResult<$Node>): ParseFailure {
  if (result.ok) throw new Error(`parsed as ${result.node}`);
  return result;
}

function failedAt<$Node>(result: ParseResult<$Node>): number {
  return rejected(result).span.start;
}

function isNode(value: unknown): value is AnyNode {
  return typeof value === "object" && value !== null && "rule" in value;
}

/**
 * Every node under `root`, root first, found with an explicit stack: through
 * tuples, arrays, `either`'s `{ alternative, value }`, and nested nodes.
 */
function nodes(root: AnyNode): AnyNode[] {
  const found: AnyNode[] = [];
  const pending: unknown[] = [root];
  for (let value = pending.pop(); ; value = pending.pop()) {
    if (Array.isArray(value)) pending.push(...[...value].reverse());
    else if (isNode(value)) {
      found.push(value);
      pending.push(value.children);
    } else if (typeof value === "object" && value !== null)
      pending.push(...Object.values(value));
    if (pending.length === 0) return found;
  }
}

/**
 * The node with its spans and text written out, and nothing else, for comparing
 * whole trees.
 */
function plain(value: unknown): unknown {
  return JSON.parse(
    JSON.stringify(value, (_, inner: unknown) =>
      isNode(inner)
        ? {
            rule: inner.rule,
            at: [inner.span.start, inner.span.end],
            children: inner.children,
          }
        : inner,
    ),
  );
}

const date = grammar()
  .define("digit", () => range("0", "9"))
  .define("year", ({ digit }) => sequence([digit, digit, digit, digit]))
  .define("month", ({ digit }) => sequence([digit, digit]))
  .define("date", ({ year, month }) => sequence([year, literal("-"), month]))
  .compose();

describe("nodes", () => {
  const parse = toParser(date.rules.date);

  test("every named rule is a node with its span and text", () => {
    const node = parsed(parse("2026-11"));
    const typed: AstOf<typeof date.rules.date> = node;
    const [year, dash, month] = typed.children;
    expect([year.rule, year.text, year.span.start, year.span.end]).toEqual([
      "year",
      "2026",
      0,
      4,
    ]);
    expect(dash).toBe("-");
    expect([month.rule, month.text]).toEqual(["month", "11"]);
    expect(month.children.map((digit) => digit.text)).toEqual(["1", "1"]);
    expect(node.text).toBe("2026-11");
  });

  test("a node's own properties are its rule, span, and children", () => {
    const node = parsed(parse("2026-11"));
    expect(Object.keys(node)).toEqual(["rule", "span", "children"]);
    expect(Object.keys(node.span)).toEqual(["start", "end"]);
  });

  test("a non-matching input is a failure result, not an exception", () => {
    expect(failedAt(parse("2026-1x"))).toBe(6);
    expect(failedAt(parse("2026-110"))).toBe(7);
    expect(failedAt(parse(""))).toBe(0);
  });

  test("a parser is reusable", () => {
    expect(parsed(parse("2026-11")).text).toBe("2026-11");
    expect(parsed(parse("1999-01")).text).toBe("1999-01");
  });
});

describe("children follow the rule's shape", () => {
  const digit = range("0", "9");

  test("a greedy loop gives back one iteration: [12][3]", () => {
    const composed = grammar()
      .define("number", () => sequence([zeroOrMore(digit), digit]))
      .compose();
    const node = parsed(toParser(composed.rules.number)("123"));
    expect(node.children).toEqual([["1", "2"], "3"]);
  });

  test("either records the alternative that matched: [ab][c]", () => {
    const composed = grammar()
      .define("rule", () =>
        sequence([either(literal("a"), literal("ab")), literal("c")]),
      )
      .compose();
    const node = parsed(toParser(composed.rules.rule)("abc"));
    expect(node.children).toEqual([{ alternative: 1, value: "ab" }, "c"]);
  });

  test("a longer alternative is abandoned when it must be: [a][bc]", () => {
    const composed = grammar()
      .define("rule", () =>
        sequence([either(literal("ab"), literal("a")), literal("bc")]),
      )
      .compose();
    const node = parsed(toParser(composed.rules.rule)("abc"));
    expect(node.children).toEqual([{ alternative: 1, value: "a" }, "bc"]);
  });

  test("two alternatives with the same text are told apart", () => {
    const composed = grammar()
      .define("rule", () =>
        sequence([either(literal("a"), literal("a")), literal("b")]),
      )
      .compose();
    const node = parsed(toParser(composed.rules.rule)("ab"));
    expect(node.children[0]).toEqual({ alternative: 0, value: "a" });
  });

  test("optional is the value or undefined", () => {
    const composed = grammar()
      .define("rule", () => sequence([optional(literal("-")), digit]))
      .compose();
    const parse = toParser(composed.rules.rule);
    expect(parsed(parse("-1")).children).toEqual(["-", "1"]);
    expect(parsed(parse("1")).children).toEqual([undefined, "1"]);
  });

  test("a run the pattern folds is still one child per item", () => {
    const composed = grammar()
      .define("digit", () => range("0", "9"))
      .compose("year", ({ digit }) => sequence([digit, digit, digit, digit]));
    expect(toRegExp(composed).source).toBe("^[0-9]{4}$");
    const { children } = parsed(toParser(composed)("2026"));
    expect(children.map((child) => [child.rule, child.text])).toEqual([
      ["digit", "2"],
      ["digit", "0"],
      ["digit", "2"],
      ["digit", "6"],
    ]);
  });

  test("a repetition keeps every iteration, unlike a regex capture", () => {
    const composed = grammar()
      .define("word", () => either(literal("cat"), literal("dog")))
      .define("words", ({ word }) => oneOrMore(word))
      .compose();
    const node = parsed(toParser(composed.rules.words)("catdogcat"));
    expect(plain(node)).toEqual({
      rule: "words",
      at: [0, 9],
      children: [
        {
          rule: "word",
          at: [0, 3],
          children: { alternative: 0, value: "cat" },
        },
        {
          rule: "word",
          at: [3, 6],
          children: { alternative: 1, value: "dog" },
        },
        {
          rule: "word",
          at: [6, 9],
          children: { alternative: 0, value: "cat" },
        },
      ],
    });
    expect(/^(cat|dog)+$/.exec("catdogcat")?.[1]).toBe("cat");
  });

  test("an empty match has an empty span", () => {
    const composed = grammar()
      .define("blank", () => literal(""))
      .define("rule", ({ blank }) => sequence([literal("a"), blank]))
      .compose();
    const node = parsed(toParser(composed.rules.rule)("a"));
    expect(plain(node)).toEqual({
      rule: "rule",
      at: [0, 1],
      children: ["a", { rule: "blank", at: [1, 1], children: "" }],
    });
  });

  test("a range matches an astral character as one code point", () => {
    const composed = grammar()
      .define("face", () => range("😀", "😿"))
      .define("faces", ({ face }) => oneOrMore(face))
      .compose();
    const node = parsed(toParser(composed.rules.faces)("😀😺"));
    expect(plain(node)).toEqual({
      rule: "faces",
      at: [0, 4],
      children: [
        { rule: "face", at: [0, 2], children: "😀" },
        { rule: "face", at: [2, 4], children: "😺" },
      ],
    });
  });
});

describe("except", () => {
  const strings = grammar()
    .define("quote", () => literal('"'))
    .define("char", ({ quote }) => except(quote, literal("\\")))
    .define("escape", () => sequence([literal("\\"), except(literal("\n"))]))
    .define("string", ({ quote, char, escape }) =>
      sequence([quote, zeroOrMore(union(char, escape)), quote]),
    )
    .compose();
  const parse = toParser(strings.rules.string);

  test("gives the matched text, one code point at a time", () => {
    const node = parsed(parse('"a😀\\"\uD800\u{10FFFF}"'));
    expect(plain(node)).toEqual({
      rule: "string",
      at: [0, 10],
      children: [
        { rule: "quote", at: [0, 1], children: '"' },
        [
          { rule: "char", at: [1, 2], children: "a" },
          { rule: "char", at: [2, 4], children: "😀" },
          { rule: "escape", at: [4, 6], children: ["\\", '"'] },
          { rule: "char", at: [6, 7], children: "\uD800" },
          { rule: "char", at: [7, 9], children: "\u{10FFFF}" },
        ],
        { rule: "quote", at: [9, 10], children: '"' },
      ],
    });
  });

  test("accepts exactly what the regex accepts", () => {
    const regex = toRegExp(strings.rules.string);
    for (const input of [
      '""',
      '"\\n"',
      '"a\nb"',
      '"\\\n"',
      '"\\"',
      '"a',
      'a"',
      '"""',
      ...nearMisses('"ab\\"c"'),
    ])
      expect([input, parse(input).ok]).toEqual([input, regex.test(input)]);
  });

  test("a hundred thousand nested excepts parse", () => {
    const DEPTH = 100_000;
    let body: Expr = literal("a");
    for (let level = 0; level < DEPTH; level += 1) body = except(body);
    const deepParse = toParser(grammar().compose("deep", () => body));
    expect(parsed(deepParse("a")).children).toBe("a");
    expect(failedAt(deepParse("b"))).toBe(0);
  });
});

describe("union", () => {
  test("gives the matched alternative's value, preferring as either does", () => {
    const composed = grammar()
      .define("rule", () =>
        sequence([union(literal("a"), literal("ab")), literal("c")]),
      )
      .compose();
    const parse = toParser(composed.rules.rule);
    expect(parsed(parse("abc")).children).toEqual(["ab", "c"]);
    expect(parsed(parse("ac")).children).toEqual(["a", "c"]);
  });

  test("abandons a longer alternative when it must: [a][bc]", () => {
    const composed = grammar()
      .define("rule", () =>
        sequence([union(literal("ab"), literal("a")), literal("bc")]),
      )
      .compose();
    const node = parsed(toParser(composed.rules.rule)("abc"));
    expect(node.children).toEqual(["a", "bc"]);
  });

  test("keeps a reference's node and a sequence's tuple", () => {
    const composed = grammar()
      .define("digit", () => range("0", "9"))
      .define("items", ({ digit }) =>
        oneOrMore(union(digit, sequence([literal("x"), range("a", "c")]))),
      )
      .compose();
    const node = parsed(toParser(composed.rules.items)("1xb2"));
    expect(plain(node)).toEqual({
      rule: "items",
      at: [0, 4],
      children: [
        { rule: "digit", at: [0, 1], children: "1" },
        ["x", "b"],
        { rule: "digit", at: [3, 4], children: "2" },
      ],
    });
  });

  test("matches an astral character as one code point", () => {
    const composed = grammar()
      .define("chars", () =>
        oneOrMore(union(range("a", "z"), range("😀", "😿"))),
      )
      .compose();
    const node = parsed(toParser(composed.rules.chars)("a😺b"));
    expect(node.children).toEqual(["a", "😺", "b"]);
  });

  test("spans are those of the same grammar written with either", () => {
    const tagged = grammar()
      .define("letter", () => either(range("a", "z"), range("A", "Z")))
      .define("word", ({ letter }) => oneOrMore(letter))
      .define("words", ({ word }) =>
        sequence([word, zeroOrMore(sequence([literal(" "), word]))]),
      )
      .compose();
    const untagged = grammar()
      .define("letter", () => union(range("a", "z"), range("A", "Z")))
      .define("word", ({ letter }) => oneOrMore(letter))
      .define("words", ({ word }) =>
        sequence([word, zeroOrMore(sequence([literal(" "), word]))]),
      )
      .compose();
    const input = "Hello big World";
    const spans = (root: AnyNode) =>
      nodes(root).map((node) => [node.rule, node.span.start, node.span.end]);
    expect(spans(parsed(toParser(untagged.rules.words)(input)))).toEqual(
      spans(parsed(toParser(tagged.rules.words)(input))),
    );
  });
});

describe("anchored", () => {
  const domains = grammar()
    .define("name", () => oneOrMore(range("a", "z")))
    .define("domain", ({ name }) =>
      sequence([name, literal("."), literal("com")]),
    )
    .define("short", () => either(literal("a"), literal("ab")))
    .compose();

  /**
   * The match each anchoring finds, as `[start, end]`, or `undefined` for none.
   */
  const cases: readonly (readonly [
    Anchored,
    string,
    readonly [number, number] | undefined,
  ])[] = [
    [true, "example.com", [0, 11]],
    [true, "example.com!", undefined],
    ["start", "example.com!", [0, 11]],
    ["start", "!example.com", undefined],
    ["end", "see example.com", [4, 15]],
    ["end", "example.com!", undefined],
    [false, "see example.com now", [4, 15]],
    [false, "a.com b.com", [0, 5]],
    [false, "no domain here", undefined],
  ];

  test.each(cases)(
    "anchored: %p, on %p, matches %p, as the regex does",
    ({ row: [anchored, input, expected] }) => {
      expect(parseMatch(domains, "domain", anchored, input)).toEqual(expected);
      expect(regexMatch(domains, "domain", anchored, input)).toEqual(expected);
    },
  );

  test("the root node is the match, and its children are its parts", () => {
    const root = parsed(
      toParser(domains.rules.domain, { anchored: false })(
        "see example.com now",
      ),
    );
    expect(root.text).toBe("example.com");
    expect(root.children[0].text).toBe("example");
    expect(root.children[0].span).toMatchObject({ start: 4, end: 11 });
  });

  test("with the end unpinned, the preferred match wins, not the longest", () => {
    const root = parsed(
      toParser(domains.rules.short, { anchored: "start" })("abc"),
    );
    expect([root.text, root.children.alternative]).toEqual(["a", 0]);
    expect(regexMatch(domains, "short", "start", "abc")).toEqual([0, 1]);
  });

  test("with the start unpinned, the earliest match wins", () => {
    const root = parsed(
      toParser(domains.rules.short, { anchored: "end" })("xab"),
    );
    expect([root.text, root.children.alternative]).toEqual(["ab", 1]);
  });

  test.each(ANCHORED)(
    "anchored: %p, the realistic grammar finds what the regex finds",
    ({ row: anchored }) => {
      const samples: readonly (readonly [Realistic, string])[] = [
        ["timestamp", "2026-11-15T09:30:00.123+05:30"],
        ["semver", "10.20.30-alpha.1+build.5"],
        ["ipv4", "192.168.0.1"],
        ["uri", "https://example.com/a/b?q=1#top"],
      ];
      for (const [rule, sample] of samples)
        for (const input of [
          sample,
          `x ${sample}`,
          `${sample} x`,
          `x ${sample} x`,
          ...nearMisses(sample),
        ])
          expect([
            rule,
            input,
            parseMatch(realistic, rule, anchored, input),
          ]).toEqual([
            rule,
            input,
            regexMatch(realistic, rule, anchored, input),
          ]);
    },
  );
});

describe("positions", () => {
  const composed = grammar()
    .define("char", () => either(range("a", "z"), range("😀", "😿")))
    .define("word", ({ char }) => oneOrMore(char))
    .define("break", () =>
      either(literal("\n"), literal("\r\n"), literal("\r")),
    )
    .define("lines", ({ word, break: newline }) =>
      sequence([word, zeroOrMore(sequence([newline, word]))]),
    )
    .compose();
  const parse = toParser(composed.rules.lines);

  const at = (line: number, column: number) => ({ line, column });

  test("are 1-based, and columns count code points", () => {
    const node = parsed(parse("ab\n😀cd\r\nef\rg"));
    const words = nodes(node)
      .filter(({ rule }) => rule === "word")
      .map(({ text, span }) => [text, span.position()]);
    expect(words).toEqual([
      ["ab", { start: at(1, 1), end: at(1, 3) }],
      ["😀cd", { start: at(2, 1), end: at(2, 4) }],
      ["ef", { start: at(3, 1), end: at(3, 3) }],
      ["g", { start: at(4, 1), end: at(4, 2) }],
    ]);
    const chars = nodes(node)
      .filter(({ rule }) => rule === "char")
      .map(({ text, span }) => {
        const { start, end } = span.position();
        return `${text}@${start.line}:${start.column}-${end.line}:${end.column}`;
      });
    expect(chars.slice(2, 5)).toEqual(["😀@2:1-2:2", "c@2:2-2:3", "d@2:3-2:4"]);
  });

  test("a span ending with a line break ends at the start of the next line", () => {
    const node = parsed(parse("ab\n😀cd\r\nef\rg"));
    const breaks = nodes(node)
      .filter(({ rule }) => rule === "break")
      .map(({ span }) => span.position());
    expect(breaks).toEqual([
      { start: at(1, 3), end: at(2, 1) },
      { start: at(2, 4), end: at(3, 1) },
      { start: at(3, 3), end: at(4, 1) },
    ]);
  });

  test("the root spans every line", () => {
    expect(parsed(parse("ab\ncd")).span.position()).toEqual({
      start: at(1, 1),
      end: at(2, 3),
    });
  });
});

describe("the realistic grammar", () => {
  const accepted: readonly (readonly [Realistic, string])[] = [
    ["timestamp", "2026-11-15T09:30:00Z"],
    ["timestamp", "2026-11-15T09:30:00.123+05:30"],
    ["semver", "10.20.30-alpha.1+build.5"],
    ["semver", "0.0.0-0"],
    ["ipv4", "192.168.0.1"],
    ["ipv4", "255.255.255.255"],
    ["uri", "https://example.com/a/b?q=1#top"],
    ["uri", "s3+x://10.0.0.1:9000/bucket"],
    [
      "logLine",
      "2026-11-15T09:30:00Z INFO 10.0.0.1 https://example.com/x 1.2.3 user=ada -- signed in",
    ],
  ];

  test.each(accepted)(
    "%s parses %p, and its near misses agree with the regex",
    ({ row: [rule, input] }) => {
      const parse = toParser(realistic.rules[rule]);
      const regex = toRegExp(realistic.rules[rule]);
      const root = parsed(parse(input));
      expect([root.span.start, root.span.end]).toEqual([0, input.length]);
      for (const node of nodes(root))
        expect(node.text).toBe(input.slice(node.span.start, node.span.end));
      for (const candidate of nearMisses(input))
        expect([candidate, parse(candidate).ok]).toEqual([
          candidate,
          regex.test(candidate),
        ]);
    },
  );

  test("an IPv4 octet picks the alternative regex would", () => {
    const root = parsed(toParser(realistic.rules.ipv4)("255.25.2.0"));
    const octets = root.children
      .filter(
        (child): child is AstOf<typeof realistic.rules.decOctet> =>
          child.rule === "decOctet",
      )
      .map(({ children }) => children.alternative);
    expect(octets).toEqual([0, 3, 4, 4]);
  });
});

describe("grammars that arrive as data", () => {
  test("a JSON round trip parses to the same tree", () => {
    const data = JSON.parse(JSON.stringify(realistic)) as GrammarData;
    const input = "2026-11-15T09:30:00.5-08:00";
    expect(plain(parsed(toParser(enter(data, "timestamp"))(input)))).toEqual(
      plain(parsed(toParser(realistic.rules.timestamp)(input))),
    );
  });

  test("an entry that names no rule throws UnknownRuleError", () => {
    const error = attest.throws(AsterError.UnknownRuleError, () =>
      toParser(enter(date, "nope")),
    );
    expect(error.rule).toBe("nope");
  });

  test("an invalid rule is rejected as .define() would reject it", () => {
    const broken: GrammarData = {
      entry: "bad",
      definitions: [
        { name: "bad", body: { kind: "range", from: "z", to: "a" } },
      ],
    };
    attest.throws(AsterError.InvalidRangeError, () => toParser(broken));
  });
});

/**
 * The VM, the trace, and the fold are all loops, so neither nesting depth nor
 * input length is bounded by the call stack.
 */
describe("size", () => {
  test("a body nested a hundred thousand levels deep parses", () => {
    const DEPTH = 100_000;
    const body = deep(DEPTH);
    const parse = toParser(grammar().compose("deep", () => body));

    /**
     * The children nest one `[x, inner]` tuple per level, down to `"ab"`.
     */
    const unwrap = (input: string): [number, unknown, unknown] => {
      const root: unknown = parsed(parse(input)).children;
      let value = root;
      let depth = 0;
      for (; Array.isArray(value); depth += 1) value = value[1];
      return [depth, value, Array.isArray(root) ? root[0] : root];
    };
    expect(unwrap("ab")).toEqual([DEPTH, "ab", undefined]);
    expect(unwrap("xab")).toEqual([DEPTH, "ab", "x"]);
    expect(failedAt(parse("abx"))).toBe(2);
  });

  test("anchored anywhere but the start, a long input is still linear", () => {
    const composed = grammar()
      .define("letters", () => oneOrMore(range("a", "z")))
      .compose();
    const input = `${"a".repeat(100_000)}!`;
    for (const anchored of ["end", false] as const) {
      const started = performance.now();
      const result = toParser(composed.rules.letters, { anchored })(input);
      expect(performance.now() - started).toBeLessThan(1_000);
      if (anchored === "end") expect(failedAt(result)).toBe(100_000);
      else
        expect(parsed(result).span).toMatchObject({ start: 0, end: 100_000 });
    }
  });

  test("a body nested a hundred thousand levels deep is found inside text", () => {
    const body = deep(100_000);
    const parse = toParser(
      grammar().compose("deep", () => body),
      { anchored: false },
    );
    expect(parsed(parse("yyxab!")).span).toMatchObject({ start: 2, end: 5 });
    expect(failedAt(parse("yya"))).toBe(3);
  });

  test("a hundred thousand iterations of a named rule parse", () => {
    const COUNT = 100_000;
    const composed = grammar()
      .define("bit", () => either(literal("0"), literal("1")))
      .define("bits", ({ bit }) => oneOrMore(bit))
      .compose();
    const input = "01".repeat(COUNT / 2);
    const root = parsed(toParser(composed.rules.bits)(input));
    expect(root.children).toHaveLength(COUNT);
    expect(root.children[COUNT - 1]?.span).toMatchObject({
      start: COUNT - 1,
      end: COUNT,
    });
  });
});
