/**
 * Runtime code that builds its `RegExp` at build time: the bundle holds the
 * pattern and its flags, and no aster code.
 *
 * @module
 */

import { dateRegExp } from "./macro.ts" with { type: "macro" };

export const DATE = new RegExp(...dateRegExp());
