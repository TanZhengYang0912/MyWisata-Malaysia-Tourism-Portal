import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';

const mocks = vi.hoisted(() => ({ rpc: vi.fn(), refunds: vi.fn(), revalidate: vi.fn(), load: vi.fn(), notify: vi.fn() }));
vi.mock('@/lib/supabase/service', () => ({ createServiceClient: vi.fn() }));
vi.mock('@/lib/refunds/process-queued-event-refunds', () => ({ processQueuedEventRefunds: mocks.refunds }));
vi.mock('@/lib/cache/revalidate-catalogue', () => ({ revalidatePublicCatalogue: mocks.revalidate }));
vi.mock('@/lib/vendor-notifications/event-registration', () => ({ loadOpenEventRegistrations: mocks.load, notifyEventRegistrationOutcome: mocks.notify }));
import { cancelLocation, closeRegistration } from '@/lib/events/cancellations';

const db = { rpc: mocks.rpc } as unknown as SupabaseClient;

describe.each([
  ['cancelling a location', () => cancelLocation(db, 'location-1', 'Venue closed')],
  ['closing a stall', () => closeRegistration(db, 'registration-1', 'remove', 'Vendor left')],
])('%s', (_name, run) => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.rpc.mockResolvedValue({ error: null });
    mocks.load.mockResolvedValue([{ id: 'registration-1' }]);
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
    expect(mocks.notify).not.toHaveBeenCalled();
    expect(mocks.revalidate).not.toHaveBeenCalled();
  });
});

describe('telling the vendor', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.rpc.mockResolvedValue({ error: null });
    mocks.refunds.mockResolvedValue(null);
    mocks.load.mockResolvedValue([{ id: 'registration-1' }]);
  });

  it('sends the reason when the organiser cancels a location or removes a stall', async () => {
    await cancelLocation(db, 'location-1', 'Venue closed');
    await closeRegistration(db, 'registration-1', 'remove', 'Vendor left');
    expect(mocks.notify.mock.calls.map((call) => call.slice(1))).toEqual([
      [[{ id: 'registration-1' }], 'cancelled', 'Venue closed'],
      [[{ id: 'registration-1' }], 'removed', 'Vendor left'],
    ]);
  });

  it('sends nothing when the vendor withdraws', async () => {
    await closeRegistration(db, 'registration-1', 'withdraw', 'Cannot come');
    expect(mocks.load).not.toHaveBeenCalled();
    expect(mocks.notify.mock.calls.every((call) => call[1].length === 0)).toBe(true);
  });
});
