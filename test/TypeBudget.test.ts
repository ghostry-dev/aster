import { join } from "node:path";
import { attest, expect, test } from "./index.ts";

const ROOT = join(import.meta.dir, "..");

/**
 * Each stress file, checked on its own, and its budget: about twice what it
 * measured when the budget was set, so ordinary growth passes and a regression
 * in how `.define()` and `.include()` accumulate, or in how AST types are
 * inferred, fails. Raise a budget deliberately, with the new measurement, never
 * to make a red run go green.
 *
 * - `tsconfig.stress.json`, `test/stress/Realistic.ts`: 23,356 on TypeScript 5.9
 *   when its budget was set.
 * - `tsconfig.stress-included.json`, `test/stress/Included.ts`: 20,865 on
 *   TypeScript 5.9 when its budget was set.
 */
const BUDGETS: readonly (readonly [config: string, budget: number])[] = [
  ["tsconfig.stress.json", 50_000],
  ["tsconfig.stress-included.json", 40_000],
];

/**
 * Checked under TypeScript 5, not 7: most consumers are on 5.x, and its
 * 5,000,000-instantiation limit is the one a grammar can actually hit.
 */
test.each(BUDGETS)(
  "%s stays inside its instantiation budget",
  ({ row: [config, budget] }) => {
    const result = Bun.spawnSync(
      [
        "bun",
        "--bun",
        join(ROOT, "node_modules/typescript-5/lib/tsc.js"),
        "-p",
        join(ROOT, config),
        "--extendedDiagnostics",
      ],
      { cwd: ROOT },
    );
    const output = result.stdout.toString() + result.stderr.toString();

    expect(
      output.split("\n").filter((line) => line.includes("error TS")),
    ).toEqual([]);

    const match = attest.definitely(
      output.match(/^Instantiations:\s+(\d+)/m),
      "Instantiations line",
    );
    const instantiations = Number(match[1]);
    expect(instantiations).toBeGreaterThan(0);
    expect(instantiations).toBeLessThan(budget);
  },
);
