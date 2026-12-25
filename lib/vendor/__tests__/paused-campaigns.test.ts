import type { SupabaseClient } from '@supabase/supabase-js';
import { expect, it, vi } from 'vitest';
import { getPausedVendorCampaigns, type VendorCampaignRegistration } from '../campaign-registrations';

const row = {
  id: 'c1', slug: 'fair', title: 'Fair', summary: 's', description: 'd', poster_url: null, operating_hours: null,
  starts_at: '2099-01-01T00:00:00Z', ends_at: '2099-01-05T00:00:00Z',
  promotion_campaign_locations: [
    { id: 'b', name: 'B', address: null, lat: null, lng: null, starts_on: '2099-01-03', ends_on: '2099-01-04', opens_at: '10:00:00', closes_at: '18:00:00', place_id: null },
    { id: 'a', name: 'A', address: null, lat: null, lng: null, starts_on: '2099-01-01', ends_on: '2099-01-02', opens_at: '10:00:00', closes_at: '18:00:00', place_id: null },
  ],
};
const registration = (campaignId: string, status: string) => ({ campaignId, status }) as VendorCampaignRegistration;

function database(result: unknown) {
  const calls: unknown[][] = [];
  const chain: Record<string, unknown> = { then: (resolve: (value: unknown) => unknown) => Promise.resolve(result).then(resolve) };
  for (const method of ['select', 'in', 'eq', 'gt', 'order']) chain[method] = (...args: unknown[]) => { calls.push([method, ...args]); return chain; };
  return { db: { from: vi.fn(() => chain) } as unknown as SupabaseClient, calls };
}

it('returns paused events the shop still takes part in, closed for applications', async () => {
  const { db, calls } = database({ data: [row], error: null });
  const [event] = await getPausedVendorCampaigns(db, [registration('c1', 'approved'), registration('c2', 'withdrawn')]);
  expect(calls).toContainEqual(['in', 'id', ['c1']]);
  expect(calls).toContainEqual(['eq', 'status', 'paused']);
  expect(event).toMatchObject({ id: 'c1', isPaused: true, visibility: 'upcoming' });
  expect(event.locations.map((location) => [location.id, location.opensAt, location.intake])).toEqual([['a', '10:00', undefined], ['b', '10:00', undefined]]);
});

it('asks nothing when the shop has no open stall and reports a database error', async () => {
  const none = database({ data: [], error: null });
  expect(await getPausedVendorCampaigns(none.db, [registration('c2', 'removed')])).toEqual([]);
  expect(none.db.from).not.toHaveBeenCalled();
  await expect(getPausedVendorCampaigns(database({ data: null, error: { message: 'down' } }).db, [registration('c1', 'pending')])).rejects.toThrow('down');
});
