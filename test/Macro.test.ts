import { AsterError, initialize } from "@ghostry/aster";
import { DATE } from "./fixtures/macro/app.ts";
import { date } from "./fixtures/macro/grammar.ts";
import { textRegExp } from "./fixtures/macro/macro.ts";
import { attest, describe, expect, test } from "./index.ts";

/**
 * The build-time recipe the docs teach: a macro returns `toRegExpArguments`,
 * and the bundler inlines it. Bun runs `with { type: "macro" }` imports in
 * `Bun.build` and in its runtime transpiler, so both are checked here.
 */
const FIXTURES = new URL("./fixtures/macro/", import.meta.url).pathname;

const { toPattern, toRegExp } = initialize();

async function bundle(entry: string) {
  return Bun.build({ entrypoints: [FIXTURES + entry], throw: false });
}

describe("build-time macros", () => {
  test("the bundle holds the pattern and its flags, and no aster code", async () => {
    const result = await bundle("app.ts");
    expect(result.logs).toEqual([]);
    expect(result.success).toBe(true);
    const output = attest.definitely(result.outputs[0], "bundle output");
    const code = await output.text();

    /**
     * The date pattern has nothing JSON and the bundler escape differently, so
     * its JSON form is the literal the bundler writes.
     */
    expect(code).toContain(JSON.stringify(toPattern(date)));
    expect(code).toContain('"v"');
    for (const trace of [
      "@ghostry/aster",
      "VulnerablePatternError",
      "toRegExpArguments",
      "toParser",
      "initialize",
      "grammar(",
    ])
      expect(code).not.toContain(trace);
  });

  test("a vulnerable pattern fails the build", async () => {
    const result = await bundle("vulnerable.ts");
    expect(result.success).toBe(false);
    expect(result.logs.length).toBeGreaterThan(0);
  });

  /**
   * Bun reports a synchronous macro's exception without its message, so the
   * docs say to call the macro directly to read it. This is that call.
   */
  test("called directly, a vulnerable macro throws VulnerablePatternError", () => {
    const error = attest.throws(AsterError.VulnerablePatternError, textRegExp);
    expect(error.rule).toBe("text");
  });

  test("at runtime, the module's RegExp is toRegExp's", () => {
    const compiled = toRegExp(date);
    expect([DATE.source, DATE.flags]).toEqual([
      compiled.source,
      compiled.flags,
    ]);
    expect(DATE.test("2026-12")).toBe(true);
    expect(DATE.test("2026-1")).toBe(false);
  });
});
