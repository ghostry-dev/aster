/**
 * Karp–Rabin fingerprints of UTF-16 text: polynomial hashes that combine, so a
 * text made of pieces is fingerprinted from its pieces' fingerprints without
 * reading them again.
 *
 * Reference: R. M. Karp and M. O. Rabin, "Efficient randomized pattern-matching
 * algorithms", IBM Journal of Research and Development 31(2), 249–260, 1987.
 *
 * **The hash.** A string of code units s₀s₁…sₙ₋₁ is read as the polynomial
 * s₀xⁿ⁻¹ + s₁xⁿ⁻² + … + sₙ₋₁ and evaluated at a base b modulo a prime p, by
 * Horner's rule. Since h(uv) = h(u)·b^|v| + h(v) (mod p), a fingerprint keeps
 * b^length beside the hash, and joining costs one multiplication and one
 * addition per piece.
 *
 * **Collisions.** Two different strings of one length n differ by a nonzero
 * polynomial of degree below n: its coefficients are differences of code units,
 * all below 2¹⁶ and so below p, and not all zero. It has at most n − 1 roots
 * modulo p, so with b drawn uniformly from the p − 1 nonzero residues the
 * strings collide with probability at most (n − 1)/(p − 1), whichever strings
 * they are, as long as they were chosen without knowing b. Two primes with
 * independent bases multiply the bounds: under 10⁻⁴ for two texts of 600,000
 * code units, the longest the tests write, and under 10⁻⁸ below 6,000.
 *
 * A fixed base has no such bound: strings can be built to collide under it. So
 * each base is drawn once, when this module loads. `Math.random` is enough,
 * since what the bound needs is strings that do not depend on the base, and a
 * grammar is written before the base exists. Nothing a caller decides depends
 * on the draw: equal fingerprints only say two texts are worth reading, so
 * patterns come out the same in every run, and a collision costs time, never
 * correctness.
 *
 * **Length is part of a fingerprint**, because the polynomial does not fix it:
 * a leading U+0000 is a zero coefficient, so `"\0a"` hashes as `"a"` does.
 *
 * **Primes below 2²⁶** keep a product of two residues below 2⁵³, exact in a
 * double. A native implementation would take one prime such as 2⁶¹ − 1, whose
 * products need 128 bits.
 */
export interface Fingerprint {
  readonly length: number;
  readonly first: Residue;
  readonly second: Residue;
}

/**
 * A string's hash modulo one prime, and the base raised to its length modulo
 * the same prime.
 */
interface Residue {
  readonly hash: number;
  readonly power: number;
}

interface Field {
  readonly modulus: number;
  readonly base: number;
}

/**
 * A prime field with its base drawn uniformly from the nonzero residues.
 */
function field(modulus: number): Field {
  return { modulus, base: 1 + Math.floor(Math.random() * (modulus - 1)) };
}

/**
 * The two largest primes below 2²⁶.
 */
const FIRST = field(67_108_859);
const SECOND = field(67_108_837);

export function fingerprintOf(value: string): Fingerprint {
  return {
    length: value.length,
    first: horner(value, FIRST),
    second: horner(value, SECOND),
  };
}

/**
 * The fingerprint of texts in order, from theirs alone.
 */
export function concatenate(parts: readonly Fingerprint[]): Fingerprint {
  let length = 0;
  for (const part of parts) length += part.length;
  return {
    length,
    first: joined(
      parts.map((part) => part.first),
      FIRST,
    ),
    second: joined(
      parts.map((part) => part.second),
      SECOND,
    ),
  };
}

/**
 * Whether two fingerprints are equal: always for equal texts, and for unequal
 * ones with the probability bounded above.
 */
export function equal(left: Fingerprint, right: Fingerprint): boolean {
  return (
    left.length === right.length
    && left.first.hash === right.first.hash
    && left.second.hash === right.second.hash
  );
}

function horner(value: string, { modulus, base }: Field): Residue {
  let hash = 0;
  let power = 1;
  for (let index = 0; index < value.length; index += 1) {
    hash = (hash * base + value.charCodeAt(index)) % modulus;
    power = (power * base) % modulus;
  }
  return { hash, power };
}

function joined(parts: readonly Residue[], { modulus }: Field): Residue {
  let hash = 0;
  let power = 1;
  for (const part of parts) {
    hash = (hash * part.power + part.hash) % modulus;
    power = (power * part.power) % modulus;
  }
  return { hash, power };
}
