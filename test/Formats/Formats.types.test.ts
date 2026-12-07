import type { AstOf, Node } from "@ghostry/aster";
import * as formats from "@ghostry/aster/formats";
import type { Equals, Expect, Extends } from "@ghostry/harness";

type F = typeof formats;

/** The node each export's entry rule produces. */
type AstFor<$Name extends keyof F> = AstOf<F[$Name]>;

type DecOctet = Node<
  "decOctet",
  | readonly ["25", string]
  | readonly ["2", string, string]
  | readonly ["1", string, string]
  | readonly [string, string]
  | string
>;

type Ipv4 = Node<
  "ipv4",
  readonly [DecOctet, ".", DecOctet, ".", DecOctet, ".", DecOctet]
>;

type H16 = Node<"h16", readonly string[]>;

type Ls32 = Node<"ls32", readonly [H16, ":", H16] | Ipv4>;

type Label = Node<
  "label",
  readonly [string, readonly [readonly string[], string] | undefined]
>;

type Hostname = Node<
  "hostname",
  readonly [Label, readonly (readonly [".", Label])[]]
>;

type Octet = Node<"octet", readonly string[]>;

type Group = Node<"group", readonly string[]>;

type PctEncoded = Node<"pctEncoded", readonly ["%", string, string]>;

/** A UUID's digits, groups of hexadecimal digits around dashes. */
type Digits = readonly [
  readonly string[],
  "-",
  readonly string[],
  "-",
  readonly string[],
  "-",
  readonly string[],
  "-",
  readonly string[],
];

type Versioned<$Version extends string> = Node<
  `uuidV${$Version}`,
  readonly [
    readonly string[],
    "-",
    readonly string[],
    "-",
    $Version,
    readonly string[],
    "-",
    string,
    readonly string[],
    "-",
    readonly string[],
  ]
>;

type Unpadded = "0" | readonly [string, readonly string[]];

type Minute = Node<"minute", readonly [string, string]>;

type Hour = Node<"hour", readonly [string, string] | readonly ["2", string]>;

/** Every network export, read at its entry and at the rules beneath. */
export type NetworkAssertions = [
  Expect<Equals<AstFor<"ipv4">, Ipv4>>,
  Expect<
    Equals<
      AstFor<"ipv4Cidr">,
      Node<
        "ipv4Cidr",
        readonly [
          Ipv4,
          "/",
          Node<
            "ipv4Prefix",
            readonly ["3", string] | readonly [string, string] | string
          >,
        ]
      >
    >
  >,
  Expect<Equals<AstOf<F["ipv6"]["rules"]["h16"]>, H16>>,
  Expect<Equals<AstOf<F["ipv6"]["rules"]["ls32"]>, Ls32>>,
  Expect<Equals<AstFor<"ipv6">["rule"], "ipv6">>,
  Expect<
    Equals<
      AstFor<"ipv6">["children"],
      | readonly [
          (
            | readonly (readonly [H16, ":"])[]
            | readonly ["::", readonly (readonly [H16, ":"])[]]
            | readonly [H16 | undefined, "::", readonly (readonly [H16, ":"])[]]
            | readonly [
                readonly [readonly (readonly [H16, ":"])[], H16] | undefined,
                "::",
                readonly (readonly [H16, ":"])[],
              ]
            | readonly [
                readonly [readonly (readonly [H16, ":"])[], H16] | undefined,
                "::",
                readonly [H16, ":"],
              ]
            | readonly [
                readonly [readonly (readonly [H16, ":"])[], H16] | undefined,
                "::",
              ]
          ),
          Ls32,
        ]
      | readonly [
          readonly [readonly (readonly [H16, ":"])[], H16] | undefined,
          "::",
          H16,
        ]
      | readonly [
          readonly [readonly (readonly [H16, ":"])[], H16] | undefined,
          "::",
        ]
    >
  >,
  Expect<Equals<AstFor<"ipv6Cidr">["children"][0]["rule"], "ipv6">>,
  Expect<
    Equals<
      AstFor<"mac">,
      Node<
        "mac",
        | readonly [
            Octet,
            ":",
            Octet,
            ":",
            Octet,
            ":",
            Octet,
            ":",
            Octet,
            ":",
            Octet,
          ]
        | readonly [
            Octet,
            "-",
            Octet,
            "-",
            Octet,
            "-",
            Octet,
            "-",
            Octet,
            "-",
            Octet,
          ]
        | readonly [Group, ".", Group, ".", Group]
      >
    >
  >,
  Expect<
    Equals<
      AstFor<"port">,
      Node<
        "port",
        | readonly ["6553", string]
        | readonly ["655", string, string]
        | readonly ["65", string, readonly string[]]
        | readonly ["6", string, readonly string[]]
        | readonly [string, readonly string[]]
        | "0"
      >
    >
  >,
  Expect<Equals<AstFor<"hostname">, Hostname>>,
  Expect<
    Equals<
      AstFor<"email">,
      Node<
        "email",
        readonly [Node<"localPart", readonly string[]>, "@", Hostname]
      >
    >
  >,
  Expect<
    Equals<
      AstOf<F["uri"]["rules"]["scheme"]>,
      Node<"scheme", readonly [string, readonly string[]]>
    >
  >,
  Expect<
    Equals<
      AstOf<F["uri"]["rules"]["segment"]>,
      Node<"segment", readonly (string | PctEncoded)[]>
    >
  >,
  Expect<
    Equals<
      AstOf<F["uri"]["rules"]["host"]>["children"]["rule"],
      "ipLiteral" | "ipv4" | "regName"
    >
  >,
  Expect<
    Equals<AstOf<F["uri"]["rules"]["port"]>["children"], readonly string[]>
  >,
  Expect<
    Equals<
      AstOf<F["uri"]["rules"]["pathEmpty"]>,
      Node<"pathEmpty", readonly []>
    >
  >,
  Expect<Equals<AstFor<"uri">["children"][0]["rule"], "scheme">>,
  Expect<Equals<AstFor<"uri">["children"][2]["rule"], "hierPart">>,
  Expect<
    Equals<
      AstFor<"uri">["children"][3],
      | readonly ["?", Node<"query", readonly (string | PctEncoded)[]>]
      | undefined
    >
  >,
  Expect<
    Equals<AstFor<"uriReference">["children"]["rule"], "uri" | "relativeRef">
  >,
];

export type IdentifierAssertions = [
  Expect<Equals<AstFor<"uuid">, Node<"uuid", Digits>>>,
  Expect<Equals<AstFor<"uuidV1">, Versioned<"1">>>,
  Expect<Equals<AstFor<"uuidV4">, Versioned<"4">>>,
  Expect<Equals<AstFor<"uuidV7">, Versioned<"7">>>,
  Expect<Equals<AstFor<"uuidV8">, Versioned<"8">>>,
  Expect<
    Equals<
      AstFor<"nilUuid">,
      Node<"nilUuid", "00000000-0000-0000-0000-000000000000">
    >
  >,
  Expect<
    Equals<
      AstFor<"maxUuid">,
      Node<
        "maxUuid",
        readonly [
          readonly ("F" | "f")[],
          "-",
          readonly ("F" | "f")[],
          "-",
          readonly ("F" | "f")[],
          "-",
          readonly ("F" | "f")[],
          "-",
          readonly ("F" | "f")[],
        ]
      >
    >
  >,
  Expect<
    Equals<
      AstFor<"uuidUrn">,
      Node<
        "uuidUrn",
        readonly [
          readonly [
            "U" | "u",
            "R" | "r",
            "N" | "n",
            ":",
            "U" | "u",
            "U" | "u",
            "I" | "i",
            "D" | "d",
            ":",
          ],
          Node<"uuid", Digits>,
        ]
      >
    >
  >,
  Expect<
    Equals<
      AstFor<"objectId">,
      Node<
        "objectId",
        readonly [
          Node<"timestamp", readonly string[]>,
          Node<"random", readonly string[]>,
          Node<"counter", readonly string[]>,
        ]
      >
    >
  >,
  Expect<
    Equals<
      AstFor<"ulid">,
      Node<
        "ulid",
        readonly [
          Node<"timestamp", readonly [string, readonly string[]]>,
          Node<"randomness", readonly string[]>,
        ]
      >
    >
  >,
  Expect<Equals<AstFor<"nanoid">, Node<"nanoid", readonly string[]>>>,
];

export type TimeAssertions = [
  Expect<
    Equals<
      AstFor<"date">,
      Node<
        "date",
        readonly [
          Node<"year", readonly string[]>,
          "-",
          Node<"month", readonly ["0", string] | readonly ["1", string]>,
          "-",
          Node<
            "day",
            | readonly ["0", string]
            | readonly [string, string]
            | readonly ["3", string]
          >,
        ]
      >
    >
  >,
  Expect<
    Equals<
      AstFor<"time">,
      Node<
        "time",
        readonly [
          Node<
            "partialTime",
            readonly [
              Hour,
              ":",
              Minute,
              ":",
              Node<"second", readonly [string, string] | "60">,
              Node<"fraction", readonly [".", readonly string[]]> | undefined,
            ]
          >,
          Node<
            "offset",
            | "Z"
            | "z"
            | Node<"numericOffset", readonly ["+" | "-", Hour, ":", Minute]>
          >,
        ]
      >
    >
  >,
  Expect<
    Equals<
      AstFor<"dateTime">["children"],
      readonly [AstFor<"date">, "T" | "t", AstFor<"time">]
    >
  >,
  Expect<
    Equals<
      AstOf<F["duration"]["rules"]["durYear"]>,
      Node<
        "durYear",
        readonly [
          readonly string[],
          "Y",
          (
            | Node<
                "durMonth",
                readonly [
                  readonly string[],
                  "M",
                  Node<"durDay", readonly [readonly string[], "D"]> | undefined,
                ]
              >
            | undefined
          ),
        ]
      >
    >
  >,
  Expect<
    Equals<
      AstFor<"duration">["children"][1]["rule"],
      "durDate" | "durTime" | "durWeek"
    >
  >,
];

type NumericIdentifier = Node<"numericIdentifier", Unpadded>;

type AlphanumericIdentifier = Node<
  "alphanumericIdentifier",
  readonly [readonly string[], string, readonly string[]]
>;

type JsonPointer = Node<
  "jsonPointer",
  readonly (readonly [
    "/",
    Node<
      "referenceToken",
      readonly (string | Node<"escaped", readonly ["~", "0" | "1"]>)[]
    >,
  ])[]
>;

export type OtherAssertions = [
  Expect<
    Equals<
      AstOf<F["semver"]["rules"]["versionCore"]>,
      Node<
        "versionCore",
        readonly [
          Node<"major", Unpadded>,
          ".",
          Node<"minor", Unpadded>,
          ".",
          Node<"patch", Unpadded>,
        ]
      >
    >
  >,
  Expect<
    Equals<
      AstOf<F["semver"]["rules"]["prerelease"]>,
      Node<
        "prerelease",
        readonly [
          Node<
            "prereleaseIdentifier",
            AlphanumericIdentifier | NumericIdentifier
          >,
          readonly (readonly [
            ".",
            Node<
              "prereleaseIdentifier",
              AlphanumericIdentifier | NumericIdentifier
            >,
          ])[],
        ]
      >
    >
  >,
  Expect<
    Equals<
      AstFor<"semver">["children"],
      readonly [
        AstOf<F["semver"]["rules"]["versionCore"]>,
        readonly ["-", AstOf<F["semver"]["rules"]["prerelease"]>] | undefined,
        readonly ["+", AstOf<F["semver"]["rules"]["build"]>] | undefined,
      ]
    >
  >,
  /**
   * The four lengths are four alternatives of one `union`, each contributing
   * `readonly string[]`, which the checker keeps as four members rather than
   * one, so this compares both ways instead of for identity.
   */
  Expect<
    Extends<
      AstFor<"hexColor">,
      Node<"hexColor", readonly ["#", readonly string[]]>
    >
  >,
  Expect<
    Extends<
      Node<"hexColor", readonly ["#", readonly string[]]>,
      AstFor<"hexColor">
    >
  >,
  Expect<
    Equals<
      AstFor<"base64">,
      Node<
        "base64",
        readonly [
          readonly (readonly string[])[],
          (
            | readonly [readonly string[], "=="]
            | readonly [readonly string[], "="]
            | undefined
          ),
        ]
      >
    >
  >,
  Expect<
    Equals<
      AstFor<"base64url">,
      Node<
        "base64url",
        readonly [
          readonly (readonly string[])[],
          (
            | readonly [readonly string[], "==" | undefined]
            | readonly [readonly string[], "=" | undefined]
            | undefined
          ),
        ]
      >
    >
  >,
  Expect<Equals<AstFor<"jsonPointer">, JsonPointer>>,
  Expect<
    Equals<
      AstFor<"relativeJsonPointer">,
      Node<
        "relativeJsonPointer",
        | readonly [
            Node<"nonNegativeInteger", Unpadded>,
            (
              | Node<
                  "indexManipulation",
                  readonly ["+" | "-", Node<"nonNegativeInteger", Unpadded>]
                >
              | undefined
            ),
            JsonPointer,
          ]
        | readonly [Node<"nonNegativeInteger", Unpadded>, "#"]
      >
    >
  >,
  Expect<
    Equals<
      AstFor<"e164">,
      Node<"e164", readonly ["+", string, readonly string[]]>
    >
  >,
];
