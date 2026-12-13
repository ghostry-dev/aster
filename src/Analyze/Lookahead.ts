/**
 * What the rest of the input decides: which states would succeed on it. The
 * exact pass reads it to tell which paths a backtracking engine never takes.
 *
 * @module
 */

import type { CodePointSet } from "../CodePoints.ts";
import { printable, representative } from "./Attack.ts";
import type { Automaton } from "./Automaton.ts";
import { STATES_PER_STEP, WORDS_PER_STEP, type Budget } from "./Budget.ts";

export interface Move {
  readonly char: number;
  readonly look: number;
}

/**
 * A set of an automaton's states, one bit each.
 */
type Bits = Uint32Array;

function bits(states: number): Bits {
  return new Uint32Array(Math.ceil(states / 32));
}

function add(set: Bits, state: number): void {
  set[state >>> 5] = (set[state >>> 5] ?? 0) | (1 << (state & 31));
}

function has(set: Bits, state: number): boolean {
  return ((set[state >>> 5] ?? 0) & (1 << (state & 31))) !== 0;
}

function* indices(set: Bits): Generator<number> {
  for (let at = 0; at < set.length; at += 1)
    for (let word = set[at] ?? 0; word !== 0; word &= word - 1)
      yield at * 32 + 31 - Math.clz32(word & -word);
}

/**
 * A set as a string, equal for equal sets, to key a map: two code units a word.
 */
function text(set: Bits): string {
  let out = "";
  for (const word of set)
    out += String.fromCharCode(word & 0xffff, word >>> 16);
  return out;
}

/**
 * A deterministic automaton that reads the input backwards. Its state at an
 * offset is the set of states that would succeed on the input from there: a
 * `char` state that accepts the next code point and whose ε-closure reaches one
 * that succeeds on the rest, plus `accept` wherever reaching it is success,
 * which is everywhere for a pattern not anchored at the end and only at the end
 * of the input for one that is.
 *
 * It is built by subset construction from the end of the input over atoms, the
 * ranges into which every `char` state's set cuts the code points, so that two
 * code points in one atom behave the same everywhere. Each state remembers the
 * step that first reached it, so a shortest input with a given look-ahead can
 * be read back as an attack's suffix.
 *
 * No input has a lone high surrogate right before a lone low one: written in a
 * string, the two are one code point, and that is how the engine reads them.
 * Where the pattern tells surrogates apart, a state also says whether the input
 * from there starts with a low surrogate, and a high one never steps back to a
 * state that does. The forward search only steps where a look-ahead steps back,
 * so it never takes the pair, and neither does an attack read off it. Where
 * every set takes all surrogates or none, any of them can stand for another,
 * and a run of high ones is a real input, so nothing changes.
 */
export class Lookahead {
  readonly #automaton: Automaton;
  readonly #atoms: readonly (readonly [number, number])[];
  /**
   * The states in each look-ahead, as {@link Bits}: a pattern with a thousand
   * states can have hundreds in every one of a million look-aheads.
   */
  readonly #members: Bits[] = [];
  /**
   * Whether the input from there starts with a lone low surrogate.
   */
  readonly #low: boolean[] = [];
  /**
   * `#back[look].get(atom)`: every look-ahead that `atom` steps back to `look`
   * from, which is what the input after that atom can have.
   */
  readonly #back: Map<number, number[]>[] = [];
  readonly #parent: ({
    readonly from: number;
    readonly char: number;
  } | null)[] = [];
  readonly #moves = new Map<string, readonly Move[]>();

  constructor(automaton: Automaton, anchoredEnd: boolean, budget: Budget) {
    this.#automaton = automaton;
    const { cut, surrogates } = atoms(automaton);
    this.#atoms = cut;
    const { accept } = automaton;
    const { length } = automaton.states;
    /**
     * The `char` states that accept each atom.
     */
    const accepting = cut.map(() => bits(length));
    automaton.states.forEach((_, state) => {
      for (const atom of this.#within(automaton.set(state))) {
        const mask = accepting[atom];
        if (mask !== undefined) add(mask, state);
        budget.spend(1 / STATES_PER_STEP);
      }
    });
    const ids = new Map<string, number>();
    const intern = (
      members: Bits,
      low: boolean,
      parent: { readonly from: number; readonly char: number } | null,
    ): number => {
      const key = `${low ? "low:" : ""}${text(members)}`;
      const known = ids.get(key);
      if (known !== undefined) return known;
      budget.spend();
      const id = this.#members.length;
      ids.set(key, id);
      this.#members.push(members);
      this.#low.push(low);
      this.#back.push(new Map());
      this.#parent.push(parent);
      return id;
    };
    const end = bits(length);
    add(end, accept);
    intern(end, false, null);
    for (let look = 0; look < this.#members.length; look += 1) {
      const before = this.#before(this.#members[look] ?? bits(length), budget);
      const afterLow = this.#low[look] ?? false;
      this.#atoms.forEach((atom, index) => {
        budget.spend(1 + before.length / WORDS_PER_STEP);
        const [from] = atom;
        if (surrogates && afterLow && from >= 0xd800 && from <= 0xdbff) return;
        const mask = accepting[index];
        const members = before.map((word, at) => word & (mask?.[at] ?? 0));
        if (!anchoredEnd) add(members, accept);
        const step = { from: look, char: representative([atom]) };
        const to = intern(
          members,
          surrogates && from >= 0xdc00 && from <= 0xdfff,
          step,
        );
        /**
         * Any atom from the same look-ahead gives as short a suffix, so prefer
         * one that reads.
         */
        const first = this.#parent[to];
        if (
          first?.from === look
          && !printable(first.char)
          && printable(step.char)
        )
          this.#parent[to] = step;
        const back = this.#back[to];
        const list = back?.get(index);
        if (list === undefined) back?.set(index, [look]);
        else list.push(look);
      });
    }
  }

  get size(): number {
    return this.#members.length;
  }

  succeeds(look: number, state: number): boolean {
    const members = this.#members[look];
    return members !== undefined && has(members, state);
  }

  /**
   * The `char` states whose ε-closure reaches a member: a backward walk over
   * ε-moves from the members, stopping at the `char` states it meets.
   */
  #before(members: Bits, budget: Budget): Bits {
    const out = bits(this.#automaton.states.length);
    const seen = members.slice();
    const queue = [...indices(members)];
    for (let index = 0; index < queue.length; index += 1) {
      for (const from of this.#automaton.reverse(queue[index] ?? 0)) {
        if (this.#automaton.isChar(from)) add(out, from);
        else if (!has(seen, from)) {
          add(seen, from);
          queue.push(from);
        }
      }
    }
    budget.spend(queue.length / STATES_PER_STEP);
    return out;
  }

  moves(look: number, set: CodePointSet): readonly Move[] {
    const key = `${look}:${set.join(";")}`;
    const known = this.#moves.get(key);
    if (known !== undefined) return known;
    const chars = new Map<number, number>();
    const back = this.#back[look];
    for (const index of this.#within(set)) {
      const atom = this.#atoms[index];
      const after = back?.get(index);
      if (atom === undefined || after === undefined) continue;
      const char = representative([atom]);
      for (const to of after) {
        const known = chars.get(to);
        if (known === undefined || (!printable(known) && printable(char)))
          chars.set(to, char);
      }
    }
    const out = [...chars].map(([to, char]) => ({ char, look: to }));
    this.#moves.set(key, out);
    return out;
  }

  /**
   * The atoms inside `set`, which is a union of atoms because every set the
   * search intersects is.
   */
  *#within(set: CodePointSet): Generator<number> {
    for (const [from, to] of set) {
      let low = 0;
      let high = this.#atoms.length - 1;
      while (low < high) {
        const middle = (low + high) >>> 1;
        if ((this.#atoms[middle]?.[1] ?? 0) < from) low = middle + 1;
        else high = middle;
      }
      for (let index = low; index < this.#atoms.length; index += 1) {
        const atom = this.#atoms[index];
        if (atom === undefined || atom[0] > to) break;
        yield index;
      }
    }
  }

  /**
   * A shortest input whose look-ahead is `look`, read back from the steps that
   * first reached it: each step prepends a code point.
   */
  suffix(look: number): string {
    const chars: number[] = [];
    for (
      let step = this.#parent[look];
      step !== undefined && step !== null;
      step = this.#parent[step.from]
    )
      chars.push(step.char);
    return String.fromCodePoint(...chars);
  }
}

/**
 * The ranges into which every `char` state's set cuts the code points, in order
 * and covering all of them, and whether any set tells surrogates apart: cuts
 * one inside the range of them. If so, the high and low halves are cut apart
 * too, so that the look-ahead can keep a high one from coming right before a
 * low one.
 */
function atoms(automaton: Automaton): {
  readonly cut: (readonly [number, number])[];
  readonly surrogates: boolean;
} {
  const cuts = new Set<number>([0]);
  for (const state of automaton.states)
    if (state.op === "char")
      for (const [from, to] of state.set) {
        cuts.add(from);
        if (to < 0x10ffff) cuts.add(to + 1);
      }
  const surrogates = [...cuts].some((at) => at > 0xd800 && at < 0xe000);
  if (surrogates) for (const at of [0xd800, 0xdc00, 0xe000]) cuts.add(at);
  const sorted = [...cuts].sort((x, y) => x - y);
  return {
    cut: sorted.map((from, index) => [
      from,
      (sorted[index + 1] ?? 0x110000) - 1,
    ]),
    surrogates,
  };
}
