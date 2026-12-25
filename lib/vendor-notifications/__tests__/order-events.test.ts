import { beforeEach, describe, expect, it, vi } from 'vitest';
import { emitOrderVendorEvent } from '@/lib/vendor-notifications/order-events';

const emitMock = vi.hoisted(() => ({ emitVendorNotification: vi.fn(async () => ({ notificationIds: [], recipientIds: [] })) }));
vi.mock('@/lib/vendor-notifications/emit', () => emitMock);

function fakeDb() {
  const rows = {
    order_items: [
      { id: 'item-1', vendor_id: 'vendor-1', outlet_id: 'outlet-1' },
      { id: 'item-2', vendor_id: 'vendor-1', outlet_id: 'outlet-1' },
    ],
    orders: [{ display_id: 'ORD-1001' }],
    bookings: [{ id: 'booking-1', display_id: 'BK-2002', order_item_id: 'item-1', status: 'confirmed' }],
  };
  return {
    from(table: keyof typeof rows) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const query: any = {
        select: () => query,
        eq: () => query,
        in: () => query,
        maybeSingle: () => Promise.resolve({ data: rows[table][0], error: null }),
        then: (resolve: (value: unknown) => unknown) => Promise.resolve({ data: rows[table], error: null }).then(resolve),
      };
      return query;
    },
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  } as any;
}

describe('emitOrderVendorEvent', () => {
  beforeEach(() => emitMock.emitVendorNotification.mockClear());

  it('deduplicates order lines and emits a separate App-only booking event', async () => {
    await emitOrderVendorEvent({ serviceDb: fakeDb(), orderId: 'order-1', eventKey: 'order:paid:order-1',
      body: (reference) => `Order ${reference} has been paid and is ready for fulfilment.` });
    expect(emitMock.emitVendorNotification).toHaveBeenCalledTimes(2);
    expect(emitMock.emitVendorNotification).toHaveBeenNthCalledWith(1, expect.objectContaining({
      category: 'vendor_orders',
      email: true,
      vendorId: 'vendor-1',
      body: 'Order ORD-1001 has been paid and is ready for fulfilment.',
      reference: 'ORD-1001',
      link: '/vendor/orders?orderId=order-1',
    }));
    expect(emitMock.emitVendorNotification).toHaveBeenNthCalledWith(2, expect.objectContaining({
      category: 'vendor_bookings',
      type: 'vendor_booking_created',
      email: false,
      body: 'Booking BK-2002 was created for your outlet.',
      reference: 'BK-2002',
      link: '/vendor/bookings?bookingId=booking-1',
    }));
  });
});
