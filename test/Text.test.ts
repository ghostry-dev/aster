import { join, same, textOf, write, type Text } from "#internal/Text";
import { describe, expect, test } from "./index.ts";

const OPEN = textOf("(?:");
const CLOSE = textOf(")");

/**
 * `(?:` … `(?:core)` … `)` nested `depth` times, every level built from new
 * pieces, so nothing but the delimiters is shared with another such text.
 */
function nested(core: string, depth: number): Text {
  let text = textOf(core);
  for (let level = 0; level < depth; level += 1)
    text = join([OPEN, text, CLOSE]);
  return text;
}

describe("texts", () => {
  test("join drops empty pieces, and one piece is itself", () => {
    const piece = textOf("ab");
    expect(join([textOf(""), piece, textOf("")])).toBe(piece);
    expect(join([]).length).toBe(0);
    expect(write(join([piece, textOf(""), textOf("c")]))).toBe("abc");
  });

  test("equal texts are the same whatever pieces they were built from", () => {
    const spelled = join([..."abcdef"].map(textOf));
    expect(same(textOf("abcdef"), spelled)).toBe(true);
    expect(same(join([textOf("abc"), textOf("def")]), spelled)).toBe(true);
  });

  test("unequal texts of one length are not", () => {
    const spelled = join([..."abcdef"].map(textOf));
    expect(same(textOf("abcdeg"), spelled)).toBe(false);
    expect(same(join([textOf("abc"), textOf("deg")]), spelled)).toBe(false);
  });

  test("texts of different lengths are not", () => {
    expect(same(textOf("\u{0}a"), textOf("a"))).toBe(false);
  });

  /**
   * Fingerprinting, comparing, and writing each walk a text as deep as the body
   * that wrote it, so each keeps its own stack.
   */
  test("texts nested a hundred thousand levels deep compare and write", () => {
    const DEPTH = 100_000;
    const text = nested("x", DEPTH);
    expect(same(text, nested("x", DEPTH))).toBe(true);
    expect(same(text, nested("y", DEPTH))).toBe(false);
    expect(write(text)).toBe(`${"(?:".repeat(DEPTH)}x${")".repeat(DEPTH)}`);
  });
});
