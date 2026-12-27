import { AsterError } from "./Error.ts";
import {
  concatenate,
  equal,
  fingerprintOf,
  type Fingerprint,
} from "./Fingerprint.ts";

/**
 * Pattern text as the emitter builds it: a string, or pieces of text in order,
 * written out once by {@link write}. A fragment that held its text as one string
 * would copy everything below it at every level, which is quadratic in a body's
 * depth: a body nested 10⁵ groups deep writes 600,000 characters, and copying
 * them level by level is 3 × 10¹⁰.
 *
 * Pieces are shared, never copied: a rule's text sits in every fragment that
 * inlines it, as the written pattern expands it at every reference.
 *
 * `length` is in UTF-16 code units, as a string's. A text's fingerprint is what
 * lets {@link same} tell unequal texts of one length apart without reading them.
 * It is computed the first time a comparison asks for it, from its pieces'
 * fingerprints, and kept: most texts are never compared with one of the same
 * length, and fingerprinting every piece as it is built doubles the time a
 * realistic grammar takes to emit.
 */
export class Text {
  readonly pieces: string | readonly Text[];
  readonly length: number;
  #fingerprint: Fingerprint | undefined;

  constructor(pieces: string | readonly Text[], length: number) {
    this.pieces = pieces;
    this.length = length;
  }

  /**
   * Fingerprints this text and every piece of it that has none yet, pieces
   * first, with an explicit stack: a text is as deep as the body that wrote it.
   * Each text is fingerprinted once, however many texts share it.
   */
  get fingerprint(): Fingerprint {
    const pending: Text[] = [this];
    for (
      let top = pending[pending.length - 1];
      top !== undefined;
      top = pending[pending.length - 1]
    ) {
      if (top.#fingerprint !== undefined) {
        pending.pop();
        continue;
      }
      const { pieces } = top;
      if (typeof pieces === "string") {
        top.#fingerprint = fingerprintOf(pieces);
        pending.pop();
        continue;
      }
      const known: Fingerprint[] = [];
      for (const piece of pieces) {
        const print = piece.#fingerprint;
        if (print === undefined) pending.push(piece);
        else known.push(print);
      }
      if (known.length < pieces.length) continue;
      top.#fingerprint = concatenate(known);
      pending.pop();
    }
    if (this.#fingerprint === undefined)
      throw new AsterError.InternalError("a text is fingerprinted");
    return this.#fingerprint;
  }
}

export const EMPTY_TEXT: Text = new Text("", 0);

export function textOf(value: string): Text {
  return value.length === 0 ? EMPTY_TEXT : new Text(value, value.length);
}

/**
 * Texts in order, as one. Empty pieces are dropped, and one piece is itself, so
 * no text is a chain of wrappers around another. `parts` is kept as the pieces
 * when nothing is dropped, so a caller hands over an array it will not change.
 */
export function join(parts: readonly Text[]): Text {
  let length = 0;
  let kept = 0;
  let last: Text | undefined;
  for (const part of parts) {
    if (part.length === 0) continue;
    length += part.length;
    kept += 1;
    last = part;
  }
  if (last === undefined) return EMPTY_TEXT;
  if (kept === 1) return last;
  return new Text(
    kept === parts.length ? parts : parts.filter((part) => part.length > 0),
    length,
  );
}

/**
 * Whether two texts are equal. Unequal lengths settle it without reading
 * either, and so do unequal fingerprints, computed only for texts of one
 * length. Equal ones are compared piece by piece, where a shared piece is equal
 * without being read, so comparing `(?:x)` with another `(?:x)` built around
 * the same `x` costs a constant however long `x` is. Pieces that do not line up
 * are written out and compared, which costs their length once, and only for
 * texts whose fingerprints already agree.
 */
export function same(left: Text, right: Text): boolean {
  const pending: Text[] = [left, right];
  for (;;) {
    const later = pending.pop();
    const earlier = pending.pop();
    if (earlier === undefined || later === undefined) return true;
    if (earlier === later) continue;
    if (
      earlier.length !== later.length
      || !equal(earlier.fingerprint, later.fingerprint)
    )
      return false;
    const { pieces: these } = earlier;
    const { pieces: those } = later;
    if (
      typeof these !== "string"
      && typeof those !== "string"
      && aligned(these, those)
    ) {
      for (let index = 0; index < these.length; index += 1) {
        const piece = these[index];
        const other = those[index];
        if (piece !== undefined && other !== undefined)
          pending.push(piece, other);
      }
    } else if (write(earlier) !== write(later)) return false;
  }
}

/**
 * Whether two lists of pieces have the same lengths in the same order, so their
 * texts are equal exactly when each pair of pieces is.
 */
function aligned(these: readonly Text[], those: readonly Text[]): boolean {
  if (these.length !== those.length) return false;
  for (let index = 0; index < these.length; index += 1)
    if (these[index]?.length !== those[index]?.length) return false;
  return true;
}

/**
 * The text as one string, with an explicit stack: a text is as deep as the body
 * that wrote it.
 */
export function write(value: Text): string {
  const strings: string[] = [];
  const pending: Text[] = [value];
  for (let top = pending.pop(); top !== undefined; top = pending.pop()) {
    const { pieces } = top;
    if (typeof pieces === "string") strings.push(pieces);
    else
      for (let index = pieces.length - 1; index >= 0; index -= 1) {
        const piece = pieces[index];
        if (piece !== undefined) pending.push(piece);
      }
  }
  return strings.join("");
}
