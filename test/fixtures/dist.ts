import { readdirSync, statSync } from "node:fs";
import { join } from "node:path";

/**
 * The built ES modules, which is what ships.
 */
export const DIST = new URL("../../dist/esm/", import.meta.url).pathname;

/**
 * Every `.js` file under `root`, walked with an explicit stack like every other
 * traversal in this repository.
 */
export function walk(root: string): string[] {
  const files: string[] = [];
  const pending = [root];
  for (let dir = pending.pop(); dir !== undefined; dir = pending.pop()) {
    for (const entry of readdirSync(dir)) {
      const full = join(dir, entry);
      if (statSync(full).isDirectory()) pending.push(full);
      else if (full.endsWith(".js")) files.push(full);
    }
  }
  return files;
}
