import { beforeEach, describe, expect, it, vi } from 'vitest';

const QUEUE_ID = '11111111-1111-4111-8111-111111111111';

const mocks = vi.hoisted(() => ({
  requireStaffPermission: vi.fn(),
  dbRpc: vi.fn(),
  serviceRpc: vi.fn(),
}));

vi.mock('@/lib/staff-permissions/server', () => ({
  requireStaffPermission: mocks.requireStaffPermission,
}));
vi.mock('@/lib/supabase/service', () => ({
  createServiceClient: vi.fn(() => ({ rpc: mocks.serviceRpc })),
}));

import { POST } from '../route';

function postRequest(body: Record<string, unknown>) {
  return new Request('https://mylawatan.example/api/admin/withdrawals/recovery-queue', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}

describe('POST /api/admin/withdrawals/recovery-queue', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.requireStaffPermission.mockResolvedValue({
      db: { rpc: mocks.dbRpc },
      user: { id: 'admin-1' },
      response: null,
    });
    mocks.dbRpc.mockResolvedValue({ data: true, error: null });
  });

  it('returns 404 when the recovery queue item does not exist', async () => {
    mocks.serviceRpc.mockResolvedValue({
      error: { code: 'P0002', message: 'recovery_event_not_found' },
    });

    const response = await POST(postRequest({
      queueId: QUEUE_ID,
      note: 'Verified no matching payout event exists',
    }));

    expect(response.status).toBe(404);
    await expect(response.json()).resolves.toMatchObject({ data: null, error: { code: 'NOT_FOUND' } });
  });

  it('returns 503 for unexpected DB errors', async () => {
    mocks.serviceRpc.mockResolvedValue({
      error: { code: '57014', message: 'statement timeout' },
    });

    const response = await POST(postRequest({
      queueId: QUEUE_ID,
      note: 'Verified no matching payout event exists',
    }));

    expect(response.status).toBe(503);
  });

  it('returns 200 when resolution succeeds or is idempotently already resolved', async () => {
    mocks.serviceRpc.mockResolvedValue({ error: null });

    const response = await POST(postRequest({
      queueId: QUEUE_ID,
      note: 'Reconciled manually against Stripe dashboard',
    }));

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ data: { resolved: true, queueId: QUEUE_ID }, error: null });
  });
});
