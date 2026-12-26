import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ after: vi.fn(), process: vi.fn(), enqueue: vi.fn() }));
vi.mock('next/server', () => ({ after: mocks.after }));
vi.mock('@/lib/email/outbox', () => ({ processEmailOutbox: mocks.process, enqueueEmail: mocks.enqueue }));
vi.mock('@/lib/supabase/service', () => ({
  createServiceClient: () => ({ from: () => ({ select: () => ({ eq: () => ({ single: async () => ({ data: { email: 'owner@example.test' }, error: null }) }) }) }) }),
}));
import { enqueueVendorEmail } from '@/lib/email/events';

const input = { userId: 'user-a', eventKey: 'order:1', eventType: 'vendor_order_update', vendorName: 'Shop', occurredAt: '2026-10-01T00:00:00Z' } as Parameters<typeof enqueueVendorEmail>[0];

describe('queued mail does not hold up the response', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.process.mockResolvedValue({ sent: 0, failed: 0, reviewRequired: 0 });
  });

  it('queues the mail and leaves sending to run after the response', async () => {
    await enqueueVendorEmail(input);
    expect(mocks.enqueue).toHaveBeenCalledTimes(1);
    expect(mocks.process).not.toHaveBeenCalled();
    await mocks.after.mock.calls[0][0]();
    expect(mocks.process).toHaveBeenCalledWith(10);
  });

  it('keeps claiming until the queue is empty, because only two sends may run at once', async () => {
    mocks.process
      .mockResolvedValueOnce({ sent: 2, failed: 0, reviewRequired: 0 })
      .mockResolvedValueOnce({ sent: 1, failed: 0, reviewRequired: 0 });
    await enqueueVendorEmail(input);
    await mocks.after.mock.calls[0][0]();
    expect(mocks.process).toHaveBeenCalledTimes(3);
  });

  it('stops after a few batches when mail keeps arriving', async () => {
    mocks.process.mockResolvedValue({ sent: 2, failed: 0, reviewRequired: 0 });
    await enqueueVendorEmail(input);
    await mocks.after.mock.calls[0][0]();
    expect(mocks.process).toHaveBeenCalledTimes(5);
  });

  it('sends straight away outside a request, where after() throws', async () => {
    mocks.after.mockImplementationOnce(() => { throw new Error('outside a request scope'); });
    await enqueueVendorEmail(input);
    expect(mocks.process).toHaveBeenCalledWith(10);
  });
});
