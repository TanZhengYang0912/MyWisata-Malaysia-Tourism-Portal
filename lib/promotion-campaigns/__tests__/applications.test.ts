import { describe, expect, it } from 'vitest';
import { acceptsApplications } from '../applications';
import type { PromotionCampaignPublic } from '../types';

const NOW = Date.parse('2026-12-25T01:00:00+08:00');
const location = (endsOn: string, applicationsOpen: boolean, applicationsCloseAt: string | null = null) =>
  ({ endsOn, intake: { applicationsOpen, applicationsCloseAt } }) as unknown as PromotionCampaignPublic['locations'][number];

describe('acceptsApplications', () => {
  it('is open on the last day in Malaysia time', () => {
    expect(acceptsApplications(location('2026-12-25', true), NOW)).toBe(true);
  });

  it('is closed after the last day, when the admin closed it, or past the deadline', () => {
    expect(acceptsApplications(location('2026-12-24', true), NOW)).toBe(false);
    expect(acceptsApplications(location('2026-12-31', false), NOW)).toBe(false);
    expect(acceptsApplications(location('2026-12-31', true, '2026-12-24T12:00:00Z'), NOW)).toBe(false);
  });
});
