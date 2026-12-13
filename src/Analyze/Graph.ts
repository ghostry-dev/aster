/**
 * Walks over any graph, given as a function from a node to its successors:
 * strongly connected components, reachability, and shortest paths, and the
 * packing of product nodes into numbers. Nothing here knows about automata.
 *
 * @module
 */

import { AsterError } from "../Error.ts";

/**
 * Tarjan's strongly connected components, iteratively. Components come out in
 * reverse topological order: a component is emitted after every component it
 * reaches. `component` maps each node to the index of its component in
 * `order`.
 */
export function components<$Node>(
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
 * Pairs or triples of indices into lists of the given sizes, packed into one
 * number for a product search's maps and sets. Past the largest safe integer
 * they are numbered as they are met instead.
 */
interface Tuples {
  key(i: number, j: number, k?: number): number;
  first(key: number): number;
  second(key: number): number;
  third(key: number): number;
}

export function tuples(first: number, second: number, third = 1): Tuples {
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
 * Every node reachable from `starts`, breadth first.
 */
export function explore<$Node>(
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
export function route(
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
