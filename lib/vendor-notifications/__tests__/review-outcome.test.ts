import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';

const mocks = vi.hoisted(() => ({ emit: vi.fn() }));
vi.mock('../emit', () => ({ emitVendorNotification: mocks.emit }));
import { notifyOutletManagersOfReview } from '../review-outcome';

function db(rows: Record<string, unknown>) {
  return { from: (table: string) => {
    const query = { select: () => query, eq: () => query, like: () => query, limit: () => query, maybeSingle: () => Promise.resolve({ data: rows[table] ?? null, error: null }) };
    return query;
  } } as unknown as SupabaseClient;
}
const notice = { type: 'vendor_listing_change_requested', title: 'Listing changes requested', body: 'Add a photo', link: '/vendor/products' };
const receipt = { reviewId: 'r1', entityId: 'p1', entityType: 'product', status: 'change_requested', vendorId: 'v1' };

describe('notifyOutletManagersOfReview', () => {
  beforeEach(() => vi.clearAllMocks());

  it('sends the managers of the listing outlet the same message, with an email when something must change', async () => {
    await notifyOutletManagersOfReview(db({ notifications: notice, vendors: { name: 'Kopi' }, products: { outlet_id: 'o1' } }), receipt);
    expect(mocks.emit).toHaveBeenCalledTimes(1);
    expect(mocks.emit).toHaveBeenCalledWith(expect.objectContaining({ audience: 'assigned_outlet', outletId: 'o1', body: 'Add a photo', email: true }));
  });

  it('reaches every active outlet of a shared listing, without an email for an approval', async () => {
    const offers = [{ outlet_id: 'o1', status: 'active' }, { outlet_id: 'o2', status: 'inactive' }, { outlet_id: 'o3', status: 'active' }];
    await notifyOutletManagersOfReview(db({ notifications: notice, products: { outlet_id: null, outlet_offers: offers } }), { ...receipt, status: 'approved' });
    expect(mocks.emit.mock.calls.map(([input]) => [input.outletId, input.email])).toEqual([['o1', false], ['o3', false]]);
  });

  it('finds the outlet of a listing update through its listing', async () => {
    await notifyOutletManagersOfReview(db({ notifications: notice, products: { outlet_id: 'o1' } }), { ...receipt, entityType: 'product_version', productId: 'p1' });
    expect(mocks.emit.mock.calls.map(([input]) => [input.outletId, input.metadata.entityType])).toEqual([['o1', 'product_version']]);
  });

  it('stays silent when the database sent no owner message', async () => {
    await notifyOutletManagersOfReview(db({ products: { outlet_id: 'o1' } }), receipt);
    expect(mocks.emit).not.toHaveBeenCalled();
  });
});
