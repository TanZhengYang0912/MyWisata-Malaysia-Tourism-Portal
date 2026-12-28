import { beforeEach, describe, expect, it, vi } from 'vitest';

// vendor-authorization is real here, so each refusal is proved from the signed-in user down.
const mocks = vi.hoisted(() => ({ getUser: vi.fn(), authFrom: vi.fn(), serviceFrom: vi.fn(), rpc: vi.fn(), revalidateTag: vi.fn() }));
vi.mock('@/lib/supabase/server', () => ({ createClient: vi.fn(async () => ({ auth: { getUser: mocks.getUser }, from: mocks.authFrom })) }));
vi.mock('@/lib/supabase/service', () => ({ createServiceClient: () => ({ from: mocks.serviceFrom, rpc: mocks.rpc }) }));
vi.mock('next/cache', () => ({ revalidateTag: mocks.revalidateTag, revalidatePath: vi.fn() }));
vi.mock('@/backend/domains/catalogue', () => ({ getOutletProductIds: vi.fn() }));
vi.mock('@/lib/content-translations/worker', () => ({ scheduleProductTranslation: vi.fn() }));

import { productUpdateSchema } from '@/lib/validation/vendor-schemas';
import { DELETE, PATCH } from '../route';
import { DELETE as withdrawUpdate } from '../version/route';
import { POST as createProduct } from '../../route';
import { POST as createVariant } from '../variants/route';
import { POST as createPriceRule } from '../price-rules/route';

const vendorId = '11111111-1111-4111-8111-111111111111';
const productId = 'abcdefab-2222-4222-8222-222222222222';
const foodId = '33333333-3333-4333-8333-333333333333';
const retailId = '44444444-4444-4444-8444-444444444444';
const version = '2026-12-25T00:00:00Z';
const savedVersion = '2026-12-25T00:00:01Z';
const photo = { url: 'https://cdn.example.invalid/new.jpg', alt: 'New photo' };

const approvedFood = {
  id: productId, outlet_id: 'outlet-1', name: 'Nasi lemak', description: 'Old text', base_price: 12,
  cover_url: 'https://cdn.example.invalid/cover.jpg', tags: ['rice'], type_slugs: [] as string[],
  category_id: foodId, categories: { slug: 'food' }, product_type: 'food', requires_booking: false,
  ticket_entry_policy: 'single_entry', ticket_entry_limit: 1, ticket_validity_days: null,
  status: 'active', review_status: 'approved', reviewed_by: null as string | null, updated_at: version,
  outlet_offers: [],
};

let product: Record<string, unknown> | null;
let openUpdate: Record<string, unknown> | null;
let vendorStatus: string;
let isStale: boolean;
let isSoldElsewhere: boolean;
let writes: Array<{ table: string; kind: string; values: unknown; filters: Record<string, unknown> }>;

function query(table: string, read: (filters: Record<string, unknown>) => unknown) {
  const filters: Record<string, unknown> = {};
  let isWrite = false;
  const write = (kind: string) => (values: unknown) => {
    isWrite = true;
    writes.push({ table, kind, values, filters });
    return chain;
  };
  const answer = () => ({ data: isWrite ? (isStale ? null : { ...product, ...(writes.at(-1)?.values as object) }) : read(filters), error: null });
  const chain = {
    select: () => chain,
    eq: (key: string, value: unknown) => { filters[key] = value; return chain; },
    or: () => chain,
    in: () => chain,
    neq: () => chain,
    not: () => chain,
    is: () => chain,
    order: () => chain,
    insert: write('insert'),
    update: write('update'),
    upsert: write('upsert'),
    delete: write('delete'),
    maybeSingle: async () => answer(),
    single: async () => answer(),
    then: (resolve: (value: unknown) => unknown) => Promise.resolve(answer()).then(resolve),
  };
  return chain;
}

const context = () => ({ params: Promise.resolve({ vendorId, productId }) });
const request = (body: unknown, method = 'PATCH') => new Request('http://localhost', { method, body: JSON.stringify(body) });
const patch = (body: unknown) => PATCH(request(body), context());
const code = async (response: Response) => (await response.json()).error?.code;

beforeEach(() => {
  vi.clearAllMocks();
  product = { ...approvedFood };
  openUpdate = null;
  mocks.rpc.mockResolvedValue({ data: { product_updated_at: savedVersion }, error: null });
  vendorStatus = 'approved';
  isStale = false;
  isSoldElsewhere = false;
  writes = [];
  mocks.getUser.mockResolvedValue({ data: { user: { id: 'owner-1' } } });
  mocks.authFrom.mockImplementation((table: string) => query(table, () => {
    if (table === 'vendors') return { id: vendorId, owner_id: 'owner-1', status: vendorStatus, kind: 'shop' };
    if (table === 'outlets') return [{ id: 'outlet-1' }];
    return [{ outlet_id: 'outlet-1', outlets: { vendor_id: vendorId } }];
  }));
  mocks.serviceFrom.mockImplementation((table: string) => query(table, (filters) => {
    if (table === 'products') return String(filters.id).toLowerCase() === productId && filters.vendor_id === vendorId ? product : null;
    if (table === 'product_versions') return openUpdate;
    if (table === 'outlet_offers') return isSoldElsewhere ? [{ product_id: productId }] : [];
    if (table === 'categories') return { slug: filters.id === retailId ? 'retail' : 'food' };
    return [];
  }));
});

describe('owner listing content', () => {
  it('adds no field of its own when the body is parsed', () => {
    expect(productUpdateSchema.parse({ description: 'New text' })).toEqual({ description: 'New text' });
  });

  it('saves content and keeps an approved food listing on sale', async () => {
    expect((await patch({ description: 'New text' })).status).toBe(200);
    expect(writes).toEqual([{ table: 'products', kind: 'update', values: { description: 'New text' }, filters: { id: productId, vendor_id: vendorId, updated_at: version } }]);
  });

  describe('an approved listing outside routine food and retail', () => {
    const tour = { ...approvedFood, product_type: 'activity', categories: { slug: 'activity' }, tags: ['rice', 'featured'] };
    const updateTime = '2026-12-26T00:00:00Z';
    const open = (proposed: Record<string, unknown>, status = 'pending_review') => ({ id: 'update-1', status, proposed, review_note: null, updated_at: updateTime });
    const savedProposal = () => mocks.rpc.mock.calls.map(([name, args]) => [name, args.p_proposed, args.p_expected_product_updated_at, args.p_expected_version_updated_at]);
    beforeEach(() => { product = { ...tour }; });

    it('stays on sale as approved while the change waits for review', async () => {
      const response = await patch({ description: 'New text', tags: ['hill'], gallery: [photo] });
      expect(response.status).toBe(200);
      expect((await response.json()).data).toMatchObject({ description: 'Old text', status: 'active', review_status: 'approved', update_in_review: true });
      expect(savedProposal()).toEqual([['save_product_version', { description: 'New text', tags: ['hill'], gallery: [photo] }, version, null]]);
      expect(writes).toEqual([]);
      expect(mocks.revalidateTag).not.toHaveBeenCalled();
    });

    it('adds a second edit to the open update and sends a returned one back to review', async () => {
      openUpdate = open({ description: 'New text', gallery: [photo] }, 'change_requested');
      expect((await patch({ name: 'New name', expectedUpdateVersion: updateTime })).status).toBe(200);
      expect(savedProposal()).toEqual([['save_product_version', { name: 'New name', description: 'New text', gallery: [photo] }, version, updateTime]]);
      expect(writes).toEqual([]);
    });

    it('drops a proposed photo and a field set back to its live value', async () => {
      openUpdate = open({ name: 'New name', description: 'New text', gallery: [photo] });
      expect((await patch({ description: 'Old text', gallery: [], expectedUpdateVersion: updateTime })).status).toBe(200);
      expect(savedProposal()).toEqual([['save_product_version', { name: 'New name' }, version, updateTime]]);
    });

    it('ends the update when nothing proposed is left', async () => {
      openUpdate = open({ description: 'New text' });
      const response = await patch({ description: 'Old text', expectedUpdateVersion: updateTime });
      expect((await response.json()).data.update_in_review).toBe(false);
      expect(mocks.rpc.mock.calls).toEqual([['withdraw_product_version', { p_product_id: productId, p_vendor_id: vendorId, p_actor: 'owner-1', p_expected_version_updated_at: updateTime }]]);
      expect(writes).toEqual([]);
    });

    it('refuses to end the update of a listing that other outlets sell too', async () => {
      mocks.getUser.mockResolvedValue({ data: { user: { id: 'manager-1' } } });
      product = { ...tour, outlet_id: null, outlet_offers: [{ outlet_id: 'outlet-1', status: 'active', price: 5 }] };
      openUpdate = open({ description: 'New text' });
      isSoldElsewhere = true;
      // The address may write the id in capitals; the stored one is lower case.
      const response = await PATCH(request({ description: 'Old text', expectedUpdateVersion: updateTime }), { params: Promise.resolve({ vendorId, productId: productId.toUpperCase() }) });
      expect(response.status).toBe(409);
      expect(await code(response)).toBe('SHARED_LISTING_CONTENT');
      expect(mocks.rpc).not.toHaveBeenCalled();
    });

    it('refuses to turn a listing into a draft when other outlets sell it, or when the form is out of date', async () => {
      mocks.getUser.mockResolvedValue({ data: { user: { id: 'manager-1' } } });
      openUpdate = open({ description: 'New text' });
      expect(await code(await patch({ submissionMode: 'draft', expectedUpdateVersion: null }))).toBe('LISTING_CHANGED');
      // A form from before updates existed names no version.
      expect(await code(await patch({ submissionMode: 'draft' }))).toBe('LISTING_CHANGED');
      product = { ...tour, outlet_id: null, outlet_offers: [{ outlet_id: 'outlet-1', status: 'active', price: 5 }] };
      isSoldElsewhere = true;
      expect(await code(await patch({ submissionMode: 'draft', expectedUpdateVersion: updateTime }))).toBe('SHARED_LISTING_CONTENT');
      expect(writes).toEqual([]);
      isSoldElsewhere = false;
      expect((await patch({ submissionMode: 'draft', expectedUpdateVersion: updateTime })).status).toBe(200);
    });

    it.each([['an update sent since the form was opened', null], ['any update', undefined], ['another version of the update', '2026-12-25T00:00:00Z']])('refuses a form that has not seen %s', async (_label, expectedUpdateVersion) => {
      openUpdate = open({ name: 'Name from somebody else' });
      const response = await patch({ name: 'My name', expectedUpdateVersion });
      expect(response.status).toBe(409);
      expect(await code(response)).toBe('LISTING_CHANGED');
      expect(mocks.rpc).not.toHaveBeenCalled();
      expect((await patch({ name: 'My name', expectedUpdateVersion: updateTime })).status).toBe(200);
    });

    it('waits for review before moving into a routine category, and keeps the types that go with it', async () => {
      product = { ...tour, product_type: 'product', type_slugs: ['hiking'] };
      expect((await patch({ categoryId: retailId, typeSlugs: [] })).status).toBe(200);
      expect(savedProposal()).toEqual([['save_product_version', { category_id: retailId, type_slugs: [] }, version, null]]);
      expect(writes).toEqual([]);
    });

    it.each([['listing_changed', 409], ['listing_forbidden', 403], ['deadlock detected', 500]])('answers %s without touching the listing', async (message, status) => {
      mocks.rpc.mockResolvedValue({ data: null, error: { message } });
      expect((await patch({ description: 'New text' })).status).toBe(status);
      expect(writes).toEqual([]);
    });

    it('writes the immediate part against the version the saved update gave the listing', async () => {
      mocks.getUser.mockResolvedValue({ data: { user: { id: 'manager-1' } } });
      expect((await patch({ description: 'New text', basePrice: 15 })).status).toBe(200);
      expect(writes).toEqual([{ table: 'products', kind: 'update', values: { base_price: 15 }, filters: { id: productId, vendor_id: vendorId, updated_at: savedVersion } }]);
    });

    it('publishes a price at once and leaves the open update alone', async () => {
      mocks.getUser.mockResolvedValue({ data: { user: { id: 'manager-1' } } });
      openUpdate = open({ description: 'New text' });
      expect((await patch({ basePrice: 15 })).status).toBe(200);
      expect(writes.map(({ table, values }) => [table, values])).toEqual([['products', { base_price: 15 }]]);
      expect(mocks.rpc).not.toHaveBeenCalled();
    });

    describe('withdrawing the update', () => {
      const withdraw = (query = `?expectedVersion=${updateTime}`) => withdrawUpdate(new Request(`http://localhost${query}`, { method: 'DELETE' }), context());

      it('ends only the update that was shown', async () => {
        expect((await withdraw()).status).toBe(200);
        expect(mocks.rpc.mock.calls).toEqual([['withdraw_product_version', { p_product_id: productId, p_vendor_id: vendorId, p_actor: 'owner-1', p_expected_version_updated_at: updateTime }]]);
      });

      it.each([['was reviewed or edited meanwhile', 'listing_changed', 409], ['belongs to a manager who was removed meanwhile', 'listing_forbidden', 403]])('refuses when it %s', async (_label, message, status) => {
        mocks.rpc.mockResolvedValue({ data: null, error: { message } });
        expect((await withdraw()).status).toBe(status);
      });

      it('needs the version that was shown', async () => {
        expect((await withdraw('')).status).toBe(400);
        expect(writes).toEqual([]);
      });

      it.each([['another vendor', 'owner-2', 403], ['this vendor, for a listing it does not have', 'owner-1', 404]])('refuses the owner of %s', async (_label, userId, status) => {
        mocks.getUser.mockResolvedValue({ data: { user: { id: userId } } });
        if (userId === 'owner-1') product = null;
        else {
          mocks.authFrom.mockImplementation((table: string) => query(table, () => (
            table === 'vendors' ? { id: vendorId, owner_id: 'owner-1', status: 'approved', kind: 'shop' } : []
          )));
        }
        expect((await withdraw()).status).toBe(status);
        expect(writes).toEqual([]);
      });

      it('refuses a suspended vendor', async () => {
        vendorStatus = 'suspended';
        expect((await withdraw()).status).toBe(403);
        expect(writes).toEqual([]);
      });
    });
  });

  it('publishes a routine text edit while a category change of the same listing waits', async () => {
    openUpdate = { id: 'update-1', status: 'pending_review', proposed: { category_id: 'activity-id' }, review_note: null, updated_at: version };
    mocks.serviceFrom.mockImplementation((table: string) => query(table, () => (
      table === 'products' ? product : table === 'product_versions' ? openUpdate : table === 'categories' ? { slug: 'activity' } : []
    )));
    const response = await patch({ description: 'New text', expectedUpdateVersion: version });
    expect((await response.json()).data.update_in_review).toBe(true);
    expect(writes.map(({ table, values }) => [table, values])).toEqual([['products', { description: 'New text' }]]);
  });

  it.each([
    ['price', { description: 'New text', basePrice: 1 }],
    ['status', { status: 'active' }],
    ['archive', { status: 'archived' }],
    ['stock', { availableStock: 5 }],
    ['stock alert', { lowStockThreshold: 5 }],
    ['draft', { submissionMode: 'draft' }],
    ['review submission', { description: 'New text', submissionMode: 'review' }],
    ['booking', { requiresBooking: true }],
    ['ticket', { ticketEntryLimit: 1 }],
    ['capacity', { defaultCapacity: 5 }],
    ['type', { productType: 'food' }],
    ['slug', { slug: 'new-slug' }],
    ['digital file', { digitalAssetUrl: 'https://cdn.example.invalid/file.pdf' }],
    ['photo with a price', { gallery: [photo], basePrice: 1 }],
  ])('refuses a %s change and writes nothing', async (_label, body) => {
    const response = await patch(body);
    expect(response.status).toBe(403);
    expect(await code(response)).toBe('OWNER_CONTENT_ONLY');
    expect(writes).toEqual([]);
    expect(mocks.revalidateTag).not.toHaveBeenCalled();
  });

  it.each([
    ['draft', { review_status: 'draft', status: 'inactive' }],
    ['archived', { review_status: 'approved', status: 'archived' }],
  ])('refuses a %s listing, photos included', async (_label, state) => {
    product = { ...approvedFood, ...state };
    const response = await patch({ description: 'New text', gallery: [photo] });
    expect(response.status).toBe(409);
    expect(await code(response)).toBe('OWNER_LISTING_LOCKED');
    expect(writes).toEqual([]);
  });

  it.each([
    ['pending_review', null],
    ['pending_review', 'admin-1'],
    ['rejected', 'admin-1'],
    ['change_requested', 'admin-1'],
  ])('never approves or publishes a %s listing by moving it to retail', async (reviewStatus, reviewedBy) => {
    product = { ...approvedFood, product_type: 'product', review_status: reviewStatus, reviewed_by: reviewedBy, status: 'inactive' };
    expect((await patch({ categoryId: retailId })).status).toBe(200);
    expect(writes.map((write) => write.values)).toEqual([
      { category_id: retailId, ...(reviewStatus === 'pending_review' ? {} : { review_status: 'pending_review' }) },
    ]);
  });

  it('still lets a manager move a pending listing to retail by the shared rule', async () => {
    mocks.getUser.mockResolvedValue({ data: { user: { id: 'manager-1' } } });
    product = { ...approvedFood, product_type: 'product', review_status: 'pending_review', status: 'inactive' };
    expect((await patch({ categoryId: retailId })).status).toBe(200);
    expect(writes.map((write) => write.values)).toEqual([{ category_id: retailId, review_status: 'approved', status: 'active' }]);
  });

  it('writes nothing when nothing changed', async () => {
    const response = await patch({ name: 'Nasi lemak', description: 'Old text', coverUrl: approvedFood.cover_url, tags: ['rice'], categoryId: foodId, typeSlugs: [] });
    expect(response.status).toBe(200);
    expect(writes).toEqual([]);
    expect(mocks.revalidateTag).not.toHaveBeenCalled();
  });

  it('really clears a description, tags and cover', async () => {
    expect((await patch({ description: '', tags: [], coverUrl: '' })).status).toBe(200);
    expect(writes.map((write) => write.values)).toEqual([{ description: null, tags: [], cover_url: null }]);
  });

  it('answers 409 and adds no photo when the listing changed meanwhile', async () => {
    isStale = true;
    expect((await patch({ description: 'New text', gallery: [photo] })).status).toBe(409);
    expect(writes.map((write) => write.table)).toEqual(['products']);
  });

  it('refuses a listing of another vendor and writes nothing', async () => {
    product = null;
    expect((await patch({ description: 'New text', gallery: [photo] })).status).toBe(404);
    expect(writes).toEqual([]);
  });

  it.each(['pending', 'rejected', 'suspended'])('refuses the owner of a %s vendor', async (status) => {
    vendorStatus = status;
    expect((await patch({ description: 'New text' })).status).toBe(403);
    expect(writes).toEqual([]);
  });

  it('refuses the owner of another vendor', async () => {
    mocks.getUser.mockResolvedValue({ data: { user: { id: 'owner-2' } } });
    mocks.authFrom.mockImplementation((table: string) => query(table, () => (
      table === 'vendors' ? { id: vendorId, owner_id: 'owner-1', status: 'approved', kind: 'shop' } : []
    )));
    expect((await patch({ description: 'New text' })).status).toBe(403);
    expect(writes).toEqual([]);
  });

  it('changes the price of the outlet a manager of two outlets names, and refuses to guess', async () => {
    const [first, second] = ['55555555-5555-4555-8555-555555555555', '66666666-6666-4666-8666-666666666666'];
    mocks.getUser.mockResolvedValue({ data: { user: { id: 'manager-1' } } });
    const readAuth = mocks.authFrom.getMockImplementation()!;
    mocks.authFrom.mockImplementation((table: string) => (table === 'outlet_managers'
      ? query(table, () => [first, second].map((id) => ({ outlet_id: id, outlets: { vendor_id: vendorId } }))) : readAuth(table)));
    product = { ...approvedFood, outlet_id: null, outlet_offers: [{ outlet_id: first, status: 'active', price: 12 }, { outlet_id: second, status: 'active', price: 18 }] };

    const refused = await patch({ basePrice: 20 });
    expect(refused.status).toBe(409);
    expect(await code(refused)).toBe('OUTLET_REQUIRED');
    expect(await code(await patch({ availableStock: 3 }))).toBe('OUTLET_REQUIRED');
    expect((await patch({ basePrice: 20, outletId: '77777777-7777-4777-8777-777777777777' })).status).toBe(403);
    expect(writes).toEqual([]);

    expect((await patch({ basePrice: 20, outletId: second })).status).toBe(200);
    expect(writes.find(({ table }) => table === 'outlet_offers')).toMatchObject({ values: { price: 20 }, filters: { product_id: productId, outlet_id: second } });
  });

  it('edits a listing of one outlet from the view of another outlet that also offers it', async () => {
    const [first, second] = ['55555555-5555-4555-8555-555555555555', '66666666-6666-4666-8666-666666666666'];
    mocks.getUser.mockResolvedValue({ data: { user: { id: 'manager-1' } } });
    const readAuth = mocks.authFrom.getMockImplementation()!;
    mocks.authFrom.mockImplementation((table: string) => (table === 'outlet_managers'
      ? query(table, () => [first, second].map((id) => ({ outlet_id: id, outlets: { vendor_id: vendorId } }))) : readAuth(table)));
    // The database only returns a listing of an outlet in the scope that was asked for.
    let scope = '';
    const readService = mocks.serviceFrom.getMockImplementation()!;
    mocks.serviceFrom.mockImplementation((table: string) => (table === 'products'
      ? Object.assign(query(table, () => (scope.includes(first) ? product : null)), { or(filter: string) { scope = filter; return this; } }) : readService(table)));
    product = { ...approvedFood, outlet_id: first, outlet_offers: [{ outlet_id: second, status: 'active', price: 12 }] };
    expect((await patch({ availableStock: 3, outletId: second })).status).toBe(404);
    expect((await patch({ basePrice: 15, outletId: second })).status).toBe(404);
    expect(writes).toEqual([]);
    expect((await patch({ description: 'New text', outletId: second })).status).toBe(200);
    expect(writes.map(({ table, values }) => [table, values])).toEqual([['products', { description: 'New text' }]]);
  });

  it.each([
    ['archiving a sold-out listing', { status: 'inactive' }, { status: 'archived' }, 'SHARED_LISTING'],
    ['publishing a draft', { status: 'inactive', review_status: 'draft' }, { basePrice: 15, submissionMode: 'review' }, 'SHARED_LISTING_CONTENT'],
  ])('leaves %s to somebody who manages every outlet that sells it', async (_label, state, body, refusal) => {
    mocks.getUser.mockResolvedValue({ data: { user: { id: 'manager-1' } } });
    product = { ...approvedFood, ...state, outlet_id: null, outlet_offers: [{ outlet_id: 'outlet-1', status: 'active', price: 12 }] };
    isSoldElsewhere = true;
    expect(await code(await patch(body))).toBe(refusal);
    expect(writes).toEqual([]);
    isSoldElsewhere = false;
    expect((await patch(body)).status).toBe(200);
  });

  it('keeps price edits working for the assigned manager', async () => {
    mocks.getUser.mockResolvedValue({ data: { user: { id: 'manager-1' } } });
    expect((await patch({ description: 'New text', basePrice: 15 })).status).toBe(200);
    expect(writes.map((write) => write.values)).toEqual([{ description: 'New text', base_price: 15 }]);
  });

  it('still refuses the owner to create or archive listings and to change options or price rules', async () => {
    const responses = [
      await DELETE(new Request('http://localhost', { method: 'DELETE' }), context()),
      await createProduct(request({}, 'POST'), { params: Promise.resolve({ vendorId }) }),
      await createVariant(request({ name: 'Large' }, 'POST'), context()),
      await createPriceRule(request({}, 'POST'), context()),
    ];
    expect(responses.map((response) => response.status)).toEqual([403, 403, 403, 403]);
    expect(writes).toEqual([]);
    expect(mocks.rpc).not.toHaveBeenCalled();
  });
});
