import { describe, expect, it } from 'vitest';
import { isKycAttemptLost } from '../submission-attempt';

const now = Date.parse('2026-12-25T10:00:00Z');
const at = (minutesAgo: number) => new Date(now - minutesAgo * 60_000).toISOString();

describe('isKycAttemptLost', () => {
  it('gives the form back when nothing was stored', () => {
    expect(isKycAttemptLost(null, now)).toBe(true);
    expect(isKycAttemptLost({ state: 'failed', submissionStatus: null, updatedAt: at(0) }, now)).toBe(true);
    expect(isKycAttemptLost({ state: 'processing', submissionStatus: 'draft', updatedAt: at(6) }, now)).toBe(true);
  });

  it('gives the form back once a newer application replaced this one', () => {
    expect(isKycAttemptLost({ state: 'processing', submissionStatus: 'superseded', updatedAt: at(1) }, now)).toBe(true);
  });

  it('keeps waiting while an attempt may still be running or has arrived', () => {
    expect(isKycAttemptLost({ state: 'processing', submissionStatus: 'draft', updatedAt: at(2) }, now)).toBe(false);
    expect(isKycAttemptLost({ state: 'processing', submissionStatus: 'pending', updatedAt: at(60) }, now)).toBe(false);
    expect(isKycAttemptLost({ state: 'succeeded', submissionStatus: 'approved', updatedAt: at(60) }, now)).toBe(false);
  });
});
