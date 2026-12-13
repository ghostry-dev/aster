/**
 * The steps the exact pass may take, and what counts as one.
 *
 * @module
 */

/**
 * Thrown when the exact search runs out of budget, and caught by `analyze`,
 * which falls back to the sound finding.
 */
export class OverBudget extends Error {}

/**
 * How much smaller work makes up one step. A step is one node of a product
 * search, one edge it takes, or one look-ahead worked out, and each of those
 * costs about the same. Working out a look-ahead also grows with the pattern,
 * so what it takes past that counts too: the states it walks back over, and the
 * words of the sets it combines.
 */
export const STATES_PER_STEP = 8;
export const WORDS_PER_STEP = 32;

export class Budget {
  #left: number;

  constructor(steps: number) {
    this.#left = steps;
  }

  spend(steps = 1): void {
    this.#left -= steps;
    if (this.#left < 0) throw new OverBudget();
  }
}
