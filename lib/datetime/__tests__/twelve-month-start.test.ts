import { describe, expect, it } from 'vitest';
import { malaysiaTwelveMonthStart } from '@/lib/datetime/malaysia';

describe('malaysiaTwelveMonthStart', () => {
  it('covers twelve whole months including the current one', () => {
    expect(malaysiaTwelveMonthStart(new Date('2026-12-24T12:00:00+08:00')).toISOString()).toBe(new Date('2026-01-01T00:00:00+08:00').toISOString());
    expect(malaysiaTwelveMonthStart(new Date('2027-01-05T12:00:00+08:00')).toISOString()).toBe(new Date('2026-02-01T00:00:00+08:00').toISOString());
  });

  it('uses the Malaysian month when UTC is still in the previous one', () => {
    expect(malaysiaTwelveMonthStart(new Date('2026-12-31T16:30:00Z')).toISOString()).toBe(new Date('2026-02-01T00:00:00+08:00').toISOString());
  });
});
