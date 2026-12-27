import { concatenate, equal, fingerprintOf } from "#internal/Fingerprint";
import { Random } from "./fixtures/random.ts";
import { describe, expect, test } from "./index.ts";

/**
 * Code units a pattern's text can hold, including the ones a hash over code
 * points or over bytes would get wrong: an astral character's two halves, lone
 * surrogates, U+0000, and U+FFFF.
 */
const UNITS = ["a", "b", "\u{0}", "\u{1F600}", "\uD800", "\uDC00", "\uFFFF"];

function randomString(random: Random): string {
  let value = "";
  for (let count = random.int(0, 12); count > 0; count -= 1)
    value += random.pick(UNITS);
  return value;
}

/**
 * Cut a string at random code unit offsets, which can split a surrogate pair,
 * as the emitter's pieces never do but nothing here relies on.
 */
function cut(value: string, random: Random): string[] {
  const parts: string[] = [];
  let from = 0;
  for (let pieces = random.int(1, 4); pieces > 1; pieces -= 1) {
    const to = random.int(from, value.length);
    parts.push(value.slice(from, to));
    from = to;
  }
  parts.push(value.slice(from));
  return parts;
}

describe("fingerprints", () => {
  test("joining agrees with fingerprinting the joined string", () => {
    const random = new Random(1);
    for (let run = 0; run < 2_000; run += 1) {
      const value = randomString(random);
      const parts = cut(value, random).map(fingerprintOf);
      const whole = fingerprintOf(value);
      expect(equal(concatenate(parts), whole)).toBe(true);
      const [first, ...rest] = parts;
      if (first !== undefined)
        expect(equal(concatenate([first, concatenate(rest)]), whole)).toBe(
          true,
        );
    }
  });

  test("nothing joined is the empty string", () => {
    expect(equal(concatenate([]), fingerprintOf(""))).toBe(true);
  });

  test("length is part of a fingerprint", () => {
    expect(equal(fingerprintOf("\u{0}a"), fingerprintOf("a"))).toBe(false);
  });

  /**
   * Probabilistic: with random bases, any two of these 4,096 strings collide
   * with probability under 10⁻¹⁵, so this fails less than once in 10⁸ runs.
   */
  test("different strings of one length differ", () => {
    const seen = new Set<string>();
    for (let first = 0; first < 64; first += 1)
      for (let second = 0; second < 64; second += 1) {
        const print = fingerprintOf(String.fromCharCode(first, second));
        seen.add(`${print.first.hash}:${print.second.hash}`);
      }
    expect(seen.size).toBe(64 * 64);
  });
});
