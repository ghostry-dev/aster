/**
 * The ε-NFA the analysis searches, and the named rules its states are in. It is
 * separate from the parser's, in `NFA.ts`: it is built from the emitted
 * pattern's structure, so it has the pattern's collapsed classes and no trace
 * marks.
 *
 * @module
 */

import type { CodePointSet } from "../CodePoints.ts";
import { AsterError } from "../Error.ts";

/**
 * The named rules enclosing a state, innermost first.
 */
export interface Rules {
  readonly name: string;
  readonly parent: Rules | null;
  readonly depth: number;
}

/**
 * A Thompson ε-NFA state. `split` may have any number of targets, in priority
 * order: the engine tries the first one first.
 */
export type State =
  | {
      readonly op: "char";
      readonly set: CodePointSet;
      readonly rules: Rules | null;
      next: number;
    }
  | {
      readonly op: "split";
      readonly targets: readonly number[];
      readonly rules: Rules | null;
    }
  | { readonly op: "jump"; readonly rules: Rules | null; next: number }
  | { readonly op: "accept" };

/**
 * The automaton the analysis searches, over the `char` states of a Thompson
 * ε-NFA. Being at a `char` state means its set is the next code point consumed.
 * `successors(c)` is where the automaton can be after consuming it: the `char`
 * states its ε-closure reaches, each with how many distinct ε-paths lead there
 * (1, or 2 for "more than one"). A backtracking engine tries each ε-path
 * separately, so two of them are two paths: `(?:|)a` in a loop is exponential.
 *
 * Successors are computed lazily, per state, and only for the states a search
 * touches. Removing every ε-move up front costs O(m²) on a run of optionals,
 * `x?x?x?…`, where each `x` reaches every later one; but only states on or
 * between loops can be ambiguous, and a pattern without loops never asks.
 * Components and reachability are found on the ε-NFA itself, which is linear in
 * the pattern.
 */
export class Automaton {
  readonly #closures = new Map<number, ReadonlyMap<number, number>>();
  readonly #scopes = new Map<number, ReadonlyMap<number, Rules | null>>();
  readonly #restarts = new Map<number, Map<number, Rules | null>>();
  readonly #regions = new Map<number, ReadonlyMap<number, number>>();
  readonly #ordered = new Map<number, readonly number[]>();
  #accept: number | undefined;
  #reverse: readonly (readonly number[])[] | undefined;

  /**
   * `advance` is the `char` state that skips one code point before the next
   * attempt, or `-1` where every attempt starts at offset 0.
   */
  constructor(
    readonly states: readonly State[],
    readonly start: number,
    readonly advance: number,
  ) {}

  /**
   * ε-NFA edges: a `char` state's `next`, a `split`'s targets, a `jump`'s
   * `next`.
   */
  edges(at: number): readonly number[] {
    const state = this.states[at];
    switch (state?.op) {
      case "char":
      case "jump":
        return [state.next];
      case "split":
        return state.targets;
      default:
        return [];
    }
  }

  reverse(at: number): readonly number[] {
    if (this.#reverse === undefined) {
      const reverse: number[][] = this.states.map(() => []);
      this.states.forEach((_, from) => {
        for (const to of this.edges(from)) reverse[to]?.push(from);
      });
      this.#reverse = reverse;
    }
    return this.#reverse[at] ?? [];
  }

  isChar(at: number): boolean {
    return this.states[at]?.op === "char";
  }

  /**
   * The `accept` state. There is exactly one, pushed after the pattern.
   */
  get accept(): number {
    if (this.#accept === undefined) {
      const at = this.states.findIndex((state) => state.op === "accept");
      if (at === -1)
        throw new AsterError.InternalError("an automaton with no accept state");
      this.#accept = at;
    }
    return this.#accept;
  }

  /**
   * The `char` and `accept` states the ε-region from `from` reaches, in the
   * order a backtracking engine first reaches them: a depth-first walk taking
   * each split's targets in priority order. Skipping a state already visited
   * keeps that order, because the first visit explored everything after it.
   */
  ordered(from: number): readonly number[] {
    const known = this.#ordered.get(from);
    if (known !== undefined) return known;
    const out: number[] = [];
    const seen = new Set<number>();
    const stack = [from];
    for (let at = stack.pop(); at !== undefined; at = stack.pop()) {
      if (seen.has(at)) continue;
      seen.add(at);
      const op = this.states[at]?.op;
      if (op === "char" || op === "accept") {
        out.push(at);
        continue;
      }
      const targets = this.edges(at);
      for (let index = targets.length - 1; index >= 0; index -= 1) {
        const target = targets[index];
        if (target !== undefined && !seen.has(target)) stack.push(target);
      }
    }
    this.#ordered.set(from, out);
    return out;
  }

  set(at: number): CodePointSet {
    const state = this.states[at];
    return state?.op === "char" ? state.set : [];
  }

  rules(at: number): Rules | null {
    const state = this.states[at];
    return state === undefined || state.op === "accept" ? null : state.rules;
  }

  /**
   * The innermost rule enclosing every state on every ε-path from `char` state
   * `from` to `to`, the states themselves included. A loop that leaves a rule
   * and re-enters it passes through the rule around it, and that is where the
   * ambiguity is: `(?:word| )*` splits a run of letters across iterations of
   * the outer loop, not inside `word`.
   */
  scope(from: number, to: number): Rules | null {
    this.successors(from);
    const scope = this.#scopes.get(from)?.get(to);
    const restart = this.#restarts.get(from)?.get(to);
    if (restart === undefined) return scope ?? this.rules(from);
    return scope === undefined ? restart : ancestor(scope, restart);
  }

  /**
   * Record a step from `from` that ends a match and starts the next attempt at
   * `to`. The path leaves the whole pattern and enters it again, so it is in
   * the outermost rule, the one the pattern is for.
   */
  restart(from: number, to: number): void {
    let outermost = this.rules(from);
    while (outermost?.parent) outermost = outermost.parent;
    const known = this.#restarts.get(from);
    if (known === undefined)
      this.#restarts.set(from, new Map([[to, outermost]]));
    else if (!known.has(to)) known.set(to, outermost);
  }

  /**
   * The `char` states reachable from any state by ε-moves, with their ε-path
   * counts, as `successors` gives them after a `char` state.
   */
  region(from: number): ReadonlyMap<number, number> {
    const known = this.#regions.get(from);
    if (known !== undefined) return known;
    const { counts } = this.#closure(from);
    this.#regions.set(from, counts);
    return counts;
  }

  successors(at: number): ReadonlyMap<number, number> {
    const known = this.#closures.get(at);
    if (known !== undefined) return known;
    const state = this.states[at];
    if (state?.op !== "char") return new Map();
    const { counts, scopes } = this.#closure(state.next);
    const own = this.rules(at);
    this.#closures.set(at, counts);
    this.#scopes.set(
      at,
      new Map([...scopes].map(([to, scope]) => [to, ancestor(own, scope)])),
    );
    return counts;
  }

  /**
   * The `char` states reachable from `from` by ε-moves, counting distinct
   * ε-paths up to 2: order the ε-region from `from` topologically with an
   * iterative post-order walk, then push counts forward along it. Nullable loop
   * bodies are rejected at definition time, so the region is acyclic.
   */
  #closure(from: number): {
    readonly counts: ReadonlyMap<number, number>;
    readonly scopes: ReadonlyMap<number, Rules | null>;
  } {
    const postorder: number[] = [];
    const seen = new Set<number>([from]);
    const done = new Set<number>();
    const pending: { readonly at: number; readonly expanded: boolean }[] = [
      { at: from, expanded: false },
    ];
    for (let item = pending.pop(); item !== undefined; item = pending.pop()) {
      const { at, expanded } = item;
      if (expanded) {
        done.add(at);
        postorder.push(at);
        continue;
      }
      pending.push({ at, expanded: true });
      if (this.isChar(at)) continue;
      for (const next of this.edges(at)) {
        if (seen.has(next)) {
          if (!done.has(next))
            throw new AsterError.InternalError("an ε-cycle in a pattern");
          continue;
        }
        seen.add(next);
        pending.push({ at: next, expanded: false });
      }
    }
    const counts = new Map<number, number>([[from, 1]]);
    const scopes = new Map<number, Rules | null>([[from, this.rules(from)]]);
    const reached = new Map<number, number>();
    const reachedScopes = new Map<number, Rules | null>();
    for (let index = postorder.length - 1; index >= 0; index -= 1) {
      const at = postorder[index] ?? from;
      const count = counts.get(at) ?? 0;
      const scope = scopes.get(at) ?? null;
      if (this.isChar(at)) {
        reached.set(at, count);
        reachedScopes.set(at, scope);
        continue;
      }
      for (const next of this.edges(at)) {
        counts.set(next, Math.min(2, (counts.get(next) ?? 0) + count));
        const inward = ancestor(scope, this.rules(next));
        scopes.set(
          next,
          scopes.has(next)
            ? ancestor(scopes.get(next) ?? null, inward)
            : inward,
        );
      }
    }
    return { counts: reached, scopes: reachedScopes };
  }
}

/**
 * The innermost rule enclosing both, where `null` (outside every rule, which
 * only the search loop of a pattern not anchored at the start is) constrains
 * nothing.
 */
export function ancestor(
  left: Rules | null,
  right: Rules | null,
): Rules | null {
  if (left === null) return right;
  if (right === null) return left;
  let a: Rules | null = left;
  let b: Rules | null = right;
  while (a !== null && b !== null && a.depth > b.depth) a = a.parent;
  while (a !== null && b !== null && b.depth > a.depth) b = b.parent;
  while (a !== null && b !== null && a !== b) {
    a = a.parent;
    b = b.parent;
  }
  return a;
}
