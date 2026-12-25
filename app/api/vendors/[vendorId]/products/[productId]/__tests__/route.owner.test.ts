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
import { POST as createProduct } from '../../route';
import { POST as createVariant } from '../variants/route';
import { POST as createPriceRule } from '../price-rules/route';

const vendorId = '11111111-1111-4111-8111-111111111111';
const productId = '22222222-2222-4222-8222-222222222222';
const foodId = '33333333-3333-4333-8333-333333333333';
const retailId = '44444444-4444-4444-8444-444444444444';
const version = '2026-12-25T00:00:00Z';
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
let vendorStatus: string;
let isStale: boolean;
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
  vendorStatus = 'approved';
  isStale = false;
  writes = [];
  mocks.getUser.mockResolvedValue({ data: { user: { id: 'owner-1' } } });
  mocks.authFrom.mockImplementation((table: string) => query(table, () => {
    if (table === 'vendors') return { id: vendorId, owner_id: 'owner-1', status: vendorStatus, kind: 'shop' };
    if (table === 'outlets') return [{ id: 'outlet-1' }];
    return [{ outlet_id: 'outlet-1', outlets: { vendor_id: vendorId } }];
  }));
  mocks.serviceFrom.mockImplementation((table: string) => query(table, (filters) => {
    if (table === 'products') return filters.id === productId && filters.vendor_id === vendorId ? product : null;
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

  it('sends an approved listing outside routine food and retail back to review', async () => {
    product = { ...approvedFood, product_type: 'activity', categories: { slug: 'activity' } };
    expect((await patch({ description: 'New text' })).status).toBe(200);
    expect(writes.map((write) => write.values)).toEqual([{ description: 'New text', review_status: 'pending_review', status: 'inactive' }]);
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
