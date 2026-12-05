import { complement, negatedFirst, type CodePointSet } from "./CodePoints.ts";
import { hidden } from "./Escape.ts";
import { Source, SourceSpan } from "./Source.ts";
import type { Expectation, ParseFailure } from "./Types.ts";

/**
 * The result for an input that did not match, failing at `offset` with what the
 * parse could have continued with there.
 *
 * The span covers the code point found, so `input.slice(span.start, span.end)`
 * is it, and is empty at the end of the input. The message is built now rather
 * than on demand: it costs one pass over the input for the line index, which
 * the parse that failed has already paid for many times over.
 */
export function failure(
  source: Source,
  offset: number,
  expected: readonly Expectation[],
): ParseFailure {
  const point = source.input.codePointAt(offset);
  const width = point === undefined ? 0 : point > 0xffff ? 2 : 1;
  const span = new SourceSpan(source, offset, offset + width);
  const { line, column } = source.position(offset);
  const found =
    point === undefined ? "end of input" : quote(String.fromCodePoint(point));
  const message = `Expected ${list(expected.map(describe))} at ${line}:${column}, found ${found}.`;
  return { ok: false, span, expected, message };
}

/**
 * An expectation as a person reads it: a rule by name, characters as a quoted
 * character or a class, and the end of the input in words.
 *
 * A class is written negated, `[^"]`, when that takes fewer ranges, or as many
 * and is shorter, as the emitter writes one, so an `except` reads as what it
 * leaves out rather than as ranges that end at U+10FFFF. A class of every code
 * point is "any character".
 */
function describe(expectation: Expectation): string {
  switch (expectation.kind) {
    case "rule":
      return expectation.rule;
    case "end":
      return "end of input";
    case "characters": {
      const [only] = expectation.ranges;
      if (
        expectation.ranges.length === 1
        && only !== undefined
        && only[0] === only[1]
      )
        return quote(only[0]);
      const set: CodePointSet = expectation.ranges.map(([from, to]) => [
        from.codePointAt(0) ?? 0,
        to.codePointAt(0) ?? 0,
      ]);
      const missing = complement(set);
      if (missing.length === 0) return "any character";
      const positive = `[${members(set)}]`;
      const negated = `[^${members(missing)}]`;
      return negatedFirst(set, missing, positive, negated) ? negated : positive;
    }
  }
}

function members(set: CodePointSet): string {
  return set
    .map(([from, to]) => {
      const start = escape(String.fromCodePoint(from));
      return from === to
        ? start
        : `${start}-${escape(String.fromCodePoint(to))}`;
    })
    .join("");
}

/**
 * JSON's escaping, which makes control characters, quotes, and lone surrogates
 * visible, extended to the other characters the pattern escaper hides, such as
 * DEL and U+10FFFF, which JSON leaves as they are. Those are written as JSON
 * writes an escape, one `\\u` per UTF-16 code unit, so every escape in a
 * message is still a valid JSON string escape.
 */
function escape(text: string): string {
  let escaped = "";
  for (const character of text) {
    const json = JSON.stringify(character).slice(1, -1);
    escaped +=
      json === character && hidden(character.codePointAt(0) ?? 0)
        ? units(character)
        : json;
  }
  return escaped;
}

function units(character: string): string {
  let escaped = "";
  for (let index = 0; index < character.length; index += 1)
    escaped += `\\u${character.charCodeAt(index).toString(16).padStart(4, "0")}`;
  return escaped;
}

function quote(text: string): string {
  return `"${escape(text)}"`;
}

function list(items: readonly string[]): string {
  if (items.length <= 2) return items.join(" or ");
  return `${items.slice(0, -1).join(", ")}, or ${items[items.length - 1]}`;
}
