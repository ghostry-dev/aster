import { contains, merge } from "#internal/CodePoints";
import type { Anchors } from "#internal/Emit";
import type { Program } from "#internal/NFA";
import type { Event } from "#internal/VM";
import type { Expectation, PatternOptions } from "@ghostry/aster";

export type { Event };

interface Trace {
  readonly event: Event;
  readonly previous: Trace | null;
}

interface Frame {
  readonly state: number;
  readonly offset: number;
  readonly trace: Trace | null;
}

/**
 * Both ends pinned: the whole input must match.
 */
export const WHOLE: Anchors = { start: true, end: true };

/**
 * Every `anchored` a call accepts, beside the ends it pins, for tests that run
 * each one. The default comes first.
 */
export const ANCHORINGS: readonly (readonly [
  Exclude<PatternOptions["anchored"], undefined>,
  Anchors,
])[] = [
  [true, WHOLE],
  ["start", { start: true, end: false }],
  ["end", { start: false, end: true }],
  [false, { start: false, end: false }],
];

/**
 * The offsets an attempt starts at, in the order a search tries them: only 0
 * when the start is pinned, and otherwise every code point boundary up to and
 * including the end of the input.
 */
function origins(input: string, anchors: Anchors): readonly number[] {
  if (anchors.start) return [0];
  const found: number[] = [];
  for (let offset = 0; ;) {
    found.push(offset);
    const point = input.codePointAt(offset);
    if (point === undefined) return found;
    offset += point > 0xffff ? 2 : 1;
  }
}

/**
 * The test oracle for the NFA: a backtracking matcher that explores the program
 * depth-first in priority order, `split.first` before `split.second`, exactly
 * as JS regex backtracking explores alternatives and greedy quantifiers. The
 * first accepting path is therefore the derivation the parser has to pick, and
 * its marks are returned. `undefined` means no path accepts.
 *
 * `anchors` decides what accepts, as in a JS regex: with the start unpinned,
 * attempts start at each offset in turn and the first that accepts wins; with
 * the end unpinned, a path accepts wherever it reaches `match`.
 *
 * Deliberately simple and exponential in the worst case, like the regex engine
 * it imitates; inputs in tests stay short. Uses an explicit stack, like
 * everything else in this repository. `budget` caps the number of states
 * visited so an accidentally pathological test fails instead of hanging.
 */
export function backtrack(
  program: Program,
  input: string,
  anchors: Anchors = WHOLE,
  budget = 10_000_000,
): readonly Event[] | undefined {
  let steps = 0;
  for (const origin of origins(input, anchors)) {
    const found = attempt(origin);
    if (found !== undefined) return found;
  }
  return undefined;

  function attempt(origin: number): readonly Event[] | undefined {
    const stack: Frame[] = [
      { state: program.start, offset: origin, trace: null },
    ];
    for (let frame = stack.pop(); frame !== undefined; frame = stack.pop()) {
      let { state, offset, trace } = frame;
      for (;;) {
        steps += 1;
        if (steps > budget) throw new Error("backtracking budget exceeded");
        const instruction = program.instructions[state];
        if (instruction === undefined) throw new Error(`no state ${state}`);

        if (instruction.op === "match") {
          if (!anchors.end || offset === input.length) return events(trace);
          break;
        }
        if (instruction.op === "split") {
          stack.push({ state: instruction.second, offset, trace });
          state = instruction.first;
          continue;
        }
        if (instruction.op === "jump") {
          state = instruction.next;
          continue;
        }
        if (instruction.op === "mark") {
          trace = {
            event: { mark: instruction.mark, offset },
            previous: trace,
          };
          state = instruction.next;
          continue;
        }
        const point = input.codePointAt(offset);
        if (point === undefined || !contains(instruction.set, point)) break;
        offset += point > 0xffff ? 2 : 1;
        state = instruction.next;
      }
    }
    return undefined;
  }
}

function events(trace: Trace | null): readonly Event[] {
  const reversed: Event[] = [];
  for (let node = trace; node !== null; node = node.previous)
    reversed.push(node.event);
  return reversed.reverse();
}

/**
 * Just the marks, written compactly for assertions: `+rule`, `-rule`, and
 * `node:branch` for a choice.
 */
export function marks(
  trace: readonly Event[] | undefined,
): readonly string[] | undefined {
  return trace?.map(({ mark }) => {
    switch (mark.kind) {
      case "enter":
        return `+${mark.rule}`;
      case "exit":
        return `-${mark.rule}`;
      case "choice":
        return `${mark.node}:${mark.branch}`;
    }
  });
}

/**
 * Where a rejected input fails, found by exploring every path: the furthest
 * offset any path reached, and what the paths parked there expected, in the
 * shape the VM reports. `undefined` if the input is accepted.
 *
 * With the start unpinned, each attempt is explored on its own, and the one
 * that reached furthest past its own start is reported, the earliest if several
 * tie: the nearest miss.
 *
 * Paths are explored in priority order, so the first visit to each state at the
 * furthest offset is the thread the VM keeps there: a lower-priority path to
 * the same state was dropped by the VM and is visited later here. Open rules
 * are found by replaying the path's events forward with a stack, not the VM's
 * backward count. The rule being parsed is never reported, as in the VM.
 */
export function furthest(
  program: Program,
  input: string,
  anchors: Anchors = WHOLE,
  budget = 10_000_000,
):
  | { readonly offset: number; readonly expected: readonly Expectation[] }
  | undefined {
  let steps = 0;
  let nearest:
    | {
        readonly origin: number;
        readonly far: number;
        readonly parked: readonly { state: number; trace: Trace | null }[];
      }
    | undefined;
  for (const origin of origins(input, anchors)) {
    const missed = attempt(origin);
    if (missed === undefined) return undefined;
    if (
      nearest === undefined
      || missed.far - origin > nearest.far - nearest.origin
    )
      nearest = { origin, ...missed };
  }
  if (nearest === undefined) throw new Error("no attempt was made");
  return report(program, nearest.far, nearest.parked);

  function attempt(
    origin: number,
  ):
    | {
        readonly far: number;
        readonly parked: readonly { state: number; trace: Trace | null }[];
      }
    | undefined {
    const stack: Frame[] = [
      { state: program.start, offset: origin, trace: null },
    ];
    let far = -1;
    let parked: { state: number; trace: Trace | null }[] = [];
    const visited = new Set<number>();

    const park = (state: number, offset: number, trace: Trace | null): void => {
      if (offset > far) {
        far = offset;
        parked = [];
        visited.clear();
      }
      if (offset === far && !visited.has(state)) {
        visited.add(state);
        parked.push({ state, trace });
      }
    };

    for (let frame = stack.pop(); frame !== undefined; frame = stack.pop()) {
      let { state, offset, trace } = frame;
      for (;;) {
        steps += 1;
        if (steps > budget) throw new Error("backtracking budget exceeded");
        const instruction = program.instructions[state];
        if (instruction === undefined) throw new Error(`no state ${state}`);
        if (instruction.op === "match") {
          if (!anchors.end || offset === input.length) return undefined;
          park(state, offset, trace);
          break;
        }
        if (instruction.op === "split") {
          stack.push({ state: instruction.second, offset, trace });
          state = instruction.first;
          continue;
        }
        if (instruction.op === "jump") {
          state = instruction.next;
          continue;
        }
        if (instruction.op === "mark") {
          trace = {
            event: { mark: instruction.mark, offset },
            previous: trace,
          };
          state = instruction.next;
          continue;
        }
        park(state, offset, trace);
        const point = input.codePointAt(offset);
        if (point === undefined || !contains(instruction.set, point)) break;
        offset += point > 0xffff ? 2 : 1;
        state = instruction.next;
      }
    }
    return { far, parked };
  }
}

/**
 * The expectations of the paths parked at `far`, as the VM reports them.
 */
function report(
  program: Program,
  far: number,
  parked: readonly { state: number; trace: Trace | null }[],
): { readonly offset: number; readonly expected: readonly Expectation[] } {
  const expected: (Expectation | "characters")[] = [];
  const rules = new Set<string>();
  const characters: (readonly [number, number])[] = [];
  let end = false;
  for (const { state, trace } of parked) {
    const instruction = program.instructions[state];
    if (instruction?.op === "match") {
      if (!end) expected.push({ kind: "end" });
      end = true;
      continue;
    }
    if (instruction?.op !== "char") continue;
    const open: Event[] = [];
    for (const event of events(trace)) {
      if (event.mark.kind === "enter") open.push(event);
      if (event.mark.kind === "exit") open.pop();
    }
    const outer = open.find(
      ({ mark, offset }) =>
        offset === far && mark.kind === "enter" && mark.rule !== program.rule,
    );
    if (outer?.mark.kind === "enter") {
      if (!rules.has(outer.mark.rule))
        expected.push({ kind: "rule", rule: outer.mark.rule });
      rules.add(outer.mark.rule);
    } else {
      if (characters.length === 0) expected.push("characters");
      characters.push(...instruction.set);
    }
  }
  const ranges = merge(characters).map(
    ([from, to]) =>
      [String.fromCodePoint(from), String.fromCodePoint(to)] as const,
  );
  return {
    offset: far,
    expected: expected.map((entry) =>
      entry === "characters" ? { kind: "characters", ranges } : entry,
    ),
  };
}
