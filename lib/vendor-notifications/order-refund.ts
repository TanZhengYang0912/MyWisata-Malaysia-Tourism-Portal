import type { SupabaseClient } from '@supabase/supabase-js';
import { emitVendorNotification } from '@/lib/vendor-notifications/emit';

export type OrderRefundStage = 'requested' | 'approved' | 'rejected';

const NOTICES: Record<OrderRefundStage, { title: string; body: (reference: string) => string }> = {
  requested: { title: 'Refund requested', body: (reference) => `A customer requested a refund for ${reference}. Do not hand over anything until MYLawatan has decided.` },
  approved: { title: 'Refund approved', body: (reference) => `The refund for ${reference} was approved. Do not hand over this order.` },
  rejected: { title: 'Refund not approved', body: (reference) => `The refund for ${reference} was not approved. The order continues as normal.` },
};

function displayText(value: unknown, fallback: string): string {
  if (typeof value !== 'string') return fallback;
  return value.replace(/\b[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}\b/gi, '').trim() || fallback;
}

/**
 * Tells every shop in the order that a refund was requested or decided.
 * Handover is blocked while a request is open, so the shop must hear both.
 */
export async function notifyOrderRefund(
  db: SupabaseClient,
  input: { orderId: string; refundId: string; orderReference: unknown; stage: OrderRefundStage },
): Promise<void> {
  const reference = displayText(input.orderReference, 'Order');
  const notice = NOTICES[input.stage];
  const { data: items, error } = await db.from('order_items').select('vendor_id,outlet_id,event_location_id,vendors(name)').eq('order_id', input.orderId);
  if (error) throw error;
  const seen = new Set<string>();
  for (const item of (items ?? []) as Array<{ vendor_id: string | null; outlet_id: string | null; event_location_id?: string | null; vendors?: { name: string | null } | { name: string | null }[] | null }>) {
    if (!item.vendor_id) continue;
    const scope = `${item.vendor_id}:${item.outlet_id ?? 'owner'}`;
    if (seen.has(scope)) continue;
    seen.add(scope);
    const vendor = Array.isArray(item.vendors) ? item.vendors[0] : item.vendors;
    await emitVendorNotification({
      eventKey: `order:refund-${input.stage}:${input.orderId}:${input.refundId}:${item.vendor_id}`,
      vendorId: item.vendor_id,
      outletId: item.outlet_id,
      audience: item.outlet_id ? 'owner_and_assigned_outlet' : 'owner',
      category: 'vendor_orders',
      type: `vendor_order_refund_${input.stage}`,
      title: notice.title,
      body: notice.body(reference),
      link: item.event_location_id ? '/vendor/event-orders' : `/vendor/orders?orderId=${encodeURIComponent(input.orderId)}`,
      email: true,
      reference,
      metadata: { vendorName: displayText(vendor?.name, 'Your business'), orderReference: reference },
      serviceDb: db,
    }).catch((notificationError) => console.error('[vendor-notifications] refund event failed', notificationError));
  }
}
