import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ authorizeOrder: vi.fn(), accessFrom: vi.fn(), serviceFrom: vi.fn(), download: vi.fn() }));

vi.mock('@/lib/checkout/order-access', () => ({ authorizeOrder: mocks.authorizeOrder }));
vi.mock('@/lib/supabase/service', () => ({
  createServiceClient: () => ({ from: mocks.serviceFrom, storage: { from: () => ({ download: mocks.download }) } }),
}));

import { GET } from '../route';

const ORDER_ID = '11111111-1111-4111-8111-111111111111';
const ITEM_ID = '22222222-2222-4222-8222-222222222222';
const PRODUCT_ID = '33333333-3333-4333-8333-333333333333';
const VENDOR_ID = '44444444-4444-4444-8444-444444444444';

function query(data: unknown, error: unknown = null) {
  const builder: Record<string, ReturnType<typeof vi.fn>> = {};
  for (const method of ['select', 'eq']) builder[method] = vi.fn(() => builder);
  builder.maybeSingle = vi.fn(async () => ({ data, error }));
  return builder;
}

const get = (search = '') => GET(
  new Request(`http://localhost/api/orders/${ORDER_ID}/digital/${ITEM_ID}${search}`),
  { params: Promise.resolve({ orderId: ORDER_ID, orderItemId: ITEM_ID }) },
);

describe('GET /api/orders/[orderId]/digital/[orderItemId]', () => {
  let itemQuery: ReturnType<typeof query>;
  let productQuery: ReturnType<typeof query>;

  beforeEach(() => {
    vi.clearAllMocks();
    itemQuery = query({ id: ITEM_ID, product_id: PRODUCT_ID });
    productQuery = query({
      product_type: 'digital', digital_asset_name: 'guide.pdf', vendor_id: VENDOR_ID,
      digital_asset_url: `https://x.invalid/storage/v1/object/authenticated/vendor-digital-assets/${VENDOR_ID}/guide.pdf`,
    });
    mocks.accessFrom.mockImplementation((table: string) => {
      if (table === 'order_items') return itemQuery;
      throw new Error(`Unexpected order access table ${table}`);
    });
    mocks.serviceFrom.mockImplementation((table: string) => {
      if (table === 'products') return productQuery;
      throw new Error(`Unexpected service table ${table}`);
    });
    mocks.authorizeOrder.mockResolvedValue({ db: { from: mocks.accessFrom }, order: { id: ORDER_ID, status: 'paid' } });
    mocks.download.mockResolvedValue({ data: new Blob(['file']), error: null });
  });

  it('reads the item with the authorized client and the product with the service client', async () => {
    const response = await get();

    expect(response.status).toBe(200);
    expect((await response.json()).data.filename).toBe('guide.pdf');
    expect(itemQuery.select).toHaveBeenCalledWith('id,product_id');
    expect(itemQuery.eq.mock.calls).toEqual([['id', ITEM_ID], ['order_id', ORDER_ID]]);
    expect(productQuery.eq).toHaveBeenCalledWith('id', PRODUCT_ID);
  });

  it('still downloads the purchased file through the service client', async () => {
    const response = await get('?download=1');

    expect(response.status).toBe(200);
    expect(mocks.download).toHaveBeenCalledWith(`${VENDOR_ID}/guide.pdf`);
    expect(await response.text()).toBe('file');
  });

  it.each([
    ['is not on this order', null, null],
    ['cannot be read', null, { message: 'read failed' }],
  ])('answers 404 when the item %s', async (_label, data, error) => {
    itemQuery = query(data, error);

    expect((await get('?download=1')).status).toBe(404);
    expect(mocks.serviceFrom).not.toHaveBeenCalled();
    expect(mocks.download).not.toHaveBeenCalled();
  });

  it('answers 404 for an unpaid order', async () => {
    mocks.authorizeOrder.mockResolvedValue({ db: { from: mocks.accessFrom }, order: { id: ORDER_ID, status: 'pending_payment' } });

    expect((await get()).status).toBe(404);
  });

  it('answers 404 when the product cannot be read', async () => {
    productQuery = query(null, { message: 'read failed' });

    expect((await get()).status).toBe(404);
  });
});
