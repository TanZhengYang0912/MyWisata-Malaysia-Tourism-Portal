import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  authorizeVendor: vi.fn(),
  from: vi.fn(),
  revalidateTag: vi.fn(),
}));

const shared = vi.hoisted(() => ({ soldElsewhere: vi.fn(async () => false) }));
vi.mock('@/lib/vendor/product-scope', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/vendor/product-scope')>()), isListingSoldElsewhere: shared.soldElsewhere,
}));
vi.mock('@/lib/vendor-authorization', () => ({ authorizeVendor: mocks.authorizeVendor, authorizeVendorProductWrite: mocks.authorizeVendor }));
vi.mock('next/cache', () => ({ revalidateTag: mocks.revalidateTag }));
const savedVersion = vi.hoisted(() => '2026-12-11T00:00:01Z');
const versions = vi.hoisted(() => ({ load: vi.fn(async () => null), save: vi.fn(async () => ({ result: 'saved', productUpdatedAt: savedVersion })) }));
vi.mock('@/lib/vendor/listing-version', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/vendor/listing-version')>()), loadOpenListingVersion: versions.load, saveListingVersion: versions.save,
}));

import { DELETE, PATCH } from '../route';
import { GET as GETVariants } from '../variants/route';

const vendorId = 'vendor-1';
const productId = 'product-shared';
const assignedOutletId = 'outlet-assigned';

function access() {
  return {
    ok: true,
    access: {
      userId: 'user-1',
      vendorId,
      role: 'outlet_manager',
      outletIds: [assignedOutletId],
      isOwner: false,
      isOutletManager: true,
      authDb: {},
      serviceDb: { from: mocks.from },
    },
  };
}

/** outlet_offers: the head count first, then the price update. */
function offersQuery(count: number) {
  const query = {
    select: vi.fn((_columns: string, options?: { head?: boolean }) => (options?.head ? { eq: () => Promise.resolve({ count, error: null }) } : query)),
    update: vi.fn(() => query),
    eq: vi.fn(() => query),
    maybeSingle: vi.fn().mockResolvedValue({ data: { id: 'offer-1' }, error: null }),
  };
  return query;
}

describe('PATCH vendor product shared outlet scope', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.from.mockReset();
    mocks.authorizeVendor.mockResolvedValue(access());

    const productQuery = {
      select: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      in: vi.fn().mockImplementation(() => {
        productQuery.maybeSingle.mockResolvedValue({ data: null, error: null });
        return productQuery;
      }),
      or: vi.fn().mockReturnThis(),
      maybeSingle: vi.fn().mockResolvedValue({
        data: {
          id: productId,
          review_status: 'approved',
          status: 'archived',
          updated_at: '2026-12-11T00:00:00Z',
          outlet_id: null,
          outlet_offers: [{ outlet_id: assignedOutletId, status: 'active' }],
        },
        error: null,
      }),
    };
    const updateQuery = {
      update: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      select: vi.fn().mockReturnThis(),
      maybeSingle: vi.fn().mockResolvedValue({ data: { id: productId, status: 'active' }, error: null }),
    };
    mocks.from.mockImplementation((table: string) => table === 'products' && mocks.from.mock.calls.length === 1 ? productQuery : updateQuery);
  });

  it('restores a shared product through its active outlet offer', async () => {
    const response = await PATCH(
      new Request('http://localhost', { method: 'PATCH', body: JSON.stringify({ status: 'active' }) }),
      { params: Promise.resolve({ vendorId, productId }) },
    );

    expect(response.status).toBe(200);
    expect(mocks.from).toHaveBeenCalledWith('products');
    expect(mocks.revalidateTag).toHaveBeenCalledWith('activities', { expire: 0 });
  });

  it('does not invalidate the customer catalogue when the product update fails', async () => {
    const productQuery = {
      select: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      in: vi.fn().mockReturnThis(),
      or: vi.fn().mockReturnThis(),
      maybeSingle: vi.fn().mockResolvedValue({ data: {
        id: productId, outlet_id: null, review_status: 'approved', outlet_offers: [{ outlet_id: assignedOutletId, status: 'active' }],
      }, error: null }),
    };
    const updateQuery = {
      update: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      select: vi.fn().mockReturnThis(),
      maybeSingle: vi.fn().mockResolvedValue({ data: null, error: { message: 'write failed' } }),
    };
    mocks.from.mockImplementationOnce(() => productQuery).mockImplementationOnce(() => updateQuery);

    const response = await PATCH(
      new Request('http://localhost', { method: 'PATCH', body: JSON.stringify({ status: 'active' }) }),
      { params: Promise.resolve({ vendorId, productId }) },
    );

    expect(response.status).toBe(500);
    expect(mocks.revalidateTag).not.toHaveBeenCalled();
  });

  it.each([
    ['food', { name: 'Edited listing' }, { name: 'Edited listing' }],
    ['tours', { basePrice: 29 }, { base_price: 29 }],
    ['tours', { defaultCapacity: 4 }, { default_capacity: 4 }],
    ['tours', { name: 'Edited listing', basePrice: 29 }, { base_price: 29 }, { name: 'Edited listing' }],
    ['tours', { name: 'Edited listing' }, null, { name: 'Edited listing' }],
    ['food', { name: 'Current listing', basePrice: 25 }, null],
  ])('moderates %s edits based on the fields that changed', async (slug, body, expectedUpdate, expectedProposal?: Record<string, unknown>) => {
    const version = '2026-12-11T00:00:00Z';
    const product = {
      id: productId, outlet_id: assignedOutletId, name: 'Current listing', base_price: 25,
      review_status: 'approved', status: 'active', product_type: slug === 'food' ? 'food' : 'activity',
      requires_booking: slug === 'tours', default_capacity: slug === 'tours' ? 3 : null, categories: { slug }, updated_at: version,
    };
    const productQuery = {
      select: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(), or: vi.fn().mockReturnThis(),
      maybeSingle: vi.fn().mockResolvedValue({ data: product, error: null }),
    };
    const updateQuery = {
      update: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(), select: vi.fn().mockReturnThis(),
      maybeSingle: vi.fn().mockResolvedValue({ data: { ...product, ...expectedUpdate }, error: null }),
    };
    mocks.from.mockReturnValueOnce(productQuery);
    if (expectedUpdate) mocks.from.mockReturnValueOnce(updateQuery);

    const response = await PATCH(
      new Request('http://localhost', { method: 'PATCH', body: JSON.stringify(body) }),
      { params: Promise.resolve({ vendorId, productId }) },
    );

    expect(response.status).toBe(200);
    if (expectedUpdate) {
      expect(updateQuery.update).toHaveBeenCalledWith(expectedUpdate);
      expect(updateQuery.eq).toHaveBeenCalledWith('updated_at', expectedProposal ? savedVersion : version);
    } else {
      expect(updateQuery.update).not.toHaveBeenCalled();
      expect(mocks.revalidateTag).not.toHaveBeenCalled();
    }
    expect((await response.json()).data.update_in_review).toBe(Boolean(expectedProposal));
    if (expectedProposal) expect(versions.save).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ proposed: expectedProposal, productUpdatedAt: version }));
    else expect(versions.save).not.toHaveBeenCalled();
  });

  it.each([
    ['keeps a free listing free while its text changes', 0, 0, 200],
    ['lets a free listing get a price', 0, 12, 200],
    ['rejects making a priced listing free', 25, 0, 422],
    ['rejects a negative price on a free listing', 0, -1, 422],
  ])('%s', async (_label, currentPrice, basePrice, status) => {
    const product = {
      id: productId, outlet_id: assignedOutletId, name: 'Heritage walk', base_price: currentPrice,
      review_status: 'approved', status: 'active', product_type: 'food',
      requires_booking: false, categories: { slug: 'food' }, updated_at: '2026-12-11T00:00:00Z',
    };
    const productQuery = {
      select: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(), or: vi.fn().mockReturnThis(),
      maybeSingle: vi.fn().mockResolvedValue({ data: product, error: null }),
    };
    const updateQuery = {
      update: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(), select: vi.fn().mockReturnThis(),
      maybeSingle: vi.fn().mockResolvedValue({ data: product, error: null }),
    };
    mocks.from.mockReset();
    mocks.from.mockReturnValueOnce(productQuery);
    if (status === 200) mocks.from.mockReturnValueOnce(updateQuery);

    const response = await PATCH(
      new Request('http://localhost', { method: 'PATCH', body: JSON.stringify({ name: 'New text', basePrice }) }),
      { params: Promise.resolve({ vendorId, productId }) },
    );

    expect(response.status).toBe(status);
    if (status === 200) {
      expect(updateQuery.update).toHaveBeenCalledWith({ name: 'New text', ...(basePrice === currentPrice ? {} : { base_price: basePrice }) });
    } else {
      expect(updateQuery.update).not.toHaveBeenCalled();
    }
  });

  it('activates an approved listing with its approved text while the new text waits for review', async () => {
    const version = '2026-12-11T00:00:00Z';
    const product = {
      id: productId,
      outlet_id: assignedOutletId,
      name: 'Current tour',
      base_price: 25,
      review_status: 'approved',
      status: 'inactive',
      product_type: 'activity',
      requires_booking: false,
      categories: { slug: 'tours' },
      updated_at: version,
    };
    const productQuery = {
      select: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      or: vi.fn().mockReturnThis(),
      maybeSingle: vi.fn().mockResolvedValue({ data: product, error: null }),
    };
    const updateQuery = {
      update: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      select: vi.fn().mockReturnThis(),
      maybeSingle: vi.fn().mockResolvedValue({
        data: { ...product, status: 'active' },
        error: null,
      }),
    };
    mocks.from.mockReturnValueOnce(productQuery).mockReturnValueOnce(updateQuery);

    const response = await PATCH(
      new Request('http://localhost', {
        method: 'PATCH',
        body: JSON.stringify({ name: 'Updated tour', status: 'active' }),
      }),
      { params: Promise.resolve({ vendorId, productId }) },
    );

    expect(response.status).toBe(200);
    expect(updateQuery.update).toHaveBeenCalledWith({ status: 'active' });
    expect(versions.save).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ proposed: { name: 'Updated tour' } }));
  });

  it('invalidates the customer catalogue after a successful product archive', async () => {
    const productQuery = {
      select: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      in: vi.fn().mockReturnThis(),
      or: vi.fn().mockReturnThis(),
      maybeSingle: vi.fn().mockResolvedValue({ data: {
        id: productId, outlet_id: null, outlet_offers: [{ outlet_id: assignedOutletId, status: 'active' }],
      }, error: null }),
    };
    const updateQuery = {
      update: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
    };
    mocks.from.mockImplementationOnce(() => productQuery).mockImplementationOnce(() => updateQuery);
    shared.soldElsewhere.mockResolvedValue(false);

    const response = await DELETE(
      new Request('http://localhost', { method: 'DELETE' }),
      { params: Promise.resolve({ vendorId, productId }) },
    );

    expect(response.status).toBe(200);
    expect(mocks.revalidateTag).toHaveBeenCalledWith('activities', { expire: 0 });
  });

  it('does not take a listing off sale for the other outlets that still sell it', async () => {
    const productQuery = {
      select: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(), in: vi.fn().mockReturnThis(), or: vi.fn().mockReturnThis(),
      maybeSingle: vi.fn().mockResolvedValue({ data: {
        id: productId, outlet_id: null, outlet_offers: [{ outlet_id: assignedOutletId, status: 'active' }],
      }, error: null }),
    };
    mocks.from.mockImplementationOnce(() => productQuery);
    shared.soldElsewhere.mockResolvedValueOnce(true);

    const response = await DELETE(new Request('http://localhost', { method: 'DELETE' }), { params: Promise.resolve({ vendorId, productId }) });

    expect(response.status).toBe(409);
    expect((await response.json()).error.code).toBe('SHARED_LISTING');
  });

  it('keeps the text of a listing that other outlets sell too', async () => {
    const productQuery = {
      select: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(), in: vi.fn().mockReturnThis(), or: vi.fn().mockReturnThis(),
      maybeSingle: vi.fn().mockResolvedValue({ data: {
        id: productId, outlet_id: null, name: 'Biscuit', status: 'active', review_status: 'approved', outlet_offers: [{ outlet_id: assignedOutletId, status: 'active' }],
      }, error: null }),
    };
    mocks.from.mockImplementationOnce(() => productQuery);
    shared.soldElsewhere.mockResolvedValueOnce(true);

    const response = await PATCH(new Request('http://localhost', { method: 'PATCH', body: JSON.stringify({ name: 'My biscuit' }) }), { params: Promise.resolve({ vendorId, productId }) });

    expect(response.status).toBe(409);
    expect((await response.json()).error.code).toBe('SHARED_LISTING_CONTENT');
    expect(mocks.from).toHaveBeenCalledTimes(1);
  });

  it('persists draft content with a draft review status', async () => {
    let updatePayload: Record<string, unknown> | undefined;
    const updateQuery = {
      update: vi.fn().mockImplementation((payload: Record<string, unknown>) => {
        updatePayload = payload;
        return updateQuery;
      }),
      eq: vi.fn().mockReturnThis(),
      select: vi.fn().mockReturnThis(),
      maybeSingle: vi.fn().mockResolvedValue({ data: { id: productId, review_status: 'draft', status: 'inactive' }, error: null }),
    };
    const productQuery = {
      select: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      in: vi.fn().mockReturnThis(),
      or: vi.fn().mockReturnThis(),
      maybeSingle: vi.fn().mockResolvedValue({
        data: { id: productId, outlet_id: null, outlet_offers: [{ outlet_id: assignedOutletId, status: 'active' }] },
        error: null,
      }),
    };
    mocks.from.mockImplementation((table: string) => {
      if (table === 'outlet_offers') return offersQuery(1);
      return mocks.from.mock.calls.filter(([name]) => name === 'products').length === 1 ? productQuery : updateQuery;
    });

    const response = await PATCH(
      new Request('http://localhost', {
        method: 'PATCH',
        body: JSON.stringify({
          name: 'Draft chicken rice',
          description: 'Updated draft description',
          productType: 'food',
          requiresBooking: false,
          basePrice: 24,
          coverUrl: 'https://example.com/chicken-rice.jpg',
          submissionMode: 'draft',
        }),
      }),
      { params: Promise.resolve({ vendorId, productId }) },
    );

    expect(response.status).toBe(200);
    expect(updatePayload).toMatchObject({ review_status: 'draft', status: 'inactive' });
  });

  it.each([
    ['only outlet', 1, true],
    ['one of several outlets', 3, false],
  ])('saves a new price where customers pay it: %s', async (_name, outletCount, isCatalogueDefaultChanged) => {
    const offers = offersQuery(outletCount);
    const productUpdates: unknown[] = [];
    const updateQuery = {
      update: vi.fn().mockImplementation((payload) => { productUpdates.push(payload); return updateQuery; }),
      eq: vi.fn().mockReturnThis(),
      select: vi.fn().mockReturnThis(),
      maybeSingle: vi.fn().mockResolvedValue({ data: { id: productId, base_price: 14.5 }, error: null }),
    };
    const productQuery = {
      select: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      or: vi.fn().mockReturnThis(),
      maybeSingle: vi.fn().mockResolvedValue({
        data: { id: productId, outlet_id: null, base_price: 13, status: 'active', review_status: 'approved', outlet_offers: [{ outlet_id: assignedOutletId, status: 'active', price: 12.48 }] },
        error: null,
      }),
    };
    mocks.from.mockImplementation((table: string) => {
      if (table === 'outlet_offers') return offers;
      return mocks.from.mock.calls.filter(([name]) => name === 'products').length === 1 ? productQuery : updateQuery;
    });
    const patch = (basePrice: number) => PATCH(new Request('http://localhost', { method: 'PATCH', body: JSON.stringify({ basePrice }) }), { params: Promise.resolve({ vendorId, productId }) });

    const response = await patch(14.5);

    expect(response.status).toBe(200);
    expect((await response.json()).data.base_price).toBe(14.5);
    expect(offers.update).toHaveBeenCalledWith({ price: 14.5 });
    expect(offers.eq).toHaveBeenCalledWith('outlet_id', assignedOutletId);
    expect(productUpdates).toEqual(isCatalogueDefaultChanged ? [{ base_price: 14.5 }] : []);
  });

  it('writes nothing when the price sent is the price customers already pay', async () => {
    const productQuery = {
      select: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      or: vi.fn().mockReturnThis(),
      maybeSingle: vi.fn().mockResolvedValue({
        data: { id: productId, outlet_id: null, base_price: 13, status: 'active', review_status: 'approved', outlet_offers: [{ outlet_id: assignedOutletId, status: 'active', price: 12.48 }] },
        error: null,
      }),
    };
    mocks.from.mockReset();
    mocks.from.mockImplementationOnce(() => productQuery);
    const response = await PATCH(new Request('http://localhost', { method: 'PATCH', body: JSON.stringify({ basePrice: 12.48 }) }), { params: Promise.resolve({ vendorId, productId }) });
    expect((await response.json()).data.base_price).toBe(12.48);
    expect(mocks.from).toHaveBeenCalledTimes(1);
  });

  it('persists a multi-entry admission policy with its visit limit and validity', async () => {
    let updatePayload: Record<string, unknown> | undefined;
    const updateQuery = {
      update: vi.fn().mockImplementation((payload: Record<string, unknown>) => {
        updatePayload = payload;
        return updateQuery;
      }),
      eq: vi.fn().mockReturnThis(),
      select: vi.fn().mockReturnThis(),
      maybeSingle: vi.fn().mockResolvedValue({ data: { id: productId }, error: null }),
    };
    const productQuery = {
      select: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      in: vi.fn().mockReturnThis(),
      or: vi.fn().mockReturnThis(),
      maybeSingle: vi.fn().mockResolvedValue({
        data: {
          id: productId,
          outlet_id: null,
          requires_booking: true,
          ticket_entry_policy: 'single_entry',
          ticket_entry_limit: 1,
          ticket_validity_days: null,
          outlet_offers: [{ outlet_id: assignedOutletId, status: 'active' }],
        },
        error: null,
      }),
    };
    mocks.from.mockImplementationOnce(() => productQuery).mockImplementationOnce(() => updateQuery);

    const response = await PATCH(
      new Request('http://localhost', {
        method: 'PATCH',
        body: JSON.stringify({
          requiresBooking: true,
          ticketEntryPolicy: 'multi_entry',
          ticketEntryLimit: 5,
          ticketValidityDays: 30,
        }),
      }),
      { params: Promise.resolve({ vendorId, productId }) },
    );

    expect(response.status).toBe(200);
    expect(updatePayload).toMatchObject({
      ticket_entry_policy: 'multi_entry',
      ticket_entry_limit: 5,
      ticket_validity_days: 30,
    });
  });

  it('creates outlet-scoped Standard inventory for a legacy product only after stock is entered', async () => {
    const callCounts = new Map<string, number>();
    let variantPayload: Record<string, unknown> | undefined;
    let inventoryPayload: Record<string, unknown> | undefined;
    const product = {
      id: productId,
      outlet_id: null,
      product_type: 'food',
      requires_booking: false,
      ticket_entry_policy: 'single_entry',
      ticket_entry_limit: 1,
      ticket_validity_days: null,
      review_status: 'approved',
      status: 'active',
      outlet_offers: [{ outlet_id: assignedOutletId, status: 'active' }],
    };
    const productScopeQuery = {
      select: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(), or: vi.fn().mockReturnThis(),
      maybeSingle: vi.fn().mockResolvedValue({ data: product, error: null }),
    };
    const productStatusQuery = {
      select: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(),
      maybeSingle: vi.fn().mockResolvedValue({ data: product, error: null }),
    };
    const productStatusUpdate = {
      update: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(), neq: vi.fn().mockResolvedValue({ error: null }),
    };
    const noDefaultVariantQuery = {
      select: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(),
      maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }),
    };
    const variantInsertQuery = {
      insert: vi.fn().mockImplementation((payload) => { variantPayload = payload; return variantInsertQuery; }),
      select: vi.fn().mockReturnThis(),
      single: vi.fn().mockResolvedValue({ data: { id: 'variant-created' }, error: null }),
    };
    const statusVariantsQuery = {
      select: vi.fn().mockReturnThis(), eq: vi.fn().mockResolvedValue({
        data: [{ is_active: true, inventory: [{ quantity: 7, reserved: 0 }] }], error: null,
      }),
    };
    const inventoryQuery = {
      select: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(),
      maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }),
      insert: vi.fn().mockImplementation((payload) => { inventoryPayload = payload; return Promise.resolve({ error: null }); }),
    };

    mocks.from.mockImplementation((table: string) => {
      const call = callCounts.get(table) ?? 0;
      callCounts.set(table, call + 1);
      if (table === 'products') return [productScopeQuery, productStatusQuery, productStatusUpdate][call];
      if (table === 'product_variants') return [noDefaultVariantQuery, variantInsertQuery, statusVariantsQuery][call];
      if (table === 'inventory') return inventoryQuery;
      throw new Error(`Unexpected table ${table}`);
    });

    const response = await PATCH(
      new Request('http://localhost', { method: 'PATCH', body: JSON.stringify({ availableStock: 7 }) }),
      { params: Promise.resolve({ vendorId, productId }) },
    );

    expect(response.status).toBe(200);
    expect(variantPayload).toMatchObject({ product_id: productId, name: 'Standard', is_default: true });
    expect(inventoryPayload).toMatchObject({ variant_id: 'variant-created', outlet_id: assignedOutletId, quantity: 7 });
  });

  it('does not invent stock or create a variant when the quantity is omitted', async () => {
    const productQuery = {
      select: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(), or: vi.fn().mockReturnThis(),
      maybeSingle: vi.fn().mockResolvedValue({ data: {
        id: productId, outlet_id: null, product_type: 'food', requires_booking: false,
        ticket_entry_policy: 'single_entry', ticket_entry_limit: 1, ticket_validity_days: null,
        outlet_offers: [{ outlet_id: assignedOutletId, status: 'active' }],
      }, error: null }),
    };
    const updateQuery = {
      update: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(), select: vi.fn().mockReturnThis(),
      maybeSingle: vi.fn().mockResolvedValue({ data: { id: productId }, error: null }),
    };
    mocks.from.mockImplementationOnce(() => productQuery).mockImplementationOnce(() => updateQuery);

    const response = await PATCH(
      new Request('http://localhost', { method: 'PATCH', body: JSON.stringify({ description: 'Updated description' }) }),
      { params: Promise.resolve({ vendorId, productId }) },
    );

    expect(response.status).toBe(200);
    expect(mocks.from).toHaveBeenCalledTimes(2);
  });

  it('updates only the alert threshold when an inventory row already exists', async () => {
    let inventoryUpdate: Record<string, unknown> | undefined;
    const product = {
      id: productId, outlet_id: null, product_type: 'food', requires_booking: false,
      ticket_entry_policy: 'single_entry', ticket_entry_limit: 1, ticket_validity_days: null,
      outlet_offers: [{ outlet_id: assignedOutletId, status: 'active' }],
    };
    const productScopeQuery = {
      select: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(), or: vi.fn().mockReturnThis(),
      maybeSingle: vi.fn().mockResolvedValue({ data: product, error: null }),
    };
    const productUpdateQuery = {
      update: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(), select: vi.fn().mockReturnThis(),
      maybeSingle: vi.fn().mockResolvedValue({ data: product, error: null }),
    };
    const variantQuery = {
      select: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(),
      maybeSingle: vi.fn().mockResolvedValue({ data: { id: 'variant-existing' }, error: null }),
    };
    const inventoryQuery = {
      select: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(),
      maybeSingle: vi.fn().mockResolvedValue({ data: { quantity: 17, reserved: 3, low_stock_threshold: 5 }, error: null }),
      update: vi.fn().mockImplementation((payload) => { inventoryUpdate = payload; return inventoryQuery; }),
    };
    const callCounts = new Map<string, number>();
    mocks.from.mockImplementation((table: string) => {
      const call = callCounts.get(table) ?? 0;
      callCounts.set(table, call + 1);
      if (table === 'products') return [productScopeQuery, productUpdateQuery][call];
      if (table === 'product_variants') return variantQuery;
      if (table === 'inventory') return inventoryQuery;
      throw new Error(`Unexpected table ${table}`);
    });

    const response = await PATCH(
      new Request('http://localhost', { method: 'PATCH', body: JSON.stringify({ lowStockThreshold: 2 }) }),
      { params: Promise.resolve({ vendorId, productId }) },
    );

    expect(response.status).toBe(200);
    expect(inventoryUpdate).toEqual({ low_stock_threshold: 2 });
  });

  describe('stock edits', () => {
    function setupStock(inventory: { quantity: number; reserved: number }, status = 'active', written: unknown = { id: 'inventory' }, otherVariantStock = 0) {
      let stockReads = 0;
      const product = {
        id: productId, outlet_id: assignedOutletId, product_type: 'product', requires_booking: false, name: 'Kaya',
        review_status: 'approved', status, updated_at: '2026-12-11T00:00:00Z',
        ticket_entry_policy: 'single_entry', ticket_entry_limit: 1, ticket_validity_days: null, categories: { slug: 'retail' },
      };
      const productQuery = {
        select: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(), or: vi.fn().mockReturnThis(), update: vi.fn().mockReturnThis(),
        maybeSingle: vi.fn().mockResolvedValue({ data: product, error: null }),
      };
      const variantQuery = {
        select: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(),
        maybeSingle: vi.fn().mockResolvedValue({ data: { id: 'variant' }, error: null }),
        then: (resolve: (value: unknown) => unknown) => Promise.resolve({
          // First read is the stock before saving, the next one after it.
          data: [
            { is_active: true, inventory: [stockReads++ === 0 && status === 'inactive' ? inventory : { quantity: 50, reserved: 0 }] },
            { is_active: true, inventory: [{ quantity: otherVariantStock, reserved: 0 }] },
          ],
          error: null,
        }).then(resolve),
      };
      const inventoryRead = {
        select: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(),
        maybeSingle: vi.fn().mockResolvedValue({ data: { ...inventory, low_stock_threshold: 5 }, error: null }),
      };
      const inventoryWrite = {
        update: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(), select: vi.fn().mockReturnThis(),
        maybeSingle: vi.fn().mockResolvedValue({ data: written, error: null }),
      };
      let inventoryCalls = 0;
      mocks.from.mockImplementation((table: string) => table === 'products' ? productQuery
        : table === 'product_variants' ? variantQuery : inventoryCalls++ === 0 ? inventoryRead : inventoryWrite);
      return { productQuery, inventoryWrite };
    }
    const patch = (body: unknown) => PATCH(
      new Request('http://localhost', { method: 'PATCH', body: JSON.stringify(body) }),
      { params: Promise.resolve({ vendorId, productId }) },
    );

    it('adds units held by open checkouts on top of the available stock entered', async () => {
      const { inventoryWrite } = setupStock({ quantity: 10, reserved: 3 });
      expect((await patch({ availableStock: 20, expectedAvailableStock: 7 })).status).toBe(200);
      expect(inventoryWrite.update).toHaveBeenCalledWith(expect.objectContaining({ quantity: 23 }));
      expect(inventoryWrite.eq).toHaveBeenCalledWith('quantity', 10);
      expect(inventoryWrite.eq).toHaveBeenCalledWith('reserved', 3);
    });

    it('saves nothing when stock sold while the form was open', async () => {
      const { productQuery, inventoryWrite } = setupStock({ quantity: 8, reserved: 0 });
      const response = await patch({ name: 'Kaya Jam', availableStock: 20, expectedAvailableStock: 10 });
      expect(response.status).toBe(409);
      expect((await response.json()).error.code).toBe('INVENTORY_CONFLICT');
      expect(productQuery.update).not.toHaveBeenCalled();
      expect(inventoryWrite.update).not.toHaveBeenCalled();
    });

    it('reports a sale that lands between the check and the write', async () => {
      setupStock({ quantity: 10, reserved: 0 }, 'active', null);
      expect((await patch({ availableStock: 20, expectedAvailableStock: 10 })).status).toBe(409);
    });

    it('does not republish a listing that was hidden while it had stock', async () => {
      const { productQuery } = setupStock({ quantity: 10, reserved: 0 }, 'inactive');
      expect((await patch({ availableStock: 20 })).status).toBe(200);
      expect(productQuery.update).not.toHaveBeenCalled();
    });

    it('does not republish a hidden listing whose other option still had stock', async () => {
      const { productQuery } = setupStock({ quantity: 0, reserved: 0 }, 'inactive', { id: 'inventory' }, 4);
      expect((await patch({ availableStock: 20 })).status).toBe(200);
      expect(productQuery.update).not.toHaveBeenCalled();
    });

    it('publishes a sold-out listing again once it is restocked', async () => {
      const { productQuery } = setupStock({ quantity: 0, reserved: 0 }, 'inactive');
      expect((await patch({ availableStock: 20 })).status).toBe(200);
      expect(productQuery.update).toHaveBeenCalledWith({ status: 'active' });
    });
  });

  it('rejects enabling requiresBooking on a non-bookable product or switching a bookable activity to product without disabling booking', async () => {
    const retailQuery = {
      select: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      or: vi.fn().mockReturnThis(),
      maybeSingle: vi.fn().mockResolvedValue({
        data: {
          id: productId,
          outlet_id: assignedOutletId,
          product_type: 'product',
          requires_booking: false,
          ticket_entry_policy: 'single_entry',
          ticket_entry_limit: 1,
          ticket_validity_days: null,
          updated_at: '2026-12-11T00:00:00Z',
        },
        error: null,
      }),
    };
    mocks.from.mockReturnValueOnce(retailQuery);

    const enableOnRetail = await PATCH(
      new Request('http://localhost', { method: 'PATCH', body: JSON.stringify({ requiresBooking: true }) }),
      { params: Promise.resolve({ vendorId, productId }) },
    );
    expect(enableOnRetail.status).toBe(400);
    await expect(enableOnRetail.json()).resolves.toMatchObject({ error: { code: 'INVALID_BOOKING_CONFIG' } });

    const activityQuery = {
      select: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      or: vi.fn().mockReturnThis(),
      maybeSingle: vi.fn().mockResolvedValue({
        data: {
          id: productId,
          outlet_id: assignedOutletId,
          product_type: 'activity',
          requires_booking: true,
          ticket_entry_policy: 'multi_entry',
          ticket_entry_limit: 5,
          ticket_validity_days: 30,
          updated_at: '2026-12-11T00:00:00Z',
        },
        error: null,
      }),
    };
    mocks.from.mockReturnValueOnce(activityQuery);

    const switchTypeWithoutDisablingBooking = await PATCH(
      new Request('http://localhost', { method: 'PATCH', body: JSON.stringify({ productType: 'product' }) }),
      { params: Promise.resolve({ vendorId, productId }) },
    );
    expect(switchTypeWithoutDisablingBooking.status).toBe(400);
    await expect(switchTypeWithoutDisablingBooking.json()).resolves.toMatchObject({ error: { code: 'INVALID_BOOKING_CONFIG' } });
  });

  it('allows switching a bookable activity to a physical product when requiresBooking is also turned off', async () => {
    const product = {
      id: productId,
      outlet_id: assignedOutletId,
      product_type: 'activity',
      requires_booking: true,
      ticket_entry_policy: 'multi_entry',
      ticket_entry_limit: 5,
      ticket_validity_days: 30,
      review_status: 'approved',
      status: 'active',
      updated_at: '2026-12-11T00:00:00Z',
    };
    const productQuery = {
      select: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      or: vi.fn().mockReturnThis(),
      maybeSingle: vi.fn().mockResolvedValue({ data: product, error: null }),
    };
    mocks.from.mockReturnValueOnce(productQuery);

    const response = await PATCH(
      new Request('http://localhost', {
        method: 'PATCH',
        body: JSON.stringify({ productType: 'product', requiresBooking: false }),
      }),
      { params: Promise.resolve({ vendorId, productId }) },
    );

    expect(response.status).toBe(200);
    expect(versions.save.mock.calls.at(-1)?.at(1)).toMatchObject({ proposed: {
      product_type: 'product',
      requires_booking: false,
      ticket_entry_policy: 'single_entry',
      ticket_entry_limit: 1,
      ticket_validity_days: null,
    } });
  });
});

describe('GET vendor product variants outlet scope', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.authorizeVendor.mockResolvedValue(access());

    const productQuery = {
      select: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      or: vi.fn().mockReturnThis(),
      maybeSingle: vi.fn().mockResolvedValue({
        data: {
          id: productId,
          outlet_id: null,
          outlet_offers: [{ outlet_id: assignedOutletId, status: 'active' }],
        },
        error: null,
      }),
    };
    const variantsQuery = {
      select: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      order: vi.fn().mockResolvedValue({
        data: [{
          id: 'variant-1',
          inventory: [
            { outlet_id: assignedOutletId, quantity: 7 },
            { outlet_id: 'outlet-other', quantity: 91 },
          ],
        }],
        error: null,
      }),
    };
    mocks.from.mockImplementation((table: string) => table === 'products' ? productQuery : variantsQuery);
  });

  it('returns inventory only for the manager assigned outlet', async () => {
    const response = await GETVariants(new Request('http://localhost'), {
      params: Promise.resolve({ vendorId, productId }),
    });
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.data[0].inventory).toEqual([
      { outlet_id: assignedOutletId, quantity: 7 },
    ]);
  });
});
