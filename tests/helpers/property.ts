/** Deterministic seeded PRNG (Mulberry32) for reproducible property-based tests. */
export function makeRng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state |= 0;
    state = (state + 0x6d2b79f5) | 0;
    let value = Math.imul(state ^ (state >>> 15), 1 | state);
    value = (value + Math.imul(value ^ (value >>> 7), 61 | value)) ^ value;
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

/** Inclusive integer in `[min, max]`. */
export function intBetween(rng: () => number, min: number, max: number): number {
  return min + Math.floor(rng() * (max - min + 1));
}

export function pick<T>(rng: () => number, items: readonly T[]): T {
  return items[intBetween(rng, 0, items.length - 1)];
}

export function shuffle<T>(rng: () => number, items: readonly T[]): T[] {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = intBetween(rng, 0, i);
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

export function sampleSubset<T>(rng: () => number, items: readonly T[]): T[] {
  return shuffle(rng, items).filter(() => rng() < 0.5);
}

/** Valid YYYY-MM-DD calendar date sampled uniformly across `[startYear, endYear]`. */
export function randomIsoDate(rng: () => number, startYear = 1935, endYear = 2028): string {
  const year = intBetween(rng, startYear, endYear);
  const month = intBetween(rng, 1, 12);
  const maxDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const day = intBetween(rng, 1, maxDay);
  return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

export function randomTime(rng: () => number, includeSeconds = false): string {
  const hour = String(intBetween(rng, 0, 23)).padStart(2, "0");
  const minute = String(intBetween(rng, 0, 59)).padStart(2, "0");
  if (!includeSeconds) return `${hour}:${minute}`;
  const second = String(intBetween(rng, 0, 59)).padStart(2, "0");
  return `${hour}:${minute}:${second}`;
}

/** Runs `trials` deterministic property trials, tagging any failure with trial index and seed. */
export async function forAll(
  seed: number,
  trials: number,
  assertion: (rng: () => number, trial: number) => void | Promise<void>,
): Promise<void> {
  const rng = makeRng(seed);
  for (let trial = 0; trial < trials; trial += 1) {
    try {
      await assertion(rng, trial);
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      throw new Error(`Property failed at seed=0x${(seed >>> 0).toString(16)} trial=${trial}: ${detail}`);
    }
  }
}
