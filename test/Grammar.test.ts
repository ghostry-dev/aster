import {
  AsterError,
  either,
  except,
  grammar,
  literal,
  oneOrMore,
  optional,
  range,
  sequence,
  union,
  zeroOrMore,
  type Vocabulary,
} from "@ghostry/aster";
import { attest, describe, expect, test } from "./index.ts";

test("rules are stored in definition order as name-referenced plain data", () => {
  const composed = grammar()
    .define("digit", () => range("0", "9"))
    .define("year", ({ digit }) => sequence([digit, digit, digit, digit]))
    .compose();

  expect(composed.definitions).toEqual([
    { name: "digit", body: { kind: "range", from: "0", to: "9" } },
    {
      name: "year",
      body: {
        kind: "sequence",
        items: [
          { kind: "reference", name: "digit" },
          { kind: "reference", name: "digit" },
          { kind: "reference", name: "digit" },
          { kind: "reference", name: "digit" },
        ],
      },
    },
  ]);
});

test("every combinator produces frozen, JSON-serializable data", () => {
  const composed = grammar()
    .define("a", () => literal("a"))
    .define("b", ({ a }) =>
      sequence([
        either(a, literal("b")),
        union(a, literal("c")),
        except(a, range("0", "9")),
        optional(a),
        zeroOrMore(a),
        oneOrMore(range("x", "z")),
      ]),
    )
    .compose();

  expect(JSON.parse(JSON.stringify(composed))).toEqual(composed);
  expectFrozen(composed);
});

test("define freezes a hand-built body, every array included", () => {
  const a = { kind: "literal", value: "a" } as const;
  const composed = grammar()
    .define("hand", () => ({
      kind: "sequence",
      items: [
        { kind: "either", alternatives: [a] },
        { kind: "union", alternatives: [a] },
        { kind: "except", excluded: [a] },
      ],
    }))
    .compose();

  expectFrozen(composed);
});

/**
 * Walks with a stack, as every walk over a grammar in this repository does.
 */
function expectFrozen(root: unknown): void {
  const stack: unknown[] = [root];
  while (stack.length > 0) {
    const value = stack.pop();
    if (typeof value !== "object" || value === null) continue;
    expect(Object.isFrozen(value)).toBe(true);
    stack.push(...Object.values(value));
  }
}

test("a builder receives references to exactly the earlier rules", () => {
  const seen: Vocabulary[] = [];
  grammar()
    .define("first", (rules) => {
      seen.push(rules);
      return literal("1");
    })
    .define("second", (rules) => {
      seen.push(rules);
      return literal("2");
    })
    .define("third", (rules) => {
      seen.push(rules);
      return literal("3");
    });

  expect(seen.map((rules) => Object.keys(rules))).toEqual([
    [],
    ["first"],
    ["first", "second"],
  ]);
  expect(seen[2]).toEqual({
    first: { kind: "reference", name: "first" },
    second: { kind: "reference", name: "second" },
  });
});

test("a rule named __proto__ is an own reference, not a prototype", () => {
  let rules: Vocabulary = {};
  grammar()
    .define("__proto__", () => literal("p"))
    .define("next", (seen) => {
      rules = seen;
      return literal("n");
    });

  expect(Object.keys(rules)).toEqual(["__proto__"]);
  expect(Object.getPrototypeOf(rules)).toBe(Object.prototype);
});

test("defining a name twice throws DuplicateRuleError naming the rule", () => {
  const base = grammar().define("digit", () => range("0", "9"));

  const error = attest.throws(AsterError.DuplicateRuleError, () =>
    // @ts-expect-error `digit` is already defined; the runtime check is under test
    base.define("digit", () => literal("0")),
  );

  expect(error).toBeInstanceOf(AsterError);
  expect(error.name).toBe("@ghostry/aster:DuplicateRuleError");
  expect(error.rule).toBe("digit");
  expect(error.message).toContain('"digit"');
});

test("builders are immutable, so chains branch from a shared prefix", () => {
  const base = grammar().define("digit", () => range("0", "9"));
  const left = base.define("left", () => literal("l")).compose();
  const right = base.define("right", () => literal("r")).compose();

  expect(base.compose().definitions.map((rule) => rule.name)).toEqual([
    "digit",
  ]);
  expect(left.definitions.map((rule) => rule.name)).toEqual(["digit", "left"]);
  expect(right.definitions.map((rule) => rule.name)).toEqual([
    "digit",
    "right",
  ]);
});

describe("entry rules", () => {
  const base = grammar()
    .define("digit", () => range("0", "9"))
    .define("dash", () => literal("-"));
  const date = base.compose("date", ({ digit, dash }) =>
    sequence([digit, dash, digit]),
  );

  test("compose(name, build) defines the entry rule last", () => {
    expect(date.entry).toBe("date");
    expect(date.definitions.map(({ name }) => name)).toEqual([
      "digit",
      "dash",
      "date",
    ]);
    expect(date.definitions[2]?.body).toEqual({
      kind: "sequence",
      items: [
        { kind: "reference", name: "digit" },
        { kind: "reference", name: "dash" },
        { kind: "reference", name: "digit" },
      ],
    });
  });

  test("compose() leaves the entry out rather than undefined", () => {
    const composed = base.compose();
    expect("entry" in composed).toBe(false);
    expect(Object.keys(composed)).toEqual(["definitions"]);
    expect(Object.keys(date)).toEqual(["definitions", "entry"]);
  });

  test("the entry rule's body is checked as define checks a body", () => {
    const error = attest.throws(AsterError.NullableQuantifierError, () =>
      base.compose("loop", () => oneOrMore(optional(literal("a")))),
    );
    expect(error.rule).toBe("loop");
    attest.throws(AsterError.UnknownReferenceError, () =>
      base.compose("late", () => ({ kind: "reference", name: "nope" })),
    );
  });

  test("the entry rule's name must be new", () => {
    const error = attest.throws(AsterError.DuplicateRuleError, () =>
      // @ts-expect-error `digit` is already defined; the runtime check is under test
      base.compose("digit", () => literal("0")),
    );
    expect(error.rule).toBe("digit");
  });

  test("a rejected entry rule leaves the builder unchanged", () => {
    attest.throws(AsterError.InvalidRangeError, () =>
      base.compose("bad", () => range("z", "a")),
    );
    expect(base.compose().definitions.map(({ name }) => name)).toEqual([
      "digit",
      "dash",
    ]);
  });

  test("the entry rule's body is frozen, every array included", () => {
    const items = [literal("a")];
    const composed = grammar().compose("rule", () => ({
      kind: "sequence",
      items,
    }));
    expect(Object.isFrozen(composed.definitions[0]?.body)).toBe(true);
    expect(Object.isFrozen(items)).toBe(true);
  });
});

describe("rules", () => {
  const base = grammar()
    .define("digit", () => range("0", "9"))
    .define("dash", () => literal("-"));
  const date = base.compose("date", ({ digit, dash }) =>
    sequence([digit, dash, digit]),
  );

  test("each rule is the same grammar entered there", () => {
    const { digit } = date.rules;
    expect(digit.entry).toBe("digit");
    expect(digit.definitions).toBe(date.definitions);
    expect(digit.rules).toBe(date.rules);
  });

  test("a grammar with an entry rule is its own entry in rules", () => {
    expect(date.rules.date).toBe(date);
  });

  test("a grammar without an entry rule still has every rule", () => {
    const composed = base.compose();
    expect(Object.keys(composed.rules)).toEqual(["digit", "dash"]);
    expect(composed.rules.dash.entry).toBe("dash");
    expect(composed.rules.dash.rules).toBe(composed.rules);
  });

  test("each rule's grammar is made once", () => {
    expect(date.rules.digit).toBe(date.rules.digit);
    expect(date.rules.digit.rules.dash).toBe(date.rules.dash);
  });

  test("rules is not enumerable, so JSON holds only the data", () => {
    expect(Object.keys(date)).not.toContain("rules");
    expect(Object.keys(JSON.parse(JSON.stringify(date)))).toEqual([
      "definitions",
      "entry",
    ]);
    expect(JSON.parse(JSON.stringify(date.rules.digit)).entry).toBe("digit");
  });

  test("every grammar and its rules are frozen", () => {
    expect(Object.isFrozen(date)).toBe(true);
    expect(Object.isFrozen(date.definitions)).toBe(true);
    expect(Object.isFrozen(date.rules)).toBe(true);
    expect(Object.isFrozen(date.rules.digit)).toBe(true);
  });

  test("a name that is not a rule reads as undefined", () => {
    const rules: Record<string, unknown> = date.rules;
    expect(rules["toString"]).toBeUndefined();
    expect(rules["constructor"]).toBeUndefined();
    expect(rules["nope"]).toBeUndefined();
  });

  test("a rule named __proto__ is an own key", () => {
    const composed = grammar()
      .define("__proto__", () => literal("p"))
      .compose();
    expect(Object.keys(composed.rules)).toEqual(["__proto__"]);
    expect(composed.rules.__proto__.entry).toBe("__proto__");
  });
});
