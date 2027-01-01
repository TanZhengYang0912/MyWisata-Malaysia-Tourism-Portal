import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  requireStaffPermission: vi.fn(),
  readReviewQueue: vi.fn(),
  reviewQueueQuery: vi.fn(),
  serviceFrom: vi.fn(),
  serviceRpc: vi.fn(),
  findCollectedLines: vi.fn(),
}));

vi.mock('@/lib/staff-permissions/server', () => ({
  requireStaffPermission: mocks.requireStaffPermission,
}));
vi.mock('@/lib/admin/review-queue', () => ({
  readReviewQueue: mocks.readReviewQueue,
  reviewQueueQuery: mocks.reviewQueueQuery,
}));
vi.mock('@/lib/supabase/service', () => ({
  createServiceClient: vi.fn(() => ({
    from: mocks.serviceFrom,
    rpc: mocks.serviceRpc,
  })),
}));

vi.mock('@/lib/admin/refund-collection', () => ({ findCollectedLines: mocks.findCollectedLines }));

import { GET } from '../route';

function rowsBuilder(data: unknown[]) {
  const result = Promise.resolve({ data, error: null });
  const builder: Record<string, unknown> = {};
  for (const method of ['select', 'in', 'order']) builder[method] = vi.fn(() => builder);
  builder.then = result.then.bind(result);
  return builder;
}

describe('GET /api/admin/refunds external amount calculation', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.requireStaffPermission.mockResolvedValue({ user: { id: 'admin-me' }, response: null });
    mocks.reviewQueueQuery.mockReturnValue({ success: true, data: { page: 1, pageSize: 15 } });
    mocks.readReviewQueue.mockResolvedValue({
      data: { page: 1, total: 2, totalPages: 1, items: [{ id: 'r-unsnap' }, { id: 'r-snap' }] },
      error: null,
    });
    mocks.serviceRpc.mockResolvedValue({ data: {}, error: null });
    mocks.findCollectedLines.mockResolvedValue({ lines: new Map([['o-2', [{ name: 'Item', quantity: 1, vendor: 'Shop', collectedAt: null }]]]), error: null });
  });

  it('uses total amount for un-snapshotted external refunds and preserves 0 for snapshotted wallet splits', async () => {
    mocks.serviceFrom.mockReturnValue(rowsBuilder([
      {
        id: 'r-unsnap',
        order_id: 'o-1',
        amount: 120,
        reason: 'Event cancelled',
        reason_code: 'other',
        status: 'pending',
        provider_refund_id: null,
        manual_reference: null,
        wallet_topup_sen: 0,
        wallet_earnings_sen: 0,
        external_amount_sen: 0,
        funding_snapshot_at: null,
        provider_failure_code: null,
        provider_failure_message: null,
        attempt_count: 0,
        created_at: '2026-12-01T00:00:00Z',
        updated_at: '2026-12-01T00:00:00Z',
        payments: { method: 'mock_card', provider: 'platform' },
        orders: { display_id: 'ORD-001' },
      },
      {
        id: 'r-snap',
        order_id: 'o-2',
        amount: 50,
        reason: 'Schedule change',
        reason_code: 'schedule_change',
        status: 'pending',
        provider_refund_id: null,
        manual_reference: null,
        wallet_topup_sen: 5000,
        wallet_earnings_sen: 0,
        external_amount_sen: 0,
        funding_snapshot_at: '2026-12-01T01:00:00Z',
        provider_failure_code: null,
        provider_failure_message: null,
        attempt_count: 0,
        created_at: '2026-12-01T00:00:00Z',
        updated_at: '2026-12-01T00:00:00Z',
        payments: { method: 'wallet_split', provider: 'platform_wallet' },
        orders: { display_id: 'ORD-002' },
      },
    ]));

    const res = await GET(new Request('http://localhost/api/admin/refunds'));
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.data.refunds).toEqual([
      expect.objectContaining({ id: 'r-unsnap', externalAmountSen: 12000, fundingSnapshotted: false }),
      expect.objectContaining({ id: 'r-snap', externalAmountSen: 0, fundingSnapshotted: true }),
    ]);
    expect(json.data.refunds.map((refund: { collected: unknown[] }) => refund.collected.length)).toEqual([0, 1]);
    expect(mocks.findCollectedLines).toHaveBeenCalledWith(expect.anything(), ['o-1', 'o-2']);
  });

  describe('review state', () => {
    const past = '2020-01-01T00:00:00Z';
    const future = '2999-01-01T00:00:00Z';
    const held = (by: string, name: string | null) => ({ review_claimed_at: past, review_claimed_by: by, claimed_by: { full_name: name } });

    it.each([
      ['free', {}, true, null],
      ['open automatic attempt', { provider_attempt_id: 'attempt-1' }, false, null],
      ['held by me', held('admin-me', 'Me'), false, null],
      ['held by another admin', held('admin-other', 'Aina'), false, 'Aina'],
      ['held by another admin with an attempt', { ...held('admin-other', 'Aina'), provider_attempt_id: 'attempt-1' }, false, 'Aina'],
      ['held by another admin without a name', held('admin-other', null), false, 'admin-other'],
      ['held by another admin with a blank name', held('admin-other', ' '), false, 'admin-other'],
      ['event compensation', { refund_scope: 'event_payment_compensation' }, false, null],
      ['active job lease', { auto_process_lease_until: future }, false, null],
      ['ended job lease', { auto_process_lease_until: past }, true, null],
      ['Stripe refund exists', { provider_refund_id: 're_1' }, false, null],
      ['already processed', { ...held('admin-other', 'Aina'), status: 'processed' }, false, null],
      ['already rejected', { status: 'rejected' }, false, null],
    ])('%s', async (_name, overrides, canReject, lockedBy) => {
      const builder = rowsBuilder([{
        id: 'r-1', order_id: 'o-1', amount: 50, status: 'pending', refund_scope: 'order', provider_refund_id: null,
        review_claimed_at: null, review_claimed_by: null, provider_attempt_id: null, auto_process_lease_until: null,
        claimed_by: null, payments: null, orders: null, ...overrides,
      }]);
      mocks.serviceFrom.mockReturnValue(builder);

      const { data } = await (await GET(new Request('http://localhost/api/admin/refunds'))).json();

      expect(data.refunds[0]).toMatchObject({ canReject, lockedBy });
      const columns = String((builder.select as ReturnType<typeof vi.fn>).mock.calls[0][0]);
      for (const column of ['review_claimed_at', 'review_claimed_by', 'provider_attempt_id', 'refund_scope', 'auto_process_lease_until',
        'users!refunds_review_claimed_by_fkey(full_name)']) expect(columns).toContain(column);
    });
  });

  it('keeps the summary cards on the whole queue while the list is filtered', async () => {
    mocks.reviewQueueQuery.mockReturnValue({ success: true, data: { page: 1, pageSize: 15, status: 'processed', search: '' } });
    mocks.readReviewQueue
      .mockResolvedValueOnce({ data: { items: [], total: 0, summary: { pendingCount: 0 } }, error: null })
      .mockResolvedValueOnce({ data: { items: [], total: 4, summary: { pendingCount: 4, pendingValue: 80 } }, error: null });

    const response = await GET(new Request('https://example.test/api/admin/refunds?status=processed'));
    const { data } = await response.json();

    expect(data.total).toBe(0);
    expect(data.summary).toEqual({ pendingCount: 4, pendingValue: 80 });
    expect(mocks.readReviewQueue).toHaveBeenLastCalledWith(expect.anything(), 'refunds', { page: 1, pageSize: 15, search: '' });
  });
});
