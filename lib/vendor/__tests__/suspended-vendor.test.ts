import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('@/backend/supabase', () => ({ supabase: {} }));
const mocks = vi.hoisted(() => ({ createClient: vi.fn(), createServiceClient: vi.fn() }));
vi.mock('@/lib/supabase/server', () => ({ createClient: mocks.createClient }));
vi.mock('@/lib/supabase/service', () => ({ createServiceClient: mocks.createServiceClient }));

import { getActivities } from '@/backend/domains/catalogue';
import { resolveVendorForUser } from '@/lib/affiliate/vendor-share-stats';
import { validateAndPriceCartAdd } from '@/lib/cart/server-validation';
import { loadCustomerActivePassOverview } from '@/lib/customer/customer-pass-aggregator';
import { getVendorDashboardData } from '@/lib/vendor-dashboard';
import { getVendorAnalyticsData } from '@/lib/vendor/analytics';
import { resolveVendorScope } from '@/lib/vendor/revenue-assistant';

type Row = Record<string, unknown>;
const ID = '1d4057cf-c821-4b05-a454-61dbdc42d32c';

/** PostgREST stand-in: applies filters, and drops a parent on an embedded filter only for an `!inner` embed. */
function client(tables: Record<string, Row[]>, reads: string[] = []) {
  return {
    auth: { getUser: async () => ({ data: { user: { id: 'user-1' } } }) },
    rpc: async () => ({ data: 0, error: null }),
    from(table: string) {
      reads.push(table);
      let rows = tables[table] ?? [];
      let columns = '';
      const read = (row: Row, field: string) => field.split('.').reduce<unknown>((value, key) => (value as Row | null)?.[key], row);
      const keep = (field: string, matches: (value: unknown) => boolean) => {
        const embed = field.includes('.') ? field.split('.')[0] : null;
        if (!embed || new RegExp(`\\b${embed}(![a-z_]+)*!inner\\(`).test(columns)) rows = rows.filter((row) => matches(read(row, field)));
        return builder;
      };
      const result = () => ({ data: rows, error: null });
      const builder: Record<string, unknown> = {
        select: (value: string) => { columns = value; return builder; },
        eq: (field: string, value: unknown) => keep(field, (actual) => actual === value),
        neq: (field: string, value: unknown) => keep(field, (actual) => actual !== value),
        in: (field: string, values: unknown[]) => keep(field, (actual) => values.includes(actual)),
        is: (field: string, value: unknown) => keep(field, (actual) => (actual ?? null) === value),
        not: (field: string, _operator: string, value: unknown) => keep(field, (actual) => (actual ?? null) !== value),
        order: (field: string, options?: { ascending?: boolean }) => {
          rows = [...rows].sort((a, b) => String(read(a, field)).localeCompare(String(read(b, field))) * (options?.ascending === false ? -1 : 1));
          return builder;
        },
        limit: (count: number) => { rows = rows.slice(0, count); return builder; },
        maybeSingle: async () => ({ data: rows[0] ?? null, error: null }),
        then: (resolve: (value: unknown) => unknown) => Promise.resolve(result()).then(resolve),
      };
      for (const method of ['gte', 'lte', 'or', 'range']) builder[method] = () => builder;
      return builder;
    },
  } as never;
}

describe('which vendor an owner view opens', () => {
  const views = [
    ['dashboard', async () => (await getVendorDashboardData())?.vendor.id],
    ['analytics', async () => (await getVendorAnalyticsData())?.vendorId],
    ['settlements and share analytics', async () => (await resolveVendorForUser('user-1'))?.vendorId],
    ['revenue assistant', async () => (await resolveVendorScope(await mocks.createClient(), 'user-1'))?.vendorId],
  ] as const;
  const signIn = (vendors: Row[], assignments: Row[] = []) => mocks.createClient.mockImplementation(async () => client({ vendors, outlet_managers: assignments }));
  const owned = (id: string, status: string) => ({ id, name: id, owner_id: 'user-1', status });

  beforeEach(() => mocks.createServiceClient.mockImplementation(() => client({})));

  describe.each(views)('%s', (_name, open) => {
    it('opens the owner\'s suspended vendor when there is no approved one', async () => {
      signIn([owned('suspended-1', 'suspended')]);
      expect(await open()).toBe('suspended-1');
    });

    it('prefers the approved vendor', async () => {
      signIn([owned('suspended-1', 'suspended'), owned('approved-1', 'approved')]);
      expect(await open()).toBe('approved-1');
    });

    it('prefers an approved vendor the owner manages an outlet of', async () => {
      signIn([owned('suspended-1', 'suspended'), { ...owned('managed-1', 'approved'), owner_id: 'someone-else' }], [{ user_id: 'user-1', outlet_id: 'outlet-1', outlets: { vendor_id: 'managed-1' } }]);
      expect(await open()).toBe('managed-1');
    });

    it('falls back to the owner\'s suspended vendor when the managed one is not approved', async () => {
      signIn([owned('suspended-1', 'suspended'), { ...owned('managed-1', 'suspended'), owner_id: 'someone-else' }], [{ user_id: 'user-1', outlet_id: 'outlet-1', outlets: { vendor_id: 'managed-1' } }]);
      expect(await open()).toBe('suspended-1');
    });

    it.each(['pending', 'rejected'])('stays closed for a %s vendor', async (status) => {
      signIn([owned('vendor-1', status)]);
      expect(await open()).toBeUndefined();
    });

    it('stays closed for the manager of a suspended vendor', async () => {
      signIn([{ ...owned('suspended-1', 'suspended'), owner_id: 'someone-else' }], [{ user_id: 'user-1', outlet_id: 'outlet-1', outlets: { vendor_id: 'suspended-1' } }]);
      expect(await open()).toBeUndefined();
    });
  });
});

describe('selling', () => {
  const product = (status: string): Row => ({
    id: ID, vendor_id: 'vendor-1', outlet_id: ID, name: 'Tea', base_price: 10, requires_booking: false, status: 'active', review_status: 'approved',
    created_at: '2026-01-01T00:00:00Z', categories: { name: 'Food', slug: 'food' }, vendors: { status },
  });
  const tables = (status: string) => ({ products: [product(status)], product_variants: [{ id: ID, product_id: ID, is_active: true, price_offset: 0 }] });
  const item = { activityId: ID, variantId: ID, qty: 1 };

  it('keeps an approved vendor\'s product on sale, with no extra query', async () => {
    const reads: string[] = [];
    expect((await getActivities(client(tables('approved'), reads))).map((activity) => activity.id)).toEqual([ID]);
    expect(reads).toEqual(['products', 'product_review_metrics']);
    expect(await validateAndPriceCartAdd(client(tables('approved')), item)).toMatchObject({ ok: true });
  });

  it.each(['suspended', 'pending', 'rejected'])('does not sell a %s vendor\'s product', async (status) => {
    expect(await getActivities(client(tables(status)))).toEqual([]);
    expect(await validateAndPriceCartAdd(client(tables(status)), item)).toEqual({ ok: false, status: 404, code: 'NOT_FOUND', message: 'Item unavailable' });
  });
});

describe('My Pass overview of a customer who already paid', () => {
  const overview = (status: string) => {
    const vendor = { id: 'vendor-1', name: 'Vendor', status };
    const outlet = { id: 'outlet-1', name: 'Outlet', status: 'active', vendor_id: 'vendor-1', vendors: vendor };
    return loadCustomerActivePassOverview(client({
      users: [{ id: 'user-1' }],
      order_items: [{ id: 'item-1', order_id: 'order-1', vendor_id: 'vendor-1', outlet_id: 'outlet-1', product_name: 'Tea', quantity: 1, fulfil_status: 'pending', retail_qr_scanned_at: null, orders: { user_id: 'user-1', status: 'paid' }, products: { requires_booking: false, product_type: 'product', categories: { slug: 'retail' } }, outlets: outlet, vendors: vendor }],
      customer_voucher_claims: [{ id: 'claim-1', user_id: 'user-1', status: 'claimed', vouchers: { id: 'voucher-1', vendor_id: 'vendor-1', name: 'RM5', code: 'RM5', is_active: true, review_status: 'approved', redemption_mode: 'in_store', vendors: vendor } }],
    }), 'user-1');
  };

  it('keeps the paid pickup but not the voucher of a suspended vendor', async () => {
    expect((await overview('suspended')).items.map((entry) => entry.kind)).toEqual(['retail_pickup']);
  });

  it('is unchanged for approved and pending vendors', async () => {
    expect((await overview('approved')).items.map((entry) => entry.kind)).toEqual(['retail_pickup', 'voucher']);
    expect((await overview('pending')).items).toEqual([]);
  });
});
