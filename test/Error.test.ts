import { readFileSync } from "node:fs";
import { AsterError } from "@ghostry/aster";
import { DIST, walk } from "./fixtures/dist.ts";
import { expect, test } from "./index.ts";

/**
 * No grammar or input reaches an internal error, which is the point of it, so
 * the class is constructed directly.
 */
test("InternalError is an AsterError that names itself a bug", () => {
  const error = new AsterError.InternalError("the trace ended early");

  expect(error).toBeInstanceOf(AsterError);
  expect(error.name).toBe("@ghostry/aster:InternalError");
  expect(error.detail).toBe("the trace ended early");
  expect(error.message).toContain("bug: the trace ended early.");
});

/**
 * A throw of a built-in error class, with or without `new`.
 */
const BUILT_IN =
  /\b(?:new|throw)\s+(?:Type|Range|Syntax|Reference)?Error\s*\(/g;

/**
 * `instanceof AsterError` catches everything the library raises, broken
 * invariants included. Asserted against built output, because that is what
 * ships.
 */
test("the build throws no built-in error class", () => {
  const files = walk(DIST);
  expect(files.length).toBeGreaterThan(0);

  const offenders = files
    .map(
      (file) =>
        [
          file.slice(DIST.length),
          [...readFileSync(file, "utf8").matchAll(BUILT_IN)].map(
            ([match]) => match,
          ),
        ] as const,
    )
    .filter(([, found]) => found.length > 0);

  expect(Object.fromEntries(offenders)).toEqual({});
});
