import { contains } from "./CodePoints.ts";
import type { Anchors } from "./Emit.ts";
import { AsterError } from "./Error.ts";
import {
  CHAR,
  MARK,
  MATCH,
  SPLIT,
  expand,
  type Event,
  type Machine,
} from "./VM.ts";

/**
 * The most (state, offset) pairs a search may track, as bits: 256 KiB, the
 * default of Rust `regex`'s bounded backtracker. Past it the parser runs the
 * Pike VM alone, so the visited set never grows with a long input.
 */
export const BUDGET = 256 * 1024 * 8;

/**
 * A search's success: the winning derivation's events in forward order, and the
 * match, in the shape the VM returns.
 */
export interface Found {
  readonly ok: true;
  readonly events: readonly Event[];
  readonly start: number;
  readonly end: number;
}

/**
 * Whether a search of `input` fits in {@link BUDGET}.
 */
export function bounded(machine: Machine, input: string): boolean {
  return machine.op.length * (input.length + 1) <= BUDGET;
}

/**
 * A bounded backtracker over `machine`, as RE2's BitState and Rust `regex`'s
 * BoundedBacktracker are: it explores the program depth-first in priority
 * order, `split.first` before `split.second`, exactly as JS regex backtracking
 * does, so its first accepting path is the derivation the Pike VM picks.
 *
 * Each (state, offset) pair is visited at most once per search. That is sound
 * because a pair's future depends only on the pair: if it was reached before,
 * everything after it was explored and failed, or the search would have
 * stopped. So a search is O(n × m), like the VM, but on a grammar that rarely
 * needs to backtrack it follows about one path instead of advancing every live
 * thread, and it records marks on a flat undo log instead of allocating a
 * persistent list per thread.
 *
 * With the start unpinned it tries each offset in turn and keeps the visited
 * set between attempts: a pair that failed fails from any start.
 *
 * It returns `undefined` when nothing matches. It does not report why, since
 * the VM's nearest miss needs every attempt's threads in lockstep; the parser
 * runs the VM for that. The buffers are kept between calls, which is safe
 * because a search is synchronous and calls no outside code. Call it only on an
 * input {@link bounded} accepts.
 */
export function searcher(
  machine: Machine,
): (input: string, anchors: Anchors) => Found | undefined {
  const { op, next, second, land, low, high, sets } = machine;
  const size = op.length;
  /**
   * One bit per (state, offset) pair. Signed, so every word reads as an int32
   * and the JIT never boxes one above 2³¹ as a double.
   */
  let visited: Int32Array = new Int32Array(0);
  let stackStates: Int32Array = new Int32Array(64);
  let stackOffsets: Int32Array = new Int32Array(64);
  let stackUndo: Int32Array = new Int32Array(64);
  let log: Int32Array = new Int32Array(128);

  return (input, anchors) => {
    const length = input.length;
    const width = length + 1;
    const words = (size * width + 31) >>> 5;
    if (visited.length < words) visited = new Int32Array(words);
    else visited.fill(0, 0, words);
    const pinned = anchors.end;

    let depth = 0;
    let logged = 0;
    for (let origin = 0; ;) {
      stackStates[0] = machine.start;
      stackOffsets[0] = origin;
      stackUndo[0] = 0;
      depth = 1;
      while (depth > 0) {
        depth -= 1;
        let state = stackStates[depth] ?? -1;
        let offset = stackOffsets[depth] ?? -1;
        logged = stackUndo[depth] ?? 0;
        for (;;) {
          const bit = state * width + offset;
          const word = bit >>> 5;
          const mask = 1 << (bit & 31);
          const seen = visited[word] ?? 0;
          if ((seen & mask) !== 0) break;
          visited[word] = seen | mask;
          const kind = op[state];
          if (kind === CHAR) {
            if (offset === length) break;
            const point = input.codePointAt(offset) ?? 0;
            const from = low[state] ?? -1;
            if (
              from === -1
                ? !contains(sets[state] ?? [], point)
                : point < from || point > (high[state] ?? -1)
            )
              break;
            offset += point > 0xffff ? 2 : 1;
            state = next[state] ?? -1;
          } else if (kind === MARK) {
            if (logged + 2 > log.length) log = grow(log);
            log[logged] = state;
            log[logged + 1] = offset;
            logged += 2;
            state = land[state] ?? -1;
          } else if (kind === SPLIT) {
            if (depth === stackStates.length) {
              stackStates = grow(stackStates);
              stackOffsets = grow(stackOffsets);
              stackUndo = grow(stackUndo);
            }
            stackStates[depth] = second[state] ?? -1;
            stackOffsets[depth] = offset;
            stackUndo[depth] = logged;
            depth += 1;
            state = next[state] ?? -1;
          } else if (kind === MATCH) {
            if (pinned && offset !== length) break;
            const events: Event[] = [];
            for (let at = 0; at < logged; at += 2)
              expand(machine, log[at] ?? -1, log[at + 1] ?? -1, events);
            return { ok: true, events, start: origin, end: offset };
          } else {
            throw new AsterError.InternalError(
              `state ${state} is not runnable`,
            );
          }
        }
      }
      if (anchors.start || origin === length) return undefined;
      origin += (input.codePointAt(origin) ?? 0) > 0xffff ? 2 : 1;
    }
  };
}

function grow(array: Int32Array): Int32Array {
  const larger = new Int32Array(array.length * 2);
  larger.set(array);
  return larger;
}
