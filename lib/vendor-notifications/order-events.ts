import type { SupabaseClient } from '@supabase/supabase-js';
import { emitVendorNotification, type VendorNotificationCategory } from '@/lib/vendor-notifications/emit';
import type { VendorAudience } from '@/lib/vendor-notifications/scope';

type OrderEventOptions = {
  serviceDb: SupabaseClient;
  orderId: string;
  eventKey: string;
  audience?: VendorAudience;
  category?: VendorNotificationCategory;
  type?: string;
  title?: string;
  /** Receives the order number customers and vendors see, such as ORD-56852. */
  body?: (orderReference: string) => string;
  link?: string;
  email?: boolean;
  reference?: string | null;
  metadata?: Record<string, string | number | boolean | null>;
};

/** Emit an order event once per vendor/outlet line after an order mutation. */
export async function emitOrderVendorEvent(options: OrderEventOptions): Promise<void> {
  const [{ data: items }, { data: order }] = await Promise.all([
    options.serviceDb.from('order_items').select('id,vendor_id,outlet_id,event_location_id').eq('order_id', options.orderId),
    options.serviceDb.from('orders').select('display_id').eq('id', options.orderId).maybeSingle(),
  ]);
  const orderReference = options.reference ?? order?.display_id ?? options.orderId;
  const seen = new Set<string>();
  const orderItemById = new Map<string, { vendor_id: string | null; outlet_id: string | null }>();
  for (const item of items ?? []) {
    if (!item.vendor_id) continue;
    orderItemById.set(String(item.id), item);
    const key = `${item.vendor_id}:${item.outlet_id ?? ''}`;
    const ordersPath = item.event_location_id ? '/vendor/event-orders' : `/vendor/orders?orderId=${encodeURIComponent(options.orderId)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    await emitVendorNotification({
      eventKey: `${options.eventKey}:${item.vendor_id}:${item.outlet_id ?? 'vendor'}`,
      vendorId: item.vendor_id,
      outletId: item.outlet_id,
      audience: options.audience ?? 'owner_and_assigned_outlet',
      category: options.category ?? 'vendor_orders',
      type: options.type ?? 'vendor_order_updated',
      title: options.title ?? 'Order updated',
      body: options.body?.(orderReference) ?? `Order ${orderReference} was updated.`,
      link: options.link ?? ordersPath,
      email: options.email ?? true,
      reference: orderReference,
      metadata: { orderReference, ...options.metadata },
      serviceDb: options.serviceDb,
    });
  }

  // Booking rows are created by the checkout RPC. Emit a separate operational
  // booking event (App-only) for each booking line after the paid order event.
  const orderItemIds = [...orderItemById.keys()];
  if (orderItemIds.length) {
    const { data: bookings } = await options.serviceDb
      .from('bookings')
      .select('id,display_id,order_item_id,status')
      .in('order_item_id', orderItemIds);
    for (const booking of bookings ?? []) {
      const item = orderItemById.get(String(booking.order_item_id));
      if (!item?.vendor_id) continue;
      const bookingReference = booking.display_id ?? String(booking.id);
      await emitVendorNotification({
        eventKey: `${options.eventKey}:booking:${booking.id}:${item.vendor_id}`,
        vendorId: item.vendor_id,
        outletId: item.outlet_id,
        audience: 'owner_and_assigned_outlet',
        category: 'vendor_bookings',
        type: 'vendor_booking_created',
        title: 'New booking received',
        body: `Booking ${bookingReference} was created for your outlet.`,
        link: `/vendor/bookings?bookingId=${encodeURIComponent(booking.id)}`,
        email: false,
        reference: bookingReference,
        metadata: { bookingReference, status: typeof booking.status === 'string' ? booking.status : 'confirmed' },
        serviceDb: options.serviceDb,
      });
    }
  }
}
