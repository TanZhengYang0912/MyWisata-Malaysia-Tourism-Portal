/** The same clean-up as app_private.normalized_listing_name. */
export function normalizeListingName(name) {
  return name.toLowerCase().replace(/[^\p{L}\p{N}\s]+/gu, '').replace(/\s+/g, ' ').trim();
}

/** The trigrams of pg_trgm: each word with two spaces before it and one after. */
function trigrams(text) {
  const found = new Set();
  for (const word of text.split(' ').filter(Boolean)) {
    const letters = [...`  ${word} `];
    for (let index = 0; index + 3 <= letters.length; index += 1) found.add(letters.slice(index, index + 3).join(''));
  }
  return found;
}

/** The similarity() of pg_trgm on normalised names: shared trigrams out of all trigrams, 0 to 1. */
export function listingSimilarity(a, b) {
  const first = trigrams(normalizeListingName(a));
  const second = trigrams(normalizeListingName(b));
  const shared = [...first].filter((trigram) => second.has(trigram)).length;
  const total = first.size + second.size - shared;
  return total ? shared / total : 0;
}

const THRESHOLDS = Array.from({ length: 11 }, (_, index) => (30 + index * 5) / 100);

/** Precision and recall of "similar at or above the threshold" against the labels. */
export function evaluateThresholds(pairs) {
  const scored = pairs.map((pair) => ({ isDuplicate: pair.label === 'duplicate', isClosest: pair.group === 'closest names', score: listingSimilarity(pair.a, pair.b) }));
  const duplicates = scored.filter((pair) => pair.isDuplicate).length;
  return THRESHOLDS.map((threshold) => {
    const flagged = scored.filter((pair) => pair.score >= threshold);
    const found = flagged.filter((pair) => pair.isDuplicate).length;
    return { threshold, found, missed: duplicates - found, wronglyFlagged: flagged.length - found, closestFlagged: flagged.filter((pair) => pair.isClosest).length, precision: flagged.length ? found / flagged.length : 1, recall: found / duplicates };
  });
}

/** The threshold that finds most duplicates while at least 80% of what it flags is one. */
export function chooseThreshold(rows, minimumPrecision = 0.8) {
  const allowed = rows.filter((row) => row.precision >= minimumPrecision);
  return allowed.sort((a, b) => b.recall - a.recall || b.precision - a.precision)[0]?.threshold ?? null;
}
