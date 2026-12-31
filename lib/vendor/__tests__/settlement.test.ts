import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { applyOrderPlatformFeeFloor, getVendorSettlements, runVendorSettlementMaintenance } from '@/lib/vendor/settlement';

function serviceFor(rows: unknown[], error: unknown = null) {
  const range = vi.fn(async (from: number, to: number) => ({ data: error ? null : rows.slice(from, Math.min(to + 1, from + 1000)), error }));
  const order = vi.fn(() => ({ order, range }));
  const eq = vi.fn(() => ({ order }));
  const select = vi.fn(() => ({ eq }));
  return { service: { from: vi.fn(() => ({ select })) } as never, eq };
}

function row(o: Record<string, unknown> = {}) {
  return {
    id: 's1',
    order_id: 'o1',
    gross_sen: 10000,
    platform_fee_sen: 1500,
    vendor_net_sen: 8500,
    platform_rate: 0.15,
    status: 'pending',
    hold_until: '2026-03-15T00:00:00.000Z',
    reversed_amount_sen: 0,
    created_at: '2026-03-05T00:00:00.000Z',
    orders: { display_id: 'MW-1001' },
    ...o,
  };
}

describe('getVendorSettlements', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-03-10T00:00:00.000Z'));
  });
  afterEach(() => vi.useRealTimers());

  it('buckets pending / confirmed / reversed and totals net of reversals', async () => {
    const { service } = serviceFor([
      row({ id: 'a', status: 'pending', vendor_net_sen: 8500 }),
      row({ id: 'b', status: 'confirmed', vendor_net_sen: 4000, hold_until: null }),
      row({ id: 'c', status: 'reversed', vendor_net_sen: 2000, reversed_amount_sen: 2000, hold_until: null }),
      row({ id: 'd', status: 'confirmed', vendor_net_sen: 5000, reversed_amount_sen: 1000, hold_until: null }),
    ]);
    const result = await getVendorSettlements(service, 'vendor-1');

    expect(result.totals.pendingSen).toBe(8500);
    expect(result.totals.clearedSen).toBe(4000 + (5000 - 1000));
    expect(result.totals.lifetimePlatformFeesSen).toBe(1500 * 3); // reversed row excluded
    expect(result.settlements.map((s) => s.status)).toEqual(['pending', 'confirmed', 'reversed', 'confirmed']);
  });

  it('derives clearsInDays from hold_until for pending rows only', async () => {
    const { service } = serviceFor([
      row({ id: 'a', status: 'pending', hold_until: '2026-03-15T00:00:00.000Z' }),
      row({ id: 'b', status: 'confirmed', hold_until: '2026-03-20T00:00:00.000Z' }),
    ]);
    const [a, b] = (await getVendorSettlements(service, 'vendor-1')).settlements;
    expect(a.clearsInDays).toBe(5);
    expect(b.clearsInDays).toBeNull();
  });

  it('scopes the query to the vendor and never reports a failed read as RM0', async () => {
    const { service, eq } = serviceFor([], { message: 'boom' });
    await expect(getVendorSettlements(service, 'vendor-9')).rejects.toThrow('boom');
    expect(eq).toHaveBeenCalledWith('vendor_id', 'vendor-9');
  });

  it('totals every settlement past the 1000-row response limit', async () => {
    const { service } = serviceFor(Array.from({ length: 2300 }, (_, index) => row({ id: `s${index}`, vendor_net_sen: 100 })));
    const result = await getVendorSettlements(service, 'vendor-1');
    expect(result.settlements).toHaveLength(2300);
    expect(result.totals.pendingSen).toBe(230_000);
  });

  it('uses DB aggregate totals and caps detail fetch at 200 rows when RPC succeeds', async () => {
    const limit = vi.fn(async (n: number) => ({ data: [row({ id: 'latest-1' })].slice(0, n), error: null }));
    const range = vi.fn();
    const order = vi.fn(() => ({ order, limit, range }));
    const eq = vi.fn(() => ({ order }));
    const select = vi.fn(() => ({ eq }));
    const rpc = vi.fn(async () => ({
      data: { pendingSen: 99_000, clearedSen: 250_000, lifetimePlatformFeesSen: 15_000 },
      error: null,
    }));
    const result = await getVendorSettlements({ from: vi.fn(() => ({ select })), rpc } as never, 'vendor-1');
    expect(rpc).toHaveBeenCalledWith('get_vendor_settlement_totals', { p_vendor_id: 'vendor-1' });
    expect(limit).toHaveBeenCalledWith(200);
    expect(range).not.toHaveBeenCalled();
    expect(result.totals).toEqual({ pendingSen: 99_000, clearedSen: 250_000, lifetimePlatformFeesSen: 15_000 });
    expect(result.settlements).toHaveLength(1);
  });
});

it('reports a failed settlement instead of claiming it succeeded', async () => {
  const { settleOrderVendorEarnings } = await import('@/lib/vendor/settlement');
  const result = await settleOrderVendorEarnings({ rpc: async () => ({ data: null, error: { message: 'temporary failure' } }) } as never, 'order');
  expect(result).toBe(false);
});

it('reports platform fee floor RPC failure to its caller', async () => {
  await expect(applyOrderPlatformFeeFloor({ rpc: async () => ({ data: null, error: { message: 'temporary failure' } }) } as never, 'order'))
    .resolves.toBe(false);
  await expect(applyOrderPlatformFeeFloor({ rpc: async () => ({ data: { adjusted: 0 }, error: null }) } as never, 'order'))
    .resolves.toBe(true);
});

it('counts a fee floor RPC failure in vendor maintenance', async () => {
  const service = {
    firstHoldQuery: true,
    from(table: string) {
      const chain: Record<string, unknown> = {};
      chain.select = () => chain;
      chain.eq = () => {
        if (table === 'order_settlements' && service.firstHoldQuery) {
          service.firstHoldQuery = false;
          return { order: () => ({ range: async () => ({ data: [{ order_id: 'order-1' }], error: null }) }) };
        }
        return chain;
      };
      chain.in = () => chain;
      chain.order = () => chain;
      chain.limit = async () => ({ data: [], error: null });
      return chain;
    },
    rpc: async (name: string) => {
      if (name === 'apply_order_platform_fee_floor') return { data: null, error: { message: 'temporary failure' } };
      return { data: name === 'recompute_vendor_fee_tiers' ? 0 : [], error: null };
    },
  };

  await expect(runVendorSettlementMaintenance(service as never)).resolves.toMatchObject({ failed: 1 });
});

it('separates simulated settlements from withdrawable totals', async () => {
  const { service } = serviceFor([row({ is_simulated: true })]);
  const result = await getVendorSettlements(service, 'vendor');
  expect(result.totals.pendingSen).toBe(0);
  expect(result.settlements[0]).toMatchObject({ isSimulated: true });
});
