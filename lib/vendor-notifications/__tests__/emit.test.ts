import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import { emitVendorNotification } from '@/lib/vendor-notifications/emit';

const emailMocks = vi.hoisted(() => ({
  enqueueVendorEmail: vi.fn(async () => undefined),
}));
const serviceMocks = vi.hoisted(() => ({
  db: null as SupabaseClient | null,
}));

vi.mock('@/lib/vendor-notifications/email', () => emailMocks);
vi.mock('@/lib/supabase/service', () => ({
  createServiceClient: vi.fn(() => serviceMocks.db),
}));

type Row = Record<string, unknown>;

function makeFakeDb() {
  const rows: Record<string, Row[]> = {
    vendors: [{ id: 'vendor-1', name: 'Kopi Shop', owner_id: 'owner-1', status: 'approved' }],
    outlets: [{ id: 'outlet-1', vendor_id: 'vendor-1' }],
    outlet_managers: [{ outlet_id: 'outlet-1', user_id: 'manager-1' }],
    notifications: [],
  };
  const insertCalls: Array<{ row: Row; options: unknown }> = [];

  const db = {
    from(table: string) {
      let filters: Array<[string, unknown]> = [];
      let inserted: Row | null = null;
      // eslint-disable-next-line @typescript-eslint/no-unused-vars
      let options: unknown;
      let operation: 'select' | 'insert' = 'select';
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const query: any = {
        select() {
          return query;
        },
        eq(column: string, value: unknown) {
          filters = [...filters, [column, value]];
          return query;
        },
        upsert(row: Row, insertOptions: unknown) {
          operation = 'insert';
          inserted = row;
          options = insertOptions;
          insertCalls.push({ row, options: insertOptions });
          return query;
        },
        maybeSingle() {
          const result = execute();
          return Promise.resolve({
            ...result,
            data: Array.isArray(result.data) ? result.data[0] ?? null : result.data,
          });
        },
        then(onFulfilled: (value: unknown) => unknown, onRejected?: (reason: unknown) => unknown) {
          return Promise.resolve(execute()).then(onFulfilled, onRejected);
        },
      };

      function execute() {
        if (operation === 'insert') {
          const eventKey = inserted?.event_key;
          const existing = rows.notifications.find((row) => row.event_key === eventKey);
          if (existing) return { data: null, error: null };
          const row = { ...(inserted ?? {}), id: `notification-${rows.notifications.length + 1}` };
          rows.notifications.push(row);
          return { data: { id: row.id }, error: null };
        }
        const matching = (rows[table] ?? []).filter((row) => filters.every(([column, value]) => row[column] === value));
        return { data: matching, error: null };
      }

      return query;
    },
  };

  return { db: db as unknown as SupabaseClient, rows, insertCalls };
}

const input = {
  eventKey: 'order:order-1',
  vendorId: 'vendor-1',
  outletId: 'outlet-1',
  audience: 'owner_and_assigned_outlet' as const,
  category: 'vendor_orders' as const,
  type: 'vendor_order_update',
  title: 'New order',
  body: 'An order needs attention.',
  link: '/vendor/orders?orderId=order-1',
  email: true,
  reference: 'order-1',
  metadata: { amount: 42, source: 'checkout', nullable: null },
};

describe('emitVendorNotification', () => {
  beforeEach(() => {
    emailMocks.enqueueVendorEmail.mockReset();
    emailMocks.enqueueVendorEmail.mockResolvedValue(undefined);
  });

  it('inserts one scoped row and enqueues one email per recipient', async () => {
    const fake = makeFakeDb();
    serviceMocks.db = fake.db;

    const result = await emitVendorNotification({ ...input, serviceDb: fake.db });

    expect(result.recipientIds).toEqual(['owner-1', 'manager-1']);
    expect(result.notificationIds).toEqual(['notification-1', 'notification-2']);
    expect(fake.rows.notifications).toHaveLength(2);
    expect(fake.insertCalls.map(({ options }) => options)).toEqual([
      { onConflict: 'event_key', ignoreDuplicates: true },
      { onConflict: 'event_key', ignoreDuplicates: true },
    ]);
    expect(emailMocks.enqueueVendorEmail).toHaveBeenCalledTimes(2);
    expect(emailMocks.enqueueVendorEmail).toHaveBeenCalledWith(expect.objectContaining({ vendorName: 'Kopi Shop' }));
  });

  it('does not duplicate rows for a repeated event while retrying idempotent email enqueue', async () => {
    const fake = makeFakeDb();
    serviceMocks.db = fake.db;

    await emitVendorNotification({ ...input, serviceDb: fake.db });
    const second = await emitVendorNotification({ ...input, serviceDb: fake.db });

    expect(fake.rows.notifications).toHaveLength(2);
    expect(second.notificationIds).toEqual([]);
    expect(emailMocks.enqueueVendorEmail).toHaveBeenCalledTimes(4);
  });

  it('retries email after a notification insert succeeded but email enqueue failed', async () => {
    const fake = makeFakeDb();
    emailMocks.enqueueVendorEmail
      .mockRejectedValueOnce(new Error('email unavailable'))
      .mockResolvedValue(undefined);

    await expect(emitVendorNotification({ ...input, serviceDb: fake.db })).rejects.toThrow('email unavailable');
    const retry = await emitVendorNotification({ ...input, serviceDb: fake.db });

    expect(fake.rows.notifications).toHaveLength(2);
    expect(retry.notificationIds).toEqual(['notification-2']);
    expect(emailMocks.enqueueVendorEmail).toHaveBeenCalledTimes(3);
  });

  it('keeps a revoked manager in the recipient set via an explicit override', async () => {
    const fake = makeFakeDb();
    fake.rows.outlet_managers.length = 0;
    await emitVendorNotification({
      ...input,
      recipientOverrides: [{ userId: 'manager-1', role: 'outlet_manager', outletId: 'outlet-1' }],
      serviceDb: fake.db,
    });
    expect(fake.rows.notifications.map((row) => row.user_id)).toEqual(['owner-1', 'manager-1']);
    expect(emailMocks.enqueueVendorEmail).toHaveBeenCalledTimes(2);
  });

  it('says what happened in the mail for reviews, manager access and outlet status', async () => {
    for (const [type, category, status] of [
      ['vendor_listing_reject', 'vendor_products', 'review_rejected'],
      ['vendor_manager_permission_revoked', 'vendor_account', 'manager_removed'],
      ['vendor_outlet_closed', 'vendor_account', 'outlet_closed'],
    ] as const) {
      const fake = makeFakeDb();
      await emitVendorNotification({ ...input, type, category, eventKey: type, serviceDb: fake.db });
      expect(emailMocks.enqueueVendorEmail).toHaveBeenLastCalledWith(expect.objectContaining({ accountStatus: status }));
    }
  });

  it('delivers owner-only account lifecycle events while a vendor is suspended', async () => {
    const fake = makeFakeDb();
    fake.rows.vendors[0].status = 'suspended';
    await emitVendorNotification({
      ...input,
      audience: 'owner',
      category: 'vendor_account',
      type: 'vendor_suspended',
      email: true,
      serviceDb: fake.db,
    });
    expect(fake.rows.notifications.map((row) => row.user_id)).toEqual(['owner-1']);
  });
});
