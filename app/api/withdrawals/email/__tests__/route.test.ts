import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  getUser: vi.fn(),
  single: vi.fn(),
  enqueueWithdrawalEmail: vi.fn(),
}));

vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({
    auth: { getUser: mocks.getUser },
    from: () => ({
      select: () => ({
        eq: () => ({
          eq: () => ({
            single: mocks.single,
            maybeSingle: mocks.single,
          }),
        }),
      }),
    }),
  }),
}));

vi.mock('@/lib/email/events', () => ({
  enqueueWithdrawalEmail: mocks.enqueueWithdrawalEmail,
}));

import { POST } from '../route';

const userId = '11111111-1111-4111-8111-111111111111';
const withdrawalId = '22222222-2222-4222-8222-222222222222';

describe('POST /api/withdrawals/email', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getUser.mockResolvedValue({ data: { user: { id: userId } } });
    mocks.single.mockResolvedValue({
      data: { id: withdrawalId, user_id: userId, amount: 120, status: 'pending' },
      error: null,
    });
    mocks.enqueueWithdrawalEmail.mockResolvedValue(undefined);
  });

  it('rejects cross-origin requests', async () => {
    const response = await POST(new Request('http://localhost/api/withdrawals/email', {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: 'https://evil.example' },
      body: JSON.stringify({ withdrawal_id: withdrawalId }),
    }));
    expect(response.status).toBe(403);
    expect(mocks.enqueueWithdrawalEmail).not.toHaveBeenCalled();
  });

  it('rejects non-UUID withdrawal_id payloads before hitting Supabase', async () => {
    const response = await POST(new Request('http://localhost/api/withdrawals/email', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        origin: 'http://localhost',
        'sec-fetch-site': 'same-origin',
      },
      body: JSON.stringify({ withdrawal_id: 'not-a-uuid' }),
    }));
    expect(response.status).toBe(400);
    expect(mocks.single).not.toHaveBeenCalled();
  });

  it('queues email for an owned pending withdrawal on a same-origin request', async () => {
    const response = await POST(new Request('http://localhost/api/withdrawals/email', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        origin: 'http://localhost',
        'sec-fetch-site': 'same-origin',
      },
      body: JSON.stringify({ withdrawal_id: withdrawalId }),
    }));
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ queued: true });
    expect(mocks.enqueueWithdrawalEmail).toHaveBeenCalledWith({
      withdrawalId,
      userId,
      eventType: 'withdrawal_submitted',
      amountRm: 120,
    });
  });
});
