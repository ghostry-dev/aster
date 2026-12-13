/**
 * Attack strings, and the choice of the code points they are written with.
 *
 * @module
 */

import { complement, merge, type CodePointSet } from "../CodePoints.ts";
import type { Attack } from "../Types.ts";
import type { Automaton } from "./Automaton.ts";

/**
 * An input that drives the ambiguity: a shortest prefix to the state where the
 * pump starts, the pump, and a suffix no state accepts, so every path fails and
 * a backtracking engine has to try them all. Where every code point is accepted
 * somewhere, there is no such character and the suffix is empty: the finding
 * stands, since the analysis is about paths, but that attack may match
 * quickly.
 *
 * The prefix is found on the ε-NFA by a 0-1 breadth-first search, where an
 * ε-move costs nothing and a `char` state costs one code point, so it needs no
 * ε-closures.
 */
export function attack(automaton: Automaton, at: number, pump: string): Attack {
  const parent = new Map<number, number>();
  const deque: number[] = [automaton.start];
  const seen = new Set<number>([automaton.start]);
  while (deque.length > 0) {
    const node = deque.shift() ?? automaton.start;
    if (node === at) break;
    for (const next of automaton.edges(node)) {
      if (seen.has(next)) continue;
      seen.add(next);
      parent.set(next, node);
      if (automaton.isChar(node)) deque.push(next);
      else deque.unshift(next);
    }
  }
  const chars: number[] = [];
  for (let node = parent.get(at); node !== undefined; node = parent.get(node))
    if (automaton.isChar(node)) chars.push(representative(automaton.set(node)));
  const used = merge(
    [...automaton.states.keys()]
      .filter((state) => automaton.rules(state) !== null)
      .flatMap((state) => [...automaton.set(state)]),
  );
  return {
    prefix: String.fromCodePoint(...chars.reverse()),
    pump,
    suffix: unused(used),
  };
}

/**
 * A code point from a set to put in an attack string: a printable ASCII one
 * where the set has one, so attacks are readable, and otherwise its first that
 * is not a surrogate, since a lone surrogate can join its neighbor in the
 * string into one code point.
 */
export function representative(points: CodePointSet): number {
  for (const [from, to] of points)
    if (to >= 0x21 && from <= 0x7e) return Math.max(from, 0x21);
  for (const [from, to] of points) {
    if (from < 0xd800 || from > 0xdfff) return from;
    if (to > 0xdfff) return 0xe000;
  }
  return points[0]?.[0] ?? 0;
}

export function printable(point: number): boolean {
  return point >= 0x21 && point <= 0x7e;
}

/**
 * The first code point no range of `used` contains, as a string, or `""` if
 * every code point is used. A surrogate only if nothing else is free, since a
 * lone one can join the pump before it into one code point.
 */
function unused(used: CodePointSet): string {
  const free = complement(used);
  for (const [from, to] of free) {
    if (from < 0xd800 || from > 0xdfff) return String.fromCodePoint(from);
    if (to > 0xdfff) return String.fromCodePoint(0xe000);
  }
  const [first] = free;
  return first === undefined ? "" : String.fromCodePoint(first[0]);
}
