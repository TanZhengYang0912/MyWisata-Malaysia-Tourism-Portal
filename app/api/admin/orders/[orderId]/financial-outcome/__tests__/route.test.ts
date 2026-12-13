import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  getUser: vi.fn(),
  rpc: vi.fn(),
  from: vi.fn(),
  assurance: vi.fn(),
}));

vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({
    auth: { getUser: mocks.getUser },
    rpc: mocks.rpc,
    from: mocks.from,
  }),
}));
vi.mock('@/lib/auth/staff-assurance', () => ({
  requireStaffAssurance: mocks.assurance,
}));

const { POST } = await import('../route');

function query(data: unknown, error: unknown = null) {
  const builder: Record<string, unknown> = {};
  for (const method of ['select', 'eq', 'is', 'in', 'limit']) {
    builder[method] = vi.fn(() => builder);
  }
  builder.maybeSingle = vi.fn(async () => ({ data, error }));
  return builder;
}

function makeRequest(body: unknown) {
  return new Request('http://localhost/api/admin/orders/order-1/financial-outcome', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}

describe('POST /api/admin/orders/[orderId]/financial-outcome', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getUser.mockResolvedValue({ data: { user: { id: 'admin-1' } } });
    mocks.assurance.mockResolvedValue(null);
    mocks.rpc.mockResolvedValue({ data: 1, error: null });
    mocks.from.mockImplementation((table: string) =>
      table === 'users'
        ? query({ id: 'admin-1', status: 'active' })
        : query({ role_id: 'role-1', vendor_id: null, outlet_id: null }),
    );
  });

  it('denies suspended or vendor-scoped admin accounts', async () => {
    mocks.from.mockImplementation((table: string) =>
      table === 'users' ? query({ id: 'admin-1', status: 'suspended' }) : query({ role_id: 'role-1' }),
    );
    expect((await POST(makeRequest({ outcome: 'fraud', reason: 'Confirmed chargeback fraud' }), { params: Promise.resolve({ orderId: 'order-1' }) })).status).toBe(403);

    mocks.from.mockImplementation((table: string) =>
      table === 'users' ? query({ id: 'admin-1', status: 'active' }) : query(null),
    );
    expect((await POST(makeRequest({ outcome: 'fraud', reason: 'Confirmed chargeback fraud' }), { params: Promise.resolve({ orderId: 'order-1' }) })).status).toBe(403);
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it('fails closed with 503 when role verification cannot reach the database', async () => {
    mocks.from.mockImplementation((table: string) =>
      table === 'users'
        ? query(null, { message: 'db offline' })
        : query({ role_id: 'role-1' }),
    );
    const response = await POST(makeRequest({ outcome: 'fraud', reason: 'Confirmed chargeback fraud' }), { params: Promise.resolve({ orderId: 'order-1' }) });
    expect(response.status).toBe(503);
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it('rejects non-UUID order IDs and forwards the audit reason on valid requests', async () => {
    const invalid = await POST(
      makeRequest({ outcome: 'fraud', reason: 'Confirmed chargeback fraud' }),
      { params: Promise.resolve({ orderId: 'order-1' }) },
    );
    expect(invalid.status).toBe(422);
    expect(mocks.rpc).not.toHaveBeenCalled();

    const orderId = '55555555-5555-4555-8555-555555555555';
    const valid = await POST(
      makeRequest({ outcome: 'fraud', reason: 'Confirmed chargeback fraud' }),
      { params: Promise.resolve({ orderId }) },
    );
    expect(valid.status).toBe(200);
    expect(mocks.rpc).toHaveBeenCalledWith('mark_order_financial_outcome', {
      p_order_id: orderId,
      p_status: 'fraud',
      p_actor_id: 'admin-1',
      p_provider_event_id: null,
      p_reason: 'Confirmed chargeback fraud',
    });
  });
});
