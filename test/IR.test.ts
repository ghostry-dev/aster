import {
  either,
  except,
  grammar,
  literal,
  oneOrMore,
  optional,
  range,
  repeat,
  sequence,
  union,
  zeroOrMore,
} from "@ghostry/aster";
import { subexpressions, type Expr } from "@ghostry/aster/unstable-ir";
import { expect, test } from "./index.ts";

const every = grammar()
  .define("digit", () => range("0", "9"))
  .define("sign", () => either(literal("+"), literal("-")))
  .define("base", () => union(literal("0x"), literal("0b")))
  .define("number", ({ sign, base, digit }) =>
    sequence([
      optional(sign),
      optional(base),
      oneOrMore(digit),
      zeroOrMore(sequence([literal(","), repeat(digit, 3)])),
      repeat(literal("!"), { min: 2 }),
    ]),
  )
  .compose("other", ({ sign, digit }) => except(sign, digit));

test("a grammar survives a JSON round trip as its definitions and entry", () => {
  const data: unknown = JSON.parse(JSON.stringify(every));
  expect(data).toStrictEqual({
    definitions: every.definitions,
    entry: "other",
  });
  expect(data).toStrictEqual(every);
});

test("a grammar without an entry rule round trips as its definitions", () => {
  const vocabulary = grammar()
    .define("a", () => literal("a"))
    .compose();
  expect(JSON.parse(JSON.stringify(vocabulary))).toStrictEqual({
    definitions: vocabulary.definitions,
  });
});

test("an unbounded repetition omits max rather than holding undefined", () => {
  const unbounded = repeat(literal("a"), { min: 2 });
  const bounded = repeat(literal("a"), { min: 2, max: 5 });

  expect("max" in unbounded).toBe(false);
  expect("max" in zeroOrMore(literal("a"))).toBe(false);
  expect("max" in oneOrMore(literal("a"))).toBe(false);
  expect(bounded.max).toBe(5);
  expect(zeroOrMore(literal("a")).min).toBe(0);
  expect(oneOrMore(literal("a")).min).toBe(1);
});

test("an exact count is the same node as equal bounds", () => {
  const counted = repeat(literal("a"), 3);

  expect(counted).toStrictEqual(repeat(literal("a"), { min: 3, max: 3 }));
  expect(Object.isFrozen(counted)).toBe(true);
});

test("subexpressions lists direct children in order, never a reference target", () => {
  const a = literal("a");
  const b = range("b", "c");
  const ref: Expr = { kind: "reference", name: "digit" };

  expect(subexpressions(a)).toEqual([]);
  expect(subexpressions(b)).toEqual([]);
  expect(subexpressions(ref)).toEqual([]);
  expect(subexpressions(sequence([a, b, ref]))).toEqual([a, b, ref]);
  expect(subexpressions(either(b, a))).toEqual([b, a]);
  expect(subexpressions(union(b, a))).toEqual([b, a]);
  expect(subexpressions(except(b, ref))).toEqual([b, ref]);
  expect(subexpressions(optional(a))).toEqual([a]);
  expect(subexpressions(repeat(b, { min: 1, max: 2 }))).toEqual([b]);
});

test("rules are in definition order, so references only point backward", () => {
  const seen = new Set<string>();
  for (const rule of every.definitions) {
    const pending: Expr[] = [rule.body];
    for (let expr = pending.pop(); expr !== undefined; expr = pending.pop()) {
      if (expr.kind === "reference") expect(seen.has(expr.name)).toBe(true);
      pending.push(...subexpressions(expr));
    }
    seen.add(rule.name);
  }
  expect([...seen]).toEqual(["digit", "sign", "base", "number", "other"]);
});
