/**
 * Macros: each closes over its grammar, because a macro's arguments must be
 * literals, and returns `toRegExpArguments`, which a bundler can inline.
 *
 * @module
 */

import { toRegExpArguments } from "./aster.ts";
import { date, text } from "./grammar.ts";

export const dateRegExp = () => toRegExpArguments(date);

export const textRegExp = () => toRegExpArguments(text);
