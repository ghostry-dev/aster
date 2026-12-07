import { initialize } from "@ghostry/aster";
import * as formats from "@ghostry/aster/formats";
import { isIPv4, isIPv6 } from "node:net";
import { disagreements, named, table } from "../fixtures/formats.ts";
import { nearMisses, strings } from "../fixtures/inputs.ts";
import { Random } from "../fixtures/random.ts";
import { attest, describe, expect, test } from "../index.ts";

const { toPattern, toParser } = initialize();

/** A decimal number from 0 to `max`, written as `String` writes it. */
function decimal(input: string, max: number): boolean {
  return /^(?:0|[1-9][0-9]*)$/u.test(input) && Number(input) <= max;
}

/** One to four hexadecimal digits, in a random mix of cases. */
function group(random: Random): string {
  let text = "";
  for (let length = random.int(1, 4); length > 0; length -= 1) {
    const digit = random.pick([..."0123456789abcdef"]);
    text += random.next() < 0.3 ? digit.toUpperCase() : digit;
  }
  return text;
}

/** An IPv4 address, now and then with an octet out of range or zero-padded. */
function dotted(random: Random): string {
  return Array.from({ length: 4 }, () => {
    const roll = random.next();
    if (roll < 0.05) return String(random.int(256, 999));
    if (roll < 0.1) return `0${random.int(0, 99)}`;
    return String(random.int(0, 255));
  }).join(".");
}

/**
 * An IPv6 address in a random text form: eight groups, or six and an IPv4
 * address, with a random run of them shortened to `::`. Now and then it has one
 * group too many or too few.
 */
function address(random: Random): string {
  const embedded = random.next() < 0.3;
  const count = (embedded ? 6 : 8) + random.pick([0, 0, 0, 0, 0, -1, 1]);
  const groups = Array.from({ length: count }, () => group(random));
  const tail = embedded ? [dotted(random)] : [];
  if (random.next() < 0.3) return [...groups, ...tail].join(":");
  const start = random.int(0, count);
  const length = random.int(start === count ? 0 : 1, count - start);
  const left = groups.slice(0, start).join(":");
  const right = [...groups.slice(start + length), ...tail].join(":");
  return `${left}::${right}`;
}

describe("ipv4", () => {
  test("agrees with node:net on random addresses and their near misses", () => {
    const random = new Random(4);
    const inputs = new Set<string>(["", "0.0.0.0", "255.255.255.255"]);
    for (let index = 0; index < 1_000; index += 1) {
      const input = dotted(random);
      inputs.add(input);
      for (const miss of nearMisses(input)) inputs.add(miss);
    }
    expect(disagreements(formats.ipv4, inputs, isIPv4)).toEqual([]);
  });

  test("names the octet that failed", () => {
    const failed = toParser(formats.ipv4)("192.0.x.1");
    attest.variant(failed, "ok", false);
    expect(failed.message).toBe('Expected decOctet at 1:7, found "x".');
  });

  test("its pattern", () => {
    const octet = "(?:25[0-5]|2[0-4][0-9]|1[0-9][0-9]|[1-9][0-9]|[0-9])";
    expect(toPattern(formats.ipv4)).toBe(
      `^${octet}\\.${octet}\\.${octet}\\.${octet}$`,
    );
  });
});

describe("ipv6", () => {
  test("agrees with node:net on random addresses and their near misses", () => {
    const random = new Random(6);
    const inputs = new Set<string>(["", "::", "::1", "1::", "1:2:3:4:5:6:7::"]);
    for (let index = 0; index < 600; index += 1) {
      const input = address(random);
      inputs.add(input);
      for (const miss of nearMisses(input)) inputs.add(miss);
    }
    expect(disagreements(formats.ipv6, inputs, isIPv6)).toEqual([]);
  });

  test("agrees with node:net on every short string of its characters", () => {
    const inputs = strings([..."0a:."], 6);
    expect(disagreements(formats.ipv6, inputs, isIPv6)).toEqual([]);
  });

  test("a zone is not part of an address", () => {
    const parse = toParser(formats.ipv6);
    expect(isIPv6("fe80::1%eth0")).toBe(true);
    expect(parse("fe80::1%eth0").ok).toBe(false);
  });

  test("the embedded IPv4 address is a node of its own", () => {
    const parsed = toParser(formats.ipv6)("::ffff:192.0.2.1");
    attest.variant(parsed, "ok", true);
    expect(named(parsed.node)).toEqual([
      ["ipv6", "::ffff:192.0.2.1"],
      ["h16", "ffff"],
      ["ls32", "192.0.2.1"],
      ["ipv4", "192.0.2.1"],
      ["decOctet", "192"],
      ["decOctet", "0"],
      ["decOctet", "2"],
      ["decOctet", "1"],
    ]);
  });
});

describe("prefixes", () => {
  const lengths = [
    ...Array.from({ length: 201 }, (_, length) => String(length)),
    "",
    "00",
    "01",
    "032",
    "0128",
    "-1",
    "+1",
  ];

  test("ipv4Cidr takes a prefix length from 0 to 32", () => {
    const inputs = lengths.map((length) => `192.0.2.0/${length}`);
    const expected = (input: string) => decimal(input.slice(10), 32);
    expect(disagreements(formats.ipv4Cidr, inputs, expected)).toEqual([]);
    expect(toParser(formats.ipv4Cidr)("192.0.2.0").ok).toBe(false);
  });

  test("ipv6Cidr takes a prefix length from 0 to 128", () => {
    const inputs = lengths.map((length) => `2001:db8::/${length}`);
    const expected = (input: string) => decimal(input.slice(11), 128);
    expect(disagreements(formats.ipv6Cidr, inputs, expected)).toEqual([]);
    expect(toParser(formats.ipv6Cidr)("2001:db8::").ok).toBe(false);
  });
});

describe("mac", () => {
  const oracle = (input: string) =>
    /^(?:(?:[0-9a-f]{2}:){5}[0-9a-f]{2}|(?:[0-9a-f]{2}-){5}[0-9a-f]{2}|(?:[0-9a-f]{4}\.){2}[0-9a-f]{4})$/iu.test(
      input,
    );

  test("accepts three notations, one separator at a time", () => {
    const { inputs, expected } = table(
      [
        ["00:1a:2b:3c:4d:5e", true],
        ["00-1A-2B-3C-4D-5E", true],
        ["001a.2b3c.4d5e", true],
        ["FF:ff:Ff:fF:00:99", true],
        ["00:1a:2b-3c:4d:5e", false],
        ["00:1a:2b:3c:4d", false],
        ["00:1a:2b:3c:4d:5e:6f", false],
        ["001a2b3c4d5e", false],
        ["0:1a:2b:3c:4d:5e", false],
        ["001a:2b3c:4d5e", false],
        ["", false],
      ],
      oracle,
    );
    expect(disagreements(formats.mac, inputs, expected)).toEqual([]);
  });

  test("its parts are nodes", () => {
    const parse = toParser(formats.mac);
    const colons = parse("00:1a:2b:3c:4d:5e");
    attest.variant(colons, "ok", true);
    expect(named(colons.node)).toEqual([
      ["mac", "00:1a:2b:3c:4d:5e"],
      ...["00", "1a", "2b", "3c", "4d", "5e"].map(
        (text) => ["octet", text] as const,
      ),
    ]);
    const dots = parse("001a.2b3c.4d5e");
    attest.variant(dots, "ok", true);
    expect(named(dots.node)).toEqual([
      ["mac", "001a.2b3c.4d5e"],
      ["group", "001a"],
      ["group", "2b3c"],
      ["group", "4d5e"],
    ]);
  });

  test("names the part that failed where it starts", () => {
    const parse = toParser(formats.mac);
    const messages = [
      "g0:1a:2b:3c:4d:5e",
      "00:g1:2b:3c:4d:5e",
      "00:1g:2b:3c:4d:5e",
      "001a.2b3c.x",
    ].map((input) => {
      const failed = parse(input);
      attest.variant(failed, "ok", false);
      return failed.message;
    });
    expect(messages).toEqual([
      'Expected octet or group at 1:1, found "g".',
      'Expected octet at 1:4, found "g".',
      'Expected [0-9A-Fa-f] at 1:5, found "g".',
      'Expected group at 1:11, found "x".',
    ]);
  });
});

describe("port", () => {
  test("accepts 0 to 65535 without leading zeros", () => {
    const inputs = [
      ...Array.from({ length: 70_001 }, (_, number) => String(number)),
      "",
      "00",
      "08080",
      "065535",
      "-1",
      "+80",
      "1e3",
      "80 ",
    ];
    const expected = (input: string) => decimal(input, 65_535);
    expect(disagreements(formats.port, inputs, expected)).toEqual([]);
  });

  test("its pattern", () => {
    expect(toPattern(formats.port)).toBe(
      "^(?:6553[0-5]|655[0-2][0-9]|65[0-4][0-9]{2}|6[0-4][0-9]{3}|[1-5][0-9]{4}|[1-9][0-9]{0,3}|0)$",
    );
  });
});

/**
 * Whether `input` is a host name, checked label by label in code rather than by
 * a regex, so it shares nothing with the grammar.
 */
function isHostname(input: string): boolean {
  return input
    .split(".")
    .every(
      (label) =>
        label.length >= 1
        && label.length <= 63
        && /^[0-9A-Za-z-]+$/u.test(label)
        && !label.startsWith("-")
        && !label.endsWith("-"),
    );
}

describe("hostname", () => {
  test("accepts labels of 1 to 63 characters without a hyphen at either edge", () => {
    const { inputs, expected } = table(
      [
        ["example.com", true],
        ["www.EXAMPLE.com", true],
        ["localhost", true],
        ["a", true],
        ["1.2.3.4", true],
        ["xn--bcher-kva.example", true],
        ["a-b.c-d", true],
        [`${"a".repeat(63)}.com`, true],
        [`${"a".repeat(64)}.com`, false],
        [`a${"-".repeat(61)}a`, true],
        ["-a.com", false],
        ["a-.com", false],
        ["a..com", false],
        [".a.com", false],
        ["a.com.", false],
        ["a_b.com", false],
        ["bücher.example", false],
        ["", false],
      ],
      isHostname,
    );
    expect(disagreements(formats.hostname, inputs, expected)).toEqual([]);
  });

  test("agrees with a label-by-label check on every short string", () => {
    const inputs = strings([..."aZ0-."], 5);
    expect(disagreements(formats.hostname, inputs, isHostname)).toEqual([]);
  });
});

/**
 * The regex the HTML standard gives for a valid email address, which the
 * grammar must match exactly.
 */
const WHATWG_EMAIL =
  /^[a-zA-Z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?(?:\.[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)*$/u;

describe("email", () => {
  const rows: readonly (readonly [string, boolean])[] = [
    ["user@example.com", true],
    ["first.last+tag@sub.example.org", true],
    ["!#$%&'*+/=?^_`{|}~-@a", true],
    ["a@b", true],
    ["user@localhost", true],
    [".dot.@example.com", true],
    ["user@-example.com", false],
    ["user@example-.com", false],
    ["user@@example.com", false],
    ["user@[192.0.2.1]", false],
    ['"quoted"@example.com', false],
    ["user name@example.com", false],
    ["user@example.com.", false],
    ["üser@example.com", false],
    ["@example.com", false],
    ["user@", false],
    ["", false],
  ];

  test("agrees with the HTML standard's regex", () => {
    expect(
      rows.filter(([input, ok]) => WHATWG_EMAIL.test(input) !== ok),
    ).toEqual([]);
    const { inputs, expected } = table(rows, (input) =>
      WHATWG_EMAIL.test(input),
    );
    expect(disagreements(formats.email, inputs, expected)).toEqual([]);
  });

  test("agrees with the HTML standard's regex on every short string", () => {
    const inputs = strings([..."a.-@!"], 5);
    const expected = (input: string) => WHATWG_EMAIL.test(input);
    expect(disagreements(formats.email, inputs, expected)).toEqual([]);
  });

  test("splits an address into its local part and host name", () => {
    const parsed = toParser(formats.email)("first.last@example.com");
    attest.variant(parsed, "ok", true);
    expect(named(parsed.node).slice(0, 3)).toEqual([
      ["email", "first.last@example.com"],
      ["localPart", "first.last"],
      ["hostname", "example.com"],
    ]);
  });
});

/** RFC 3986 Appendix B, which splits any string into a reference's parts. */
const PARTS =
  /^(?:([^:/?#]+):)?(?:\/\/([^/?#]*))?([^?#]*)(?:\?([^#]*))?(?:#(.*))?$/su;

const UNRESERVED = "A-Za-z0-9\\-._~";
const SUB_DELIMS = "!$&'()*+,;=";

/** Any number of the characters in `extra` and RFC 3986's, or escapes. */
function component(extra: string): RegExp {
  return new RegExp(
    `^(?:[${UNRESERVED}${SUB_DELIMS}${extra}]|%[0-9A-Fa-f]{2})*$`,
    "u",
  );
}

const USERINFO = component(":");
const REG_NAME = component("");
const SEGMENT = component(":@");
const QUERY = component(":@/?");
const FUTURE = new RegExp(
  `^[Vv][0-9A-Fa-f]+\\.[${UNRESERVED}${SUB_DELIMS}:]+$`,
  "u",
);

/** Whether `authority` is RFC 3986's, checked part by part in code. */
function isAuthority(authority: string): boolean {
  const at = authority.split("@");
  if (at.length > 2) return false;
  const hostPort = at.length === 2 ? (at[1] ?? "") : authority;
  if (at.length === 2 && !USERINFO.test(at[0] ?? "")) return false;
  let host = hostPort;
  let port = "";
  if (hostPort.startsWith("[")) {
    const close = hostPort.indexOf("]");
    if (close < 0) return false;
    const literal = hostPort.slice(1, close);
    if (literal.includes("%") || !(isIPv6(literal) || FUTURE.test(literal)))
      return false;
    const rest = hostPort.slice(close + 1);
    if (rest !== "" && !rest.startsWith(":")) return false;
    host = "";
    port = rest.slice(1);
  } else {
    const colon = hostPort.indexOf(":");
    if (colon >= 0) {
      host = hostPort.slice(0, colon);
      port = hostPort.slice(colon + 1);
    }
    if (!REG_NAME.test(host)) return false;
  }
  return /^[0-9]*$/u.test(port);
}

/**
 * Whether `input` is an RFC 3986 URI reference, split by Appendix B's regex and
 * each part checked on its own, with `node:net` for IPv6 literals. It shares no
 * rule with the grammar.
 */
function isUriReference(input: string): boolean {
  const parts = PARTS.exec(input);
  if (parts === null) return false;
  const [, scheme, authority, path = "", query, fragment] = parts;
  if (scheme !== undefined && !/^[A-Za-z][A-Za-z0-9+\-.]*$/u.test(scheme))
    return false;
  if (authority !== undefined) {
    if (!isAuthority(authority)) return false;
    if (path !== "" && !path.startsWith("/")) return false;
  } else if (scheme === undefined && !path.startsWith("/")) {
    if ((path.split("/")[0] ?? "").includes(":")) return false;
  }
  if (!path.split("/").every((segment) => SEGMENT.test(segment))) return false;
  if (query !== undefined && !QUERY.test(query)) return false;
  return fragment === undefined || QUERY.test(fragment);
}

/** Whether `input` is an RFC 3986 URI: a reference with a scheme. */
function isUri(input: string): boolean {
  return PARTS.exec(input)?.[1] !== undefined && isUriReference(input);
}

describe("uri", () => {
  /** RFC 3986 §1.1.2's examples, then shapes each part allows and forbids. */
  const rows: readonly (readonly [string, boolean])[] = [
    ["ftp://ftp.is.co.za/rfc/rfc1808.txt", true],
    ["http://www.ietf.org/rfc/rfc2396.txt", true],
    ["ldap://[2001:db8::7]/c=GB?objectClass?one", true],
    ["mailto:John.Doe@example.com", true],
    ["news:comp.infosystems.www.servers.unix", true],
    ["tel:+1-816-555-1212", true],
    ["telnet://192.0.2.16:80/", true],
    ["urn:oasis:names:specification:docbook:dtd:xml:4.1.2", true],
    ["foo://example.com:8042/over/there?name=ferret#nose", true],
    ["HTTP://EXAMPLE.COM/%7Euser", true],
    ["http://user:pass@host:/", true],
    ["http://[v7.fe80::abcd]/", true],
    ["http://[::ffff:192.0.2.1]:8080", true],
    ["http://1.2.3.400/", true],
    ["s://", true],
    ["x:/", true],
    ["a:", true],
    ["a:b//c", true],
    ["http://a/b?c?d/e#f?g/h", true],
    ["//example.com", false],
    ["/path", false],
    ["1http://a", false],
    ["http://exa mple.com", false],
    ["http://a/%zz", false],
    ["http://a/%4", false],
    ["http://[::1", false],
    ["http://[1:2]/", false],
    ["http://[fe80::1%25eth0]/", false],
    ["http://a#b#c", false],
    ["http://a:b:c/", false],
    ["http://[::1]:80x/", false],
    ["http://ä.example/", false],
    ["http://a/b\\c", false],
    ["", false],
  ];

  test("agrees with RFC 3986 and a part-by-part check", () => {
    expect(rows.filter(([input, ok]) => isUri(input) !== ok)).toEqual([]);
    const { inputs, expected } = table(rows, isUri);
    expect(disagreements(formats.uri, inputs, expected)).toEqual([]);
  });

  test("names each part", () => {
    const parsed = toParser(formats.uri)(
      "foo://user@example.com:8042/over/there?name=ferret#nose",
    );
    attest.variant(parsed, "ok", true);
    const parts = new Map(named(parsed.node));
    expect(
      [
        "scheme",
        "userinfo",
        "host",
        "port",
        "pathAbempty",
        "query",
        "fragment",
      ].map((rule) => parts.get(rule)),
    ).toEqual([
      "foo",
      "user",
      "example.com",
      "8042",
      "/over/there",
      "name=ferret",
      "nose",
    ]);
  });

  test("prefers an IPv4 address to a registered name", () => {
    const parse = toParser(formats.uri);
    const address = parse("http://192.0.2.1/");
    attest.variant(address, "ok", true);
    expect(named(address.node).map(([rule]) => rule)).toContain("ipv4");
    const name = parse("http://192.0.2.256/");
    attest.variant(name, "ok", true);
    const rules = named(name.node).map(([rule]) => rule);
    expect(rules).toContain("regName");
    expect(rules).not.toContain("ipv4");
  });
});

describe("uriReference", () => {
  /** RFC 3986 §5.4's references, then some that are not. */
  const rows: readonly (readonly [string, boolean])[] = [
    ...[
      "g:h",
      "g",
      "./g",
      "g/",
      "/g",
      "//g",
      "?y",
      "g?y",
      "#s",
      "g#s",
      "g?y#s",
      ";x",
      "g;x",
      "g;x?y#s",
      "",
      ".",
      "./",
      "..",
      "../",
      "../g",
      "../..",
      "../../",
      "../../g",
      "../../../g",
      "/./g",
      "/../g",
      "g.",
      ".g",
      "g..",
      "..g",
      "./../g",
      "./g/.",
      "g/./h",
      "g/../h",
      "g;x=1/./y",
      "g;x=1/../y",
      "g?y/./x",
      "g?y/../x",
      "g#s/./x",
      "g#s/../x",
      "http:g",
    ].map((input) => [input, true] as const),
    ["http://a/b/c/d;p?q", true],
    ["./a:b", true],
    [":a", false],
    ["a b", false],
    ["%zz", false],
    ["#a#b", false],
    ["[::1]", false],
    ["\\path", false],
  ];

  test("agrees with RFC 3986 and a part-by-part check", () => {
    expect(rows.filter(([input, ok]) => isUriReference(input) !== ok)).toEqual(
      [],
    );
    const { inputs, expected } = table(rows, isUriReference);
    expect(disagreements(formats.uriReference, inputs, expected)).toEqual([]);
  });

  test("agrees with a part-by-part check on every short string", () => {
    const inputs = strings([..."a:/?#[%1"], 4);
    expect(disagreements(formats.uriReference, inputs, isUriReference)).toEqual(
      [],
    );
    expect(disagreements(formats.uri, inputs, isUri)).toEqual([]);
  });
});
