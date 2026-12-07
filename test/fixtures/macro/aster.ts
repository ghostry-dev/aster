/**
 * The one `initialize()` call, as the build-time guide recommends: macros and
 * runtime code share its config.
 *
 * @module
 */

import { initialize } from "@ghostry/aster";

export const { toRegExpArguments, toParser } = initialize();
