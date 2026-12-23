import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';

const mocks = vi.hoisted(() => ({ rpc: vi.fn(), refunds: vi.fn(), revalidate: vi.fn() }));
vi.mock('@/lib/supabase/service', () => ({ createServiceClient: vi.fn() }));
vi.mock('@/lib/refunds/process-queued-event-refunds', () => ({ processQueuedEventRefunds: mocks.refunds }));
vi.mock('@/lib/cache/revalidate-catalogue', () => ({ revalidatePublicCatalogue: mocks.revalidate }));
import { cancelLocation, closeRegistration } from '@/lib/events/cancellations';

const db = { rpc: mocks.rpc } as unknown as SupabaseClient;

describe.each([
  ['cancelling a location', () => cancelLocation(db, 'location-1', 'Venue closed')],
  ['closing a stall', () => closeRegistration(db, 'registration-1', 'remove', 'Vendor left')],
])('%s', (_name, run) => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.rpc.mockResolvedValue({ error: null });
  });

  it('clears the public event list before refunds run, even when they fail', async () => {
    mocks.refunds.mockImplementation(async () => {
      expect(mocks.revalidate).toHaveBeenCalled();
      throw new Error('provider down');
    });

    expect((await run()).status).toBe(200);
    expect(mocks.refunds).toHaveBeenCalledOnce();
    expect(mocks.revalidate.mock.calls).toEqual([[{ promotions: true }]]);
  });

  it('leaves the list alone when nothing was cancelled', async () => {
    mocks.rpc.mockResolvedValue({ error: { message: 'already_cancelled' } });

    expect((await run()).status).toBe(409);
    expect(mocks.revalidate).not.toHaveBeenCalled();
  });
});
