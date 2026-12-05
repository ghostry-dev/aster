/**
 * Code point handling shared by the emitter and the NFA. Text is read by code
 * point, never by UTF-16 code unit, matching a `u` or `v` flag regex: an astral
 * character is one code point, and a lone surrogate is one code point too.
 *
 * @module
 */

/**
 * A sorted set of disjoint, non-adjacent, inclusive code point ranges.
 */
export type CodePointSet = readonly (readonly [number, number])[];

/**
 * The code point of a string that is exactly one code point, else `undefined`.
 */
export function codePoint(value: unknown): number | undefined {
  if (typeof value !== "string") return undefined;
  const point = value.codePointAt(0);
  if (point === undefined) return undefined;
  return value.length === (point > 0xffff ? 2 : 1) ? point : undefined;
}

/**
 * Every code point of `text`, in order.
 */
export function codePoints(text: string): number[] {
  return [...text].map((character) => character.codePointAt(0) ?? 0);
}

/**
 * Sort and merge ranges into a canonical {@link CodePointSet}: overlapping and
 * adjacent ranges become one.
 */
export function merge(
  ranges: readonly (readonly [number, number])[],
): CodePointSet {
  const sorted = [...ranges].sort((left, right) => left[0] - right[0]);
  const merged: [number, number][] = [];
  for (const [from, to] of sorted) {
    const previous = merged[merged.length - 1];
    if (previous !== undefined && from <= previous[1] + 1) {
      previous[1] = Math.max(previous[1], to);
    } else {
      merged.push([from, to]);
    }
  }
  return merged;
}

/**
 * The largest code point.
 */
export const MAX = 0x10ffff;

/**
 * Every code point not in `set`.
 */
export function complement(set: CodePointSet): CodePointSet {
  const missing: [number, number][] = [];
  let next = 0;
  for (const [from, to] of set) {
    if (from > next) missing.push([next, from - 1]);
    next = to + 1;
  }
  if (next <= MAX) missing.push([next, MAX]);
  return missing;
}

/**
 * Whether `point` is in `set`, by binary search.
 */
export function contains(set: CodePointSet, point: number): boolean {
  let low = 0;
  let high = set.length - 1;
  while (low <= high) {
    const middle = (low + high) >>> 1;
    const range = set[middle];
    if (range === undefined) return false;
    if (point < range[0]) high = middle - 1;
    else if (point > range[1]) low = middle + 1;
    else return true;
  }
  return false;
}

/**
 * The code points in both `left` and `right`, by a merge of the two sorted
 * range lists.
 */
export function intersect(
  left: CodePointSet,
  right: CodePointSet,
): CodePointSet {
  const both: [number, number][] = [];
  let i = 0;
  let j = 0;
  while (i < left.length && j < right.length) {
    const a = left[i];
    const b = right[j];
    if (a === undefined || b === undefined) break;
    const from = Math.max(a[0], b[0]);
    const to = Math.min(a[1], b[1]);
    if (from <= to) both.push([from, to]);
    if (a[1] < b[1]) i += 1;
    else j += 1;
  }
  return both;
}

/**
 * Whether to write a set negated: when its complement has fewer ranges, or as
 * many and the negated text is shorter. Failure messages choose the same way.
 */
export function negatedFirst(
  set: CodePointSet,
  missing: CodePointSet,
  positive: string,
  negated: string,
): boolean {
  if (missing.length !== set.length) return missing.length < set.length;
  return negated.length < positive.length;
}
