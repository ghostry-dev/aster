/**
 * The searches for exponential (EDA) and polynomial (IDA) ambiguity, as walks
 * over products of a graph with itself. The sound and the exact pass run the
 * same searches, each on its own `Space`.
 *
 * @module
 */

import { intersect, type CodePointSet } from "../CodePoints.ts";
import type { Automaton } from "./Automaton.ts";
import { STATES_PER_STEP } from "./Budget.ts";
import { components, explore, route, tuples } from "./Graph.ts";
import type { Move } from "./Lookahead.ts";

/**
 * The graph an ambiguity search runs on. A node is a state and a look-ahead,
 * `state * looks + look`. The sound search has one look-ahead, in which nothing
 * succeeds, so its nodes are the automaton's states and its graph the ε-NFA.
 */
export interface Space {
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

/**
 * A pump found by a product search: the word, the node it starts and ends at,
 * and every automaton transition its paths take.
 */
export interface Pump {
  readonly at: number;
  readonly pump: string;
  readonly edges: readonly (readonly [number, number])[];
}

/**
 * The search a sound and an exact analysis share: exponential ambiguity in a
 * loop, nearest the start first, else the longest chain of polynomial links.
 */
export type Finding =
  | { readonly complexity: "exponential"; readonly pump: Pump }
  | {
      readonly complexity: "polynomial";
      readonly links: number;
      readonly pump: Pump;
    }
  | undefined;

export function find(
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
