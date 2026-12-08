import {
  grammar,
  literal,
  sequence,
  type AstOf,
  type RuleNames,
} from "@ghostry/aster";
import { dateTime, ipv6, uri, uuid } from "@ghostry/aster/formats";

/**
 * The type-budget grammar for `.include()`: a log line built from four of the
 * largest `./formats` grammars, so every included rule's type is renamed and
 * its AST inferred through the included grammar's own rules.
 * `TypeBudget.test.ts` checks this file in isolation and caps its instantiation
 * count.
 */
export const included = grammar()
  .include("at", dateTime)
  .include("address", ipv6)
  .include("link", uri)
  .include("id", uuid)
  .compose("line", ({ at, address, link, id }) =>
    sequence([at, literal(" "), address, literal(" "), link, literal(" "), id]),
  );

type Included = typeof included;

/**
 * Forces AST inference for every rule, included ones too, as `Realistic.ts`
 * does.
 */
type Every = {
  [K in RuleNames<Included>]: AstOf<Included["rules"][K]>["children"];
};
export type AllChildren = Every[RuleNames<Included>];

/**
 * Reading into included nodes by their renamed rules.
 */
export function deepRead(line: AstOf<Included>): string {
  const [at, , address, , link, , id] = line.children;
  const [date] = at.children;
  const year: "at.year" = date.children[0].rule;
  const scheme: "link.scheme" = link.children[0].rule;
  return [year, scheme, address.rule, id.text].join();
}
