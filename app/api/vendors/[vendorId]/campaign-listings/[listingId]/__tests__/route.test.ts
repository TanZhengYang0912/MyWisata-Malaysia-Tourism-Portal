import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ authorize: vi.fn(), rpc: vi.fn(), revalidate: vi.fn() }));
vi.mock('@/lib/vendor-authorization', () => ({ authorizeVendor: mocks.authorize }));
vi.mock('@/lib/cache/revalidate-catalogue', () => ({ revalidatePublicCatalogue: mocks.revalidate }));
import { PATCH } from '../route';

const id = '11111111-1111-4111-8111-111111111111';
const context = { params: Promise.resolve({ vendorId: id, listingId: id }) };
const hide = () => PATCH(new Request('http://localhost/listing', { method: 'PATCH', body: JSON.stringify({ dailyQuantity: 5, active: false }) }), context);

describe('vendor event listing changes', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.authorize.mockResolvedValue({ ok: true, access: { authDb: { rpc: mocks.rpc } } });
    mocks.rpc.mockResolvedValue({ error: null });
  });

  it('clears the public event list after a saved change only', async () => {
    expect((await hide()).status).toBe(200);
    expect(mocks.revalidate.mock.calls).toEqual([[{ promotions: true }]]);

    mocks.revalidate.mockClear();
    mocks.rpc.mockResolvedValue({ error: { message: 'not_editable' } });
    expect((await hide()).status).toBe(409);
    expect(mocks.revalidate).not.toHaveBeenCalled();
  });
});
