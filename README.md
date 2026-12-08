<div align="center">

<picture><img src="https://docs.ghostry.dev/logo.png" alt="ghostry" width="96" height="96"></picture>

# @ghostry/aster

**One grammar, two outputs: a `RegExp` for validation and a parser that returns a typed AST.**

Define a grammar once, as named rules rather than regex syntax. Use the regex where you need a fast yes or no in any engine that reads ECMA-262, such as a JSON Schema `pattern`. Use the parser where you need the structure: every rule as a typed node with source spans, and every loop iteration kept. Both accept exactly the same strings.

[![npm](https://img.shields.io/badge/npm-ffffff.svg?style=for-the-badge&color=000000&logo=npm&logoColor=CB3837)](https://www.npmjs.com/package/@ghostry/aster)
[![npmx](https://img.shields.io/badge/npmx-ffffff.svg?style=for-the-badge&color=000000&logo=data:image/svg+xml;base64,PD94bWwgdmVyc2lvbj0iMS4wIiBlbmNvZGluZz0iVVRGLTgiPz4KPHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHdpZHRoPSIxNTMiIGhlaWdodD0iMTUzIiB2ZXJzaW9uPSIxLjEiIHZpZXdCb3g9IjAgMCAxNTMgMTUzIj4KICA8ZyB0cmFuc2Zvcm09InRyYW5zbGF0ZSgxNi43MDQgOS45ODI3KSI+CiAgICA8cGF0aCBkPSJtMC45MzQ3NiA5Ny4yMDVoMjQuMDgxdjIzLjY5M2gtMjQuMDgxeiIgZmlsbD0iI2ZmZiI+PC9wYXRoPgogICAgPHBhdGggZD0ibTEwMy4xMi05LjIzMDctMy42MjExIDEwLjI0Ni00Ni4zMDkgMTMxLTMuNjIxMSAxMC4yNDZoMTUuNTM3bDMuNjIxMS0xMC4yNDYgMTEuNzE3LTMzLjE0OCAzOC4yMTEtMTA4LjF6IiBmaWxsPSIjNTFjOGZjIj48L3BhdGg+CiAgPC9nPgo8L3N2Zz4K&logoColor=51C8FC)](https://npmx.dev/package/@ghostry/aster)
[![jsr](https://img.shields.io/badge/jsr-ffffff?style=for-the-badge&color=000000&logo=jsr&logoColor=F7DF1E)](https://jsr.io/@ghostry/aster)
[![github](https://img.shields.io/badge/github-ffffff?style=for-the-badge&color=000000&logo=github&logoColor=ffffff)](https://github.com/ghostry-dev/aster)
<picture><img alt="typescript" src="https://img.shields.io/badge/typescript-ffffff?style=for-the-badge&color=000000&logo=typescript&logoColor=3178C6"></picture>
<picture><img alt="bun" src="https://img.shields.io/badge/bun-ffffff?style=for-the-badge&color=000000&logo=bun&logoColor=FBF0DF"></picture>
<picture><img alt="node" src="https://img.shields.io/badge/node-ffffff?style=for-the-badge&color=000000&logo=nodedotjs&logoColor=5FA04E"></picture>

[**Documentation**](https://docs.ghostry.dev/aster) &nbsp;·&nbsp; [**Guides**](https://docs.ghostry.dev/aster/guides/grammars) &nbsp;·&nbsp; [**API Reference**](https://docs.ghostry.dev/aster/reference/api)

</div>

> [!WARNING]
> v0 is in active development, and breaking changes occur frequently. Read the [changelog](https://docs.ghostry.dev/aster/changelog/aster) before every update.

## Install

```bash
npm install @ghostry/aster
```

## Example

```ts
import {
  either,
  grammar,
  initialize,
  literal,
  oneOrMore,
  optional,
  range,
  sequence,
  union,
  zeroOrMore,
  type AstOf,
} from "@ghostry/aster";

const { toPattern, toRegExp, toParser, analyze } = initialize();

const date = grammar()
  .define("digit", () => range("0", "9"))
  .define("year", ({ digit }) => sequence([digit, digit, digit, digit]))
  .define("month", ({ digit }) => sequence([digit, digit]))
  .compose("date", ({ year, month }) => sequence([year, literal("-"), month]));

toPattern(date); // "^[0-9][0-9][0-9][0-9]-[0-9][0-9]$"
toRegExp(date).test("2026-11"); // true

type DateNode = AstOf<typeof date>;
// Node<"date", readonly [Node<"year", …>, "-", Node<"month", …>]>

const parse = toParser(date);
const result = parse("2026-11");
if (result.ok) {
  const [year, , month] = result.node.children;
  year.text; // "2026"
  month.span; // { start: 5, end: 7 }
}
const failed = parse("2026-x1");
if (!failed.ok) {
  failed.message; // 'Expected month at 1:6, found "x".'
  failed.expected; // [{ kind: "rule", rule: "month" }]
  failed.span; // { start: 5, end: 6 }
}
```

`.compose("date", …)` builds the grammar's entry rule from the rules before it, and every function reads that rule. Every other rule is a grammar of its own, entered there: `toPattern(date.rules.year)` is `"^[0-9][0-9][0-9][0-9]$"`.

The parser accepts exactly the strings the regex accepts, and where an input could be read more than one way, it returns the reading the regex would pick. Both take the same `anchored` option, so a parser can also find a match at the start or end of a longer string, or anywhere in it, still in linear time. Every loop iteration is kept, unlike a regex capture inside a loop. See the [docs site](https://docs.ghostry.dev/aster) for the full guide.

## A grammar you can read

A regex packs a whole format into one line of punctuation. Aster lets you write it as named rules, and does the escaping, grouping, and quantifiers for you:

```ts
import * as ascii from "@ghostry/aster/ascii";

const version = grammar()
  .define("number", () =>
    either(
      literal("0"),
      sequence([ascii.nonZeroDigit, zeroOrMore(ascii.digit)]),
    ),
  )
  .define("tag", () => oneOrMore(union(ascii.lower, ascii.digit)))
  .compose("version", ({ number, tag }) =>
    sequence([
      number,
      literal("."),
      number,
      literal("."),
      number,
      optional(sequence([literal("-"), tag])),
    ]),
  );

toPattern(version);
// "^(?:0|[1-9][0-9]*)\.(?:0|[1-9][0-9]*)\.(?:0|[1-9][0-9]*)(?:-[0-9a-z]+)?$"
```

`number` is written once and used three times, where the regex repeats it in full. TypeScript checks every rule name, so a typo is a type error rather than a regex that quietly matches something else. Common classes such as `digit` and `hexDigit` come ready-made from `@ghostry/aster/ascii`, along with `caseless("urn:uuid:")` for text in either case, and Unicode `whitespace` (JS `\s`) from `@ghostry/aster/unicode`, `union` gives back the character a tag matched rather than which alternative it was, and `except` is a negated class: `except(literal('"'))` is `[^"]`. See [Defining grammars](https://docs.ghostry.dev/aster/guides/grammars).

## Common formats, ready-made

IP addresses and prefixes, MAC addresses, ports, host names, email addresses, URIs, UUIDs of every version, ObjectIds, ULIDs, Nano IDs, RFC 3339 timestamps and durations, semantic versions, hex colors, base64, JSON Pointers, and E.164 phone numbers come ready-made from `@ghostry/aster/formats`. Each is a grammar whose rules follow its specification's names, and each is linear, so `toRegExp` returns it under the default check:

```ts
import * as formats from "@ghostry/aster/formats";

toRegExp(formats.uuidV4).test(crypto.randomUUID()); // true

const stamp = toParser(formats.dateTime)("2026-12-05T23:20:50Z");
if (stamp.ok) {
  const [date, , time] = stamp.node.children;
  date.children[0].text; // "2026"
  time.text; // "23:20:50Z"
}
```

To use formats inside a grammar of your own, include them under a prefix. A format's entry rule takes the prefix as its name and its other rules are named under it, so two formats never clash, and a parse names every part:

```ts
const request = grammar()
  .include("client", formats.ipv4)
  .include("id", formats.uuid)
  .compose("request", ({ client, id }) => sequence([client, literal(" "), id]));

const parsed = toParser(request)(
  "192.0.2.1 123e4567-e89b-12d3-a456-426614174000",
);
if (parsed.ok) {
  const [client] = parsed.node.children;
  client.rule; // "client"
  client.children[0].rule; // "client.decOctet"
}
```

## Safe by default

A backtracking regex engine can take exponential time on a pattern that matches the same input in many ways, such as `(?:\w+| )*`. `toPattern` and `toRegExp` analyze every pattern and throw rather than return one that can take superlinear time:

```ts
const words = grammar()
  .define("word", () => oneOrMore(range("a", "z")))
  .compose("text", ({ word }) => zeroOrMore(either(word, literal(" "))));

toRegExp(words); // throws VulnerablePatternError: exponential time, in rule "text"
analyze(words);
// { complexity: "exponential", rule: "text", attack: { prefix: "a", pump: "aa", suffix: "!" }, exact: true }
```

The check covers how the regex will run. With `global: true` or `sticky: true`, `toRegExp` adds the `g` or `y` flag, and the analysis covers every match `replace`, `matchAll`, `split`, or a tokenizer's `exec` loop looks for, not just the first: `a(?:[^]*b)?` finds one match at once, but finding them all is quadratic.

The parser runs in linear time for every grammar, so it is the safe way to read untrusted input whatever the analysis says. See [Safe by default](https://docs.ghostry.dev/aster/guides/safety).

## Ready for JSON Schema

Patterns are anchored at both ends unless you ask for one end or neither, have no capturing groups, and mean the same under the `u` flag as under `v`, so a pattern works as a JSON Schema `pattern` exactly as `toPattern` returns it. See [Regex output](https://docs.ghostry.dev/aster/guides/regex).

## Errors that say where

A failed parse is a result, not an exception. It reports the furthest point any reading of the input reached, what could have come next there, and the line and column, as in `Expected month at 1:6, found "x".` See [Parsing](https://docs.ghostry.dev/aster/guides/parsing).

## License

[MIT](LICENSE) © Patrick Rebsch
