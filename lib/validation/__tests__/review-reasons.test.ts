import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { REVIEW_REASON_CATEGORIES, reviewWait } from '../review-reasons';

const now = Date.parse('2026-12-28T12:00:00Z');
const ago = (hours: number) => new Date(now - hours * 3_600_000).toISOString();

describe('review queue wait', () => {
  it('turns overdue only after more than two days', () => {
    expect(reviewWait(ago(48), now)).toEqual({ value: 2, unit: 'day', overdue: false });
    expect(reviewWait(ago(48 + 1 / 3600), now)).toEqual({ value: 2, unit: 'day', overdue: true });
  });

  it('uses the largest whole unit and never goes below zero', () => {
    expect(reviewWait(ago(5.9), now)).toMatchObject({ value: 5, unit: 'hour' });
    expect(reviewWait(ago(0.5), now)).toMatchObject({ value: 30, unit: 'minute' });
    expect(reviewWait(ago(-1), now)).toMatchObject({ value: 0, unit: 'minute' });
  });
});

it('uses the same categories as the database', () => {
  const sql = readFileSync(resolve(process.cwd(), 'supabase/migrations/20261228000100_review_reasons_and_queue_order.sql'), 'utf8');
  const list = `(${REVIEW_REASON_CATEGORIES.map((category) => `'${category}'`).join(', ')})`;
  expect(sql.split(list)).toHaveLength(5);
});
