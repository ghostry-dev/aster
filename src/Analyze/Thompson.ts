/**
 * Compiles the emitter's `Regex` tree to the states of an `Automaton`.
 *
 * @module
 */

import type { CodePointSet } from "../CodePoints.ts";
import type { Regex } from "../Emit.ts";
import { AsterError } from "../Error.ts";
import type { Rules, State } from "./Automaton.ts";

const ANY: CodePointSet = [[0, 0x10ffff]];

interface Fragment {
  readonly start: number;
  readonly hole: number;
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
export function thompson(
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
