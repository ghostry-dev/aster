/**
 * Other formats: semantic versions, CSS hex colors, base64, JSON Pointers, and
 * E.164 phone numbers.
 *
 * @module
 */

import {
  alphanumeric,
  digit,
  hexDigit,
  letter,
  nonZeroDigit,
} from "../Ascii/index.ts";
import {
  except,
  literal,
  oneOrMore,
  optional,
  range,
  repeat,
  sequence,
  union,
  zeroOrMore,
} from "../Combinators.ts";
import { grammar } from "../Grammar.ts";
import type {
  Except,
  Grammar,
  Literal,
  Optional,
  Range,
  Repeat,
  RuleDefinition,
  RuleRef,
  Sequence,
  Union,
} from "../Types.ts";

/** One ASCII letter or digit, `[0-9A-Za-z]`. */
type Alphanumeric = Union<readonly [Range, Range, Range]>;

/** One hexadecimal digit in either case, `[0-9A-Fa-f]`. */
type HexDigit = Union<readonly [Range, Range, Range]>;

/** `0`, or a digit other than `0` and any digits after it. */
type Unpadded = Union<
  readonly [Literal<"0">, Sequence<readonly [Range, Repeat<Range>]>]
>;

/** `$Item`, then `.` and `$Item` any number of times. */
type Dotted<$Item extends string> = Sequence<
  readonly [
    RuleRef<$Item>,
    Repeat<Sequence<readonly [Literal<".">, RuleRef<$Item>]>>,
  ]
>;

/** semver's `<numeric identifier>`: a number without leading zeros. */
type NumericIdentifierRule = RuleDefinition<"numericIdentifier", Unpadded>;

/**
 * semver's `<alphanumeric identifier>`: letters, digits, and `-`, with at least
 * one that is not a digit. The first non-digit is its own item, so an
 * identifier splits only one way.
 */
type AlphanumericIdentifierRule = RuleDefinition<
  "alphanumericIdentifier",
  Sequence<
    readonly [
      Repeat<Range>,
      Union<readonly [Union<readonly [Range, Range]>, Literal<"-">]>,
      Repeat<Union<readonly [Alphanumeric, Literal<"-">]>>,
    ]
  >
>;

/** semver's `<major>`, `<minor>`, and `<patch>`. */
type PartRule<$Name extends string> = RuleDefinition<$Name, Unpadded>;

/** semver's `<version core>`: `major.minor.patch`. */
type VersionCoreRule = RuleDefinition<
  "versionCore",
  Sequence<
    readonly [
      RuleRef<"major">,
      Literal<".">,
      RuleRef<"minor">,
      Literal<".">,
      RuleRef<"patch">,
    ]
  >
>;

/** semver's `<pre-release identifier>`. */
type PrereleaseIdentifierRule = RuleDefinition<
  "prereleaseIdentifier",
  Union<
    readonly [RuleRef<"alphanumericIdentifier">, RuleRef<"numericIdentifier">]
  >
>;

/** semver's `<pre-release>`: identifiers separated by dots. */
type PrereleaseRule = RuleDefinition<
  "prerelease",
  Dotted<"prereleaseIdentifier">
>;

/**
 * semver's `<build identifier>`: letters, digits, and `-`. Unlike a pre-release
 * identifier, a number here may have leading zeros.
 */
type BuildIdentifierRule = RuleDefinition<
  "buildIdentifier",
  Repeat<Union<readonly [Alphanumeric, Literal<"-">]>>
>;

/** semver's `<build>`: identifiers separated by dots. */
type BuildRule = RuleDefinition<"build", Dotted<"buildIdentifier">>;

/** semver's `<valid semver>`: a core, `-prerelease`, and `+build`. */
type SemverRule = RuleDefinition<
  "semver",
  Sequence<
    readonly [
      RuleRef<"versionCore">,
      Optional<Sequence<readonly [Literal<"-">, RuleRef<"prerelease">]>>,
      Optional<Sequence<readonly [Literal<"+">, RuleRef<"build">]>>,
    ]
  >
>;

/** The rules of {@link semver}. */
type SemverRules =
  | NumericIdentifierRule
  | AlphanumericIdentifierRule
  | PartRule<"major">
  | PartRule<"minor">
  | PartRule<"patch">
  | VersionCoreRule
  | PrereleaseIdentifierRule
  | PrereleaseRule
  | BuildIdentifierRule
  | BuildRule
  | SemverRule;

/** `#` and 8, 6, 4, or 3 hexadecimal digits. */
type HexColorRule = RuleDefinition<
  "hexColor",
  Sequence<
    readonly [
      Literal<"#">,
      Union<
        readonly [
          Repeat<HexDigit>,
          Repeat<HexDigit>,
          Repeat<HexDigit>,
          Repeat<HexDigit>,
        ]
      >,
    ]
  >
>;

/** One digit of RFC 4648's standard alphabet: `A-Z`, `a-z`, `0-9`, `+`, `/`. */
type Standard = Union<
  readonly [Literal<"+">, Literal<"/">, Range, Range, Range]
>;

/** One digit of RFC 4648's URL-safe alphabet: `A-Z`, `a-z`, `0-9`, `-`, `_`. */
type UrlSafe = Union<
  readonly [Literal<"-">, Range, Range, Literal<"_">, Range]
>;

/** RFC 4648 §4: groups of four digits, the last padded with `=`. */
type Base64Rule = RuleDefinition<
  "base64",
  Sequence<
    readonly [
      Repeat<Repeat<Standard>>,
      Optional<
        Union<
          readonly [
            Sequence<readonly [Repeat<Standard>, Literal<"==">]>,
            Sequence<readonly [Repeat<Standard>, Literal<"=">]>,
          ]
        >
      >,
    ]
  >
>;

/** RFC 4648 §5: groups of four digits, the last padded or not. */
type Base64urlRule = RuleDefinition<
  "base64url",
  Sequence<
    readonly [
      Repeat<Repeat<UrlSafe>>,
      Optional<
        Union<
          readonly [
            Sequence<readonly [Repeat<UrlSafe>, Optional<Literal<"==">>]>,
            Sequence<readonly [Repeat<UrlSafe>, Optional<Literal<"=">>]>,
          ]
        >
      >,
    ]
  >
>;

/** RFC 6901 `escaped`: `~0` for `~`, and `~1` for `/`. */
type EscapedRule = RuleDefinition<
  "escaped",
  Sequence<
    readonly [Literal<"~">, Union<readonly [Literal<"0">, Literal<"1">]>]
  >
>;

/** RFC 6901 `reference-token`: any characters but `/`, with `~` escaped. */
type ReferenceTokenRule = RuleDefinition<
  "referenceToken",
  Repeat<Union<readonly [Except, RuleRef<"escaped">]>>
>;

/** RFC 6901 `json-pointer`: `/` and a reference token, any number of times. */
type JsonPointerRule = RuleDefinition<
  "jsonPointer",
  Repeat<Sequence<readonly [Literal<"/">, RuleRef<"referenceToken">]>>
>;

/** The rules of {@link jsonPointer}. */
type JsonPointerRules = EscapedRule | ReferenceTokenRule | JsonPointerRule;

/** A number without leading zeros. */
type NonNegativeIntegerRule = RuleDefinition<"nonNegativeInteger", Unpadded>;

/** `+` or `-` and a number, which moves along an array. */
type IndexManipulationRule = RuleDefinition<
  "indexManipulation",
  Sequence<
    readonly [
      Union<readonly [Literal<"+">, Literal<"-">]>,
      RuleRef<"nonNegativeInteger">,
    ]
  >
>;

/**
 * A number of levels up, then a JSON Pointer from there, or `#` for the name or
 * index reached.
 */
type RelativeJsonPointerRule = RuleDefinition<
  "relativeJsonPointer",
  Union<
    readonly [
      Sequence<
        readonly [
          RuleRef<"nonNegativeInteger">,
          Optional<RuleRef<"indexManipulation">>,
          RuleRef<"jsonPointer">,
        ]
      >,
      Sequence<readonly [RuleRef<"nonNegativeInteger">, Literal<"#">]>,
    ]
  >
>;

/** The rules of {@link relativeJsonPointer}. */
type RelativeJsonPointerRules =
  | JsonPointerRules
  | NonNegativeIntegerRule
  | IndexManipulationRule
  | RelativeJsonPointerRule;

/** `+`, a digit other than `0`, and 1 to 14 more digits. */
type E164Rule = RuleDefinition<
  "e164",
  Sequence<readonly [Literal<"+">, Range, Repeat<Range>]>
>;

const unpadded = () =>
  union(literal("0"), sequence([nonZeroDigit, zeroOrMore(digit)]));

const identifierCharacter = union(alphanumeric, literal("-"));

/**
 * A semantic version, semver.org 2.0.0: `1.0.0-alpha.1+build.5`. Its parts are
 * nodes: `versionCore` with `major`, `minor`, and `patch`, then a `prerelease`
 * and a `build`, each a list of identifiers. Numbers have no leading zeros,
 * except in build identifiers, and a leading `v` is not part of a version.
 */
export const semver: Grammar<SemverRules, "semver"> = grammar()
  .define("numericIdentifier", unpadded)
  .define("alphanumericIdentifier", () =>
    sequence([
      zeroOrMore(digit),
      union(letter, literal("-")),
      zeroOrMore(identifierCharacter),
    ]),
  )
  .define("major", unpadded)
  .define("minor", unpadded)
  .define("patch", unpadded)
  .define("versionCore", ({ major, minor, patch }) =>
    sequence([major, literal("."), minor, literal("."), patch]),
  )
  .define(
    "prereleaseIdentifier",
    ({ alphanumericIdentifier, numericIdentifier }) =>
      union(alphanumericIdentifier, numericIdentifier),
  )
  .define("prerelease", ({ prereleaseIdentifier }) =>
    sequence([
      prereleaseIdentifier,
      zeroOrMore(sequence([literal("."), prereleaseIdentifier])),
    ]),
  )
  .define("buildIdentifier", () => oneOrMore(identifierCharacter))
  .define("build", ({ buildIdentifier }) =>
    sequence([
      buildIdentifier,
      zeroOrMore(sequence([literal("."), buildIdentifier])),
    ]),
  )
  .compose("semver", ({ versionCore, prerelease, build }) =>
    sequence([
      versionCore,
      optional(sequence([literal("-"), prerelease])),
      optional(sequence([literal("+"), build])),
    ]),
  );

/**
 * A CSS hex color: `#` and 3, 4, 6, or 8 hexadecimal digits in either case,
 * `#0af`, `#00AAFF80`. Longer forms come first, so a search finds all of
 * `#00aaff`, not `#00a`.
 */
export const hexColor: Grammar<HexColorRule, "hexColor"> = grammar().compose(
  "hexColor",
  () =>
    sequence([
      literal("#"),
      union(
        repeat(hexDigit, 8),
        repeat(hexDigit, 6),
        repeat(hexDigit, 4),
        repeat(hexDigit, 3),
      ),
    ]),
);

const standard = union(
  literal("+"),
  literal("/"),
  range("0", "9"),
  range("A", "Z"),
  range("a", "z"),
);

const urlSafe = union(
  literal("-"),
  range("0", "9"),
  range("A", "Z"),
  literal("_"),
  range("a", "z"),
);

/**
 * Base64, RFC 4648 §4: groups of four digits from `A-Za-z0-9+/`, the last
 * padded with `=` to four, `SGVsbG8=`. The empty string matches, as the
 * encoding of nothing. Bits that padding leaves unused are not checked, as most
 * decoders do not.
 */
export const base64: Grammar<Base64Rule, "base64"> = grammar().compose(
  "base64",
  () =>
    sequence([
      zeroOrMore(repeat(standard, 4)),
      optional(
        union(
          sequence([repeat(standard, 2), literal("==")]),
          sequence([repeat(standard, 3), literal("=")]),
        ),
      ),
    ]),
);

/**
 * Base64url, RFC 4648 §5: base64 with `-` and `_` in place of `+` and `/`,
 * `SGVsbG8`. Padding is optional, since most uses of this alphabet, such as
 * JSON Web Tokens, leave it out.
 */
export const base64url: Grammar<Base64urlRule, "base64url"> = grammar().compose(
  "base64url",
  () =>
    sequence([
      zeroOrMore(repeat(urlSafe, 4)),
      optional(
        union(
          sequence([repeat(urlSafe, 2), optional(literal("=="))]),
          sequence([repeat(urlSafe, 3), optional(literal("="))]),
        ),
      ),
    ]),
);

const pointers = grammar()
  .define("escaped", () =>
    sequence([literal("~"), union(literal("0"), literal("1"))]),
  )
  .define("referenceToken", ({ escaped }) =>
    zeroOrMore(union(except(literal("/"), literal("~")), escaped)),
  )
  .define("jsonPointer", ({ referenceToken }) =>
    zeroOrMore(sequence([literal("/"), referenceToken])),
  );

/**
 * A JSON Pointer, RFC 6901: `/` and a reference token, any number of times,
 * `/a~1b/0`. A token is any characters but `/`, with `~` written `~0` and `/`
 * written `~1`; `escaped` is a node of its own. The empty string matches, as
 * the pointer to the whole document. This is JSON Schema's `json-pointer`
 * format.
 */
export const jsonPointer: Grammar<JsonPointerRules, "jsonPointer"> =
  pointers.compose().rules.jsonPointer;

/**
 * A relative JSON Pointer, as JSON Schema's `relative-json-pointer` format
 * defines it: a number of levels up, an optional index manipulation such as
 * `+1`, and a {@link jsonPointer}, `1/foo`, or a number and `#`, `0#`.
 */
export const relativeJsonPointer: Grammar<
  RelativeJsonPointerRules,
  "relativeJsonPointer"
> = pointers
  .define("nonNegativeInteger", unpadded)
  .define("indexManipulation", ({ nonNegativeInteger }) =>
    sequence([union(literal("+"), literal("-")), nonNegativeInteger]),
  )
  .compose(
    "relativeJsonPointer",
    ({ nonNegativeInteger, indexManipulation, jsonPointer }) =>
      union(
        sequence([
          nonNegativeInteger,
          optional(indexManipulation),
          jsonPointer,
        ]),
        sequence([nonNegativeInteger, literal("#")]),
      ),
  );

/**
 * A phone number in E.164 form: `+`, then 2 to 15 digits, the first not `0`,
 * `+14155552671`. Only the form is checked, not whether the country code is
 * assigned.
 */
export const e164: Grammar<E164Rule, "e164"> = grammar().compose("e164", () =>
  sequence([literal("+"), nonZeroDigit, repeat(digit, { min: 1, max: 14 })]),
);
