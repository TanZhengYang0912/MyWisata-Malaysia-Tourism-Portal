import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ auth: vi.fn(), service: vi.fn() }));
vi.mock('@/lib/supabase/server', () => ({ createClient: mocks.auth }));
vi.mock('@/lib/supabase/service', () => ({ createServiceClient: mocks.service }));
vi.mock('@/lib/vendor/workspace', () => ({
  getActiveVendorWorkspace: async () => ({ vendorId: 'vendor-a', vendorName: 'Example', vendorStatus: 'approved', role: manager ? 'outlet_manager' : 'vendor_owner', outletId: manager ? 'outlet-a' : null }),
}));
import { getVendorDashboardData } from '@/lib/vendor-dashboard';

type Row = Record<string, unknown>;
type Payment = { status: string; provider?: string; is_live?: boolean };
const live: Payment[] = [{ status: 'succeeded', provider: 'bank_transfer', is_live: true }];
const demo: Payment[] = [{ status: 'succeeded', provider: 'demo', is_live: false }];
const testPayment: Payment[] = [{ status: 'succeeded', provider: 'test-provider', is_live: false }];
function line(id: string, order: string, amount: number, payments: Payment[], status = 'paid', date = '2026-10-20T04:00:00Z'): Row {
  return { id, order_id: order, outlet_id: 'outlet-a', product_id: id, product_name: id, quantity: 1, line_total: amount, fulfil_status: 'pending', created_at: date, orders: { status, subtotal: amount, total_amount: amount, payments } };
}
function query(rows: Row[], calls: Array<[string, string, unknown]>) {
  let selected = rows;
  const nested = (row: Row, field: string): unknown => field.split('.').reduce<unknown>((value, key) => value && typeof value === 'object' ? (value as Row)[key] : undefined, row);
  const builder = {
    select: (_columns: string) => builder,
    eq: (field: string, value: unknown) => { calls.push(['eq', field, value]); selected = selected.filter(row => nested(row, field) === value); return builder; },
    in: (field: string, values: unknown[]) => { calls.push(['in', field, values]); selected = selected.filter(row => values.includes(nested(row, field))); return builder; },
    gte: (field: string, value: string) => { selected = selected.filter(row => String(nested(row, field)) >= value); return builder; },
    lte: (field: string, value: string) => { selected = selected.filter(row => String(nested(row, field)) <= value); return builder; },
    order: (_field: string, _options?: unknown) => builder,
    or: (_filter: string) => builder,
    is: (field: string, value: null) => { calls.push(['is', field, value]); selected = selected.filter(row => (nested(row, field) ?? null) === value); return builder; },
    not: (field: string, _operator: string, _value: null) => { selected = selected.filter(row => (nested(row, field) ?? null) !== null); return builder; },
    limit: (count: number) => { selected = selected.slice(0, count); return builder; },
    // PostgREST answers at most 1000 rows, whatever range is asked for.
    range: (from: number, to: number) => { selected = selected.slice(from, Math.min(to + 1, from + 1000)); return builder; },
    then: (resolve: (value: { data: Row[]; error: null }) => unknown) => Promise.resolve({ data: selected, error: null }).then(resolve),
  };
  return builder;
}

let rows: Row[];
let outlets: Row[];
let manager = false;
let loggedIn = true;
let reads: Array<{ table: string; calls: Array<[string, string, unknown]> }>;
beforeEach(() => {
  vi.useFakeTimers(); vi.setSystemTime(new Date('2026-10-31T04:00:00Z'));
  manager = false; loggedIn = true; reads = [];
  outlets = [{ id: 'outlet-a', vendor_id: 'vendor-a', name: 'Example — City', status: 'active' }];
  rows = [
    line('live-current', 'live-order', 100, live),
    { ...line('demo-a', 'demo-order', 30, demo), quantity: 2, orders: { status: 'paid', subtotal: 40, total_amount: 32, payments: demo } },
    { ...line('demo-b', 'demo-order', 10, demo), orders: { status: 'paid', subtotal: 40, total_amount: 32, payments: demo } },
    line('test-current', 'test-order', 10, testPayment, 'completed'),
    line('live-previous', 'live-prev', 50, live, 'paid', '2026-09-20T04:00:00Z'),
    line('demo-previous', 'demo-prev', 21, demo, 'paid', '2026-09-20T04:00:00Z'),
    ...['pending', 'failed', 'cancelled', 'refunded'].map(status => line(status, status, 999, demo, status)),
    line('unverified', 'unverified', 999, []),
    line('unknown', 'unknown', 999, [{ status: 'succeeded', provider: 'unknown' }]),
    line('mixed', 'mixed', 999, [...live, ...demo]),
    { ...line('other-vendor', 'other-vendor', 999, demo), outlet_id: 'outlet-foreign' },
  ];
  mocks.auth.mockImplementation(async () => ({
    auth: { getUser: async () => ({ data: { user: loggedIn ? { id: 'user-a' } : null } }) },
    from: () => query([], []),
  }));
  mocks.service.mockImplementation(() => ({ from: (table: string) => {
    const calls: Array<[string, string, unknown]> = [];
    reads.push({ table, calls });
    return query(table === 'outlets' ? outlets : table === 'order_items' ? rows : [], calls);
  } }));
});
afterEach(() => { vi.useRealTimers(); vi.clearAllMocks(); });

describe('dashboard sales selection through the existing scoped aggregation', () => {
  it('defaults to live totals and consistently isolates test/demo amounts across every sales output', async () => {
    const actual = await getVendorDashboardData('30d');
    const liveReadCount = reads.length;
    reads = [];
    const simulated = await getVendorDashboardData('30d', undefined, 'demo');
    expect(actual?.stats.totalRevenue).toBe(100);
    expect(actual?.topSelling.map(row => row.name)).toEqual(['live-current']);
    expect(actual?.chart.reduce((sum, row) => sum + row.revenue, 0)).toBe(100);
    expect(simulated?.salesMode).toBe('demo');
    expect(simulated?.stats).toMatchObject({ totalRevenue: 42, revenueGrowth: 100, simulatedRevenue: 42, simulatedOrders: 2 });
    expect(simulated?.chart.reduce((sum, row) => sum + row.revenue, 0)).toBe(42);
    expect(simulated?.chart.reduce((sum, row) => sum + row.orders, 0)).toBe(2);
    expect(simulated?.totalProductSales).toBe(42);
    expect(simulated?.totalOutletSales).toBe(42);
    expect(simulated?.salesByProduct.find(row => row.name === 'demo-a')?.revenue).toBe(24);
    expect(simulated?.topSelling[0]).toMatchObject({ name: 'demo-a', quantity: 2, revenue: 24 });
    expect(simulated?.stats.totalOrders).toBe(actual?.stats.totalOrders);
    expect(simulated?.stats.pendingOrders).toBe(actual?.stats.pendingOrders);
    expect(reads).toHaveLength(liveReadCount);
    // Every read is bounded: outlet lines by the owner's outlets, event lines by the shop.
    expect(reads.filter(read => read.table === 'order_items').every(read => read.calls.some(([op, field, values]) => (op === 'in' && field === 'outlet_id' && JSON.stringify(values) === '["outlet-a"]') || (op === 'eq' && field === 'vendor_id' && values === 'vendor-a')))).toBe(true);
  });

  it('keeps outlet managers restricted to assigned outlets in demo mode', async () => {
    manager = true;
    outlets.push({ id: 'outlet-b', vendor_id: 'vendor-a', name: 'Unassigned', status: 'active' });
    rows.push({ ...line('unassigned', 'unassigned', 900, demo), outlet_id: 'outlet-b' });
    const result = await getVendorDashboardData('30d', undefined, 'demo');
    expect(result?.role).toBe('outlet_manager');
    expect(result?.stats.totalRevenue).toBe(42);
    expect(result?.topSelling.some(row => row.name === 'unassigned')).toBe(false);
    expect(reads.filter(read => read.table === 'order_items').every(read => read.calls.some(([op, field, values]) => op === 'in' && field === 'outlet_id' && JSON.stringify(values) === '["outlet-a"]'))).toBe(true);
  });

  it('counts event sales, which have no outlet, for the owner but not for an outlet manager', async () => {
    const event = { ...line('event-cake', 'event-order', 30, demo, 'paid', '2026-10-30T04:00:00Z'), outlet_id: null, vendor_id: 'vendor-a', event_location_id: 'location-a' };
    const before = (await getVendorDashboardData('30d', undefined, 'demo'))!.stats.totalOrders;
    rows.push(event, { ...event, id: 'other-shop', order_id: 'other-shop', vendor_id: 'vendor-b', line_total: 500 });

    const owner = await getVendorDashboardData('30d', undefined, 'demo');
    expect(owner?.stats.totalRevenue).toBe(72);
    expect(owner?.stats.totalOrders).toBe(before + 1);
    expect(owner?.recentTransactions.find(order => order.order_id === 'event-order')).toMatchObject({ outlet_name: 'Event sales', outlet_id: undefined });
    // The one outlet keeps only its own sales.
    expect(owner?.outlets[0]).toMatchObject({ id: 'outlet-a', revenue: 42 });

    manager = true;
    const assigned = await getVendorDashboardData('30d', undefined, 'demo');
    expect(assigned?.stats.totalRevenue).toBe(42);
  });

  it('respects custom dates and excludes orders outside the selected period', async () => {
    const result = await getVendorDashboardData('custom', { from: '2026-10-21', to: '2026-10-22' }, 'demo');
    expect(result?.stats.totalRevenue).toBe(0);
    expect(result?.chart).toEqual([]);
    expect(result?.topSelling).toEqual([]);
  });

  it('does not access service data without an authenticated user', async () => {
    loggedIn = false;
    expect(await getVendorDashboardData('30d', undefined, 'demo')).toBeNull();
    expect(mocks.service).not.toHaveBeenCalled();
  });

  it('returns null averageOrderGrowth when current or previous period has no paid orders, and aligns salesOrders with salesMode', async () => {
    // Only previous-period live sales exist; current period has zero live sales (plus cancelled/demo noise).
    rows = [
      line('live-previous', 'live-prev', 100, live, 'paid', '2026-09-20T04:00:00Z'),
      line('cancelled-now', 'cancelled-now', 50, live, 'cancelled', '2026-10-20T04:00:00Z'),
      line('demo-now', 'demo-now', 40, demo, 'paid', '2026-10-20T04:00:00Z'),
    ];
    const emptyCurrent = await getVendorDashboardData('30d', undefined, 'live');
    expect(emptyCurrent?.stats.totalRevenue).toBe(0);
    expect(emptyCurrent?.stats.revenueGrowth).toBe(-100);
    expect(emptyCurrent?.stats.salesOrders).toBe(0);
    expect(emptyCurrent?.stats.salesOrdersGrowth).toBe(-100);
    expect(emptyCurrent?.stats.averageOrder).toBe(0);
    expect(emptyCurrent?.stats.averageOrderGrowth).toBeNull();

    // Current period has live sales; previous period had none -> no fabricated +100% baseline.
    rows = [
      { ...line('live-now', 'live-now', 80, live, 'paid', '2026-10-20T04:00:00Z'), slot_starts_at: '2026-10-22T02:00:00Z' },
      { ...line('cancelled-slot', 'cancelled-slot', 80, live, 'cancelled', '2026-10-20T04:00:00Z'), slot_starts_at: '2026-10-22T02:00:00Z' },
    ];
    const noPrior = await getVendorDashboardData('30d', undefined, 'live');
    expect(noPrior?.stats.salesOrders).toBe(1);
    expect(noPrior?.stats.revenueGrowth).toBeNull();
    expect(noPrior?.stats.salesOrdersGrowth).toBeNull();
    expect(noPrior?.stats.averageOrderGrowth).toBeNull();
    expect(noPrior?.stats.bookingItems).toBe(1);
  });

  it('compares today against yesterday same time-of-day window instead of yesterday evening', async () => {
    // System time is 2026-10-31T04:00:00Z = 2026-10-31 12:00 MYT (12 hours elapsed today).
    // Yesterday 00:00..12:00 MYT is 2026-10-29T16:00:00Z..2026-10-30T04:00:00Z.
    // Yesterday evening 20:00 MYT is 2026-10-30T12:00:00Z and must NOT be counted in previous period.
    rows = [
      line('today-morning', 'today-1', 100, live, 'paid', '2026-10-31T01:00:00Z'),
      line('yesterday-morning', 'yest-am', 50, live, 'paid', '2026-10-30T01:00:00Z'),
      line('yesterday-evening', 'yest-pm', 500, live, 'paid', '2026-10-30T12:00:00Z'),
    ];
    const today = await getVendorDashboardData('today', undefined, 'live');
    expect(today?.stats.totalRevenue).toBe(100);
    expect(today?.stats.revenueGrowth).toBe(100);
    expect(today?.stats.salesOrders).toBe(1);
    expect(today?.stats.salesOrdersGrowth).toBe(0);
  });
});
