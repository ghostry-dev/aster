/**
 * Network formats: IP addresses and prefixes, MAC addresses, ports, host names,
 * email addresses, and URIs.
 *
 * Exports that share rules are built from one chain, since builders are
 * immutable: `ipv6` continues the chain that defines `ipv4`, and `uri`
 * continues the one that defines `ipv6`. Each export's definitions are exactly
 * the rules its entry reaches.
 *
 * @module
 */

import { alphanumeric, digit, hexDigit, nonZeroDigit } from "../Ascii/index.ts";
import {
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

/** One hexadecimal digit in either case, `[0-9A-Fa-f]`. */
type HexDigit = Union<readonly [Range, Range, Range]>;

/** One ASCII letter or digit, `[0-9A-Za-z]`. */
type Alphanumeric = Union<readonly [Range, Range, Range]>;

/**
 * RFC 3986 `dec-octet`: a decimal number from 0 to 255, without leading zeros.
 * Longer forms come first, so a search finds `255` rather than `2`.
 */
type DecOctetRule = RuleDefinition<
  "decOctet",
  Union<
    readonly [
      Sequence<readonly [Literal<"25">, Range]>,
      Sequence<readonly [Literal<"2">, Range, Range]>,
      Sequence<readonly [Literal<"1">, Range, Range]>,
      Sequence<readonly [Range, Range]>,
      Range,
    ]
  >
>;

/** RFC 3986 `IPv4address`: four `decOctet`s separated by dots. */
type Ipv4Rule = RuleDefinition<
  "ipv4",
  Sequence<
    readonly [
      RuleRef<"decOctet">,
      Literal<".">,
      RuleRef<"decOctet">,
      Literal<".">,
      RuleRef<"decOctet">,
      Literal<".">,
      RuleRef<"decOctet">,
    ]
  >
>;

/** The rules of {@link ipv4}. */
type Ipv4Rules = DecOctetRule | Ipv4Rule;

/** An IPv4 prefix length, 0 to 32, without leading zeros. */
type Ipv4PrefixRule = RuleDefinition<
  "ipv4Prefix",
  Union<
    readonly [
      Sequence<readonly [Literal<"3">, Range]>,
      Sequence<readonly [Range, Range]>,
      Range,
    ]
  >
>;

/** An IPv4 address, `/`, and a prefix length. */
type Ipv4CidrRule = RuleDefinition<
  "ipv4Cidr",
  Sequence<readonly [RuleRef<"ipv4">, Literal<"/">, RuleRef<"ipv4Prefix">]>
>;

/** The rules of {@link ipv4Cidr}. */
type Ipv4CidrRules = Ipv4Rules | Ipv4PrefixRule | Ipv4CidrRule;

/** RFC 3986 `h16`: one to four hexadecimal digits, in either case. */
type H16Rule = RuleDefinition<"h16", Repeat<HexDigit>>;

/**
 * RFC 3986 `ls32`, the last 32 bits of an IPv6 address: two `h16`s or an
 * embedded IPv4 address.
 */
type Ls32Rule = RuleDefinition<
  "ls32",
  Union<
    readonly [
      Sequence<readonly [RuleRef<"h16">, Literal<":">, RuleRef<"h16">]>,
      RuleRef<"ipv4">,
    ]
  >
>;

/** An `h16` and the colon after it. */
type Piece = Sequence<readonly [RuleRef<"h16">, Literal<":">]>;

/** The pieces before `::`, up to a number fixed by the alternative. */
type Leading = Optional<Sequence<readonly [Repeat<Piece>, RuleRef<"h16">]>>;

/**
 * RFC 3986 `IPv6address`: its nine forms, one for each place `::` can stand, in
 * the RFC's order. The seven that end with `ls32` share it, so the pattern
 * writes the embedded IPv4 address once rather than seven times. Order is kept,
 * so the derivation is the one the RFC's alternation gives.
 */
type Ipv6Rule = RuleDefinition<
  "ipv6",
  Union<
    readonly [
      Sequence<
        readonly [
          Union<
            readonly [
              Repeat<Piece>,
              Sequence<readonly [Literal<"::">, Repeat<Piece>]>,
              Sequence<
                readonly [
                  Optional<RuleRef<"h16">>,
                  Literal<"::">,
                  Repeat<Piece>,
                ]
              >,
              Sequence<readonly [Leading, Literal<"::">, Repeat<Piece>]>,
              Sequence<readonly [Leading, Literal<"::">, Repeat<Piece>]>,
              Sequence<readonly [Leading, Literal<"::">, Piece]>,
              Sequence<readonly [Leading, Literal<"::">]>,
            ]
          >,
          RuleRef<"ls32">,
        ]
      >,
      Sequence<readonly [Leading, Literal<"::">, RuleRef<"h16">]>,
      Sequence<readonly [Leading, Literal<"::">]>,
    ]
  >
>;

/** The rules of {@link ipv6}. */
type Ipv6Rules = Ipv4Rules | H16Rule | Ls32Rule | Ipv6Rule;

/** An IPv6 prefix length, 0 to 128, without leading zeros. */
type Ipv6PrefixRule = RuleDefinition<
  "ipv6Prefix",
  Union<
    readonly [
      Sequence<readonly [Literal<"12">, Range]>,
      Sequence<readonly [Literal<"1">, Range, Range]>,
      Sequence<readonly [Range, Range]>,
      Range,
    ]
  >
>;

/** An IPv6 address, `/`, and a prefix length. */
type Ipv6CidrRule = RuleDefinition<
  "ipv6Cidr",
  Sequence<readonly [RuleRef<"ipv6">, Literal<"/">, RuleRef<"ipv6Prefix">]>
>;

/** The rules of {@link ipv6Cidr}. */
type Ipv6CidrRules = Ipv6Rules | Ipv6PrefixRule | Ipv6CidrRule;

/** One octet of a MAC address: two hexadecimal digits. */
type OctetRule = RuleDefinition<"octet", Repeat<HexDigit>>;

/** Four hexadecimal digits, a third of a MAC address in dotted notation. */
type GroupRule = RuleDefinition<"group", Repeat<HexDigit>>;

/** Six octets, each pair separated by `$Separator`. */
type Octets<$Separator extends string> = Sequence<
  readonly [
    RuleRef<"octet">,
    Literal<$Separator>,
    RuleRef<"octet">,
    Literal<$Separator>,
    RuleRef<"octet">,
    Literal<$Separator>,
    RuleRef<"octet">,
    Literal<$Separator>,
    RuleRef<"octet">,
    Literal<$Separator>,
    RuleRef<"octet">,
  ]
>;

/**
 * An EUI-48 MAC address: six octets separated by colons or by hyphens, or three
 * groups separated by dots.
 */
type MacRule = RuleDefinition<
  "mac",
  Union<
    readonly [
      Octets<":">,
      Octets<"-">,
      Sequence<
        readonly [
          RuleRef<"group">,
          Literal<".">,
          RuleRef<"group">,
          Literal<".">,
          RuleRef<"group">,
        ]
      >,
    ]
  >
>;

/** The rules of {@link mac}. */
type MacRules = OctetRule | GroupRule | MacRule;

/**
 * A port number, 0 to 65535, without leading zeros. Five-digit forms come
 * first, so a search finds the longest number.
 */
type PortRule = RuleDefinition<
  "port",
  Union<
    readonly [
      Sequence<readonly [Literal<"6553">, Range]>,
      Sequence<readonly [Literal<"655">, Range, Range]>,
      Sequence<readonly [Literal<"65">, Range, Repeat<Range>]>,
      Sequence<readonly [Literal<"6">, Range, Repeat<Range>]>,
      Sequence<readonly [Range, Repeat<Range>]>,
      Sequence<readonly [Range, Repeat<Range>]>,
      Literal<"0">,
    ]
  >
>;

/**
 * One RFC 1123 host name label: 1 to 63 letters, digits, and hyphens, starting
 * and ending with a letter or digit.
 */
type LabelRule = RuleDefinition<
  "label",
  Sequence<
    readonly [
      Alphanumeric,
      Optional<
        Sequence<
          readonly [
            Repeat<Union<readonly [Alphanumeric, Literal<"-">]>>,
            Alphanumeric,
          ]
        >
      >,
    ]
  >
>;

/** Labels separated by dots. */
type HostnameRule = RuleDefinition<
  "hostname",
  Sequence<
    readonly [
      RuleRef<"label">,
      Repeat<Sequence<readonly [Literal<".">, RuleRef<"label">]>>,
    ]
  >
>;

/** The rules of {@link hostname}. */
type HostnameRules = LabelRule | HostnameRule;

/**
 * The part of an email address before `@`, as HTML defines it: letters, digits,
 * and ``.!#$%&'*+/=?^_`{|}~-``.
 */
type LocalPartRule = RuleDefinition<
  "localPart",
  Repeat<
    Union<
      readonly [
        Literal<"!">,
        Range,
        Range,
        Range,
        Literal<"=">,
        Literal<"?">,
        Range,
        Range,
      ]
    >
  >
>;

/** A local part, `@`, and a host name. */
type EmailRule = RuleDefinition<
  "email",
  Sequence<readonly [RuleRef<"localPart">, Literal<"@">, RuleRef<"hostname">]>
>;

/** The rules of {@link email}. */
type EmailRules = HostnameRules | LocalPartRule | EmailRule;

/** RFC 3986 `unreserved`: letters, digits, `-`, `.`, `_`, and `~`. */
type Unreserved = Union<
  readonly [
    Alphanumeric,
    Literal<"-">,
    Literal<".">,
    Literal<"_">,
    Literal<"~">,
  ]
>;

/** RFC 3986 `sub-delims`: `!$&'()*+,;=`. */
type SubDelims = Union<
  readonly [
    Literal<"!">,
    Literal<"$">,
    Literal<"&">,
    Literal<"'">,
    Literal<"(">,
    Literal<")">,
    Literal<"*">,
    Literal<"+">,
    Literal<",">,
    Literal<";">,
    Literal<"=">,
  ]
>;

/**
 * One character of a URI component, or a `pctEncoded` escape. The characters
 * are `$Extra` and those of `unreserved` and `sub-delims`.
 */
type Characters<$Extra extends readonly Literal[]> = Union<
  readonly [
    Union<readonly [Unreserved, SubDelims, ...$Extra]>,
    RuleRef<"pctEncoded">,
  ]
>;

/** RFC 3986 `pchar`, one character of a path segment. */
type Pchar = Characters<readonly [Literal<":">, Literal<"@">]>;

/** `/` and a `segment`, which `path-abempty` repeats. */
type Slashed = Sequence<readonly [Literal<"/">, RuleRef<"segment">]>;

/** `?` and a query, or `#` and a fragment. */
type Part<$Mark extends string, $Rule extends string> = Optional<
  Sequence<readonly [Literal<$Mark>, RuleRef<$Rule>]>
>;

/** RFC 3986 `pct-encoded`: `%` and two hexadecimal digits. */
type PctEncodedRule = RuleDefinition<
  "pctEncoded",
  Sequence<readonly [Literal<"%">, HexDigit, HexDigit]>
>;

/** RFC 3986 `scheme`: a letter, then letters, digits, `+`, `-`, and `.`. */
type SchemeRule = RuleDefinition<
  "scheme",
  Sequence<
    readonly [
      Union<readonly [Range, Range]>,
      Repeat<
        Union<readonly [Alphanumeric, Literal<"+">, Literal<"-">, Literal<".">]>
      >,
    ]
  >
>;

/** RFC 3986 `userinfo`, the part of an authority before `@`. */
type UserinfoRule = RuleDefinition<
  "userinfo",
  Repeat<Characters<readonly [Literal<":">]>>
>;

/** RFC 3986 `IPvFuture`: `v`, a version in hexadecimal, `.`, and the address. */
type IpvFutureRule = RuleDefinition<
  "ipvFuture",
  Sequence<
    readonly [
      Union<readonly [Literal<"V">, Literal<"v">]>,
      Repeat<HexDigit>,
      Literal<".">,
      Repeat<Union<readonly [Unreserved, SubDelims, Literal<":">]>>,
    ]
  >
>;

/** RFC 3986 `IP-literal`: an IPv6 or future address in brackets. */
type IpLiteralRule = RuleDefinition<
  "ipLiteral",
  Sequence<
    readonly [
      Literal<"[">,
      Union<readonly [RuleRef<"ipv6">, RuleRef<"ipvFuture">]>,
      Literal<"]">,
    ]
  >
>;

/** RFC 3986 `reg-name`, a registered name such as a DNS name. */
type RegNameRule = RuleDefinition<"regName", Repeat<Characters<readonly []>>>;

/** RFC 3986 `host`. An IPv4 address is preferred over a `regName`. */
type HostRule = RuleDefinition<
  "host",
  Union<readonly [RuleRef<"ipLiteral">, RuleRef<"ipv4">, RuleRef<"regName">]>
>;

/** RFC 3986 `port`: any number of digits, which the scheme interprets. */
type UriPortRule = RuleDefinition<"port", Repeat<Range>>;

/** RFC 3986 `authority`: `userinfo@`, a host, and `:port`. */
type AuthorityRule = RuleDefinition<
  "authority",
  Sequence<
    readonly [
      Optional<Sequence<readonly [RuleRef<"userinfo">, Literal<"@">]>>,
      RuleRef<"host">,
      Optional<Sequence<readonly [Literal<":">, RuleRef<"port">]>>,
    ]
  >
>;

/** RFC 3986 `segment`: any number of `pchar`s. */
type SegmentRule = RuleDefinition<"segment", Repeat<Pchar>>;

/** RFC 3986 `segment-nz`: at least one `pchar`. */
type SegmentNzRule = RuleDefinition<"segmentNz", Repeat<Pchar>>;

/** RFC 3986 `path-abempty`: `/segment`, any number of times. */
type PathAbemptyRule = RuleDefinition<"pathAbempty", Repeat<Slashed>>;

/** RFC 3986 `path-absolute`: `/`, then segments, the first not empty. */
type PathAbsoluteRule = RuleDefinition<
  "pathAbsolute",
  Sequence<
    readonly [
      Literal<"/">,
      Optional<Sequence<readonly [RuleRef<"segmentNz">, Repeat<Slashed>]>>,
    ]
  >
>;

/** RFC 3986 `path-rootless`: segments, the first not empty. */
type PathRootlessRule = RuleDefinition<
  "pathRootless",
  Sequence<readonly [RuleRef<"segmentNz">, Repeat<Slashed>]>
>;

/** RFC 3986 `path-empty`. */
type PathEmptyRule = RuleDefinition<"pathEmpty", Sequence<readonly []>>;

/** RFC 3986 `hier-part`: an authority and a path, or a path alone. */
type HierPartRule = RuleDefinition<
  "hierPart",
  Union<
    readonly [
      Sequence<
        readonly [Literal<"//">, RuleRef<"authority">, RuleRef<"pathAbempty">]
      >,
      RuleRef<"pathAbsolute">,
      RuleRef<"pathRootless">,
      RuleRef<"pathEmpty">,
    ]
  >
>;

/** The characters a query and a fragment allow. */
type QueryCharacters = Characters<
  readonly [Literal<":">, Literal<"@">, Literal<"/">, Literal<"?">]
>;

/** RFC 3986 `query`, after `?`. */
type QueryRule = RuleDefinition<"query", Repeat<QueryCharacters>>;

/** RFC 3986 `fragment`, after `#`. */
type FragmentRule = RuleDefinition<"fragment", Repeat<QueryCharacters>>;

/** RFC 3986 `URI`: a scheme, `:`, a hierarchical part, a query, a fragment. */
type UriRule = RuleDefinition<
  "uri",
  Sequence<
    readonly [
      RuleRef<"scheme">,
      Literal<":">,
      RuleRef<"hierPart">,
      Part<"?", "query">,
      Part<"#", "fragment">,
    ]
  >
>;

/** The rules of {@link uri}. */
type UriRules =
  | Ipv6Rules
  | PctEncodedRule
  | SchemeRule
  | UserinfoRule
  | IpvFutureRule
  | IpLiteralRule
  | RegNameRule
  | HostRule
  | UriPortRule
  | AuthorityRule
  | SegmentRule
  | SegmentNzRule
  | PathAbemptyRule
  | PathAbsoluteRule
  | PathRootlessRule
  | PathEmptyRule
  | HierPartRule
  | QueryRule
  | FragmentRule
  | UriRule;

/**
 * RFC 3986 `segment-nz-nc`: at least one character of a segment other than `:`,
 * so a relative path's first segment cannot be read as a scheme.
 */
type SegmentNzNcRule = RuleDefinition<
  "segmentNzNc",
  Repeat<Characters<readonly [Literal<"@">]>>
>;

/** RFC 3986 `path-noscheme`: segments, the first not empty and without `:`. */
type PathNoschemeRule = RuleDefinition<
  "pathNoscheme",
  Sequence<readonly [RuleRef<"segmentNzNc">, Repeat<Slashed>]>
>;

/** RFC 3986 `relative-part`, a `hierPart` whose path has no scheme. */
type RelativePartRule = RuleDefinition<
  "relativePart",
  Union<
    readonly [
      Sequence<
        readonly [Literal<"//">, RuleRef<"authority">, RuleRef<"pathAbempty">]
      >,
      RuleRef<"pathAbsolute">,
      RuleRef<"pathNoscheme">,
      RuleRef<"pathEmpty">,
    ]
  >
>;

/** RFC 3986 `relative-ref`: a relative part, a query, and a fragment. */
type RelativeRefRule = RuleDefinition<
  "relativeRef",
  Sequence<
    readonly [
      RuleRef<"relativePart">,
      Part<"?", "query">,
      Part<"#", "fragment">,
    ]
  >
>;

/** RFC 3986 `URI-reference`: a URI, or a reference relative to one. */
type UriReferenceRule = RuleDefinition<
  "uriReference",
  Union<readonly [RuleRef<"uri">, RuleRef<"relativeRef">]>
>;

/** The rules of {@link uriReference}. */
type UriReferenceRules =
  | UriRules
  | SegmentNzNcRule
  | PathNoschemeRule
  | RelativePartRule
  | RelativeRefRule
  | UriReferenceRule;

const v4 = grammar()
  .define("decOctet", () =>
    union(
      sequence([literal("25"), range("0", "5")]),
      sequence([literal("2"), range("0", "4"), digit]),
      sequence([literal("1"), digit, digit]),
      sequence([nonZeroDigit, digit]),
      digit,
    ),
  )
  .define("ipv4", ({ decOctet }) =>
    sequence([
      decOctet,
      literal("."),
      decOctet,
      literal("."),
      decOctet,
      literal("."),
      decOctet,
    ]),
  );

const v6 = v4
  .define("h16", () => repeat(hexDigit, { min: 1, max: 4 }))
  .define("ls32", ({ h16, ipv4 }) =>
    union(sequence([h16, literal(":"), h16]), ipv4),
  )
  .define("ipv6", ({ h16, ls32 }) => {
    const piece = sequence([h16, literal(":")]);
    const leading = (max: number) =>
      optional(sequence([repeat(piece, { min: 0, max }), h16]));
    return union(
      sequence([
        union(
          repeat(piece, 6),
          sequence([literal("::"), repeat(piece, 5)]),
          sequence([optional(h16), literal("::"), repeat(piece, 4)]),
          sequence([leading(1), literal("::"), repeat(piece, 3)]),
          sequence([leading(2), literal("::"), repeat(piece, 2)]),
          sequence([leading(3), literal("::"), piece]),
          sequence([leading(4), literal("::")]),
        ),
        ls32,
      ]),
      sequence([leading(5), literal("::"), h16]),
      sequence([leading(6), literal("::")]),
    );
  });

const names = grammar()
  .define("label", () =>
    sequence([
      alphanumeric,
      optional(
        sequence([
          repeat(union(alphanumeric, literal("-")), { min: 0, max: 61 }),
          alphanumeric,
        ]),
      ),
    ]),
  )
  .define("hostname", ({ label }) =>
    sequence([label, zeroOrMore(sequence([literal("."), label]))]),
  );

const unreserved = union(
  alphanumeric,
  literal("-"),
  literal("."),
  literal("_"),
  literal("~"),
);

const subDelims = union(
  literal("!"),
  literal("$"),
  literal("&"),
  literal("'"),
  literal("("),
  literal(")"),
  literal("*"),
  literal("+"),
  literal(","),
  literal(";"),
  literal("="),
);

/**
 * The characters of a URI component and a `pctEncoded` escape. The characters
 * are one alternative, so they collapse into one class. The RFC lists the
 * escape between them, but no character starts both, so moving it last changes
 * no derivation.
 */
function characters<const $Extra extends readonly Literal[]>(
  pctEncoded: RuleRef<"pctEncoded">,
  ...extra: $Extra
): Characters<$Extra> {
  return union(union(unreserved, subDelims, ...extra), pctEncoded);
}

const uris = v6
  .define("pctEncoded", () => sequence([literal("%"), hexDigit, hexDigit]))
  .define("scheme", () =>
    sequence([
      union(range("A", "Z"), range("a", "z")),
      zeroOrMore(union(alphanumeric, literal("+"), literal("-"), literal("."))),
    ]),
  )
  .define("userinfo", ({ pctEncoded }) =>
    zeroOrMore(characters(pctEncoded, literal(":"))),
  )
  .define("ipvFuture", () =>
    sequence([
      union(literal("V"), literal("v")),
      oneOrMore(hexDigit),
      literal("."),
      oneOrMore(union(unreserved, subDelims, literal(":"))),
    ]),
  )
  .define("ipLiteral", ({ ipv6, ipvFuture }) =>
    sequence([literal("["), union(ipv6, ipvFuture), literal("]")]),
  )
  .define("regName", ({ pctEncoded }) => zeroOrMore(characters(pctEncoded)))
  .define("host", ({ ipLiteral, ipv4, regName }) =>
    union(ipLiteral, ipv4, regName),
  )
  .define("port", () => zeroOrMore(digit))
  .define("authority", ({ userinfo, host, port }) =>
    sequence([
      optional(sequence([userinfo, literal("@")])),
      host,
      optional(sequence([literal(":"), port])),
    ]),
  )
  .define("segment", ({ pctEncoded }) =>
    zeroOrMore(characters(pctEncoded, literal(":"), literal("@"))),
  )
  .define("segmentNz", ({ pctEncoded }) =>
    oneOrMore(characters(pctEncoded, literal(":"), literal("@"))),
  )
  .define("pathAbempty", ({ segment }) =>
    zeroOrMore(sequence([literal("/"), segment])),
  )
  .define("pathAbsolute", ({ segment, segmentNz }) =>
    sequence([
      literal("/"),
      optional(
        sequence([segmentNz, zeroOrMore(sequence([literal("/"), segment]))]),
      ),
    ]),
  )
  .define("pathRootless", ({ segment, segmentNz }) =>
    sequence([segmentNz, zeroOrMore(sequence([literal("/"), segment]))]),
  )
  .define("pathEmpty", () => sequence([]))
  .define(
    "hierPart",
    ({ authority, pathAbempty, pathAbsolute, pathRootless, pathEmpty }) =>
      union(
        sequence([literal("//"), authority, pathAbempty]),
        pathAbsolute,
        pathRootless,
        pathEmpty,
      ),
  )
  .define("query", ({ pctEncoded }) =>
    zeroOrMore(
      characters(
        pctEncoded,
        literal(":"),
        literal("@"),
        literal("/"),
        literal("?"),
      ),
    ),
  )
  .define("fragment", ({ pctEncoded }) =>
    zeroOrMore(
      characters(
        pctEncoded,
        literal(":"),
        literal("@"),
        literal("/"),
        literal("?"),
      ),
    ),
  )
  .define("uri", ({ scheme, hierPart, query, fragment }) =>
    sequence([
      scheme,
      literal(":"),
      hierPart,
      optional(sequence([literal("?"), query])),
      optional(sequence([literal("#"), fragment])),
    ]),
  );

/**
 * An IPv4 address in dotted decimal, RFC 3986 `IPv4address`: `192.0.2.1`. Each
 * part is a `decOctet` from 0 to 255 without leading zeros, so `01.2.3.4` does
 * not match.
 */
export const ipv4: Grammar<Ipv4Rules, "ipv4"> = v4.compose().rules.ipv4;

/**
 * An IPv4 address and a prefix length from 0 to 32: `192.0.2.0/24`.
 */
export const ipv4Cidr: Grammar<Ipv4CidrRules, "ipv4Cidr"> = v4
  .define("ipv4Prefix", () =>
    union(
      sequence([literal("3"), range("0", "2")]),
      sequence([range("1", "2"), digit]),
      digit,
    ),
  )
  .compose("ipv4Cidr", ({ ipv4, ipv4Prefix }) =>
    sequence([ipv4, literal("/"), ipv4Prefix]),
  );

/**
 * An IPv6 address in any text form RFC 4291 allows, RFC 3986 `IPv6address`:
 * eight groups of one to four hexadecimal digits in either case, with one run
 * of groups shortened to `::`, and the last 32 bits optionally an IPv4 address:
 * `2001:db8::1`, `::ffff:192.0.2.1`. A zone such as `%eth0` is not part of an
 * address.
 */
export const ipv6: Grammar<Ipv6Rules, "ipv6"> = v6.compose().rules.ipv6;

/**
 * An IPv6 address and a prefix length from 0 to 128: `2001:db8::/32`.
 */
export const ipv6Cidr: Grammar<Ipv6CidrRules, "ipv6Cidr"> = v6
  .define("ipv6Prefix", () =>
    union(
      sequence([literal("12"), range("0", "8")]),
      sequence([literal("1"), range("0", "1"), digit]),
      sequence([nonZeroDigit, digit]),
      digit,
    ),
  )
  .compose("ipv6Cidr", ({ ipv6, ipv6Prefix }) =>
    sequence([ipv6, literal("/"), ipv6Prefix]),
  );

/**
 * An EUI-48 MAC address, in either case, in one of its three common notations:
 * `00:1a:2b:3c:4d:5e`, `00-1A-2B-3C-4D-5E`, or `001a.2b3c.4d5e`. One address
 * uses one separator throughout. Its parts are nodes: six `octet`s of two
 * digits, or three `group`s of four in dotted notation.
 */
export const mac: Grammar<MacRules, "mac"> = grammar()
  .define("octet", () => repeat(hexDigit, 2))
  .define("group", () => repeat(hexDigit, 4))
  .compose("mac", ({ octet, group }) => {
    const octets = <const $Separator extends string>(separator: $Separator) =>
      sequence([
        octet,
        literal(separator),
        octet,
        literal(separator),
        octet,
        literal(separator),
        octet,
        literal(separator),
        octet,
        literal(separator),
        octet,
      ]);
    return union(
      octets(":"),
      octets("-"),
      sequence([group, literal("."), group, literal("."), group]),
    );
  });

/**
 * A port number from 0 to 65535, without leading zeros: `8080`. A URI's port is
 * any digits, as RFC 3986 leaves its range to the scheme; this is the range TCP
 * and UDP use.
 */
export const port: Grammar<PortRule, "port"> = grammar().compose("port", () =>
  union(
    sequence([literal("6553"), range("0", "5")]),
    sequence([literal("655"), range("0", "2"), digit]),
    sequence([literal("65"), range("0", "4"), repeat(digit, 2)]),
    sequence([literal("6"), range("0", "4"), repeat(digit, 3)]),
    sequence([range("1", "5"), repeat(digit, 4)]),
    sequence([nonZeroDigit, repeat(digit, { min: 0, max: 3 })]),
    literal("0"),
  ),
);

/**
 * A host name, RFC 1123: labels separated by dots, each 1 to 63 ASCII letters,
 * digits, and hyphens, starting and ending with a letter or digit:
 * `www.example.com`. A trailing dot is not part of a host name. The limit of
 * 253 characters in all is not checked, since a regex that counts it would be
 * far larger than this one.
 */
export const hostname: Grammar<HostnameRules, "hostname"> =
  names.compose().rules.hostname;

/**
 * An email address as HTML's `<input type="email">` validates it: a `localPart`
 * of ASCII letters, digits, and ``.!#$%&'*+/=?^_`{|}~-``, `@`, and a
 * {@link hostname}. This is the WHATWG definition, which deliberately accepts
 * less than RFC 5322: no quoted local parts, no comments, and no IP address
 * after `@`.
 */
export const email: Grammar<EmailRules, "email"> = names
  .define("localPart", () =>
    oneOrMore(
      union(
        literal("!"),
        range("#", "'"),
        range("*", "+"),
        range("-", "9"),
        literal("="),
        literal("?"),
        range("A", "Z"),
        range("^", "~"),
      ),
    ),
  )
  .compose("email", ({ localPart, hostname }) =>
    sequence([localPart, literal("@"), hostname]),
  );

/**
 * An absolute URI, RFC 3986 `URI`: a scheme, `:`, an optional authority after
 * `//`, a path, a query after `?`, and a fragment after `#`:
 * `https://user@example.com:8080/a/b?q=1#top`. Letters and hexadecimal digits
 * match in either case where the RFC allows it. Characters outside ASCII must
 * be percent-encoded, since this is a URI and not an IRI.
 */
export const uri: Grammar<UriRules, "uri"> = uris.compose().rules.uri;

/**
 * A URI or a relative reference, RFC 3986 `URI-reference`: everything
 * {@link uri} accepts, and also `//example.com/a`, `/a/b`, `a/b`, `?q`, `#top`,
 * and the empty string.
 */
export const uriReference: Grammar<UriReferenceRules, "uriReference"> = uris
  .define("segmentNzNc", ({ pctEncoded }) =>
    oneOrMore(characters(pctEncoded, literal("@"))),
  )
  .define("pathNoscheme", ({ segment, segmentNzNc }) =>
    sequence([segmentNzNc, zeroOrMore(sequence([literal("/"), segment]))]),
  )
  .define(
    "relativePart",
    ({ authority, pathAbempty, pathAbsolute, pathNoscheme, pathEmpty }) =>
      union(
        sequence([literal("//"), authority, pathAbempty]),
        pathAbsolute,
        pathNoscheme,
        pathEmpty,
      ),
  )
  .define("relativeRef", ({ relativePart, query, fragment }) =>
    sequence([
      relativePart,
      optional(sequence([literal("?"), query])),
      optional(sequence([literal("#"), fragment])),
    ]),
  )
  .compose("uriReference", ({ uri, relativeRef }) => union(uri, relativeRef));
