import { describe, expect, it } from 'vitest';
import { formatWaitDuration, parseReportPeriod, sharePercent } from '@/lib/admin/management-reports';

describe('management report period', () => {
  it('defaults to the last 30 Malaysian days, today included', () => {
    // 17:30 UTC is already the next day in Malaysia.
    expect(parseReportPeriod(null, null, new Date('2026-12-27T17:30:00Z'))).toEqual({ from: '2026-11-29', to: '2026-12-28' });
  });

  it('accepts one day and 366 days, and nothing longer', () => {
    expect(parseReportPeriod('2026-12-28', '2026-12-28')).toEqual({ from: '2026-12-28', to: '2026-12-28' });
    expect(parseReportPeriod('2026-01-01', '2027-01-01')).not.toBeNull();
    expect(parseReportPeriod('2026-01-01', '2027-01-02')).toBeNull();
  });

  it.each([
    ['2026-12-28', '2026-12-27'],
    ['2026-02-30', '2026-03-01'],
    ['2026-12-01', null],
    [null, '2026-12-01'],
    ['2026-12-01T00:00', '2026-12-02'],
    ["2026-12-01'--", '2026-12-02'],
  ])('refuses %s to %s', (from, to) => {
    expect(parseReportPeriod(from, to)).toBeNull();
  });
});

it('gives no rate when there is nothing to divide by', () => {
  expect(sharePercent(0, 0)).toBeNull();
  expect(sharePercent(1, 3)).toBe(33.3);
});

it('shows a waiting time in its two largest units', () => {
  expect(formatWaitDuration(30, 'en-MY')).toBe('30 secs');
  expect(formatWaitDuration(3 * 3600 + 20 * 60, 'en-MY')).toBe('3 hrs 20 mins');
  expect(formatWaitDuration(2 * 86400, 'en-MY')).toBe('2 days');
  expect(formatWaitDuration(86400 + 4 * 3600 + 59 * 60, 'en-MY')).toBe('1 day 4 hrs');
});
