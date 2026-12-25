import { describe, expect, it } from 'vitest';
import { isBeforeCheckInWindow } from '@/lib/tickets/check-in-window';

describe('check-in window', () => {
  const startsAt = '2026-12-26T06:00:00.000Z';

  it('opens an hour before the booked time and stays open afterwards', () => {
    expect(isBeforeCheckInWindow(startsAt, Date.parse('2026-12-26T04:59:59.000Z'))).toBe(true);
    expect(isBeforeCheckInWindow(startsAt, Date.parse('2026-12-26T05:00:00.000Z'))).toBe(false);
    expect(isBeforeCheckInWindow(startsAt, Date.parse('2026-12-26T09:00:00.000Z'))).toBe(false);
  });
});
