/**
 * A macro whose grammar fails the safety check, so building this fails.
 *
 * @module
 */

import { textRegExp } from "./macro.ts" with { type: "macro" };

export const TEXT = new RegExp(...textRegExp());
