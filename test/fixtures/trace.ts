import type { Mark } from "#internal/NFA";
import { CHOICE, ENTER, EXIT, type Machine, type Match } from "#internal/VM";

/**
 * A mark on a path, with the UTF-16 offset where it was passed.
 */
export interface Event {
  readonly mark: Mark;
  readonly offset: number;
}

/**
 * A match's packed trace as the list of events the oracle reports, read the way
 * the parser's replay reads it: each entry is followed through its run of
 * marks. Marks are rebuilt from the machine's arrays, so comparing the result
 * with the oracle's, which reads the program, checks their packing too.
 */
export function unpack(machine: Machine, match: Match): readonly Event[] {
  const events: Event[] = [];
  for (let at = 0; at < match.length; at += 2) {
    const offset = match.trace[at + 1] ?? -1;
    let state = match.trace[at] ?? -1;
    for (
      let mark = markAt(machine, state);
      mark !== undefined;
      mark = markAt(machine, state)
    ) {
      events.push({ mark, offset });
      state = machine.next[state] ?? -1;
    }
  }
  return events;
}

function markAt(machine: Machine, state: number): Mark | undefined {
  const subject = machine.subject[state] ?? -1;
  switch (machine.mark[state]) {
    case ENTER:
      return { kind: "enter", rule: machine.rules[subject] ?? "" };
    case EXIT:
      return { kind: "exit", rule: machine.rules[subject] ?? "" };
    case CHOICE:
      return {
        kind: "choice",
        node: subject,
        branch: machine.branch[state] ?? -1,
      };
    default:
      return undefined;
  }
}
