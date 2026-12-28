import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ permission: vi.fn(), from: vi.fn(), is: vi.fn(), rpc: vi.fn() }));
vi.mock('@/lib/staff-permissions/server', () => ({ requireStaffPermission: mocks.permission }));
vi.mock('@/lib/supabase/service', () => ({ createServiceClient: () => ({ from: mocks.from, rpc: mocks.rpc }) }));

import { SIMILAR_LISTING_THRESHOLD } from '@/lib/vendor/similar-listings';
import { GET } from '../route';

const id = 'c7712d04-8c53-4f1d-ab57-f1da28c29f2a';
const request = (query: string) => GET(new Request(`http://localhost/api/admin/catalogue/reviews/detail?${query}`));

function table(rows: { detail?: unknown; media?: unknown[] }) {
  return (name: string) => {
    const query = {
      select: () => query,
      eq: () => query,
      is: (...args: unknown[]) => { mocks.is(...args); return query; },
      order: () => query,
      limit: () => Promise.resolve({ data: rows.media ?? [], error: null }),
      maybeSingle: () => Promise.resolve({ data: name === 'media_assets' ? null : rows.detail ?? null, error: null }),
    };
    return query;
  };
}

describe('GET catalogue review detail', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.permission.mockResolvedValue({ user: { id: 'staff' } });
    mocks.rpc.mockResolvedValue({ data: [{ id: 'other', name: 'Kopi O', score: 0.7 }], error: null });
  });

  it('reads nothing without the catalogue review permission', async () => {
    mocks.permission.mockResolvedValue({ response: new Response(null, { status: 403 }) });
    expect((await request(`entityType=product&entityId=${id}`)).status).toBe(403);
    expect(mocks.from).not.toHaveBeenCalled();
  });

  it('returns the submitted content with the cover first and no repeated photo', async () => {
    mocks.from.mockImplementation(table({ detail: { id, description: 'Text', cover_url: 'https://x/a.jpg' }, media: [{ url: 'https://x/a.jpg' }, { url: 'https://x/b.jpg' }] }));
    const payload = await (await request(`entityType=product&entityId=${id}`)).json();
    expect(payload.data.item.description).toBe('Text');
    expect(payload.data.images).toEqual(['https://x/a.jpg', 'https://x/b.jpg']);
    expect(mocks.is).not.toHaveBeenCalled();
    expect(payload.data.similar).toEqual([{ id: 'other', name: 'Kopi O', score: 0.7 }]);
    expect(mocks.rpc).toHaveBeenCalledWith('find_similar_listings', { p_product_id: id, p_threshold: SIMILAR_LISTING_THRESHOLD, p_name: null });
  });

  it('still opens the review when the similarity check fails', async () => {
    mocks.rpc.mockResolvedValue({ data: null, error: { message: 'down' } });
    mocks.from.mockImplementation(table({ detail: { id } }));
    const response = await request(`entityType=product&entityId=${id}`);
    expect(response.status).toBe(200);
    expect((await response.json()).data.similar).toBeNull();
  });

  it('returns a listing update next to the live listing and compares its proposed name', async () => {
    const rows: Record<string, unknown> = {
      product_versions: { id, product_id: 'p1', proposed: { name: 'Kopi O Ais', category_id: 'c2' }, products: { name: 'Kopi', categories: { name: 'Food' } } },
      categories: { name: 'Retail', slug: 'retail' },
    };
    mocks.from.mockImplementation((name: string) => table({ detail: rows[name] })(name));
    const { data } = await (await request(`entityType=product_version&entityId=${id}`)).json();
    expect(data.item).toEqual({ name: 'Kopi', categories: { name: 'Food' } });
    expect(data.proposed).toEqual({ name: 'Kopi O Ais', category_id: 'c2', categories: { name: 'Retail', slug: 'retail' } });
    expect(mocks.rpc).toHaveBeenCalledWith('find_similar_listings', expect.objectContaining({ p_product_id: 'p1', p_name: 'Kopi O Ais' }));
  });

  it('shows an outlet only its own photos', async () => {
    mocks.from.mockImplementation(table({ detail: { id } }));
    expect((await request(`entityType=outlet&entityId=${id}`)).status).toBe(200);
    expect(mocks.is).toHaveBeenCalledWith('product_id', null);
  });

  it('rejects an unknown type and reports a missing item', async () => {
    expect((await request(`entityType=user&entityId=${id}`)).status).toBe(422);
    mocks.from.mockImplementation(table({}));
    expect((await request(`entityType=voucher&entityId=${id}`)).status).toBe(404);
  });
});
