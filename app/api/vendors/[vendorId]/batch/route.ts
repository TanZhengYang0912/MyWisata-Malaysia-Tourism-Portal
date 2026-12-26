import { type SupabaseClient } from '@supabase/supabase-js';
import { apiFail, apiOk, parseBody } from '@/lib/validation/schemas';
import { vendorBatchSchema, type VendorBatch } from '@/lib/validation/vendor-schemas';
import { authorizeVendor } from '@/lib/vendor-authorization';
import { checkInBooking } from '@/lib/vendor/booking-checkin';
import { canUseGenericFoodFulfilment, hasOpenBooking } from '@/lib/food/generic-fulfil-policy';
import { notifyOutletStatus } from '@/lib/vendor-notifications/outlet-status';
import { findListingsSoldElsewhere } from '@/lib/vendor/product-scope';
import { getOutletProductIds } from '@/backend/domains/catalogue';
import { postgrestSearchTerm } from '@/lib/validation/postgrest-filter';
import { malaysiaDateEndIso, malaysiaDateStartIso } from '@/lib/datetime/malaysia';
import { revalidatePublicCatalogue } from '@/lib/cache/revalidate-catalogue';
import { findOrdersWithActiveRefund } from '@/lib/orders/active-refund';
import { readAllRows } from '@/lib/supabase/read-all';

interface Props { params: Promise<{ vendorId: string }> }

/** Ids per request, so an `in.(...)` filter keeps a sane URL length. */
const ID_BATCH = 100;

type BatchResult = { data: unknown[]; error: { message: string } | null };

/** Runs one id-filtered statement per batch and joins the returned rows. */
async function inBatches(
  ids: string[],
  run: (batch: string[]) => PromiseLike<{ data: unknown; error: { message: string } | null }>,
): Promise<BatchResult> {
  const rows: unknown[] = [];
  for (let index = 0; index < ids.length; index += ID_BATCH) {
    const { data, error } = await run(ids.slice(index, index + ID_BATCH));
    if (error) return { data: rows, error };
    if (Array.isArray(data)) rows.push(...data);
  }
  return { data: rows, error: null };
}

/** A failed later batch must not hide the rows that earlier batches already changed. */
function batchFailed(result: BatchResult): boolean {
  if (!result.error) return false;
  console.error('[batch] update failed:', result.error.message);
  return result.data.length === 0;
}

const rowIds = (rows: unknown[]) => (rows as { id: string }[]).map((row) => row.id);

function relation<T>(value: T | T[] | null | undefined): T | null | undefined {
  return Array.isArray(value) ? value[0] : value;
}

/** Reads every page of a list function, so "select all" means exactly the rows the list shows. */
async function readAllPages(db: SupabaseClient, fn: string, args: Record<string, unknown>, key: 'ids' | 'items'): Promise<string[]> {
  const ids: string[] = [];
  for (let page = 1; ; page += 1) {
    const { data, error } = await db.rpc(fn, { ...args, p_page: page, p_size: 50 });
    if (error) throw error;
    const rows = (data?.[key] ?? []) as (string | { id: string })[];
    ids.push(...rows.map((row) => (typeof row === 'string' ? row : row.id)));
    if (!rows.length || ids.length >= Number(data?.total ?? 0)) return ids;
  }
}

async function findFilteredIds(db: SupabaseClient, vendorId: string, input: VendorBatch, scopedOutletIds?: string[], scopedProductIds?: string[]) {
  const filters = input.filters || {};
  const q = postgrestSearchTerm(filters.q as string | undefined);

  if (input.entity === 'products') {
    let query = db.from('products').select('id,name,slug').eq('vendor_id', vendorId);
    if (scopedProductIds) query = query.in('id', scopedProductIds.length ? scopedProductIds : ['none']);
    else if (scopedOutletIds) query = query.in('outlet_id', scopedOutletIds.length ? scopedOutletIds : ['none']);
    if (filters.productType) query = query.eq('product_type', filters.productType);
    if (filters.status) query = query.eq('status', filters.status);
    if (filters.outletId) query = query.eq('outlet_id', filters.outletId);
    if (q) query = query.or('name.ilike.%' + q + '%,slug.ilike.%' + q + '%');
    const ordered = query.order('id');
    const { data, error } = await readAllRows<{ id: string }>((from, to) => ordered.range(from, to));
    if (error) throw error;
    return (data || []).map((item: { id: string }) => item.id);
  }

  if (input.entity === 'outlets') {
    let query = db.from('outlets').select('id,name,city').eq('vendor_id', vendorId);
    if (scopedOutletIds) query = query.in('id', scopedOutletIds.length ? scopedOutletIds : ['none']);
    if (filters.state) query = query.eq('state', filters.state);
    if (filters.status) query = query.eq('status', filters.status);
    if (q) query = query.or('name.ilike.%' + q + '%,city.ilike.%' + q + '%');
    const ordered = query.order('id');
    const { data, error } = await readAllRows<{ id: string }>((from, to) => ordered.range(from, to));
    if (error) throw error;
    return (data || []).map((item: { id: string }) => item.id);
  }

  if (input.entity === 'vouchers') {
    return readAllPages(db, 'vendor_voucher_page', {
      p_vendor: vendorId, p_outlets: null, p_query: q, p_status: filters.status || 'all',
    }, 'items');
  }

  if (input.entity === 'slots') {
    const outletIds = scopedOutletIds ?? ((await db.from('outlets').select('id').eq('vendor_id', vendorId)).data || []).map((item: { id: string }) => item.id);
    let query = db.from('booking_slots').select('id,product_id,outlet_id,starts_at,status,products(name),outlets(name,city)').in('outlet_id', outletIds.length ? outletIds : ['none']);
    if (filters.status) query = query.eq('status', filters.status);
    if (filters.outletId) query = query.eq('outlet_id', filters.outletId);
    if (filters.productId) query = query.eq('product_id', filters.productId);
    if (filters.from) query = query.gte('starts_at', malaysiaDateStartIso(String(filters.from)));
    if (filters.to) query = query.lte('starts_at', malaysiaDateEndIso(String(filters.to)));
    const ordered = query.order('id');
    const { data, error } = await readAllRows<{ id: string; products: { name: string } | { name: string }[] | null; outlets: { name: string; city: string } | { name: string; city: string }[] | null }>((from, to) => ordered.range(from, to));
    if (error) throw error;
    const searchTerm = ((filters.q as string) || '').trim().toLowerCase();
    return (data || []).filter((item: { id: string; products: { name: string } | { name: string }[] | null; outlets: { name: string; city: string } | { name: string; city: string }[] | null }) => !searchTerm || [item.id, relation(item.products)?.name, relation(item.outlets)?.name, relation(item.outlets)?.city].some((value) => String(value || '').toLowerCase().includes(searchTerm))).map((item: { id: string }) => item.id);
  }

  if (input.entity === 'orders') {
    let orderQuery = db.from('order_items').select('id,order_id,product_name,variant_name,fulfil_status,created_at,outlet_id,orders!inner(status,display_id,contact_name,contact_email,users(full_name,email))').eq('vendor_id', vendorId);
    if (scopedOutletIds) orderQuery = orderQuery.in('outlet_id', scopedOutletIds.length ? scopedOutletIds : ['none']);
    const ordered = orderQuery.order('id');
    const { data, error } = await readAllRows<{ id: string; order_id: string; product_name: string; variant_name: string; fulfil_status: string; created_at: string; outlet_id: string; orders: unknown }>((from, to) => ordered.range(from, to));
    if (error) throw error;
    const searchTerm = ((filters.q as string) || '').toLowerCase().replace(/^#/, '');
    return (data || []).filter((item: { id: string; order_id: string; product_name: string; variant_name: string; fulfil_status: string; created_at: string; outlet_id: string; orders: unknown }) => {
      const order = relation(item.orders) as { status: string; display_id?: string; contact_name?: string; contact_email?: string; users: unknown } | null;
      const customer = relation(order?.users) as { full_name: string; email: string } | null;
      const matchesQ = !searchTerm || [item.id, item.order_id, item.product_name, item.variant_name, order?.display_id, order?.contact_name, order?.contact_email, customer?.full_name, customer?.email].some((value) => String(value || '').toLowerCase().includes(searchTerm));
      // The orders page groups pending and ready items under one filter.
      const matchesFulfil = !filters.fulfilStatus
        || (['attention', 'pending'].includes(String(filters.fulfilStatus)) ? ['pending', 'ready'].includes(item.fulfil_status) : item.fulfil_status === filters.fulfilStatus);
      const matchesOrder = !filters.orderStatus || filters.orderStatus === 'all' || order?.status === filters.orderStatus;
      const created = item.created_at ? new Date(item.created_at).getTime() : 0;
      const from = filters.from ? new Date(malaysiaDateStartIso(String(filters.from))).getTime() : null;
      const to = filters.to ? new Date(malaysiaDateEndIso(String(filters.to))).getTime() : null;
      return matchesQ && matchesFulfil && matchesOrder && (!from || created >= from) && (!to || created <= to);
    }).map((item: { id: string }) => item.id);
  }

  const outletIds = (scopedOutletIds ?? []).filter((id) => !filters.outletId || id === filters.outletId);
  if (!outletIds.length) return [];
  return readAllPages(db, 'vendor_booking_page', {
    p_vendor: vendorId,
    p_outlets: outletIds,
    p_query: postgrestSearchTerm(String(filters.q ?? '').trim().replace(/^#/, '')),
    p_status: filters.status || 'all',
    p_from: filters.from ? malaysiaDateStartIso(String(filters.from)) : null,
    p_to: filters.to ? malaysiaDateEndIso(String(filters.to)) : null,
    p_product: filters.productId || null,
    p_booking: null,
  }, 'ids');
}

export async function POST(request: Request, { params }: Props) {
  const { vendorId } = await params;
  const parsed = await parseBody(request, vendorBatchSchema);
  if (!parsed.ok) return parsed.response;
  const input = parsed.data;
  // A suspended owner may only complete orders and bookings customers already paid for.
  const completesPaidOrders = (input.entity === 'orders' && input.action === 'fulfilled')
    || (input.entity === 'bookings' && input.action === 'check_in');
  const access = await authorizeVendor(vendorId, undefined, { requireApproved: true, allowSuspended: completesPaidOrders });
  if (!access.ok) return access.response;

  if (access.access.isOutletManager && !['products', 'orders', 'bookings', 'slots'].includes(input.entity)) {
    return apiFail('FORBIDDEN', 'Outlet Managers can only batch-update products, bookings, orders, and availability', 403);
  }
  if (input.entity === 'products' && access.access.isOwner) return apiFail('FORBIDDEN', 'Product changes require an assigned outlet manager', 403);
  if (input.entity === 'bookings' && input.action === 'cancel') return apiFail('USE_REFUND_FLOW', 'Cancel paid bookings through the order refund flow so funds and ticket capacity remain consistent', 409);
  const db = access.access.serviceDb;
  const scopedOutletIds = access.access.outletIds;
  let scopedProductIds: Set<string> | null = null;
  if (input.entity === 'products') {
    try {
      const outletProducts = await Promise.all(scopedOutletIds.map((outletId) => getOutletProductIds(db, outletId)));
      scopedProductIds = new Set(outletProducts.flatMap((productIds) => [...productIds]));
    } catch {
      return apiFail('DB_ERROR', 'Unable to verify outlet product scope', 500);
    }
  }
  let targetIds = input.selectAllFiltered
    ? await findFilteredIds(db, vendorId, input, scopedOutletIds, scopedProductIds ? [...scopedProductIds] : undefined)
    : input.entity === 'products' && scopedProductIds
      ? input.ids.filter((id) => scopedProductIds!.has(id))
      : input.ids;
  targetIds = [...new Set(targetIds)];
  if (!targetIds.length) return apiOk({ entity: input.entity, action: input.action, requested: 0, updated: 0, skipped: 0 });

  let updatedIds: string[] = [];
  let skippedIds: string[] = [];

  if (input.entity === 'products') {
    const status = input.action === 'archive' ? 'archived' : input.action === 'restore' ? 'active' : null;
    if (!status) return apiFail('INVALID_ACTION', 'Products support archive or restore only', 400);
    let writableIds = targetIds;
    if (status === 'archived') {
      try {
        for (let index = 0; index < targetIds.length; index += ID_BATCH) {
          const soldElsewhere = await findListingsSoldElsewhere(db, targetIds.slice(index, index + ID_BATCH), scopedOutletIds);
          writableIds = writableIds.filter((id) => !soldElsewhere.has(id));
        }
      } catch {
        return apiFail('DB_ERROR', 'Unable to verify the other outlets', 500);
      }
    }
    const result = await inBatches(writableIds, (ids) => {
      let updateQuery = db.from('products').update({ status }).eq('vendor_id', vendorId).in('id', ids);
      if (input.action === 'restore') updateQuery = updateQuery.eq('review_status', 'approved');
      return updateQuery.select('id');
    });
    if (batchFailed(result)) return apiFail('DB_ERROR', 'Failed to batch update products', 500);
    updatedIds = rowIds(result.data);
    if (input.action === 'restore') {
      // Listings that were never approved come back off sale instead of staying archived for good.
      const restored = new Set(updatedIds);
      const unapproved = await inBatches(targetIds.filter((id) => !restored.has(id)), (ids) => (
        db.from('products').update({ status: 'inactive' }).eq('vendor_id', vendorId).in('id', ids)
          .eq('status', 'archived').neq('review_status', 'approved').select('id')
      ));
      if (batchFailed(unapproved)) return apiFail('DB_ERROR', 'Failed to batch update products', 500);
      updatedIds = [...updatedIds, ...rowIds(unapproved.data)];
    }
  } else if (input.entity === 'outlets') {
    const status = input.action === 'close' ? 'closed' : input.action === 'activate' ? 'active' : null;
    if (!status) return apiFail('INVALID_ACTION', 'Outlets support close or activate only', 400);
    const result = await inBatches(targetIds, (ids) => {
      let updateQuery = db.from('outlets').update({ status }).eq('vendor_id', vendorId).in('id', ids).neq('status', status);
      if (input.action === 'activate') updateQuery = updateQuery.eq('review_status', 'approved');
      return updateQuery.select('id');
    });
    if (batchFailed(result)) return apiFail('DB_ERROR', 'Failed to batch update outlets', 500);
    updatedIds = rowIds(result.data);
    void notifyOutletStatus(db, vendorId, updatedIds, status)
      .catch((notificationError) => console.error('[vendor-notifications] outlet status event failed', notificationError));
  } else if (input.entity === 'vouchers') {
    const isActive = input.action === 'activate' ? true : input.action === 'deactivate' ? false : null;
    if (isActive === null) return apiFail('INVALID_ACTION', 'Vouchers support activate or deactivate only', 400);
    const result = await inBatches(targetIds, (ids) => {
      let updateQuery = db.from('vouchers').update({ is_active: isActive }).eq('vendor_id', vendorId).in('id', ids);
      if (isActive) updateQuery = updateQuery.eq('review_status', 'approved').eq('vendor_review_status', 'approved');
      return updateQuery.select('id');
    });
    if (batchFailed(result)) return apiFail('DB_ERROR', 'Failed to batch update vouchers', 500);
    updatedIds = rowIds(result.data);
  } else if (input.entity === 'orders') {
    if (input.action !== 'fulfilled') return apiFail('INVALID_ACTION', 'Orders support fulfilment only', 400);
    const { data: items, error } = await inBatches(targetIds, (ids) => db.from('order_items').select('id,order_id,fulfil_status,food_fulfilment_mode,food_qr_scanned_at,retail_qr_scanned_at,event_location_id,event_listing_id,slot_starts_at,products(requires_booking,product_type,categories(slug)),bookings(status),orders!inner(status)').eq('vendor_id', vendorId).in('id', ids).in('outlet_id', scopedOutletIds.length ? scopedOutletIds : ['none']));
    if (error) return apiFail('DB_ERROR', 'Failed to load orders for batch update', 500);
    const payable = (items as Array<{ id: string; order_id: string; orders: unknown; fulfil_status: string; food_fulfilment_mode: string | null; food_qr_scanned_at: string | null; retail_qr_scanned_at: string | null; event_location_id: string | null; event_listing_id: string | null; slot_starts_at: string | null; products: unknown; bookings?: unknown }>).filter((item) => {
      const orderStatus = (relation(item.orders) as { status: string } | null)?.status;
      const product = relation(item.products as { requires_booking: boolean | null; product_type: string | null; categories: unknown } | { requires_booking: boolean | null; product_type: string | null; categories: unknown }[] | null);
      const category = relation(product?.categories as { slug: string } | { slug: string }[] | null);
      const categorySlug = item.food_fulfilment_mode ? 'food' : category?.slug;
      const allowedByFulfilmentPath = canUseGenericFoodFulfilment({
        categorySlug,
        scannedAt: item.food_qr_scanned_at,
        retailScannedAt: item.retail_qr_scanned_at,
        requiresBooking: product?.requires_booking,
        productType: product?.product_type,
        isEventPickup: Boolean(item.event_location_id || item.event_listing_id || item.slot_starts_at),
        awaitsCheckIn: hasOpenBooking(item.bookings),
      });
      return allowedByFulfilmentPath && ['paid', 'completed'].includes(orderStatus || '') && ['pending', 'ready'].includes(item.fulfil_status);
    });
    const refunds = await findOrdersWithActiveRefund(db, payable.map((item) => item.order_id));
    if (refunds.error) return apiFail('DB_ERROR', 'Unable to verify refund status for batch update', 500);
    const valid = payable.filter((item) => !refunds.orderIds.has(item.order_id)).map((item) => item.id);
    skippedIds = targetIds.filter((id: string) => !valid.includes(id));
    const updateData = { fulfil_status: input.action, fulfilled_at: new Date().toISOString() };
    if (valid.length) {
      const result = await inBatches(valid, (ids) => db.from('order_items').update(updateData).in('id', ids)
        .in('outlet_id', scopedOutletIds.length ? scopedOutletIds : ['none'])
        .in('fulfil_status', ['pending', 'ready']).select('id'));
      if (batchFailed(result)) return apiFail('DB_ERROR', 'Failed to batch update orders', 500);
      updatedIds = rowIds(result.data);
    }
  } else if (input.entity === 'bookings') {
    if (input.action !== 'check_in') return apiFail('INVALID_ACTION', 'Bookings support check-in only', 400);
    const { data: bookings, error } = await inBatches(targetIds, (ids) => db.from('bookings')
      .select('id,status,order_items!inner(vendor_id,outlet_id)')
      .in('id', ids).eq('order_items.vendor_id', vendorId)
      .in('order_items.outlet_id', scopedOutletIds.length ? scopedOutletIds : ['none']));
    if (error) return apiFail('DB_ERROR', 'Failed to load bookings for batch check-in', 500);
    for (const booking of bookings as Array<{ id: string; status: string }>) {
      if (!['confirmed', 'in_use'].includes(booking.status)) continue;
      const response = await checkInBooking(new Request(request.url, { method: 'POST' }), vendorId, booking.id, access.access);
      if (response.ok) updatedIds.push(booking.id);
    }
    skippedIds = targetIds.filter((id: string) => !updatedIds.includes(id));
  } else {
    if (!['cancel', 'restore'].includes(input.action)) return apiFail('INVALID_ACTION', 'Slots support cancel or restore only', 400);
    const targetStatus = input.action === 'cancel' ? 'cancelled' : 'available';
    const validStatuses = input.action === 'cancel' ? ['available', 'full'] : ['cancelled'];
    const { data: slots, error } = await inBatches(targetIds, (ids) => db.from('booking_slots').select('id,status,booked')
      .in('id', ids).in('outlet_id', scopedOutletIds.length ? scopedOutletIds : ['none']));
    if (error) return apiFail('DB_ERROR', 'Failed to load slots for batch update', 500);
    const valid = (slots as Array<{ id: string; status: string; booked: number }>).filter((item) => validStatuses.includes(item.status) && item.booked === 0).map((item: { id: string }) => item.id);
    skippedIds = targetIds.filter((id: string) => !valid.includes(id));
    if (valid.length) {
      const result = await inBatches(valid, (ids) => db.from('booking_slots').update({ status: targetStatus }).in('id', ids)
        .eq('booked', 0).in('status', validStatuses)
        .in('outlet_id', scopedOutletIds.length ? scopedOutletIds : ['none']).select('id'));
      if (batchFailed(result)) return apiFail('DB_ERROR', 'Failed to batch update slots', 500);
      updatedIds = rowIds(result.data);
    }
  }

  if (updatedIds.length > 0) {
    if (input.entity === 'products') revalidatePublicCatalogue({ activities: true });
    if (input.entity === 'outlets') revalidatePublicCatalogue({ outlets: true, vendors: true, activities: true });
    if (input.entity === 'vouchers') revalidatePublicCatalogue({ promotions: true });
  }

  skippedIds = targetIds.filter((id: string) => !updatedIds.includes(id));
  return apiOk({ entity: input.entity, action: input.action, requested: targetIds.length, updated: updatedIds.length, skipped: skippedIds.length, skippedIds });
}
