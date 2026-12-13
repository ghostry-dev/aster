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

import type { Anchors, Regex } from "../Emit.ts";
import type { Analysis, Attack } from "../Types.ts";
import { find, type Finding, type Pump, type Space } from "./Ambiguity.ts";
import { attack, representative } from "./Attack.ts";
import { ancestor, Automaton, type Rules } from "./Automaton.ts";
import { Budget, OverBudget } from "./Budget.ts";
import { components } from "./Graph.ts";
import { Lookahead } from "./Lookahead.ts";
import { thompson } from "./Thompson.ts";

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
