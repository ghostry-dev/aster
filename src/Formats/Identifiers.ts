/**
 * Identifier formats: UUIDs, MongoDB ObjectIds, ULIDs, and Nano IDs.
 *
 * @module
 */

import { caseless, hexDigit, type Caseless } from "../Ascii/index.ts";
import { literal, range, repeat, sequence, union } from "../Combinators.ts";
import { grammar } from "../Grammar.ts";
import type {
  Grammar,
  Literal,
  Range,
  Repeat,
  RuleDefinition,
  RuleRef,
  Sequence,
  Union,
} from "../Types.ts";

/** Hexadecimal digits in either case, `[0-9A-Fa-f]`, a fixed number of them. */
type Hex = Repeat<Union<readonly [Range, Range, Range]>>;

/** A dash. */
type Dash = Literal<"-">;

/** The 8-4-4-4-12 hexadecimal digits of any UUID. */
type UuidRule = RuleDefinition<
  "uuid",
  Sequence<readonly [Hex, Dash, Hex, Dash, Hex, Dash, Hex, Dash, Hex]>
>;

/**
 * The digits of a UUID of version `$Version` and the RFC 9562 variant: the
 * third group starts with the version, and the fourth with `8`, `9`, `a`, or
 * `b`.
 */
type UuidVersion<$Version extends string> = Sequence<
  readonly [
    Hex,
    Dash,
    Hex,
    Dash,
    Literal<$Version>,
    Hex,
    Dash,
    Union<readonly [Range, Range, Range]>,
    Hex,
    Dash,
    Hex,
  ]
>;

/** A UUID of version `$Version`, as its own rule. */
type UuidVersionRule<$Version extends string> = RuleDefinition<
  `uuidV${$Version}`,
  UuidVersion<$Version>
>;

/** The nil UUID, every bit zero. */
type NilUuidRule = RuleDefinition<
  "nilUuid",
  Literal<"00000000-0000-0000-0000-000000000000">
>;

/** `F` in either case, a fixed number of times. */
type Fs = Repeat<Union<readonly [Literal<"F">, Literal<"f">]>>;

/** The max UUID, every bit one. */
type MaxUuidRule = RuleDefinition<
  "maxUuid",
  Sequence<readonly [Fs, Dash, Fs, Dash, Fs, Dash, Fs, Dash, Fs]>
>;

/** `urn:uuid:` in either case, and a UUID. */
type UuidUrnRule = RuleDefinition<
  "uuidUrn",
  Sequence<readonly [Caseless<"urn:uuid:">, RuleRef<"uuid">]>
>;

/** The rules of {@link uuidUrn}. */
type UuidUrnRules = UuidRule | UuidUrnRule;

/** An ObjectId's seconds since the Unix epoch: 8 hexadecimal digits. */
type TimestampRule = RuleDefinition<"timestamp", Hex>;

/** An ObjectId's random value, unique to a machine and process: 10 digits. */
type RandomRule = RuleDefinition<"random", Hex>;

/** An ObjectId's counter: 6 hexadecimal digits. */
type CounterRule = RuleDefinition<"counter", Hex>;

/** A timestamp, a random value, and a counter. */
type ObjectIdRule = RuleDefinition<
  "objectId",
  Sequence<
    readonly [RuleRef<"timestamp">, RuleRef<"random">, RuleRef<"counter">]
  >
>;

/** The rules of {@link objectId}. */
type ObjectIdRules = TimestampRule | RandomRule | CounterRule | ObjectIdRule;

/**
 * One digit of Crockford's base 32 in either case: `0-9` and the letters other
 * than `I`, `L`, `O`, and `U`.
 */
type Base32 = Union<
  readonly [
    Range,
    Range,
    Range,
    Range,
    Range,
    Range,
    Range,
    Range,
    Range,
    Range,
    Range,
  ]
>;

/**
 * A ULID's milliseconds since the Unix epoch: 10 digits, the first `0` to `7`,
 * since 48 bits end there.
 */
type UlidTimestampRule = RuleDefinition<
  "timestamp",
  Sequence<readonly [Range, Repeat<Base32>]>
>;

/** A ULID's 80 random bits: 16 digits. */
type RandomnessRule = RuleDefinition<"randomness", Repeat<Base32>>;

/** A timestamp and randomness. */
type UlidRule = RuleDefinition<
  "ulid",
  Sequence<readonly [RuleRef<"timestamp">, RuleRef<"randomness">]>
>;

/** The rules of {@link ulid}. */
type UlidRules = UlidTimestampRule | RandomnessRule | UlidRule;

/** 21 characters of Nano ID's default alphabet, `A-Za-z0-9_-`. */
type NanoidRule = RuleDefinition<
  "nanoid",
  Repeat<Union<readonly [Literal<"-">, Range, Range, Literal<"_">, Range]>>
>;

const dash = literal("-");

/**
 * The digits of a UUID of one version. Each export passes its own digit, so the
 * grammars differ only in the version, and the variant is the same for all.
 */
function versioned<const $Version extends string>(
  version: $Version,
): UuidVersion<$Version> {
  return sequence([
    repeat(hexDigit, 8),
    dash,
    repeat(hexDigit, 4),
    dash,
    literal(version),
    repeat(hexDigit, 3),
    dash,
    union(range("8", "9"), range("A", "B"), range("a", "b")),
    repeat(hexDigit, 3),
    dash,
    repeat(hexDigit, 12),
  ]);
}

const uuids = grammar().define("uuid", () =>
  sequence([
    repeat(hexDigit, 8),
    dash,
    repeat(hexDigit, 4),
    dash,
    repeat(hexDigit, 4),
    dash,
    repeat(hexDigit, 4),
    dash,
    repeat(hexDigit, 12),
  ]),
);

/**
 * Any UUID, RFC 9562: 32 hexadecimal digits in either case, in groups of 8, 4,
 * 4, 4, and 12 separated by dashes: `f81d4fae-7dec-11d0-a765-00a0c91e6bf6`.
 * Every version and variant matches, and so do the nil and max UUIDs. This is
 * JSON Schema's `uuid` format.
 */
export const uuid: Grammar<UuidRule, "uuid"> = uuids.compose().rules.uuid;

/** A version 1 UUID: time-based, with a node ID. */
export const uuidV1: Grammar<
  UuidVersionRule<"1">,
  "uuidV1"
> = grammar().compose("uuidV1", () => versioned("1"));

/** A version 2 UUID: DCE Security. */
export const uuidV2: Grammar<
  UuidVersionRule<"2">,
  "uuidV2"
> = grammar().compose("uuidV2", () => versioned("2"));

/** A version 3 UUID: name-based, with MD5. */
export const uuidV3: Grammar<
  UuidVersionRule<"3">,
  "uuidV3"
> = grammar().compose("uuidV3", () => versioned("3"));

/** A version 4 UUID: random, as `crypto.randomUUID()` makes. */
export const uuidV4: Grammar<
  UuidVersionRule<"4">,
  "uuidV4"
> = grammar().compose("uuidV4", () => versioned("4"));

/** A version 5 UUID: name-based, with SHA-1. */
export const uuidV5: Grammar<
  UuidVersionRule<"5">,
  "uuidV5"
> = grammar().compose("uuidV5", () => versioned("5"));

/** A version 6 UUID: time-based like version 1, reordered to sort by time. */
export const uuidV6: Grammar<
  UuidVersionRule<"6">,
  "uuidV6"
> = grammar().compose("uuidV6", () => versioned("6"));

/** A version 7 UUID: Unix time in milliseconds, then random bits. */
export const uuidV7: Grammar<
  UuidVersionRule<"7">,
  "uuidV7"
> = grammar().compose("uuidV7", () => versioned("7"));

/** A version 8 UUID: laid out as its application chooses. */
export const uuidV8: Grammar<
  UuidVersionRule<"8">,
  "uuidV8"
> = grammar().compose("uuidV8", () => versioned("8"));

/** The nil UUID, `00000000-0000-0000-0000-000000000000`. */
export const nilUuid: Grammar<NilUuidRule, "nilUuid"> = grammar().compose(
  "nilUuid",
  () => literal("00000000-0000-0000-0000-000000000000"),
);

/** The max UUID, `ffffffff-ffff-ffff-ffff-ffffffffffff`, in either case. */
export const maxUuid: Grammar<MaxUuidRule, "maxUuid"> = grammar().compose(
  "maxUuid",
  () => {
    const fs = (count: number) =>
      repeat(union(literal("F"), literal("f")), count);
    return sequence([
      fs(8),
      dash,
      fs(4),
      dash,
      fs(4),
      dash,
      fs(4),
      dash,
      fs(12),
    ]);
  },
);

/**
 * A UUID as a URN, RFC 9562: `urn:uuid:` in either case, and a {@link uuid}:
 * `urn:uuid:f81d4fae-7dec-11d0-a765-00a0c91e6bf6`. The UUID is a node of its
 * own, so a parse reads it without the prefix.
 */
export const uuidUrn: Grammar<UuidUrnRules, "uuidUrn"> = uuids.compose(
  "uuidUrn",
  ({ uuid }) => sequence([caseless("urn:uuid:"), uuid]),
);

/**
 * A MongoDB ObjectId: 24 hexadecimal digits in either case, as
 * `ObjectId.isValid` accepts them, `507f1f77bcf86cd799439011`. Its three parts
 * are nodes: a `timestamp` of 8 digits, a `random` value of 10, and a `counter`
 * of 6.
 */
export const objectId: Grammar<ObjectIdRules, "objectId"> = grammar()
  .define("timestamp", () => repeat(hexDigit, 8))
  .define("random", () => repeat(hexDigit, 10))
  .define("counter", () => repeat(hexDigit, 6))
  .compose("objectId", ({ timestamp, random, counter }) =>
    sequence([timestamp, random, counter]),
  );

/**
 * A ULID: 26 digits of Crockford's base 32 in either case,
 * `01ARZ3NDEKTSV4RRFFQ69G5FAV`. Its parts are nodes: a `timestamp` of 10 digits
 * and `randomness` of 16. The first digit is at most `7`, since a ULID is 128
 * bits. The letters `I`, `L`, `O`, and `U` are not digits.
 */
export const ulid: Grammar<UlidRules, "ulid"> = (() => {
  const digit = union(
    range("0", "9"),
    range("A", "H"),
    range("J", "K"),
    range("M", "N"),
    range("P", "T"),
    range("V", "Z"),
    range("a", "h"),
    range("j", "k"),
    range("m", "n"),
    range("p", "t"),
    range("v", "z"),
  );
  return grammar()
    .define("timestamp", () => sequence([range("0", "7"), repeat(digit, 9)]))
    .define("randomness", () => repeat(digit, 16))
    .compose("ulid", ({ timestamp, randomness }) =>
      sequence([timestamp, randomness]),
    );
})();

/**
 * A Nano ID of the default size and alphabet: 21 characters from `A-Za-z0-9_-`,
 * `V1StGXR8_Z5jdHi6B-myT`.
 */
export const nanoid: Grammar<NanoidRule, "nanoid"> = grammar().compose(
  "nanoid",
  () =>
    repeat(
      union(
        literal("-"),
        range("0", "9"),
        range("A", "Z"),
        literal("_"),
        range("a", "z"),
      ),
      21,
    ),
);
