import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ permission: vi.fn(), from: vi.fn(), is: vi.fn() }));
vi.mock('@/lib/staff-permissions/server', () => ({ requireStaffPermission: mocks.permission }));
vi.mock('@/lib/supabase/service', () => ({ createServiceClient: () => ({ from: mocks.from }) }));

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
