import { beforeEach, describe, expect, it, vi } from 'vitest';

const chain = vi.hoisted(() => {
  const builder = {} as Record<string, ReturnType<typeof vi.fn>>;
  for (const method of ['select', 'eq', 'in', 'not', 'or', 'order', 'abortSignal']) {
    builder[method] = vi.fn(() => builder);
  }
  builder.limit = vi.fn();
  return builder;
});

vi.mock('@/backend/supabase', () => ({
  supabase: {
    from: () => chain,
  },
}));

const { getVendorWalletTransactionPage, getWalletTransactions } = await import('@/backend/domains/commerce');

function makeRow(id: string, createdAt: string, index = 1) {
  return {
    id,
    user_id: 'user-1',
    wallet_id: 'wallet-1',
    order_id: null,
    orders: null,
    withdrawal_id: 'withdrawal-1',
    type: 'withdrawal_reserve',
    amount_sen: index * 100,
    bucket: 'earnings',
    direction: 'debit',
    note: 'Withdrawal requested',
    created_at: createdAt,
  };
}

describe('getWalletTransactions', () => {
  beforeEach(() => {
    for (const method of Object.values(chain)) method.mockReset();
    for (const method of ['select', 'eq', 'in', 'not', 'or', 'order', 'abortSignal']) {
      chain[method].mockImplementation(() => chain);
    }
  });

  it('maps ledger sen amounts and returns newest transactions first', async () => {
    chain.limit.mockResolvedValue({
      data: [{
        id: 'txn-1',
        user_id: 'user-1',
        wallet_id: 'wallet-1',
        order_id: 'order-1',
        orders: { display_id: "ORD-1061" },
        withdrawal_id: null,
        type: 'earnings',
        amount_sen: 1250,
        bucket: 'earnings',
        direction: 'credit',
        note: 'Completed order commission',
        created_at: '2026-07-31T10:00:00.000Z',
      }],
      error: null,
    });

    await expect(getWalletTransactions('user-1', 25)).resolves.toEqual([{
      id: 'txn-1',
      userId: 'user-1',
      walletId: 'wallet-1',
      orderId: 'order-1',
      orderReference: "ORD-1061",
      withdrawalId: null,
      type: 'earnings',
      amount: 12.5,
      bucket: 'earnings',
      direction: 'credit',
      note: 'Completed order commission',
      createdAt: '2026-07-31T10:00:00.000Z',
    }]);
    expect(chain.eq).toHaveBeenCalledWith('user_id', 'user-1');
    expect(chain.order).toHaveBeenCalledWith('created_at', { ascending: false });
    expect(chain.limit).toHaveBeenCalledWith(25);
  });

  it('filters vendor history in the database and returns a bounded first page with exact count', async () => {
    const rows = Array.from({ length: 26 }, (_, index) => {
      const id = `${String(index + 1).padStart(8, '0')}-1111-4111-8111-111111111111`;
      return makeRow(id, new Date(Date.UTC(2026, 11, 28, 12, 0, 0) - index * 60_000).toISOString(), index + 1);
    });
    chain.limit.mockResolvedValue({ data: rows, error: null, count: 42 });

    const page = await getVendorWalletTransactionPage('user-1', 'withdrawals', null);

    expect(chain.select).toHaveBeenCalledWith(expect.any(String), { count: 'exact' });
    expect(chain.eq).toHaveBeenCalledWith('user_id', 'user-1');
    expect(chain.in).toHaveBeenCalledWith('type', ['withdrawal_reserve', 'withdrawal_complete', 'withdrawal_cancel']);
    expect(chain.order).toHaveBeenNthCalledWith(1, 'created_at', { ascending: false });
    expect(chain.order).toHaveBeenNthCalledWith(2, 'id', { ascending: false });
    expect(chain.limit).toHaveBeenCalledWith(26);
    expect(page.transactions).toHaveLength(25);
    expect(page.totalCount).toBe(42);
    expect(page.hasMore).toBe(true);
    expect(page.nextCursor).toEqual({ createdAt: rows[24].created_at, id: rows[24].id });
  });

  it('continues with a stable created-at/id cursor and never loads an offset-sized prefix', async () => {
    const cursor = { createdAt: '2026-12-28T12:00:00.000Z', id: '00000001-1111-4111-8111-111111111111' };
    chain.limit.mockResolvedValue({ data: [makeRow('00000002-1111-4111-8111-111111111111', '2026-12-28T11:59:00.000Z')], error: null, count: null });

    const page = await getVendorWalletTransactionPage('user-1', 'all', cursor);

    expect(chain.select).toHaveBeenCalledWith(expect.any(String), {});
    expect(chain.or).toHaveBeenCalledWith(
      'created_at.lt.2026-12-28T12:00:00.000Z,and(created_at.eq.2026-12-28T12:00:00.000Z,id.lt.00000001-1111-4111-8111-111111111111)',
    );
    expect(chain.limit).toHaveBeenCalledWith(26);
    expect(page.totalCount).toBeNull();
    expect(page.hasMore).toBe(false);
    expect(page.nextCursor).toBeNull();
  });

  it('uses the existing non-withdrawal group for the earnings filter', async () => {
    chain.limit.mockResolvedValue({ data: [], error: null, count: 0 });

    await getVendorWalletTransactionPage('user-1', 'earnings', null);

    expect(chain.not).toHaveBeenCalledWith('type', 'in', '(withdrawal_reserve,withdrawal_complete,withdrawal_cancel)');
  });
});
