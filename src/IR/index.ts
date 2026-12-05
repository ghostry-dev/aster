/**
 * The `@ghostry/aster/unstable-ir` subpath: the introspection IR, for tools
 * that read a grammar's structure. A grammar's `definitions` and `entry` are
 * this IR already, and all a JSON round trip of a grammar keeps; this module
 * names their shape and gives walkers the one primitive they all need.
 *
 * Unstable until its shape is settled. Until then a kind or a field can change
 * in any release, which is why it lives on a subpath named for that and not on
 * the package root.
 *
 * Four properties hold now and will hold once it is stable:
 *
 * 1. **Plain data.** No closures, class instances, or methods; every node is
 *    frozen and survives a JSON round trip unchanged.
 * 2. **References by name.** A `reference` node holds a rule name, never the
 *    referenced body. Inlining is a compiler concern.
 * 3. **Closed union.** `kind` is a fixed union, so a `switch` over it can be
 *    exhaustive and a new kind is a compile error at every consumer.
 * 4. **Separate from compiled forms.** This is not the NFA or the regex AST; the
 *    compiler lowers it into those privately.
 *
 * `grammar.definitions` is in definition order, which is also a topological
 * order of the reference graph: a rule only references rules before it. A
 * per-rule pass is one forward loop that reads results already computed for
 * earlier rules.
 *
 * @module
 */

import type { Expr } from "../Types.ts";

export type {
  Either,
  Except,
  Expr,
  Grammar,
  GrammarData,
  Literal,
  Optional,
  Range,
  Repeat,
  RuleDefinition,
  RuleRef,
  Sequence,
  Union,
} from "../Types.ts";

/**
 * Every node kind.
 */
export type Kind = Expr["kind"];

/**
 * The direct subexpressions of `expr`, in order: a sequence's items, an
 * either's or a union's alternatives, an except's excluded expressions, an
 * optional's or a repetition's body, and nothing for a literal, range, or
 * reference. A reference's target is a different rule, not a subexpression.
 *
 * This is what lets a walker stay a loop over an explicit stack, whatever the
 * nesting depth: push the subexpressions, never recurse into them.
 */
export function subexpressions(expr: Expr): readonly Expr[] {
  switch (expr.kind) {
    case "sequence":
      return expr.items;
    case "either":
    case "union":
      return expr.alternatives;
    case "except":
      return expr.excluded;
    case "optional":
    case "repeat":
      return [expr.body];
    case "literal":
    case "range":
    case "reference":
      return [];
  }
}
