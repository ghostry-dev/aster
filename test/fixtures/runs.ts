import type { Repetition } from "#internal/Analyze/index";
import { contains, type CodePointSet } from "#internal/CodePoints";
import type { Anchors, Regex } from "#internal/Emit";

/**
 * An oracle for the cost of a repeated run: a backtracking matcher over the
 * structure the emitter wrote, which counts every state it visits while a JS
 * regex would run `test` once, `replace` with the `g` flag, or `exec` with the
 * `y` flag in a loop. The analysis says how that count grows; the tests check
 * it does, on the analysis's own attacks.
 *
 * It shares nothing with the analysis but the `Regex` tree: its own automaton,
 * built from the tree with an explicit stack, explored depth-first in priority
 * order, as the engine does. A counted repetition is its required copies, then
 * nested optional ones, which is how a counter backtracks.
 */
type Op =
  | { readonly op: "char"; readonly set: CodePointSet; next: number }
  | { readonly op: "split"; readonly targets: readonly number[] }
  | { readonly op: "jump"; next: number }
  | { readonly op: "match" };

export interface Machine {
  readonly ops: readonly Op[];
  readonly start: number;
}

interface Piece {
  readonly start: number;
  readonly holes: readonly number[];
}

export function machine(root: Regex): Machine {
  const ops: Op[] = [];
  const push = (op: Op): number => ops.push(op) - 1;
  const patch = (holes: readonly number[], target: number): void => {
    for (const hole of holes) {
      const op = ops[hole];
      if (op?.op === "char" || op?.op === "jump") op.next = target;
      else throw new Error(`${hole} is not a hole`);
    }
  };
  const empty = (): Piece => {
    const at = push({ op: "jump", next: -1 });
    return { start: at, holes: [at] };
  };
  const chain = (pieces: readonly Piece[]): Piece => {
    const [head, ...rest] = pieces;
    if (head === undefined) return empty();
    let holes = head.holes;
    for (const piece of rest) {
      patch(holes, piece.start);
      holes = piece.holes;
    }
    return { start: head.start, holes };
  };
  const either = (first: Piece, second: Piece): Piece => ({
    start: push({ op: "split", targets: [first.start, second.start] }),
    holes: [...first.holes, ...second.holes],
  });

  const children = (regex: Regex): readonly Regex[] => {
    switch (regex.kind) {
      case "empty":
      case "class":
        return [];
      case "concat":
        return regex.parts;
      case "alternation":
        return regex.alternatives;
      case "rule":
        return [regex.body];
      case "repeat":
        return Array.from(
          {
            length:
              regex.min + (regex.max === undefined ? 1 : regex.max - regex.min),
          },
          () => regex.body,
        );
    }
  };
  const build = (regex: Regex, built: readonly Piece[]): Piece => {
    switch (regex.kind) {
      case "empty":
        return empty();
      case "class": {
        const at = push({ op: "char", set: regex.set, next: -1 });
        return { start: at, holes: [at] };
      }
      case "concat":
        return chain(built);
      case "rule":
        return built[0] ?? empty();
      case "alternation":
        return {
          start: push({
            op: "split",
            targets: built.map((piece) => piece.start),
          }),
          holes: built.flatMap((piece) => piece.holes),
        };
      case "repeat": {
        const required = built.slice(0, regex.min);
        const rest = built.slice(regex.min);
        let tail: Piece | undefined;
        if (regex.max === undefined) {
          const [body] = rest;
          if (body !== undefined) {
            const exit = empty();
            const loop = push({
              op: "split",
              targets: [body.start, exit.start],
            });
            patch(body.holes, loop);
            tail = { start: loop, holes: exit.holes };
          }
        } else
          for (let index = rest.length - 1; index >= 0; index -= 1) {
            const copy = rest[index];
            if (copy === undefined) continue;
            tail = either(
              tail === undefined ? copy : chain([copy, tail]),
              empty(),
            );
          }
        return chain(tail === undefined ? required : [...required, tail]);
      }
    }
  };

  const frames: { regex: Regex; built: Piece[] }[] = [
    { regex: root, built: [] },
  ];
  let result: Piece | undefined;
  for (
    let top = frames[frames.length - 1];
    top !== undefined;
    top = frames[frames.length - 1]
  ) {
    if (result !== undefined) {
      top.built.push(result);
      result = undefined;
    }
    const child = children(top.regex)[top.built.length];
    if (child !== undefined) {
      frames.push({ regex: child, built: [] });
      continue;
    }
    frames.pop();
    result = build(top.regex, top.built);
  }
  if (result === undefined) throw new Error("nothing built");
  patch(result.holes, push({ op: "match" }));
  return { ops, start: result.start };
}

/**
 * How many states a run visits on `input`. `^` and `$` are the anchors: an
 * attempt anywhere but offset 0 with the start pinned fails at once, for one
 * step, and with the end pinned only a match at the end succeeds.
 *
 * - `"once"` tries each offset in turn, from 0, until a match.
 * - `"global"` does that, then searches again from where the match ended.
 * - `"sticky"` tries only where the last match ended, and stops at a failure.
 *
 * After an empty match, both skip one code point before trying again, as JS
 * does. Throws past `budget` steps.
 */
export function cost(
  { ops, start }: Machine,
  input: string,
  anchors: Anchors,
  repetition: Repetition,
  budget = 50_000_000,
): number {
  let steps = 0;
  const step = (offset: number): number => {
    const point = input.codePointAt(offset);
    return offset + (point !== undefined && point > 0xffff ? 2 : 1);
  };
  const attempt = (origin: number): number | undefined => {
    if (anchors.start && origin !== 0) {
      steps += 1;
      return undefined;
    }
    const stack = [{ state: start, offset: origin }];
    for (let frame = stack.pop(); frame !== undefined; frame = stack.pop()) {
      let { state, offset } = frame;
      for (;;) {
        steps += 1;
        if (steps > budget) throw new Error("cost budget exceeded");
        const op = ops[state];
        if (op === undefined) throw new Error(`no state ${state}`);
        if (op.op === "match") {
          if (!anchors.end || offset === input.length) return offset;
          break;
        }
        if (op.op === "split") {
          for (let index = op.targets.length - 1; index > 0; index -= 1)
            stack.push({ state: op.targets[index] ?? 0, offset });
          state = op.targets[0] ?? 0;
          continue;
        }
        if (op.op === "jump") {
          state = op.next;
          continue;
        }
        const point = input.codePointAt(offset);
        if (point === undefined || !contains(op.set, point)) break;
        offset = step(offset);
        state = op.next;
      }
    }
    return undefined;
  };
  /**
   * The first match a search from `from` finds, as `[start, end]`.
   */
  const search = (from: number): readonly [number, number] | undefined => {
    for (let origin = from; origin <= input.length; origin = step(origin)) {
      const end = attempt(origin);
      if (end !== undefined) return [origin, end];
      if (repetition === "sticky") return undefined;
    }
    return undefined;
  };

  for (let from = 0; from <= input.length;) {
    const found = search(from);
    if (found === undefined || repetition === "once") break;
    const [begin, end] = found;
    from = end === begin ? step(end) : end;
  }
  return steps;
}

/**
 * How fast `cost` grows on an attack: `log₂` of the cost at `2n` repetitions of
 * the pump over the cost at `n`, about the degree of a polynomial.
 */
export function growth(
  run: Machine,
  attack: {
    readonly prefix: string;
    readonly pump: string;
    readonly suffix: string;
  },
  anchors: Anchors,
  repetition: Repetition,
  n: number,
): number {
  const at = (count: number) =>
    cost(
      run,
      attack.prefix + attack.pump.repeat(count) + attack.suffix,
      anchors,
      repetition,
    );
  return Math.log2(at(2 * n) / at(n));
}
