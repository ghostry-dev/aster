import { initialize, type GrammarData } from "@ghostry/aster";
import { nearMisses } from "./inputs.ts";

const { toPattern, toRegExp, toParser } = initialize();

/**
 * The inputs on which the regex under `v`, the same pattern under `u`, or the
 * parser disagrees with `expected`, so a test can require the list to be empty
 * and a failure names every input that went wrong.
 */
export function disagreements(
  grammar: GrammarData<GrammarData["definitions"][number], string>,
  inputs: Iterable<string>,
  expected: (input: string) => boolean,
): string[] {
  const v = toRegExp(grammar);
  const u = new RegExp(toPattern(grammar), "u");
  const parse = toParser(grammar);
  const wrong: string[] = [];
  for (const input of inputs) {
    const want = expected(input);
    if (
      v.test(input) !== want
      || u.test(input) !== want
      || parse(input).ok !== want
    )
      wrong.push(input);
  }
  return wrong;
}

/**
 * Every input of a table, and every near miss of each accepted one, with the
 * expected answer for a near miss taken from `oracle`.
 */
export function table(
  rows: readonly (readonly [string, boolean])[],
  oracle: (input: string) => boolean,
): { inputs: string[]; expected: (input: string) => boolean } {
  const known = new Map(rows);
  const inputs = new Set(rows.map(([input]) => input));
  for (const [input, accepted] of rows)
    if (accepted) for (const miss of nearMisses(input)) inputs.add(miss);
  return {
    inputs: [...inputs],
    expected: (input) => known.get(input) ?? oracle(input),
  };
}

/**
 * Every named node under `root`, as `[rule, text]` in pre-order, found with an
 * explicit stack. A node's children may be text, a tuple, an array, an
 * alternative record, or `undefined`, so the walk looks inside all of them.
 */
export function named(root: unknown): (readonly [string, string])[] {
  const found: (readonly [string, string])[] = [];
  const stack: unknown[] = [root];
  while (stack.length > 0) {
    const value = stack.pop();
    if (value === null || typeof value !== "object") continue;
    if (Array.isArray(value)) {
      for (let index = value.length - 1; index >= 0; index -= 1)
        stack.push(value[index]);
    } else if ("rule" in value && "children" in value && "text" in value) {
      found.push([String(value.rule), String(value.text)]);
      stack.push(value.children);
    } else if ("value" in value) {
      stack.push(value.value);
    }
  }
  return found;
}
