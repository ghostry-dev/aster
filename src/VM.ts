import { contains, merge, type CodePointSet } from "./CodePoints.ts";
import type { Anchors } from "./Emit.ts";
import { AsterError } from "./Error.ts";
import type { Program } from "./NFA.ts";
import type { Expectation } from "./Types.ts";

/**
 * A match, from `start` to `end`, and the trace of the derivation that won.
 *
 * `trace` is packed: its first `length` elements are pairs, in forward order,
 * of a `mark` state and the UTF-16 offset where it was passed. Each pair stands
 * for the whole run of marks that starts at that state, so a reader follows
 * `next` from it for as long as the state is a mark. Anything past `length` is
 * left over from earlier work.
 */
export interface Match {
  readonly ok: true;
  readonly trace: Int32Array;
  readonly length: number;
  readonly start: number;
  readonly end: number;
}

/**
 * The outcome of running a program over an input.
 *
 * On failure, `offset` and `expected` describe the nearest miss: of every
 * attempt, the one that consumed the most input before it failed, the earliest
 * if several tie. An attempt fails where its last thread died: the start of the
 * first code point none of its threads could consume, or the end of the input
 * if they reached it but none accepted. Its threads move in lockstep, so that
 * is the furthest offset any of its derivations reached. `expected` is what its
 * threads alive there were waiting for. With the start pinned there is one
 * attempt, from offset 0.
 */
export type Run =
  | Match
  | {
      readonly ok: false;
      readonly offset: number;
      readonly expected: readonly Expectation[];
    };

/** A {@link Machine}'s opcodes, one per kind of state. */
export const JUMP = 0;
export const MARK = 1;
export const SPLIT = 2;
export const CHAR = 3;
export const MATCH = 4;

/**
 * What a `mark` state records, in {@link Machine.mark}. Zero is every state that
 * is not a mark, so it also ends a run of them.
 */
export const ENTER = 1;
export const EXIT = 2;
export const CHOICE = 3;

/**
 * A {@link Program} packed for running, built once per parser by {@link load}.
 * Each state's fields live in parallel typed arrays, indexed by state.
 *
 * Two rewrites keep ε-moves off the hot path without changing which derivation
 * wins:
 *
 * - **Jumps are threaded.** Every target is resolved through any chain of
 *   `jump`s, so the VM never visits one.
 * - **Marks are taken a chain at a time.** `land` gives, for each mark, the first
 *   state after the run of marks it starts. A thread records one trace entry
 *   for the whole run and continues there. A run is straight-line ε-moves, so a
 *   thread entering it part-way lands on the same state, in the same closure
 *   order, as it would have stepping through, and the earliest thread still
 *   keeps each state.
 */
export interface Machine {
  readonly rule: string;
  readonly start: number;
  readonly op: Uint8Array;
  /**
   * `char` and `mark`: the next state, jumps resolved. `split`: the preferred
   * target.
   */
  readonly next: Int32Array;
  /** `split`: the other target. */
  readonly second: Int32Array;
  /** `mark`: the first state after the run of marks starting here. */
  readonly land: Int32Array;
  /**
   * `char` whose set is one range: its bounds, so the test is two comparisons.
   * `low` is -1 for every other state.
   */
  readonly low: Int32Array;
  readonly high: Int32Array;
  /** `char`: its set, searched when it has more than one range. */
  readonly sets: readonly (CodePointSet | undefined)[];
  /** `mark`: {@link ENTER}, {@link EXIT}, or {@link CHOICE}. */
  readonly mark: Uint8Array;
  /**
   * `mark`: what it is about, as a number, so the replay compares integers. An
   * enter or exit has its rule's index in `rules`, and a choice the post-order
   * index of the deciding node within its rule's body. -1 for other states.
   */
  readonly subject: Int32Array;
  /** `mark`: a choice's branch. */
  readonly branch: Int32Array;
  /** The name of every rule the program enters. */
  readonly rules: readonly string[];
}

/**
 * Pack `program` for {@link run}. Linear in the program: each jump target and
 * each run of marks is resolved once and memoized, so long chains, such as the
 * joins of a deeply nested body, cost no more than short ones.
 */
export function load(program: Program): Machine {
  const { instructions } = program;
  const size = instructions.length;
  const op = new Uint8Array(size);
  const next = new Int32Array(size).fill(-1);
  const second = new Int32Array(size).fill(-1);
  const land = new Int32Array(size).fill(-1);
  const low = new Int32Array(size).fill(-1);
  const high = new Int32Array(size).fill(-1);
  const sets: (CodePointSet | undefined)[] = new Array<undefined>(size);
  const mark = new Uint8Array(size);
  const subject = new Int32Array(size).fill(-1);
  const branch = new Int32Array(size);
  const rules: string[] = [];
  const indices = new Map<string, number>();
  const indexOf = (rule: string): number => {
    const known = indices.get(rule);
    if (known !== undefined) return known;
    indices.set(rule, rules.length);
    rules.push(rule);
    return rules.length - 1;
  };

  for (let state = 0; state < size; state += 1) {
    const instruction = instructions[state];
    switch (instruction?.op) {
      case "jump":
        op[state] = JUMP;
        next[state] = instruction.next;
        break;
      case "mark":
        op[state] = MARK;
        next[state] = instruction.next;
        if (instruction.mark.kind === "choice") {
          mark[state] = CHOICE;
          subject[state] = instruction.mark.node;
          branch[state] = instruction.mark.branch;
        } else {
          mark[state] = instruction.mark.kind === "enter" ? ENTER : EXIT;
          subject[state] = indexOf(instruction.mark.rule);
        }
        break;
      case "split":
        op[state] = SPLIT;
        next[state] = instruction.first;
        second[state] = instruction.second;
        break;
      case "char": {
        op[state] = CHAR;
        next[state] = instruction.next;
        sets[state] = instruction.set;
        const [only] = instruction.set;
        if (instruction.set.length === 1 && only !== undefined) {
          low[state] = only[0];
          high[state] = only[1];
        }
        break;
      }
      case "match":
        op[state] = MATCH;
        break;
      case undefined:
        throw new AsterError.InternalError(`no state ${state}`);
    }
  }

  /**
   * Where each jump leads once every jump after it is followed. A chain is
   * walked until it reaches a resolved jump or a state that is not a jump, and
   * every jump on it is then given that answer.
   */
  const through = new Int32Array(size).fill(-1);
  const chain: number[] = [];
  const resolve = (target: number): number => {
    let state = target;
    while (op[state] === JUMP && through[state] === -1) {
      chain.push(state);
      state = next[state] ?? -1;
      if (state < 0 || state >= size)
        throw new AsterError.InternalError(`no state ${state}`);
    }
    const end = op[state] === JUMP ? (through[state] ?? -1) : state;
    for (let jump = chain.pop(); jump !== undefined; jump = chain.pop())
      through[jump] = end;
    return end;
  };
  for (let state = 0; state < size; state += 1) {
    const kind = op[state];
    if (kind === MARK || kind === CHAR || kind === SPLIT)
      next[state] = resolve(next[state] ?? -1);
    if (kind === SPLIT) second[state] = resolve(second[state] ?? -1);
  }

  /**
   * The same memoized walk for runs of marks, now that `next` skips jumps.
   */
  for (let state = 0; state < size; state += 1) {
    if (op[state] !== MARK || land[state] !== -1) continue;
    let current = state;
    while (op[current] === MARK && land[current] === -1) {
      chain.push(current);
      current = next[current] ?? -1;
    }
    const end = op[current] === MARK ? (land[current] ?? -1) : current;
    for (let at = chain.pop(); at !== undefined; at = chain.pop())
      land[at] = end;
  }

  return {
    rule: program.rule,
    start: resolve(program.start),
    op,
    next,
    second,
    land,
    low,
    high,
    sets,
    mark,
    subject,
    branch,
    rules,
  };
}

/**
 * A thread's trace: a persistent list from newest entry to oldest. Each entry
 * is a run of marks, named by the state that starts it, all passed at `offset`.
 * Threads that fork share their common prefix, so memory is bounded by the live
 * threads, not by the number of derivations.
 */
interface Trace {
  readonly state: number;
  readonly offset: number;
  readonly previous: Trace | null;
}

/**
 * Run a machine over `input` as a Pike VM: every live thread advances one code
 * point at a time, so the run is O(n × m) for an input of n code points and a
 * program of m states, however ambiguous the grammar is, and whichever ends
 * `anchors` pins.
 *
 * Each list of threads is kept in priority order, the order backtracking would
 * try them in. When two threads reach the same state at the same offset, the
 * earlier one keeps it and the later one is dropped: from there on both have
 * the same future, and backtracking would have explored the earlier one's
 * first. The first thread to reach `match` at the end of the input is therefore
 * on the path JS regex backtracking would accept, and its trace is the
 * derivation.
 *
 * The anchors change two things, as they do for a backtracking search:
 *
 * - **An unpinned start** is a new attempt at every offset. After each step, a
 *   thread from the program's start joins the list last, below every thread of
 *   an earlier attempt, so the earliest attempt that matches wins, as it does
 *   in a search that tries each offset in turn. Each thread carries the offset
 *   its attempt started at.
 * - **An unpinned end** lets a thread accept wherever it reaches `match`. That
 *   thread is kept as the result, and every thread after it in the list is
 *   dropped, along with later attempts: backtracking would have stopped there.
 *   The threads before it are preferred, so they run on, and the first of them
 *   to reach `match` replaces it.
 *
 * A thread list is parallel arrays of states, of traces, and, when the start is
 * unpinned, of the offsets their attempts started at. Only `char` and `match`
 * states are kept in one. Threads of earlier attempts come first, so the list
 * is sorted by start.
 */
export function run(machine: Machine, input: string, anchors: Anchors): Run {
  const { op, next, second, land, low, high, sets } = machine;
  const size = op.length;
  /**
   * The step at which each state was last added. Stamping with a step counter
   * clears the set in O(1) between steps.
   */
  const seen = new Int32Array(size).fill(-1);
  /**
   * Each split pushes one entry and is passed at most once per closure, so the
   * stack never holds more than one entry per state.
   */
  const stackStates = new Int32Array(size + 1);
  const stackTraces: (Trace | null)[] = new Array<null>(size + 1);
  /**
   * With the start pinned every thread's attempt starts at 0, so the starts are
   * only kept, and only allocated, when it is not.
   */
  const retried = !anchors.start;
  let states = new Int32Array(size);
  let traces: (Trace | null)[] = new Array<null>(size);
  let starts = new Int32Array(retried ? size : 1);
  let count = 0;
  let nextStates = new Int32Array(size);
  let nextTraces: (Trace | null)[] = new Array<null>(size);
  let nextStarts = new Int32Array(retried ? size : 1);
  let nextCount = 0;

  /**
   * Add the threads reachable from `from` by ε-moves to the next list, in
   * priority order, as threads of the attempt that started at `origin`. Pike's
   * `addthread` recurses; this is the same depth-first order with an explicit
   * stack, which is why a `split` pushes `second` and goes on to `first`:
   * `first`'s whole closure is added before `second`'s.
   */
  const close = (
    from: number,
    trace: Trace | null,
    offset: number,
    step: number,
    origin: number,
  ): void => {
    stackStates[0] = from;
    stackTraces[0] = trace;
    let depth = 1;
    while (depth > 0) {
      depth -= 1;
      let state = stackStates[depth] ?? -1;
      let current = stackTraces[depth] ?? null;
      while (seen[state] !== step) {
        seen[state] = step;
        const kind = op[state];
        if (kind === MARK) {
          current = { state, offset, previous: current };
          state = land[state] ?? -1;
        } else if (kind === SPLIT) {
          stackStates[depth] = second[state] ?? -1;
          stackTraces[depth] = current;
          depth += 1;
          state = next[state] ?? -1;
        } else if (kind === CHAR || kind === MATCH) {
          nextStates[nextCount] = state;
          nextTraces[nextCount] = current;
          if (retried) nextStarts[nextCount] = origin;
          nextCount += 1;
          break;
        } else {
          throw new AsterError.InternalError(`state ${state} is not runnable`);
        }
      }
    }
  };

  /**
   * Make the list just built the current one, and reuse the old one for the
   * next step.
   */
  const advance = (): void => {
    const oldStates = states;
    const oldTraces = traces;
    const oldStarts = starts;
    states = nextStates;
    traces = nextTraces;
    starts = nextStarts;
    count = nextCount;
    nextStates = oldStates;
    nextTraces = oldTraces;
    nextStarts = oldStarts;
    nextCount = 0;
  };

  /**
   * How many threads at the head of the current list belong to the attempt that
   * started at `origin`, the earliest one alive.
   */
  const attempt = (origin: number): number => {
    let length = 0;
    while (length < count && starts[length] === origin) length += 1;
    return length;
  };

  let offset = 0;
  let step = 0;
  close(machine.start, null, offset, step, offset);
  advance();

  /**
   * Hoisted so the step loop reads a local rather than a property.
   */
  const anywhere = !anchors.end;

  /**
   * The match so far: the accepting thread's trace, and where its attempt
   * started and it ended. `matchStart` is -1 until a thread accepts.
   */
  let matchTrace: Trace | null = null;
  let matchStart = -1;
  let matchEnd = -1;
  /**
   * The nearest miss so far, kept only when the start is unpinned: the earliest
   * attempt alive at `missOffset`, where it had consumed more than any attempt
   * before it. Its expectations are read once it dies, from the list it was
   * last alive in. With the start pinned there is one attempt, and it fails
   * wherever the run stops, so nothing needs keeping.
   */
  let missStart = 0;
  let missOffset = -1;
  let missExpected: readonly Expectation[] | undefined;

  for (;;) {
    if (retried && matchStart === -1) {
      const earliest = starts[0] ?? 0;
      if (count > 0 && offset - earliest > missOffset - missStart) {
        missStart = earliest;
        missOffset = offset;
        missExpected = undefined;
      }
    }

    if (offset === input.length) {
      for (let index = 0; index < count; index += 1) {
        if (op[states[index] ?? -1] !== MATCH) continue;
        matchTrace = traces[index] ?? null;
        matchStart = retried ? (starts[index] ?? 0) : 0;
        matchEnd = offset;
        break;
      }
      break;
    }

    const point = input.codePointAt(offset) ?? 0;
    const width = point > 0xffff ? 2 : 1;
    step += 1;
    for (let index = 0; index < count; index += 1) {
      const state = states[index] ?? -1;
      const kind = op[state];
      if (kind !== CHAR) {
        if (kind === MATCH && anywhere) {
          matchTrace = traces[index] ?? null;
          matchStart = retried ? (starts[index] ?? 0) : 0;
          matchEnd = offset;
          break;
        }
        continue;
      }
      const from = low[state] ?? -1;
      const accepts =
        from === -1
          ? contains(sets[state] ?? [], point)
          : point >= from && point <= (high[state] ?? -1);
      if (accepts)
        close(
          next[state] ?? -1,
          traces[index] ?? null,
          offset + width,
          step,
          retried ? (starts[index] ?? 0) : 0,
        );
    }
    if (retried && matchStart === -1)
      close(machine.start, null, offset + width, step, offset + width);
    if (
      retried
      && missOffset === offset
      && missExpected === undefined
      && (nextCount === 0 || nextStarts[0] !== missStart)
    )
      missExpected = expected(
        machine,
        states,
        traces,
        attempt(missStart),
        offset,
      );
    if (nextCount === 0) break;
    advance();
    offset += width;
  }

  if (matchStart !== -1)
    return { ...pack(matchTrace), start: matchStart, end: matchEnd };
  if (!retried)
    return {
      ok: false,
      offset,
      expected: expected(machine, states, traces, count, offset),
    };
  if (missOffset === -1)
    throw new AsterError.InternalError("no attempt was made");
  return {
    ok: false,
    offset: missOffset,
    expected:
      missExpected
      ?? expected(machine, states, traces, attempt(missStart), missOffset),
  };
}

/**
 * What the first `count` threads, those of the attempt that missed nearest,
 * were waiting for at the failure offset, in their priority order, without
 * duplicates. A thread on `match` expected the end of the input. A thread on
 * `char` expected the outermost rule it had entered at this offset, if it had
 * entered one, and otherwise the characters themselves; those are merged into a
 * single entry.
 *
 * The rule being parsed is never reported: it is open where every attempt
 * starts, so "expected logLine" would be the answer to every failure there, and
 * it says nothing the caller does not know. The rules inside it do.
 */
function expected(
  machine: Machine,
  states: Int32Array,
  traces: readonly (Trace | null)[],
  count: number,
  offset: number,
): readonly Expectation[] {
  const started = opened(machine, offset);
  const found: (Expectation | "characters")[] = [];
  const rules = new Set<string>();
  const characters: (readonly [number, number])[] = [];
  let end = false;

  for (let index = 0; index < count; index += 1) {
    const state = states[index] ?? -1;
    const kind = machine.op[state];
    if (kind === MATCH) {
      if (!end) found.push({ kind: "end" });
      end = true;
    } else if (kind === CHAR) {
      const open = started(traces[index] ?? null);
      const rule = open === null ? undefined : machine.rules[open.outermost];
      if (rule === undefined) {
        if (characters.length === 0) found.push("characters");
        characters.push(...(machine.sets[state] ?? []));
      } else if (!rules.has(rule)) {
        rules.add(rule);
        found.push({ kind: "rule", rule });
      }
    }
  }

  const ranges = merge(characters).map(
    ([from, to]) =>
      [String.fromCodePoint(from), String.fromCodePoint(to)] as const,
  );
  return found.map((entry) =>
    entry === "characters" ? { kind: "characters", ranges } : entry,
  );
}

/**
 * The rules entered at `offset` and still open, innermost first, as a
 * persistent stack. `outermost` is the bottom of the stack, carried on every
 * entry so it is read in O(1). Rules are indices into the machine's `rules`.
 */
interface Started {
  readonly rule: number;
  readonly outermost: number;
  readonly previous: Started | null;
}

/**
 * A function from a thread's trace to the rules it entered at `offset` and has
 * not left, other than the machine's own rule.
 *
 * Every entry at `offset` sits at the head of a trace, since a trace is in
 * offset order, newest first. The stack after an entry is the stack before it
 * with each of its marks applied in order: an `enter` pushes, and an `exit`
 * pops the rule it closes. An `exit` of a rule entered before `offset` finds
 * the stack empty, because rules nest properly. Threads share their older
 * entries, so the stack is memoized per trace entry: each one is resolved once
 * across all threads, which keeps reporting a failure linear in the number of
 * live threads rather than quadratic in how deeply they nest.
 */
function opened(
  machine: Machine,
  offset: number,
): (trace: Trace | null) => Started | null {
  const { next, mark, subject } = machine;
  const root = machine.rules.indexOf(machine.rule);
  const memo = new Map<Trace, Started | null>();
  return (trace) => {
    const pending: Trace[] = [];
    let node = trace;
    while (node !== null && node.offset === offset && !memo.has(node)) {
      pending.push(node);
      node = node.previous;
    }
    let stack =
      node !== null && node.offset === offset ? (memo.get(node) ?? null) : null;
    for (let at = pending.length - 1; at >= 0; at -= 1) {
      const entry = pending[at];
      if (entry === undefined) break;
      for (
        let state = entry.state, kind = mark[state] ?? 0;
        kind !== 0;
        state = next[state] ?? -1, kind = mark[state] ?? 0
      ) {
        const rule = subject[state] ?? -1;
        if (kind === ENTER && rule !== root)
          stack = {
            rule,
            outermost: stack?.outermost ?? rule,
            previous: stack,
          };
        else if (kind === EXIT && stack?.rule === rule) stack = stack.previous;
      }
      memo.set(entry, stack);
    }
    return stack;
  };
}

/**
 * A thread's trace as {@link Match} packs it. The list is linked newest first,
 * so it is measured and then written from the back.
 */
function pack(trace: Trace | null): {
  readonly ok: true;
  readonly trace: Int32Array;
  readonly length: number;
} {
  let length = 0;
  for (let node = trace; node !== null; node = node.previous) length += 2;
  const packed = new Int32Array(length);
  let at = length;
  for (let node = trace; node !== null; node = node.previous) {
    at -= 2;
    packed[at] = node.state;
    packed[at + 1] = node.offset;
  }
  return { ok: true, trace: packed, length };
}
