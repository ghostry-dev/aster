import type { GrammarData } from "@ghostry/aster";

/**
 * A grammar that arrived as data, entered at `rule`. Only a grammar from
 * `.compose()` has `rules`; for one that is plain data, choosing a rule is
 * choosing its `entry`.
 */
export function enter(grammar: GrammarData, rule: string): GrammarData {
  return { definitions: grammar.definitions, entry: rule };
}
