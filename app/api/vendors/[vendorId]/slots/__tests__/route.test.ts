import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ authorizeVendor: vi.fn(), update: vi.fn(), reopened: null as unknown }));
vi.mock('@/lib/vendor-authorization', () => ({ authorizeVendor: mocks.authorizeVendor }));
import { POST } from '../route';

const outletId = 'b9009043-21fb-bc6b-5d5c-737cfa57c329';
const productId = '5419b6d1-17ff-4191-9b3b-e80e35edcfab';

function serviceDb() {
  return { from: (table: string) => {
    let updating = false;
    const query = {
      select: () => query,
      eq: () => query,
      insert: () => ({ select: () => ({ single: () => Promise.resolve({ data: null, error: { code: '23505', message: 'duplicate' } }) }) }),
      update: (values: unknown) => { updating = true; mocks.update(values); return query; },
      maybeSingle: () => Promise.resolve({ error: null, data: updating ? mocks.reopened : table === 'products' ? { id: productId, requires_booking: true, outlet_id: outletId } : { id: outletId } }),
    };
    return query;
  } };
}

function create(startsAt: string) {
  return POST(new Request('http://localhost', { method: 'POST', body: JSON.stringify({
    productId, outletId, startsAt, endsAt: new Date(new Date(startsAt).getTime() + 3_600_000).toISOString(), capacity: 4,
  }) }), { params: Promise.resolve({ vendorId: 'vendor' }) });
}
const tomorrow = () => new Date(Date.now() + 86_400_000).toISOString();

describe('POST vendor slots at a start time that is already taken', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.reopened = null;
    mocks.authorizeVendor.mockResolvedValue({ ok: true, access: { isOutletManager: true, outletIds: [outletId], serviceDb: serviceDb() } });
  });

  it('says that the time is taken', async () => {
    const response = await create(tomorrow());
    expect(response.status).toBe(409);
    expect((await response.json()).error.code).toBe('SLOT_EXISTS');
  });

  it('opens a cancelled time again with the new capacity', async () => {
    mocks.reopened = { id: 'slot', status: 'available' };
    expect((await create(tomorrow())).status).toBe(201);
    expect(mocks.update).toHaveBeenCalledWith(expect.objectContaining({ capacity: 4, status: 'available' }));
  });

  it('refuses a start time in the past before writing', async () => {
    const response = await create(new Date(Date.now() - 3_600_000).toISOString());
    expect((await response.json()).error.code).toBe('SLOT_IN_PAST');
    expect(mocks.update).not.toHaveBeenCalled();
  });
});
