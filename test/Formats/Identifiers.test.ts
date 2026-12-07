import { initialize } from "@ghostry/aster";
import * as formats from "@ghostry/aster/formats";
import { disagreements, named } from "../fixtures/formats.ts";
import { nearMisses } from "../fixtures/inputs.ts";
import { Random } from "../fixtures/random.ts";
import { attest, describe, expect, test } from "../index.ts";

const { toPattern, toParser } = initialize();

const HEX = "0123456789abcdef";

/** `length` hexadecimal digits, in a random mix of cases. */
function hex(random: Random, length: number): string {
  let text = "";
  for (let index = 0; index < length; index += 1) {
    const digit = random.pick([...HEX]);
    text += random.next() < 0.3 ? digit.toUpperCase() : digit;
  }
  return text;
}

/**
 * A UUID with every version and variant digit, each in a random case, and every
 * near miss of them, so each grammar meets UUIDs of every other version.
 */
function uuids(random: Random): string[] {
  const inputs = new Set<string>([
    "00000000-0000-0000-0000-000000000000",
    "ffffffff-ffff-ffff-ffff-ffffffffffff",
    "FFFFFFFF-FFFF-FFFF-FFFF-FFFFFFFFFFFF",
    "FfFfFfFf-fFfF-FFFF-ffff-FFFFFFFFffff",
    crypto.randomUUID(),
    "",
  ]);
  for (const version of HEX)
    for (const variant of HEX) {
      const input = `${hex(random, 8)}-${hex(random, 4)}-${version}${hex(random, 3)}-${variant}${hex(random, 3)}-${hex(random, 12)}`;
      inputs.add(random.next() < 0.5 ? input : input.toUpperCase());
    }
  for (const input of [...inputs])
    for (const miss of nearMisses(input)) inputs.add(miss);
  return [...inputs];
}

const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";

/** Each UUID grammar beside a hand-written regex for it. */
const references: readonly (readonly [
  (
    | "uuid"
    | "nilUuid"
    | "maxUuid"
    | "uuidUrn"
    | `uuidV${1 | 2 | 3 | 4 | 5 | 6 | 7 | 8}`
  ),
  RegExp,
])[] = [
  ["uuid", new RegExp(`^${UUID}$`, "iu")],
  ["nilUuid", /^00000000-0000-0000-0000-000000000000$/u],
  ["maxUuid", /^ffffffff-ffff-ffff-ffff-ffffffffffff$/iu],
  ["uuidUrn", new RegExp(`^urn:uuid:${UUID}$`, "iu")],
  ...([1, 2, 3, 4, 5, 6, 7, 8] as const).map(
    (version) =>
      [
        `uuidV${version}`,
        new RegExp(
          `^[0-9a-f]{8}-[0-9a-f]{4}-${version}[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$`,
          "iu",
        ),
      ] as const,
  ),
];

describe("uuids", () => {
  const random = new Random(9562);
  const inputs = uuids(random);
  const urns = [
    ...inputs.slice(0, 50).map((input) => `urn:uuid:${input}`),
    `URN:UUID:${crypto.randomUUID()}`,
    `Urn:Uuid:${crypto.randomUUID()}`,
    `urn:uuid:${crypto.randomUUID()}x`,
    `urn:uuid${crypto.randomUUID()}`,
    `urn:${crypto.randomUUID()}`,
  ];

  test.each(references)("%s", ({ row: [name, reference] }) => {
    const all = [...inputs, ...urns];
    expect(
      disagreements(formats[name], all, (input) => reference.test(input)),
    ).toEqual([]);
  });

  test("crypto.randomUUID() makes version 4 UUIDs", () => {
    const parse = toParser(formats.uuidV4);
    for (let index = 0; index < 100; index += 1)
      expect(parse(crypto.randomUUID()).ok).toBe(true);
  });

  test("a URN's UUID is a node of its own", () => {
    const id = crypto.randomUUID();
    const parsed = toParser(formats.uuidUrn)(`URN:uuid:${id}`);
    attest.variant(parsed, "ok", true);
    expect(named(parsed.node)).toEqual([
      ["uuidUrn", `URN:uuid:${id}`],
      ["uuid", id],
    ]);
  });

  test("their patterns", () => {
    const hexDigits = (count: number) => `[0-9A-Fa-f]{${count}}`;
    expect(toPattern(formats.uuid)).toBe(
      `^${hexDigits(8)}-${hexDigits(4)}-${hexDigits(4)}-${hexDigits(4)}-${hexDigits(12)}$`,
    );
    expect(toPattern(formats.uuidV4)).toBe(
      `^${hexDigits(8)}-${hexDigits(4)}-4${hexDigits(3)}-[89ABab]${hexDigits(3)}-${hexDigits(12)}$`,
    );
    expect(toPattern(formats.nilUuid)).toBe(
      "^00000000-0000-0000-0000-000000000000$",
    );
    expect(toPattern(formats.maxUuid)).toBe(
      "^[Ff]{8}-[Ff]{4}-[Ff]{4}-[Ff]{4}-[Ff]{12}$",
    );
  });
});

describe("objectId", () => {
  test("is 24 hexadecimal digits in either case", () => {
    const random = new Random(24);
    const inputs = new Set(["", "507f1f77bcf86cd799439011", "g".repeat(24)]);
    for (let index = 0; index < 200; index += 1) {
      const input = hex(random, random.int(22, 26));
      inputs.add(input);
      for (const miss of nearMisses(input)) inputs.add(miss);
    }
    const reference = /^[0-9a-f]{24}$/iu;
    expect(
      disagreements(formats.objectId, inputs, (input) => reference.test(input)),
    ).toEqual([]);
  });

  test("its parts are nodes", () => {
    const parsed = toParser(formats.objectId)("507f1f77bcf86cd799439011");
    attest.variant(parsed, "ok", true);
    expect(named(parsed.node)).toEqual([
      ["objectId", "507f1f77bcf86cd799439011"],
      ["timestamp", "507f1f77"],
      ["random", "bcf86cd799"],
      ["counter", "439011"],
    ]);
  });
});

describe("ulid", () => {
  const DIGITS = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
  const reference = /^[0-7][0-9a-hjkmnp-tv-z]{25}$/iu;

  test("is 26 digits of Crockford's base 32, the first at most 7", () => {
    const random = new Random(26);
    const inputs = new Set([
      "",
      "01ARZ3NDEKTSV4RRFFQ69G5FAV",
      "01arz3ndektsv4rrffq69g5fav",
      "7ZZZZZZZZZZZZZZZZZZZZZZZZZ",
      "8ZZZZZZZZZZZZZZZZZZZZZZZZZ",
      "01ARZ3NDEKTSV4RRFFQ69G5FAI",
      "01ARZ3NDEKTSV4RRFFQ69G5FAL",
      "01ARZ3NDEKTSV4RRFFQ69G5FAO",
      "01ARZ3NDEKTSV4RRFFQ69G5FAU",
    ]);
    for (let index = 0; index < 200; index += 1) {
      let input = String(random.int(0, 9));
      for (let at = 1; at < 26; at += 1) {
        const digit = random.pick([...DIGITS, "I", "L", "O", "U"]);
        input += random.next() < 0.3 ? digit.toLowerCase() : digit;
      }
      inputs.add(input);
      for (const miss of nearMisses(input)) inputs.add(miss);
    }
    expect(
      disagreements(formats.ulid, inputs, (input) => reference.test(input)),
    ).toEqual([]);
  });

  test("its parts are nodes", () => {
    const parsed = toParser(formats.ulid)("01ARZ3NDEKTSV4RRFFQ69G5FAV");
    attest.variant(parsed, "ok", true);
    expect(named(parsed.node)).toEqual([
      ["ulid", "01ARZ3NDEKTSV4RRFFQ69G5FAV"],
      ["timestamp", "01ARZ3NDEK"],
      ["randomness", "TSV4RRFFQ69G5FAV"],
    ]);
  });
});

describe("nanoid", () => {
  test("is 21 characters of the default alphabet", () => {
    const reference = /^[A-Za-z0-9_-]{21}$/u;
    const inputs = [
      "V1StGXR8_Z5jdHi6B-myT",
      ...nearMisses("V1StGXR8_Z5jdHi6B-myT"),
      "V1StGXR8_Z5jdHi6B-my+",
      "V1StGXR8_Z5jdHi6B-my=",
      "",
    ];
    expect(
      disagreements(formats.nanoid, inputs, (input) => reference.test(input)),
    ).toEqual([]);
    expect(toPattern(formats.nanoid)).toBe("^[\\-0-9A-Z_a-z]{21}$");
  });
});
