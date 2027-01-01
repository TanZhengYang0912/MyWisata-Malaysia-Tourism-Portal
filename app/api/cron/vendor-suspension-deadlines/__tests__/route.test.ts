import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ rpc: vi.fn(), emit: vi.fn(), refunds: vi.fn(), revalidate: vi.fn(), start: vi.fn(), finish: vi.fn() }));
const jobRuns = {
  insert: (row: unknown) => ({ select: () => ({ single: async () => mocks.start(row) }) }),
  update: (row: unknown) => ({ eq: async () => mocks.finish(row) }),
  delete: () => ({ eq: () => ({ lt: async () => ({ error: null }) }) }),
};
vi.mock('@/lib/supabase/service', () => ({ createServiceClient: () => ({ rpc: mocks.rpc, from: () => jobRuns }) }));
vi.mock('@/lib/vendor-notifications/emit', () => ({ emitVendorNotification: mocks.emit }));
vi.mock('@/lib/refunds/process-queued-event-refunds', () => ({ processQueuedEventRefunds: mocks.refunds }));
vi.mock('@/lib/cache/revalidate-catalogue', () => ({ revalidatePublicCatalogue: mocks.revalidate }));

import { GET } from '../route';

const empty = { released: [], suspended: [], informationReminders: [], failed: [] };
const run = (authorization = 'Bearer cron-test') => GET(new Request('http://localhost/api/cron/vendor-suspension-deadlines', { headers: { authorization } }));

describe('vendor suspension deadlines job', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv('CRON_SECRET', 'cron-test');
    mocks.emit.mockResolvedValue({ notificationIds: [], recipientIds: [] });
    mocks.refunds.mockResolvedValue({ processed: 0, error: null });
    mocks.rpc.mockResolvedValue({ data: empty, error: null });
    mocks.start.mockReturnValue({ data: { id: 'run' }, error: null });
    mocks.finish.mockReturnValue({ error: null });
  });
  afterEach(() => vi.unstubAllEnvs());

  it('needs the scheduler secret', async () => {
    const response = await run('Bearer wrong');
    expect(response.status).toBe(401);
    expect((await response.json()).error).toMatchObject({ code: 'UNAUTHORIZED', message: 'Unauthorized' });
    expect(mocks.rpc).not.toHaveBeenCalled();
    expect(mocks.start).not.toHaveBeenCalled();
  });

  it('answers 401 when no secret is set, and checks it like the other jobs', async () => {
    vi.stubEnv('CRON_SECRET', '');
    expect((await run('Bearer ')).status).toBe(401);
    vi.stubEnv('CRON_SECRET', ' cron-test ');
    expect((await run()).status).toBe(200);
  });

  it('records one run with numbers only', async () => {
    mocks.rpc.mockResolvedValue({ data: { ...empty, suspended: [{ vendorId: 'v1', vendorName: 'A', suspendedAtMs: 1, reason: 'x' }] }, error: null });
    const response = await run();
    expect((await response.json()).data).toEqual({ suspended: 1, released: 0, reminders: 0 });
    expect(mocks.start.mock.calls).toEqual([[{ job_key: 'vendor_suspension_deadlines' }]]);
    expect(mocks.finish.mock.calls).toEqual([[expect.objectContaining({ status: 'succeeded', result_counts: { suspended: 1, released: 0, reminders: 0 } })]]);
  });

  it('runs nothing and says so when the run cannot be recorded', async () => {
    mocks.start.mockReturnValue({ data: null, error: { message: 'down' } });
    const response = await run();
    expect(response.status).toBe(500);
    expect((await response.json()).error.code).toBe('DEADLINES_FAILED');
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it('shows a run whose result could not be recorded as failed', async () => {
    mocks.finish.mockReturnValue({ error: { message: 'down' } });
    const response = await run();
    expect(response.status).toBe(500);
    expect((await response.json()).error.code).toBe('DEADLINES_FAILED');
  });

  it('answers 503 when the database cannot run', async () => {
    mocks.rpc.mockResolvedValue({ data: null, error: { message: 'down' } });
    const response = await run();
    expect(response.status).toBe(503);
    expect((await response.json()).error).toMatchObject({ code: 'DEADLINES_UNAVAILABLE', message: 'Vendor deadlines could not run' });
    expect(mocks.finish.mock.calls).toEqual([[expect.objectContaining({ status: 'failed', result_counts: {} })]]);
  });

  it('does nothing else when nothing is due', async () => {
    expect((await run()).status).toBe(200);
    expect(mocks.emit).not.toHaveBeenCalled();
    expect(mocks.refunds).not.toHaveBeenCalled();
    expect(mocks.revalidate).not.toHaveBeenCalled();
  });

  it('tells a banned shop why, with the same key on every run', async () => {
    mocks.rpc.mockResolvedValue({ data: { ...empty, suspended: [{ vendorId: 'v1', vendorName: 'Mei Bakery', suspendedAtMs: 1798000000000, reason: 'Requested documents were not sent within 7 days.' }] }, error: null });
    await run();
    await run();
    expect(mocks.emit).toHaveBeenCalledTimes(2);
    for (const [input] of mocks.emit.mock.calls) {
      expect(input).toMatchObject({ eventKey: 'vendor:suspend:v1:1798000000000', type: 'vendor_suspended', body: 'Requested documents were not sent within 7 days.', link: '/vendor/suspension', email: true });
    }
  });

  it('refunds and reports a stall that was removed', async () => {
    mocks.rpc.mockResolvedValue({ data: { ...empty, released: [{ registrationId: 'r1', vendorId: 'v1', campaignId: 'c1', eventTitle: 'Food Fair' }] }, error: null });
    expect((await run()).status).toBe(200);
    expect(mocks.refunds).toHaveBeenCalledOnce();
    expect(mocks.emit).toHaveBeenCalledWith(expect.objectContaining({ eventKey: 'vendor:stall-released:r1', type: 'vendor_stall_removed', metadata: expect.objectContaining({ eventTitle: 'Food Fair' }) }));
  });

  it('reminds a shop with the Malaysian date it must send documents by', async () => {
    mocks.rpc.mockResolvedValue({ data: { ...empty, informationReminders: [{ vendorId: 'v1', vendorName: 'Mei Bakery', dueAtMs: Date.parse('2027-01-04T17:00:00Z') }] }, error: null });
    await run();
    expect(mocks.emit).toHaveBeenCalledWith(expect.objectContaining({
      eventKey: `vendor:information-reminder:v1:${Date.parse('2027-01-04T17:00:00Z')}`, link: '/vendor/profile', body: expect.stringContaining('5 Jan 2027'),
    }));
  });

  it('still sends the rest when one shop failed, then shows the run as failed', async () => {
    mocks.rpc.mockResolvedValue({ data: { ...empty,
      suspended: [{ vendorId: 'v1', vendorName: 'A', suspendedAtMs: 1, reason: 'x' }, { vendorId: 'v2', vendorName: 'B', suspendedAtMs: 2, reason: 'y' }],
      failed: [{ vendorId: 'v3', step: 'release' }] }, error: null });
    mocks.emit.mockRejectedValueOnce(new Error('mail down'));
    const response = await run();
    expect(response.status).toBe(500);
    expect(mocks.emit).toHaveBeenCalledTimes(2);
    expect(await response.json()).toEqual({
      data: { suspended: 2, released: 0, reminders: 0, failed: [{ vendorId: 'v3', step: 'release' }, { vendorId: 'v1', step: 'notice' }] },
      error: { code: 'DEADLINES_INCOMPLETE', message: 'Some vendor deadlines failed', requestId: expect.any(String) },
    });
    expect(mocks.finish.mock.calls).toEqual([[expect.objectContaining({ status: 'failed', result_counts: {} })]]);
  });
});
