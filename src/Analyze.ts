import {
  complement,
  intersect,
  merge,
  type CodePointSet,
} from "./CodePoints.ts";
import type { Anchors, Regex } from "./Emit.ts";
import { AsterError } from "./Error.ts";
import type { Analysis, Attack } from "./Types.ts";

/**
 * Static ReDoS analysis of an emitted pattern: how many ways a backtracking
 * engine can match the same input, as a function of its length.
 *
 * A backtracking engine that fails to match explores every path through the
 * pattern consistent with the input, so its running time follows the number of
 * those paths. Weber and Seidl's criteria, as Weideman et al. apply them to
 * ReDoS, decide how that number grows:
 *
 * - **Exponential (EDA)**: some state `q` has two distinct paths from `q` back to
 *   `q` on the same word `w`. Each repetition of `w` doubles the paths.
 * - **Polynomial (IDA)**: distinct states `p` and `q` have paths `p → p`, `p →
 *   q`, and `q → q` on the same word. A chain of `k` such links gives `nᵏ`
 *   paths, and the engine runs in `nᵏ⁺¹`.
 *
 * A match that succeeds stops at its first accepting path, so priority decides
 * which ambiguities cost time. The analysis runs in two passes. The first
 * ignores priority, treating every path as failing: it never misses a slow
 * pattern, and if it finds none, the pattern is linear. Otherwise the second
 * pass accounts for priority with a look-ahead, which makes the answer exact
 * for a backtracking engine, within a budget of steps; past it, the first
 * pass's finding stands, marked inexact. It reads the structure the emitter
 * wrote (`Regex`), after class collapsing, since that is what the engine runs:
 * `[a-c]|[b-d]` in a loop is ambiguous, `[a-d]` is not.
 *
 * Every walk is a loop over an explicit worklist, like every other walk here.
 *
 * @module
 */

const ANY: CodePointSet = [[0, 0x10ffff]];

/**
 * The named rules enclosing a state, innermost first.
 */
interface Rules {
  readonly name: string;
  readonly parent: Rules | null;
  readonly depth: number;
}

/**
 * A Thompson ε-NFA state. `split` may have any number of targets, in priority
 * order: the engine tries the first one first.
 */
type State =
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

interface Fragment {
  readonly start: number;
  readonly hole: number;
}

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
class Automaton {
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
 * How many matches a run looks for. `"once"` stops at the first, as `test` and
 * `exec` do. `"global"` searches again from where each match ends, as
 * `replace`, `replaceAll`, `matchAll`, and `split` do with the `g` flag, and
 * `"sticky"` tries again exactly there, as a tokenizer calling `exec` with the
 * `y` flag in a loop does. Either way, an empty match moves on one code point
 * first, as JS does, so the run always advances.
 */
export type Repetition = "once" | "global" | "sticky";

/**
 * Analyze the pattern a fragment's structure describes. `root` is the name of
 * the rule the pattern is for, which a finding names when no inner rule
 * encloses it. A pattern not anchored at the start is searched for at every
 * offset, which the analysis models as a leading `[^]*?`: that is why `a*b` is
 * quadratic as a search and linear when anchored. One not anchored at the end
 * succeeds wherever it reaches `accept`, so the engine stops at its first
 * match, which only the exact search accounts for.
 *
 * The sound search runs first, on the automaton alone. Only a superlinear
 * finding is refined by the exact search, which can lower its severity but
 * never raise it, within `budget` steps. Past the budget the sound finding
 * stands, marked inexact.
 *
 * A repeated run ends each attempt where a match succeeds and starts the next,
 * so its work is the sum of its attempts, which start at distinct offsets. The
 * sound search bounds it all the same: a search that fails explores every path
 * of an attempt at every offset, which is at least what any repeated run does.
 * A sticky run is bounded that way too, so its sound search runs on the search
 * automaton, and only its exact search on attempts pinned where the last match
 * ended.
 */
export function analyze(
  regex: Regex,
  root: string,
  anchors: Anchors,
  budget: number,
  repetition: Repetition = "once",
): Analysis {
  /**
   * With the start pinned, every attempt after the first fails at `^`, so a
   * repeated run costs what one match does.
   */
  const repeated = anchors.start ? "once" : repetition;
  const search = new Automaton(
    ...thompson(regex, anchors.start ? "pinned" : "search"),
  );
  const sound = soundly(search, root);
  if (sound.complexity === "linear" || budget <= 0) return sound;
  const automaton =
    repeated === "sticky"
      ? new Automaton(...thompson(regex, "sticky"))
      : search;
  try {
    return exactly(
      automaton,
      root,
      anchors.end,
      repeated !== "once",
      new Budget(budget),
    );
  } catch (error) {
    if (error instanceof OverBudget) return sound;
    throw error;
  }
}

/**
 * The priority-free analysis: every path is assumed to fail, so every ambiguity
 * counts. Components and loops are found on the ε-NFA, which is linear in the
 * pattern, and ε-closures are computed only for the states a product search
 * touches, so a pattern with no loops never computes one.
 */
function soundly(automaton: Automaton, root: string): Analysis {
  const space: Space = {
    automaton,
    looks: 1,
    moves: (_, set) => [{ char: representative(set), look: 0 }],
    next: (state) => automaton.successors(state),
    edges: (at) => automaton.edges(at),
    reverse: (at) => automaton.reverse(at),
    isChar: (at) => automaton.isChar(at),
    spend: () => undefined,
  };
  const { order, component } = components(automaton.states.keys(), (at) =>
    automaton.edges(at),
  );
  /**
   * A component of the ε-NFA has a cycle when it has more than one state: a
   * `char` state never steps to itself directly, and there are no ε-cycles.
   * Every cycle passes through a `char` state, so the `char` states of a cyclic
   * component are a strongly connected component of the automaton.
   */
  const loops = order.map((members) =>
    members.length > 1 ? members.filter((at) => automaton.isChar(at)) : [],
  );
  return report(
    find(space, order, loops, component),
    automaton,
    root,
    false,
    (pump) => attack(automaton, pump.at, pump.pump),
  );
}

/**
 * The priority-aware analysis. A backtracking attempt succeeds at the first
 * path that reaches `accept` and fails only after trying every path. The
 * look-ahead says, for the input remaining at any point, which states would
 * succeed on it. The search runs on pairs of a state and a look-ahead, over the
 * steps the engine actually takes:
 *
 * - From a state that would succeed, the engine tries its successors in priority
 *   order up to and including the first that succeeds, and never reaches the
 *   rest. It reaches that successor by its first ε-path only, so the others do
 *   not count. The states that would succeed therefore form a single path for a
 *   given input, which can carry no ambiguity of its own but can start a
 *   polynomial link: a search retrying offsets before a match further on runs
 *   every failing attempt in full.
 * - Everything a failing state reaches on the same input fails too, so from a
 *   failing state the engine takes every step, along every ε-path, as the sound
 *   analysis assumes.
 *
 * Every copy in a product search shares one look-ahead, since all copies read
 * one input.
 *
 * In a repeated run, a success ends the attempt and the run goes on: a match
 * that consumed input restarts at the automaton's start, where the next attempt
 * begins, and an empty one at `advance`, which skips a code point first. The
 * restart is a step like any other, so a run that passes over the same input
 * match after match, while each attempt explores a loop on it, makes a
 * polynomial link through it: `a(?:[^]*b)?` is linear as a search and quadratic
 * as a global one. Attempts never backtrack into one another, so a restart is
 * the one path the run takes there, and it adds no exponential ambiguity.
 */
function exactly(
  automaton: Automaton,
  root: string,
  anchoredEnd: boolean,
  repeated: boolean,
  budget: Budget,
): Analysis {
  const lookahead = new Lookahead(automaton, anchoredEnd, budget);
  const looks = lookahead.size;
  if (automaton.states.length * looks > Number.MAX_SAFE_INTEGER)
    throw new OverBudget();
  const node = (state: number, look: number): number => state * looks + look;
  const accept = automaton.accept;

  /**
   * The targets of an ordered closure the engine tries when the remaining input
   * has look-ahead `look`: all of them up to and including the first that
   * succeeds. `accept` succeeds where the look-ahead contains it, and otherwise
   * (anchored at the end, before the end) is a dead end the engine backs out
   * of.
   */
  const tried = (
    targets: readonly number[],
    look: number,
  ): {
    readonly targets: number[];
    readonly succeeds: boolean;
    readonly matched: boolean;
  } => {
    const out: number[] = [];
    for (const target of targets) {
      const succeeds = lookahead.succeeds(look, target);
      if (target === accept) {
        if (succeeds) return { targets: out, succeeds, matched: true };
        continue;
      }
      out.push(target);
      if (succeeds) return { targets: out, succeeds, matched: false };
    }
    return { targets: out, succeeds: false, matched: false };
  };

  /**
   * The states the engine steps to from an ε-region whose closure is `region`,
   * when the input from there has look-ahead `look`, with how many ε-paths it
   * takes to each: every one from a failing region, which `all` gives, and the
   * first from one that succeeds. `empty` says the region is where an attempt
   * begins, so a match it reaches has consumed nothing. In a repeated run, a
   * match goes on into the next attempt.
   */
  const restart = automaton.ordered(automaton.start);
  const taken = (
    region: readonly number[],
    look: number,
    empty: boolean,
    all: () => ReadonlyMap<number, number>,
    from: number | undefined,
  ): ReadonlyMap<number, number> => {
    let found = tried(region, look);
    if (!found.succeeds) return all();
    const out = new Map(found.targets.map((target) => [target, 1]));
    for (let starting = empty; repeated && found.matched; starting = true) {
      if (starting) {
        if (automaton.advance >= 0) {
          out.set(automaton.advance, 1);
          if (from !== undefined) automaton.restart(from, automaton.advance);
        }
        break;
      }
      found = tried(restart, look);
      const again = found.succeeds
        ? new Map(found.targets.map((target) => [target, 1]))
        : automaton.region(automaton.start);
      for (const [target, count] of again) {
        out.set(target, Math.min(2, (out.get(target) ?? 0) + count));
        if (from !== undefined) automaton.restart(from, target);
      }
      if (!found.succeeds) break;
    }
    return out;
  };

  /**
   * The steps out of `state` into look-ahead `after`.
   */
  const steps = new Map<number, ReadonlyMap<number, number>>();
  const next = (state: number, after: number): ReadonlyMap<number, number> => {
    const key = node(state, after);
    const known = steps.get(key);
    if (known !== undefined) return known;
    const out = taken(
      automaton.ordered(automaton.edges(state)[0] ?? state),
      after,
      state === automaton.advance,
      () => automaton.successors(state),
      state,
    );
    steps.set(key, out);
    return out;
  };

  /**
   * Reachable pairs, breadth first from every way the input can begin, with the
   * step that first reached each, for the attack's prefix, and their edges.
   */
  const parent = new Map<
    number,
    { readonly from: number; readonly char: number } | null
  >();
  const edges = new Map<number, number[]>();
  const queue: number[] = [];
  for (let look = 0; look < looks; look += 1)
    for (const target of taken(
      restart,
      look,
      true,
      /**
       * Only the targets matter here, in the order the engine tries them, so
       * the shortest prefix found is the same however the run repeats.
       */
      () => new Map(restart.filter((at) => at !== accept).map((at) => [at, 1])),
      undefined,
    ).keys()) {
      const at = node(target, look);
      if (parent.has(at)) continue;
      budget.spend();
      parent.set(at, null);
      queue.push(at);
    }
  for (let index = 0; index < queue.length; index += 1) {
    const at = queue[index] ?? 0;
    const state = Math.floor(at / looks);
    const look = at % looks;
    /**
     * Each move leads to its own look-ahead, so no edge comes up twice.
     */
    const out: number[] = [];
    for (const move of lookahead.moves(look, automaton.set(state)))
      for (const target of next(state, move.look).keys()) {
        budget.spend();
        const to = node(target, move.look);
        out.push(to);
        if (parent.has(to)) continue;
        parent.set(to, { from: at, char: move.char });
        queue.push(to);
      }
    edges.set(at, out);
  }

  const reverse = new Map<number, number[]>();
  for (const [from, targets] of edges)
    for (const to of targets) {
      const list = reverse.get(to);
      if (list === undefined) reverse.set(to, [from]);
      else list.push(from);
    }
  const space: Space = {
    automaton,
    looks,
    moves: (look, set) => lookahead.moves(look, set),
    next,
    edges: (at) => edges.get(at) ?? [],
    reverse: (at) => reverse.get(at) ?? [],
    isChar: () => true,
    spend: (steps) => budget.spend(steps),
  };
  const { order, component } = components(edges.keys(), space.edges);
  const loops = order.map((members) => {
    const [only] = members;
    return members.length > 1
      || (only !== undefined && space.edges(only).includes(only))
      ? members
      : [];
  });
  return report(
    find(space, order, loops, component),
    automaton,
    root,
    true,
    (pump) => {
      const chars: number[] = [];
      for (
        let step = parent.get(pump.at);
        step !== undefined && step !== null;
        step = parent.get(step.from)
      )
        chars.push(step.char);
      return {
        prefix: String.fromCodePoint(...chars.reverse()),
        pump: pump.pump,
        suffix: lookahead.suffix(pump.at % looks),
      };
    },
  );
}

/**
 * The graph an ambiguity search runs on. A node is a state and a look-ahead,
 * `state * looks + look`. The sound search has one look-ahead, in which nothing
 * succeeds, so its nodes are the automaton's states and its graph the ε-NFA.
 */
interface Space {
  readonly automaton: Automaton;
  readonly looks: number;
  /**
   * The steps on a code point from `set` out of look-ahead `look`: the
   * look-ahead of the input after it, with a code point that leads there.
   */
  moves(look: number, set: CodePointSet): readonly Move[];
  /**
   * The states the engine steps to from `state` when the input after the step
   * has look-ahead `after`, with how many ε-paths it takes to each, up to 2.
   */
  next(state: number, after: number): ReadonlyMap<number, number>;
  /**
   * The graph that components, loops, and reachability between loops are found
   * on, and whether a node consumes a code point.
   */
  edges(node: number): readonly number[];
  reverse(node: number): readonly number[];
  isChar(node: number): boolean;
  /**
   * Called as the searches do their work, with how many steps it took, so the
   * exact search stays within its budget.
   */
  spend(steps?: number): void;
}

interface Move {
  readonly char: number;
  readonly look: number;
}

/**
 * The search a sound and an exact analysis share: exponential ambiguity in a
 * loop, nearest the start first, else the longest chain of polynomial links.
 */
type Finding =
  | { readonly complexity: "exponential"; readonly pump: Pump }
  | {
      readonly complexity: "polynomial";
      readonly links: number;
      readonly pump: Pump;
    }
  | undefined;

function find(
  space: Space,
  order: readonly (readonly number[])[],
  loops: readonly (readonly number[])[],
  component: ReadonlyMap<number, number>,
): Finding {
  /**
   * Tarjan emits components in reverse topological order, so the loop nearest
   * the start is last.
   */
  for (let c = loops.length - 1; c >= 0; c -= 1) {
    const members = loops[c] ?? [];
    if (members.length === 0) continue;
    const pump = exponential(members, space);
    if (pump !== undefined) return { complexity: "exponential", pump };
  }
  const found = polynomial(order, loops, component, space);
  if (found === undefined) return undefined;
  return { complexity: "polynomial", links: found.links, pump: found };
}

function report(
  finding: Finding,
  automaton: Automaton,
  root: string,
  exact: boolean,
  attackOf: (pump: Pump) => Attack,
): Analysis {
  if (finding === undefined) return { complexity: "linear" };
  const rule = enclosing(finding.pump.edges, automaton, root);
  const attack = attackOf(finding.pump);
  return finding.complexity === "exponential"
    ? { complexity: "exponential", rule, attack, exact }
    : {
        complexity: "polynomial",
        degree: finding.links + 1,
        rule,
        attack,
        exact,
      };
}

/**
 * Thrown when the exact search runs out of budget, and caught by `analyze`,
 * which falls back to the sound finding.
 */
class OverBudget extends Error {}

/**
 * How much smaller work makes up one step. A step is one node of a product
 * search, one edge it takes, or one look-ahead worked out, and each of those
 * costs about the same. Working out a look-ahead also grows with the pattern,
 * so what it takes past that counts too: the states it walks back over, and the
 * words of the sets it combines.
 */
const STATES_PER_STEP = 8;
const WORDS_PER_STEP = 32;

class Budget {
  #left: number;

  constructor(steps: number) {
    this.#left = steps;
  }

  spend(steps = 1): void {
    this.#left -= steps;
    if (this.#left < 0) throw new OverBudget();
  }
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
class Lookahead {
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

function printable(point: number): boolean {
  return point >= 0x21 && point <= 0x7e;
}

/**
 * Compile a regex tree to a Thompson ε-NFA, walking the tree post-order with an
 * explicit stack, driven by `driver`: from offset 0 alone, as a search that
 * tries every offset, or as a sticky run, which tries again where a match ends.
 * It returns the states, the start, and the `advance` state that skips a code
 * point, `-1` for `"pinned"`. Shared nodes are visited once per occurrence, so
 * each occurrence gets its own states, as each occurrence in the pattern text
 * is matched separately. A counted repetition is expanded into its required
 * copies and then nested optional copies, `x{1,3}` as `x(?:x(?:x)?)?`: that is
 * how a counter behaves, where `xx?x?` would add ambiguity the engine does not
 * have.
 */
function thompson(
  root: Regex,
  driver: "pinned" | "search" | "sticky",
): [readonly State[], number, number] {
  const states: State[] = [];
  const push = (state: State): number => {
    states.push(state);
    return states.length - 1;
  };
  const patch = (hole: number, target: number): void => {
    const state = states[hole];
    if (state === undefined || state.op === "split" || state.op === "accept")
      throw new AsterError.InternalError(`state ${hole} is not a hole`);
    state.next = target;
  };
  /**
   * The rules enclosing the node being glued, which every state it creates is
   * in, ε-states included: a finding names the rules its ε-paths pass through
   * as well as its `char` states.
   */
  let current: Rules | null = null;
  const epsilon = (): Fragment => {
    const at = push({ op: "jump", rules: current, next: -1 });
    return { start: at, hole: at };
  };
  const chain = (parts: readonly Fragment[]): Fragment => {
    const [head] = parts;
    if (head === undefined) return epsilon();
    let previous = head;
    for (const part of parts.slice(1)) {
      patch(previous.hole, part.start);
      previous = part;
    }
    return { start: head.start, hole: previous.hole };
  };
  const optional = (body: Fragment): Fragment => {
    const exit = epsilon();
    patch(body.hole, exit.start);
    const start = push({
      op: "split",
      targets: [body.start, exit.start],
      rules: current,
    });
    return { start, hole: exit.hole };
  };

  interface Frame {
    readonly regex: Regex;
    readonly children: readonly Regex[];
    readonly rules: Rules | null;
    readonly results: Fragment[];
  }
  const open = (regex: Regex, rules: Rules | null): Frame => {
    switch (regex.kind) {
      case "empty":
      case "class":
        return { regex, children: [], rules, results: [] };
      case "concat":
        return { regex, children: regex.parts, rules, results: [] };
      case "alternation":
        return { regex, children: regex.alternatives, rules, results: [] };
      case "repeat": {
        const copies =
          regex.min + (regex.max === undefined ? 1 : regex.max - regex.min);
        return {
          regex,
          children: Array.from({ length: copies }, () => regex.body),
          rules,
          results: [],
        };
      }
      case "rule":
        return {
          regex,
          children: [regex.body],
          rules: {
            name: regex.name,
            parent: rules,
            depth: (rules?.depth ?? 0) + 1,
          },
          results: [],
        };
    }
  };
  const glue = (frame: Frame): Fragment => {
    const { regex, results, rules } = frame;
    switch (regex.kind) {
      case "empty":
        return epsilon();
      case "class": {
        const at = push({ op: "char", set: regex.set, rules, next: -1 });
        return { start: at, hole: at };
      }
      case "concat":
        return chain(results);
      case "alternation": {
        const exit = epsilon();
        for (const alternative of results) patch(alternative.hole, exit.start);
        const start = push({
          op: "split",
          targets: results.map((alternative) => alternative.start),
          rules,
        });
        return { start, hole: exit.hole };
      }
      case "rule":
        return results[0] ?? epsilon();
      case "repeat": {
        const required = results.slice(0, regex.min);
        const rest = results.slice(regex.min);
        let tail: Fragment | undefined;
        if (regex.max === undefined) {
          const [body] = rest;
          if (body !== undefined) {
            const exit = epsilon();
            const start = push({
              op: "split",
              targets: [body.start, exit.start],
              rules,
            });
            patch(body.hole, start);
            tail = { start, hole: exit.hole };
          }
        } else {
          for (let index = rest.length - 1; index >= 0; index -= 1) {
            const copy = rest[index];
            if (copy === undefined) continue;
            tail = optional(tail === undefined ? copy : chain([copy, tail]));
          }
        }
        return chain(tail === undefined ? required : [...required, tail]);
      }
    }
  };

  const frames: Frame[] = [open(root, null)];
  let result: Fragment | undefined;
  for (
    let top = frames[frames.length - 1];
    top !== undefined;
    top = frames[frames.length - 1]
  ) {
    if (result !== undefined) {
      top.results.push(result);
      result = undefined;
    }
    const child = top.children[top.results.length];
    if (child !== undefined) {
      frames.push(open(child, top.rules));
      continue;
    }
    frames.pop();
    current = top.rules;
    result = glue(top);
  }
  if (result === undefined) throw new AsterError.InternalError("no fragment");

  const accept = push({ op: "accept" });
  patch(result.hole, accept);
  if (driver === "pinned") return [states, result.start, -1];

  /**
   * A search tries here, else consumes any code point and tries again. A sticky
   * run only ever skips a code point after an empty match, which the exact
   * search steps to itself, so nothing reaches `advance` by an ε-move.
   */
  const advance = push({ op: "char", set: ANY, rules: null, next: -1 });
  if (driver === "sticky") {
    patch(advance, result.start);
    return [states, result.start, advance];
  }
  const start = push({
    op: "split",
    targets: [result.start, advance],
    rules: null,
  });
  patch(advance, start);
  return [states, start, advance];
}

/**
 * Tarjan's strongly connected components, iteratively. Components come out in
 * reverse topological order: a component is emitted after every component it
 * reaches. `component` maps each node to the index of its component in
 * `order`.
 */
function components<$Node>(
  nodes: Iterable<$Node>,
  successors: (node: $Node) => Iterable<$Node>,
): {
  readonly order: readonly (readonly $Node[])[];
  readonly component: ReadonlyMap<$Node, number>;
} {
  const index = new Map<$Node, number>();
  const low = new Map<$Node, number>();
  const onStack = new Set<$Node>();
  const stack: $Node[] = [];
  const order: $Node[][] = [];
  const component = new Map<$Node, number>();
  let counter = 0;

  for (const root of nodes) {
    if (index.has(root)) continue;
    const calls: { readonly node: $Node; readonly next: Iterator<$Node> }[] =
      [];
    const enter = (node: $Node): void => {
      index.set(node, counter);
      low.set(node, counter);
      counter += 1;
      stack.push(node);
      onStack.add(node);
      calls.push({ node, next: successors(node)[Symbol.iterator]() });
    };
    enter(root);
    for (
      let call = calls[calls.length - 1];
      call !== undefined;
      call = calls[calls.length - 1]
    ) {
      const step = call.next.next();
      if (!step.done) {
        const target = step.value;
        if (!index.has(target)) enter(target);
        else if (onStack.has(target))
          low.set(
            call.node,
            Math.min(low.get(call.node) ?? 0, index.get(target) ?? 0),
          );
        continue;
      }
      calls.pop();
      const parent = calls[calls.length - 1];
      if (parent !== undefined)
        low.set(
          parent.node,
          Math.min(low.get(parent.node) ?? 0, low.get(call.node) ?? 0),
        );
      if (low.get(call.node) === index.get(call.node)) {
        const members: $Node[] = [];
        for (
          let member = stack.pop();
          member !== undefined;
          member = stack.pop()
        ) {
          onStack.delete(member);
          component.set(member, order.length);
          members.push(member);
          if (member === call.node) break;
        }
        order.push(members);
      }
    }
  }
  return { order, component };
}

/**
 * A pump found by a product search: the word, the node it starts and ends at,
 * and every automaton transition its paths take.
 */
interface Pump {
  readonly at: number;
  readonly pump: string;
  readonly edges: readonly (readonly [number, number])[];
}

/**
 * Pairs or triples of indices into lists of the given sizes, packed into one
 * number for a product search's maps and sets. Past the largest safe integer
 * they are numbered as they are met instead. Closures rather than a class with
 * private fields, because the build lowers `#fields` to helper calls and these
 * run on every product step.
 */
interface Tuples {
  key(i: number, j: number, k?: number): number;
  first(key: number): number;
  second(key: number): number;
  third(key: number): number;
}

function tuples(first: number, second: number, third = 1): Tuples {
  if (first * second * third <= Number.MAX_SAFE_INTEGER) {
    const plane = second * third;
    return {
      key: (i, j, k = 0) => (i * second + j) * third + k,
      first: (key) => Math.floor(key / plane),
      second: (key) => Math.floor(key / third) % second,
      third: (key) => key % third,
    };
  }
  const ids = new Map<string, number>();
  const list: (readonly [number, number, number])[] = [];
  return {
    key: (i, j, k = 0) => {
      const text = `${i},${j},${k}`;
      const known = ids.get(text);
      if (known !== undefined) return known;
      ids.set(text, list.length);
      list.push([i, j, k]);
      return list.length - 1;
    },
    first: (key) => list[key]?.[0] ?? 0,
    second: (key) => list[key]?.[1] ?? 0,
    third: (key) => list[key]?.[2] ?? 0,
  };
}

/**
 * Where one copy in a product search can be after a step from `state` into
 * look-ahead `look`, as `indexOf` numbers the nodes the copy is confined to.
 */
function landings(
  state: number,
  look: number,
  indexOf: (node: number) => number | undefined,
  space: Space,
): number[] {
  const out: number[] = [];
  const targets = space.next(state, look);
  space.spend(targets.size / STATES_PER_STEP);
  for (const target of targets.keys()) {
    const index = indexOf(target * space.looks + look);
    if (index !== undefined) out.push(index);
  }
  return out;
}

/**
 * Exponential ambiguity inside one loop. In the product of the loop with
 * itself, two distinct paths `q → q` on one word are a cycle through a diagonal
 * node `(q, q)` that either leaves the diagonal or takes a step two ε-paths
 * make (a parallel pair of edges). Both cycles stay inside the loop, so the
 * product never needs more of the graph. Both copies read the same input, so
 * they share a look-ahead.
 */
function exponential(
  members: readonly number[],
  space: Space,
): Pump | undefined {
  const { automaton, looks } = space;
  const index = new Map(members.map((member, at) => [member, at]));
  const packed = tuples(members.length, members.length);
  const at = (node: number): number | undefined => index.get(node);
  const twice = (from: number, to: number, look: number): boolean => {
    const target = Math.floor((members[to] ?? 0) / looks);
    return (space.next(from, look).get(target) ?? 0) > 1;
  };
  const nodes = (product: number): [number, number] => [
    members[packed.first(product)] ?? 0,
    members[packed.second(product)] ?? 0,
  ];

  /**
   * Each step of the product consumes one code point both states accept.
   */
  const steps = (
    product: number,
  ): {
    readonly to: number;
    readonly char: number;
    readonly double: boolean;
  }[] => {
    space.spend();
    const [u, v] = nodes(product);
    const a = Math.floor(u / looks);
    const b = Math.floor(v / looks);
    const both = intersect(automaton.set(a), automaton.set(b));
    if (both.length === 0) return [];
    const out = [];
    for (const move of space.moves(u % looks, both)) {
      const left = landings(a, move.look, at, space);
      const right = landings(b, move.look, at, space);
      for (const i of left)
        for (const j of right)
          out.push({
            to: packed.key(i, j),
            char: move.char,
            double: u === v && i === j && twice(a, i, move.look),
          });
    }
    space.spend(out.length);
    return out;
  };
  const diagonal = (product: number): boolean =>
    packed.first(product) === packed.second(product);

  const reachable = explore(
    members.map((_, at) => packed.key(at, at)),
    (product) => steps(product).map(({ to }) => to),
  );
  const { order } = components(reachable, (product) =>
    steps(product).map(({ to }) => to),
  );

  for (const group of order) {
    const here = new Set(group);
    const anchor = group.find(diagonal);
    if (anchor === undefined) continue;
    const within = (product: number) =>
      steps(product).filter(({ to }) => here.has(to));

    /**
     * The off-diagonal node nearest the anchor, so the pump is short.
     */
    const away = explore([anchor], (product) =>
      within(product).map(({ to }) => to),
    ).find((product) => !diagonal(product));
    let word: number[] | undefined;
    let visited: number[] = [];
    if (away !== undefined) {
      const there = route(anchor, away, within);
      const back = route(away, anchor, within);
      if (there !== undefined && back !== undefined) {
        word = [...there.chars, ...back.chars];
        visited = [anchor, ...there.nodes, ...back.nodes];
      }
    } else {
      for (const from of group) {
        const double = within(from).find((step) => step.double);
        if (double === undefined) continue;
        const there = route(anchor, from, within);
        const back = route(double.to, anchor, within);
        if (there === undefined || back === undefined) continue;
        word = [...there.chars, double.char, ...back.chars];
        visited = [anchor, ...there.nodes, double.to, ...back.nodes];
        break;
      }
    }
    if (word === undefined) continue;
    const [at] = nodes(anchor);
    return {
      at,
      pump: String.fromCodePoint(...word),
      edges: transitions(
        visited.map((product) =>
          nodes(product).map((node) => Math.floor(node / looks)),
        ),
      ),
    };
  }
  return undefined;
}

/**
 * How many nodes {@link polynomial} keeps at once of those that reach a loop,
 * tens of megabytes of them. An exact search on the default budget never finds
 * more, so it walks back from each loop once.
 */
const HELD = 1_000_000;

/**
 * Polynomial ambiguity between loops, and its degree: the longest chain of IDA
 * links, each from a loop to one it reaches, in the order the automaton can
 * pass through them.
 *
 * A link from `C₁` to `C₂` needs `p ∈ C₁`, `q ∈ C₂`, and one word on which `p →
 * p`, `p → q`, and `q → q`: a path in the product of three copies from `(p, p,
 * q)` to `(p, q, q)`. The first copy stays in `C₁`, the third in `C₂`, and the
 * second passes through nodes between them, so the search is confined to those.
 * `order` is the graph's components, and `loops[c]` the `char` nodes of
 * component `c` if it has a cycle.
 */
function polynomial(
  order: readonly (readonly number[])[],
  loops: readonly (readonly number[])[],
  component: ReadonlyMap<number, number>,
  space: Space,
): (Pump & { readonly links: number }) | undefined {
  const { looks } = space;
  /**
   * `best[c]`: the most links in a chain starting at component `c` or after it,
   * with the pump of its first link. Components are in reverse topological
   * order, so every successor is resolved first.
   */
  const best: { links: number; first: Pump | undefined }[] = [];
  /**
   * The loops resolved so far that have a node at each look-ahead, in order.
   *
   * A link's copies all read one input, so it needs a look-ahead both loops
   * have, where the first two copies part. With a look-ahead of any size, few
   * pairs of loops share one, and finding what lies between two loops walks the
   * graph, so only the pairs that could be linked are tried.
   */
  const sharing = new Map<number, number[]>();
  const linksFrom = (c: number): number => best[c]?.links ?? 0;

  /**
   * The nodes that reach loop `d`, kept for the other loops that try it, up to
   * {@link HELD}: for every loop, they can be as many as the loops times the
   * nodes.
   */
  const reached = new Map<number, ReadonlySet<number>>();
  let held = 0;
  const reaching = (d: number): ReadonlySet<number> => {
    const known = reached.get(d);
    if (known !== undefined) return known;
    const nodes = new Set(
      explore(loops[d] ?? [], (at) => {
        space.spend();
        return space.reverse(at);
      }),
    );
    if (held + nodes.size > HELD) {
      reached.clear();
      held = 0;
    }
    reached.set(d, nodes);
    held += nodes.size;
    return nodes;
  };

  for (let c = 0; c < order.length; c += 1) {
    const members = order[c] ?? [];
    let links = 0;
    let first: Pump | undefined;
    for (const member of members)
      for (const target of space.edges(member)) {
        const result = best[component.get(target) ?? c];
        if (result !== undefined && result.links > links) {
          links = result.links;
          first = result.first;
        }
      }
    const loop = loops[c] ?? [];
    if (loop.length > 0) {
      const own = new Set(loop);
      const parting = new Set(
        loop
          .filter((at) => parts(at, own, undefined, space))
          .map((at) => at % looks),
      );
      /**
       * The longest chain first, so the first link found is the one to keep.
       */
      const shared = [...parting].flatMap((look) => sharing.get(look) ?? []);
      space.spend(shared.length / STATES_PER_STEP);
      const targets = [...new Set(shared)]
        .filter((d) => linksFrom(d) + 1 > links)
        .sort((x, y) => linksFrom(y) - linksFrom(x) || x - y);
      for (const d of targets) {
        const before = reaching(d);
        if (!loop.some((at) => before.has(at))) continue;
        const link = idaLink(loop, loops[d] ?? [], before, space);
        if (link === undefined) continue;
        links = linksFrom(d) + 1;
        first = link;
        break;
      }
      for (const look of new Set(loop.map((at) => at % looks))) {
        const list = sharing.get(look);
        if (list === undefined) sharing.set(look, [c]);
        else list.push(c);
      }
    }
    best.push({ links, first });
  }

  let top: { links: number; first: Pump | undefined } | undefined;
  for (const result of best) if (result.links > (top?.links ?? 0)) top = result;
  if (top?.first === undefined) return undefined;
  return { ...top.first, links: top.links };
}

/**
 * Whether two copies at `at` can part on one step, one of them staying in
 * `loop` and the other going anywhere else in `within`, or anywhere at all
 * without it.
 *
 * Only a start where a link's first two copies part on the first step needs
 * trying: rotate any witness to begin where they part, and it is still a
 * witness, from that node, with the third copy wherever it was then.
 */
function parts(
  at: number,
  loop: { has(node: number): boolean },
  within: { has(node: number): boolean } | undefined,
  space: Space,
): boolean {
  const { automaton, looks } = space;
  const state = Math.floor(at / looks);
  for (const move of space.moves(at % looks, automaton.set(state))) {
    let stays = false;
    let targets = 0;
    for (const target of space.next(state, move.look).keys()) {
      const to = target * looks + move.look;
      const inside = loop.has(to);
      if (inside) stays = true;
      if (inside || within === undefined || within.has(to)) targets += 1;
      if (stays && targets > 1) return true;
    }
  }
  return false;
}

/**
 * Search for an IDA link from loop `from` to loop `to`, given the nodes that
 * reach `to`, which `from` is among.
 */
function idaLink(
  from: readonly number[],
  to: readonly number[],
  before: ReadonlySet<number>,
  space: Space,
): Pump | undefined {
  const { automaton, looks } = space;
  space.spend((from.length + to.length) / STATES_PER_STEP);
  const first = new Map(from.map((node, at) => [node, at]));
  const third = new Map(to.map((node, at) => [node, at]));
  /**
   * The nodes the second copy has been at, numbered as it meets them: there can
   * be far more between the loops than the search visits.
   */
  const between: number[] = [];
  const met = new Map<number, number>();
  const second = (node: number): number | undefined => {
    if (!before.has(node)) return undefined;
    const known = met.get(node);
    if (known !== undefined) return known;
    met.set(node, between.length);
    return between.push(node) - 1;
  };
  const packed = tuples(from.length, before.size, to.length);
  const nodes = (product: number): [number, number, number] => [
    from[packed.first(product)] ?? 0,
    between[packed.second(product)] ?? 0,
    to[packed.third(product)] ?? 0,
  ];
  const steps = (
    product: number,
  ): { readonly to: number; readonly char: number }[] => {
    space.spend();
    const [u, v, w] = nodes(product);
    const x = Math.floor(u / looks);
    const y = Math.floor(v / looks);
    const z = Math.floor(w / looks);
    const all = intersect(
      intersect(automaton.set(x), automaton.set(y)),
      automaton.set(z),
    );
    if (all.length === 0) return [];
    const out = [];
    for (const move of space.moves(u % looks, all)) {
      const firsts = landings(x, move.look, (at) => first.get(at), space);
      const seconds = landings(y, move.look, second, space);
      const thirds = landings(z, move.look, (at) => third.get(at), space);
      for (const i of firsts)
        for (const j of seconds)
          for (const k of thirds)
            out.push({ to: packed.key(i, j, k), char: move.char });
    }
    space.spend(out.length);
    return out;
  };

  /**
   * All three copies read one input, so the first and third start with one
   * look-ahead.
   */
  const starts = new Map<number, number[]>();
  for (const q of to) {
    const list = starts.get(q % looks);
    if (list === undefined) starts.set(q % looks, [q]);
    else list.push(q);
  }
  for (const p of from.filter((at) => parts(at, first, before, space)))
    for (const q of starts.get(p % looks) ?? []) {
      const i = first.get(p);
      const j = second(p);
      const jq = second(q);
      const k = third.get(q);
      if (
        i === undefined
        || j === undefined
        || jq === undefined
        || k === undefined
      )
        continue;
      const start = packed.key(i, j, k);
      const found = route(start, packed.key(i, jq, k), steps);
      if (found === undefined) continue;
      return {
        at: p,
        pump: String.fromCodePoint(...found.chars),
        edges: transitions(
          [start, ...found.nodes].map((product) =>
            nodes(product).map((node) => Math.floor(node / looks)),
          ),
        ),
      };
    }
  return undefined;
}

/**
 * Every node reachable from `starts`, breadth first.
 */
function explore<$Node>(
  starts: Iterable<$Node>,
  successors: (node: $Node) => Iterable<$Node>,
): $Node[] {
  const seen = new Set<$Node>(starts);
  const queue = [...seen];
  for (let at = 0; at < queue.length; at += 1) {
    const node = queue[at];
    if (node === undefined) break;
    for (const next of successors(node))
      if (!seen.has(next)) {
        seen.add(next);
        queue.push(next);
      }
  }
  return queue;
}

/**
 * A shortest non-empty path from `from` to `to`, breadth first, with the code
 * point each step consumes and every node it reaches.
 */
function route(
  from: number,
  to: number,
  steps: (
    node: number,
  ) => readonly { readonly to: number; readonly char: number }[],
): { readonly chars: number[]; readonly nodes: number[] } | undefined {
  const parent = new Map<
    number,
    { readonly node: number; readonly char: number }
  >();
  const queue = [from];
  for (let at = 0; at < queue.length; at += 1) {
    const node = queue[at] ?? from;
    for (const step of steps(node)) {
      if (parent.has(step.to)) continue;
      parent.set(step.to, { node, char: step.char });
      if (step.to === to) {
        /**
         * Walk the parent links back to `from`. `from` has no parent until a
         * step reaches it, so for a cycle this stops after going all the way
         * round, and the path is never empty.
         */
        const chars: number[] = [];
        const nodes: number[] = [];
        let cursor = to;
        do {
          const link = parent.get(cursor);
          if (link === undefined)
            throw new AsterError.InternalError("a broken path");
          chars.push(link.char);
          nodes.push(cursor);
          cursor = link.node;
        } while (cursor !== from);
        return { chars: chars.reverse(), nodes: nodes.reverse() };
      }
      queue.push(step.to);
    }
  }
  return undefined;
}

/**
 * A code point from a set to put in an attack string: a printable ASCII one
 * where the set has one, so attacks are readable, and otherwise its first that
 * is not a surrogate, since a lone surrogate can join its neighbor in the
 * string into one code point.
 */
function representative(points: CodePointSet): number {
  for (const [from, to] of points)
    if (to >= 0x21 && from <= 0x7e) return Math.max(from, 0x21);
  for (const [from, to] of points) {
    if (from < 0xd800 || from > 0xdfff) return from;
    if (to > 0xdfff) return 0xe000;
  }
  return points[0]?.[0] ?? 0;
}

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
function attack(automaton: Automaton, at: number, pump: string): Attack {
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

/**
 * The transitions a product path takes, one per copy per step: consecutive
 * tuples of states, read column by column.
 */
function transitions(
  path: readonly (readonly number[])[],
): (readonly [number, number])[] {
  const edges: (readonly [number, number])[] = [];
  for (let step = 1; step < path.length; step += 1) {
    const before = path[step - 1] ?? [];
    const after = path[step] ?? [];
    before.forEach((from, copy) => edges.push([from, after[copy] ?? from]));
  }
  return edges;
}

/**
 * The innermost named rule enclosing every transition a finding's paths take,
 * ε-paths included: where the ambiguity lives, and so where to rewrite.
 */
function enclosing(
  edges: readonly (readonly [number, number])[],
  automaton: Automaton,
  root: string,
): string {
  let common: Rules | null | undefined;
  for (const [from, to] of edges) {
    const scope = automaton.scope(from, to);
    if (scope === null) continue;
    common = common === undefined ? scope : ancestor(common, scope);
  }
  return common?.name ?? root;
}

/**
 * The innermost rule enclosing both, where `null` (outside every rule, which
 * only the search loop of a pattern not anchored at the start is) constrains
 * nothing.
 */
function ancestor(left: Rules | null, right: Rules | null): Rules | null {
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
