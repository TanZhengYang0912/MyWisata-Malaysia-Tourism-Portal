import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { chooseThreshold, evaluateThresholds, listingSimilarity, normalizeListingName } from '@/scripts/lib/listing-similarity.mjs';
import { SIMILAR_LISTING_THRESHOLD } from '../similar-listings';

const { pairs } = JSON.parse(readFileSync('scripts/data/similar-listing-pairs.json', 'utf8')) as { pairs: { a: string; b: string; label: string }[] };

describe('similar listing threshold', () => {
  it('scores names the way the database does', () => {
    expect(normalizeListingName('  Kopi-O  (Ais)! ')).toBe('kopio ais');
    // Values of similarity() from pg_trgm for the normalised names.
    expect(listingSimilarity('Nasi Lemak Set', 'nasi-lemak  SET')).toBeCloseTo(0.705882, 5);
    expect(listingSimilarity('Har Gow', '虾饺')).toBe(0);
  });

  it('is measured on labelled pairs without repeats', () => {
    expect(pairs.filter(({ label }) => label === 'duplicate')).toHaveLength(100);
    expect(pairs.filter(({ label }) => label === 'distinct')).toHaveLength(100);
    expect(new Set(pairs.map(({ a, b }) => [a, b].sort().join('|'))).size).toBe(200);
  });

  it('changes only when the pairs support another value', () => {
    expect(chooseThreshold(evaluateThresholds(pairs)) ?? 0.6).toBe(SIMILAR_LISTING_THRESHOLD);
  });

  it('chooses the highest recall among thresholds with enough precision', () => {
    const row = (threshold: number, precision: number, recall: number) => ({ threshold, precision, recall });
    expect(chooseThreshold([row(0.3, 0.7, 0.9), row(0.5, 0.8, 0.7), row(0.7, 1, 0.5)])).toBe(0.5);
    expect(chooseThreshold([row(0.3, 0.7, 0.9)])).toBeNull();
  });
});
