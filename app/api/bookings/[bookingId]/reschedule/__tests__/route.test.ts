import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  authorizeOrder: vi.fn(), getUser: vi.fn(), userFrom: vi.fn(), userRpc: vi.fn(), serviceFrom: vi.fn(), serviceRpc: vi.fn(), emit: vi.fn(),
}));

vi.mock('@/lib/checkout/order-access', () => ({ authorizeOrder: mocks.authorizeOrder }));
vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({ auth: { getUser: mocks.getUser }, from: mocks.userFrom, rpc: mocks.userRpc }),
}));
vi.mock('@/lib/supabase/service', () => ({ createServiceClient: () => ({ from: mocks.serviceFrom, rpc: mocks.serviceRpc }) }));
vi.mock('@/lib/vendor-notifications/emit', () => ({ emitVendorNotification: mocks.emit }));

import { POST } from '../route';

const BOOKING_ID = '11111111-1111-4111-8111-111111111111';
const SLOT_ID = '22222222-2222-4222-8222-222222222222';
const ORDER_ID = '33333333-3333-4333-8333-333333333333';

function tables(table: string) {
  const data = table === 'bookings'
    ? { id: BOOKING_ID, order_item_id: 'item-1', order_items: { order_id: ORDER_ID } }
    : { vendor_id: 'vendor-1', outlet_id: 'outlet-1' };
  return query(data);
}

function query(data: unknown, error: unknown = null) {
  const builder: Record<string, ReturnType<typeof vi.fn>> = {};
  for (const method of ['select', 'eq']) builder[method] = vi.fn(() => builder);
  builder.maybeSingle = vi.fn(async () => ({ data, error }));
  return builder;
}

const post = () => POST(
  new Request(`http://localhost/api/bookings/${BOOKING_ID}/reschedule`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ slotId: SLOT_ID }),
  }),
  { params: Promise.resolve({ bookingId: BOOKING_ID }) },
);

describe('POST /api/bookings/[bookingId]/reschedule', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.userFrom.mockImplementation(tables);
    mocks.serviceFrom.mockImplementation(tables);
    mocks.userRpc.mockResolvedValue({ data: { ok: true }, error: null });
    mocks.serviceRpc.mockResolvedValue({ data: { ok: true }, error: null });
    mocks.emit.mockResolvedValue({});
    mocks.getUser.mockResolvedValue({ data: { user: { id: 'user-1' } }, error: null });
    mocks.authorizeOrder.mockResolvedValue({ db: { from: mocks.userFrom, rpc: mocks.userRpc }, userId: 'user-1', guestSubjectId: null });
  });

  it('reads a member’s booking and item with their own client and still notifies the vendor', async () => {
    expect((await post()).status).toBe(200);

    expect(mocks.userFrom.mock.calls.map(([table]) => table)).toEqual(['bookings', 'bookings', 'order_items']);
    expect(mocks.serviceFrom).not.toHaveBeenCalled();
    expect(mocks.authorizeOrder).toHaveBeenCalledWith(expect.any(Request), ORDER_ID);
    expect(mocks.userRpc).toHaveBeenCalledWith('reschedule_booking', { p_booking_id: BOOKING_ID, p_new_slot_id: SLOT_ID });
    expect(mocks.emit).toHaveBeenCalledWith(expect.objectContaining({ vendorId: 'vendor-1', outletId: 'outlet-1' }));
  });

  it('keeps the service client for a guest', async () => {
    mocks.getUser.mockResolvedValue({ data: { user: null }, error: { name: 'AuthSessionMissingError' } });
    mocks.authorizeOrder.mockResolvedValue({ db: { from: mocks.serviceFrom, rpc: mocks.serviceRpc }, userId: null, guestSubjectId: 'guest-1' });

    expect((await post()).status).toBe(200);

    expect(mocks.serviceFrom.mock.calls.map(([table]) => table)).toEqual(['bookings', 'bookings', 'order_items']);
    expect(mocks.userFrom).not.toHaveBeenCalled();
    expect(mocks.serviceRpc).toHaveBeenCalledWith('guest_reschedule_booking', {
      p_booking_id: BOOKING_ID, p_new_slot_id: SLOT_ID, p_guest_subject_id: 'guest-1',
    });
    expect(mocks.emit).toHaveBeenCalledOnce();
  });

  it.each([
    ['is not visible to the caller', null],
    ['cannot be read', { message: 'read failed' }],
  ])('answers 404 and changes nothing when the booking %s', async (_label, error) => {
    mocks.userFrom.mockImplementation(() => query(null, error));

    expect((await post()).status).toBe(404);
    expect(mocks.authorizeOrder).not.toHaveBeenCalled();
    expect(mocks.userRpc).not.toHaveBeenCalled();
  });

  it('answers 404 when the caller may read the booking but does not own its order', async () => {
    mocks.authorizeOrder.mockResolvedValue(null);

    expect((await post()).status).toBe(404);
    expect(mocks.userRpc).not.toHaveBeenCalled();
  });
});
