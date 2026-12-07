import { initialize } from "@ghostry/aster";
import * as formats from "@ghostry/aster/formats";
import { disagreements, named, table } from "../fixtures/formats.ts";
import { nearMisses, strings } from "../fixtures/inputs.ts";
import { attest, describe, expect, test } from "../index.ts";

const { toPattern, toParser } = initialize();

/** The regex semver.org suggests for checking a version. */
const SEMVER =
  /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-((?:0|[1-9]\d*|\d*[a-zA-Z-][0-9a-zA-Z-]*)(?:\.(?:0|[1-9]\d*|\d*[a-zA-Z-][0-9a-zA-Z-]*))*))?(?:\+([0-9a-zA-Z-]+(?:\.[0-9a-zA-Z-]+)*))?$/u;

describe("semver", () => {
  /** The examples semver.org links beside its regex. */
  const rows: readonly (readonly [string, boolean])[] = [
    ...[
      "0.0.4",
      "1.2.3",
      "10.20.30",
      "1.1.2-prerelease+meta",
      "1.1.2+meta",
      "1.1.2+meta-valid",
      "1.0.0-alpha",
      "1.0.0-beta",
      "1.0.0-alpha.beta",
      "1.0.0-alpha.beta.1",
      "1.0.0-alpha.1",
      "1.0.0-alpha0.valid",
      "1.0.0-alpha.0valid",
      "1.0.0-alpha-a.b-c-somethinglong+build.1-aef.1-its-okay",
      "1.0.0-rc.1+build.1",
      "2.0.0-rc.1+build.123",
      "10.2.3-DEV-SNAPSHOT",
      "1.2.3-SNAPSHOT-123",
      "2.0.0+build.1848",
      "2.0.1-alpha.1227",
      "1.0.0-alpha+beta",
      "1.2.3----RC-SNAPSHOT.12.9.1--.12+788",
      "1.2.3----R-S.12.9.1--.12+meta",
      "1.0.0+0.build.1-rc.10000aaa-kk-0.1",
      "99999999999999999999999.999999999999999999.99999999999999999",
      "1.0.0-0A.is.legal",
    ].map((input) => [input, true] as const),
    ...[
      "",
      "1",
      "1.2",
      "1.2.3-0123",
      "1.2.3-0123.0123",
      "1.1.2+.123",
      "+invalid",
      "-invalid",
      "alpha",
      "1.0.0-alpha_beta",
      "1.0.0-alpha..",
      "1.0.0-alpha..1",
      "01.1.1",
      "1.01.1",
      "1.1.01",
      "1.2.3.DEV",
      "1.2-SNAPSHOT",
      "-1.0.3-gamma+b7718",
      "9.8.7+meta+meta",
      "9.8.7-whatever+meta+meta",
      "v1.2.3",
    ].map((input) => [input, false] as const),
  ];

  test("agrees with semver.org's regex", () => {
    expect(rows.filter(([input, ok]) => SEMVER.test(input) !== ok)).toEqual([]);
    const { inputs, expected } = table(rows, (input) => SEMVER.test(input));
    expect(disagreements(formats.semver, inputs, expected)).toEqual([]);
  });

  test("agrees with semver.org's regex on every short string", () => {
    const inputs = strings([..."01.-a+"], 6);
    const expected = (input: string) => SEMVER.test(input);
    expect(disagreements(formats.semver, inputs, expected)).toEqual([]);
  });

  test("its parts are nodes", () => {
    const parsed = toParser(formats.semver)("1.0.0-alpha.1+build.05");
    attest.variant(parsed, "ok", true);
    expect(named(parsed.node)).toEqual([
      ["semver", "1.0.0-alpha.1+build.05"],
      ["versionCore", "1.0.0"],
      ["major", "1"],
      ["minor", "0"],
      ["patch", "0"],
      ["prerelease", "alpha.1"],
      ["prereleaseIdentifier", "alpha"],
      ["alphanumericIdentifier", "alpha"],
      ["prereleaseIdentifier", "1"],
      ["numericIdentifier", "1"],
      ["build", "build.05"],
      ["buildIdentifier", "build"],
      ["buildIdentifier", "05"],
    ]);
  });
});

describe("hexColor", () => {
  test("is # and 3, 4, 6, or 8 hexadecimal digits", () => {
    const reference =
      /^#(?:[0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})$/iu;
    const inputs = new Set(["", "#", "0af", "#0afg", "##0af"]);
    for (let length = 1; length <= 10; length += 1) {
      const input = `#${"0aF9b8C7d6e5".slice(0, length)}`;
      inputs.add(input);
      for (const miss of nearMisses(input)) inputs.add(miss);
    }
    expect(
      disagreements(formats.hexColor, inputs, (input) => reference.test(input)),
    ).toEqual([]);
    expect(toPattern(formats.hexColor)).toBe(
      "^#(?:[0-9A-Fa-f]{8}|[0-9A-Fa-f]{6}|[0-9A-Fa-f]{4}|[0-9A-Fa-f]{3})$",
    );
  });
});

/**
 * Whether `input` is padded base64, by the standard's forgiving decoder,
 * `atob`, which also takes unpadded text and whitespace, so those are ruled out
 * first.
 */
function isBase64(input: string): boolean {
  if (input.length % 4 !== 0 || /[\t\n\f\r ]/u.test(input)) return false;
  try {
    atob(input);
    return true;
  } catch {
    return false;
  }
}

/** Whether `input` is base64url, padded or not, by way of {@link isBase64}. */
function isBase64url(input: string): boolean {
  if (/[+/]/u.test(input)) return false;
  const standard = input.replace(/-/gu, "+").replace(/_/gu, "/");
  if (standard.length % 4 !== 0 && standard.includes("=")) return false;
  return isBase64(standard + "=".repeat((4 - (standard.length % 4)) % 4));
}

describe("base64", () => {
  const samples = ["", "f", "fo", "foo", "foob", "fooba", "foobar", "ÿþ"]
    .map((text) => btoa(text))
    .concat(["+/+/", "AB+/CD=="]);

  test("agrees with atob on encodings and their near misses", () => {
    const inputs = new Set(samples);
    for (const sample of samples)
      for (const miss of nearMisses(sample)) inputs.add(miss);
    for (const input of [
      "Zg=",
      "Zg===",
      "Z===",
      "Zm9v\n",
      "Zm 9v",
      "Zm9v====",
      "Zg-_",
    ])
      inputs.add(input);
    expect(disagreements(formats.base64, inputs, isBase64)).toEqual([]);
  });

  test("base64url takes padding or leaves it out", () => {
    const urls = samples.map((sample) =>
      sample.replace(/\+/gu, "-").replace(/\//gu, "_"),
    );
    const inputs = new Set([
      ...urls,
      ...urls.map((url) => url.replace(/=+$/u, "")),
    ]);
    for (const input of [...inputs])
      for (const miss of nearMisses(input)) inputs.add(miss);
    for (const input of ["Zg=", "Z", "Zg+/", "Zm9v="]) inputs.add(input);
    expect(disagreements(formats.base64url, inputs, isBase64url)).toEqual([]);
  });
});

/** Whether `input` is an RFC 6901 JSON Pointer, checked token by token. */
function isJsonPointer(input: string): boolean {
  if (input === "") return true;
  if (!input.startsWith("/")) return false;
  return input
    .slice(1)
    .split("/")
    .every((token) => !/~(?![01])/u.test(token));
}

/**
 * Whether `input` is a relative JSON Pointer: a number, then `#`, or an index
 * manipulation and a {@link isJsonPointer} JSON Pointer.
 */
function isRelativeJsonPointer(input: string): boolean {
  const levels = /^(?:0|[1-9][0-9]*)/u.exec(input);
  if (levels === null) return false;
  let rest = input.slice(levels[0].length);
  if (rest === "#") return true;
  const index = /^[+-](?:0|[1-9][0-9]*)/u.exec(rest);
  if (index !== null) rest = rest.slice(index[0].length);
  return isJsonPointer(rest);
}

describe("jsonPointer", () => {
  test("agrees with a token-by-token check on every short string", () => {
    const inputs = strings(["/", "~", "0", "1", "a", "é", "\u{1F600}"], 5);
    expect(disagreements(formats.jsonPointer, inputs, isJsonPointer)).toEqual(
      [],
    );
  });

  test("an escape is a node of its own", () => {
    const parsed = toParser(formats.jsonPointer)("/a~1b/~0");
    attest.variant(parsed, "ok", true);
    expect(named(parsed.node)).toEqual([
      ["jsonPointer", "/a~1b/~0"],
      ["referenceToken", "a~1b"],
      ["escaped", "~1"],
      ["referenceToken", "~0"],
      ["escaped", "~0"],
    ]);
  });
});

describe("relativeJsonPointer", () => {
  /** JSON Schema's test suite for the format, then index manipulations. */
  const rows: readonly (readonly [string, boolean])[] = [
    ["1", true],
    ["0/foo/bar", true],
    ["2/0/baz/1/zip", true],
    ["0#", true],
    ["120/foo/bar", true],
    ["1+1/foo", true],
    ["0-2", true],
    ["/foo/bar", false],
    ["-1/foo/bar", false],
    ["+1/foo/bar", false],
    ["0##", false],
    ["01/a", false],
    ["01#", false],
    ["1+1#", false],
    ["1+01/a", false],
    ["", false],
  ];

  test("agrees with JSON Schema's examples and a part-by-part check", () => {
    expect(
      rows.filter(([input, ok]) => isRelativeJsonPointer(input) !== ok),
    ).toEqual([]);
    const { inputs, expected } = table(rows, isRelativeJsonPointer);
    expect(
      disagreements(formats.relativeJsonPointer, inputs, expected),
    ).toEqual([]);
  });

  test("agrees with a part-by-part check on every short string", () => {
    const inputs = strings([..."01/#+~"], 5);
    expect(
      disagreements(formats.relativeJsonPointer, inputs, isRelativeJsonPointer),
    ).toEqual([]);
  });
});

describe("e164", () => {
  test("is + and 2 to 15 digits, the first not 0", () => {
    const expected = (input: string) => {
      const digits = input.slice(1);
      return (
        input.startsWith("+")
        && /^[0-9]+$/u.test(digits)
        && digits.length >= 2
        && digits.length <= 15
        && !digits.startsWith("0")
      );
    };
    const inputs = ["", "+", "14155552671", "+0123", "++1"];
    for (let length = 1; length <= 17; length += 1) {
      const input = `+${"4155552671987654321".slice(0, length)}`;
      inputs.push(input, ...nearMisses(input));
    }
    expect(disagreements(formats.e164, inputs, expected)).toEqual([]);
  });
});
