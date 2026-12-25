// P2 — Member 2: Fulfil order item (B4)
// POST /api/vendors/[vendorId]/orders/[orderItemId]/fulfil
// Fulfils paid items from pending or ready.

import { parseBody, apiOk, apiFail } from '@/lib/validation/schemas';
import { fulfilSchema } from '@/lib/validation/vendor-schemas';
import { authorizeVendor } from '@/lib/vendor-authorization';
import { emitVendorNotification } from '@/lib/vendor-notifications/emit';
import { canUseGenericFoodFulfilment, hasOpenBooking } from '@/lib/food/generic-fulfil-policy';
import { findOrdersWithActiveRefund } from '@/lib/orders/active-refund';

interface Props { params: Promise<{ vendorId: string; orderItemId: string }> }

export async function POST(request: Request, { params }: Props) {
  const { vendorId, orderItemId } = await params;
  const access = await authorizeVendor(vendorId, undefined, { requireApproved: true, allowSuspended: true });
  if (!access.ok) return access.response;
  const supabase = access.access.serviceDb;
  const outletIds = access.access.outletIds;

  const parsed = await parseBody(request, fulfilSchema);
  if (!parsed.ok) return parsed.response;
  const { status: newStatus } = parsed.data;
  // Get current order item
  const { data: item } = await supabase
    .from('order_items')
    .select('*, orders(status,display_id), products(product_type,requires_booking,categories(slug)), bookings(status)')
    .eq('id', orderItemId)
    .in('outlet_id', outletIds)
    .single();

  if (!item) return apiFail('NOT_FOUND', 'Order item not found or not in your outlets', 404);

  const product = Array.isArray(item.products) ? item.products[0] : item.products;
  const category = Array.isArray(product?.categories) ? product.categories[0] : product?.categories;
  const categorySlug = item.food_fulfilment_mode ? 'food' : category?.slug;
  const awaitsCheckIn = hasOpenBooking(item.bookings);
  if (!canUseGenericFoodFulfilment({
    categorySlug,
    scannedAt: item.food_qr_scanned_at,
    retailScannedAt: item.retail_qr_scanned_at,
    requiresBooking: product?.requires_booking,
    productType: product?.product_type,
    isEventPickup: Boolean(item.event_location_id || item.event_listing_id || item.slot_starts_at),
    awaitsCheckIn,
  })) {
    if (awaitsCheckIn && categorySlug !== 'food') {
      return apiFail('CHECK_IN_REQUIRED', 'Check the guest in to complete this booking', 409);
    }
    return apiFail(categorySlug === 'retail' ? 'RETAIL_QR_REQUIRED' : 'FOOD_QR_REQUIRED', categorySlug === 'retail' ? 'Retail orders must be scanned before collection' : 'Food orders must be scanned at the correct outlet before fulfilment', 409);
  }

  // Validate state transition
  const order = item.orders as Record<string, unknown>;
  if (order?.status !== 'paid' && order?.status !== 'completed') {
    return apiFail('INVALID_STATE', 'Order must be paid before fulfilling items', 400);
  }

  if (item.fulfil_status !== 'pending' && item.fulfil_status !== 'ready') {
    return apiFail('INVALID_STATE', `Cannot fulfil: current status is ${item.fulfil_status}`, 400);
  }

  const refunds = await findOrdersWithActiveRefund(supabase, [item.order_id]);
  if (refunds.error) return apiFail('DB_ERROR', 'Unable to verify the refund status', 500);
  if (refunds.orderIds.has(item.order_id)) {
    return apiFail('REFUND_ACTIVE', 'This order has a refund request, so it cannot be fulfilled', 409);
  }

  const updateData = { fulfil_status: newStatus, fulfilled_at: new Date().toISOString() };
  const allowedCurrentStatuses = ['pending', 'ready'];
  const { data: updated, error } = await supabase
    .from('order_items')
    .update(updateData)
    .eq('id', orderItemId)
    .eq('vendor_id', vendorId)
    .in('outlet_id', outletIds)
    .in('fulfil_status', allowedCurrentStatuses)
    .select('id')
    .maybeSingle();

  if (error) return apiFail('DB_ERROR', 'Failed to update order fulfilment status', 500);
  if (!updated) return apiFail('INVALID_STATE', 'This order item changed. Refresh and try again.', 409);

  const orderReference = typeof order.display_id === 'string' ? order.display_id : String(item.order_id);
  void emitVendorNotification({
    eventKey: `order:fulfil:${orderItemId}:${newStatus}`,
    vendorId,
    outletId: item.outlet_id,
    audience: 'owner_and_assigned_outlet',
    category: 'vendor_orders',
    type: 'vendor_order_updated',
    title: `Order marked ${newStatus}`,
    body: `Order ${orderReference} was marked ${newStatus}.`,
    link: `/vendor/orders?orderId=${encodeURIComponent(item.order_id)}`,
    email: true,
    reference: orderReference,
    metadata: { status: newStatus, orderReference },
    serviceDb: supabase,
  }).catch((notificationError) => console.error('[vendor-notifications] fulfil event failed', notificationError));

  // Check if all items in this order are fulfilled — if so, suggest completing
  const { data: allItems } = await supabase
    .from('order_items')
    .select('fulfil_status')
    .eq('order_id', item.order_id);

  const allFulfilled = (allItems ?? []).every((i: { fulfil_status: string }) => i.fulfil_status === 'fulfilled');

  return apiOk({
    id: orderItemId,
    fulfilStatus: newStatus,
    allItemsFulfilled: allFulfilled,
    orderId: item.order_id,
  });
}
