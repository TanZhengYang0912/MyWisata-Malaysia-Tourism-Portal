// P2 — Member 2: Vendor order items view (B4)
// GET /api/vendors/[vendorId]/orders


import { apiOk, apiFail } from '@/lib/validation/schemas';
import { outletShortName } from '@/lib/outlet-display';
import { authorizeVendor } from '@/lib/vendor-authorization';
import { postgrestSearchTerm } from '@/lib/validation/postgrest-filter';
import { malaysiaCalendarDateToIso } from '@/lib/datetime/malaysia';
import { readAllRows } from '@/lib/supabase/read-all';
import { findOrdersWithActiveRefund } from '@/lib/orders/active-refund';
import { CLOSED_ORDER_STATUSES, effectiveFulfilStatus, summarizeFulfilStatus } from '@/lib/orders/fulfilment-status';
import { orderSalesTotal, type DashboardRevenueLine } from '@/lib/vendor/dashboard-metrics';
import type { StayBookingDetails } from '@/backend/core/types';

interface Props { params: Promise<{ vendorId: string }> }

const SEARCH_ID_LIMIT = 200;
const EARNING_ORDER_STATUSES = ['paid', 'completed'];

type OrderMoney = NonNullable<DashboardRevenueLine['orders']>;

/** This vendor's sales on one order, equal to the Dashboard, Analytics and Wallet figure. */
function salesTotal(
  { id, subtotal, total_amount, order_settlements }: OrderMoney & { id: string },
  lines: Array<{ id: string; line_total: number | string | null }>,
): number {
  return orderSalesTotal(lines.map((line) => ({
    id: line.id,
    order_id: id,
    line_total: line.line_total ?? 0,
    orders: { subtotal, total_amount, order_settlements },
  })));
}

/** null = not supplied; undefined = supplied but not a valid calendar date. */
function calendarDateParam(value: string | null): string | null | undefined {
  if (!value) return null;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return undefined;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value ? value : undefined;
}

export async function GET(request: Request, { params }: Props) {
  const { vendorId } = await params;
  const url = new URL(request.url);
  const fulfilStatus = url.searchParams.get('fulfil_status');
  const orderStatus = url.searchParams.get('order_status');
  const rawQ = (url.searchParams.get('q') || '').trim();
  const q = postgrestSearchTerm(rawQ);
  const page = Math.max(1, Number.parseInt(url.searchParams.get('page') || '1', 10) || 1);
  const pageSize = Math.min(50, Math.max(1, Number.parseInt(url.searchParams.get('pageSize') || '10', 10) || 10));
  // The filter sends Malaysia calendar dates (YYYY-MM-DD). Compare against the
  // whole Malaysia day so orders placed on the "to" date are included, instead
  // of letting Postgres read a bare date as UTC midnight.
  const fromDate = calendarDateParam(url.searchParams.get('from'));
  const toDate = calendarDateParam(url.searchParams.get('to'));
  if (fromDate === undefined || toDate === undefined) return apiFail('INVALID_DATE', 'Use YYYY-MM-DD dates for the order date range', 422);
  if (fromDate && toDate && toDate < fromDate) return apiFail('INVALID_DATE_RANGE', 'The end date must be on or after the start date', 422);
  const from = fromDate ? malaysiaCalendarDateToIso(fromDate, 'start') : null;
  const to = toDate ? malaysiaCalendarDateToIso(toDate, 'end') : null;
  const linkedOrderId = url.searchParams.get('orderId');

  const access = await authorizeVendor(vendorId, undefined, { requireApproved: true, allowSuspended: true });
  if (!access.ok) return access.response;
  if (linkedOrderId && !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(linkedOrderId)) {
    return apiOk({ items: [], pagination: { page, pageSize, total: 0, totalPages: 1 } });
  }


  const supabase = access.access.serviceDb;

  // Get vendor outlets
  const outletIds = access.access.outletIds;

  if (!outletIds.length) return apiOk({ items: [], pagination: { page, pageSize, total: 0, totalPages: 1 } });

  let query = supabase
    .from('orders')
    .select(`
      id, display_id, user_id, contact_name, contact_email, status, paid_at, completed_at, created_at, subtotal, total_amount, order_settlements(*),
      users(full_name, email, avatar_url),
      order_items!inner(
        id, order_id, product_name, variant_name, slot_starts_at, nights, quantity, line_total, fulfil_status, food_fulfilment_mode, food_qr_scanned_at, retail_qr_scanned_at, event_location_id, event_listing_id, created_at, vendor_id, stay_details,
        outlets(id, name, city, state),
        products(cover_url, product_type, requires_booking, categories(slug)),
        bookings(status)
      )
    `, { count: 'exact' })
    .eq('order_items.vendor_id', vendorId)
    .in('order_items.outlet_id', outletIds)
    .order('created_at', { ascending: false });

  if (linkedOrderId) query = query.eq('id', linkedOrderId);

  if (fulfilStatus === 'attention' || fulfilStatus === 'pending') {
    query = query.in('order_items.fulfil_status', ['pending', 'ready']);
    // "Needs attention" is work the vendor can do now, so only paid orders qualify.
    if (fulfilStatus === 'attention') query = query.in('status', EARNING_ORDER_STATUSES);
    else query = query.not('status', 'in', `(${CLOSED_ORDER_STATUSES.join(',')})`);
  } else if (fulfilStatus === 'cancelled') {
    // Closed orders keep unfinished items on `pending`, so match by order status,
    // plus the few open orders whose items were cancelled (a cancelled event).
    // These ids need their own query: embedding order_items a second time makes
    // PostgREST drop the vendor and outlet filters above.
    const { data: cancelledItems, error: cancelledError } = await supabase.from('order_items')
      .select('order_id, orders!inner(status)')
      .eq('vendor_id', vendorId).in('outlet_id', outletIds).eq('fulfil_status', 'cancelled')
      .in('orders.status', EARNING_ORDER_STATUSES)
      .order('created_at', { ascending: false }).limit(SEARCH_ID_LIMIT);
    if (cancelledError) return apiFail('DB_ERROR', 'Failed to load orders', 500);
    const conditions = [`status.in.(${CLOSED_ORDER_STATUSES.join(',')})`];
    const openOrderIds = [...new Set((cancelledItems ?? []).map((item: { order_id: string }) => item.order_id))];
    if (openOrderIds.length) conditions.push(`id.in.(${openOrderIds.join(',')})`);
    query = query.neq('order_items.fulfil_status', 'fulfilled').or(conditions.join(','));
  } else if (fulfilStatus) {
    query = query.eq('order_items.fulfil_status', fulfilStatus);
  }
  if (orderStatus && orderStatus !== 'all') query = query.eq('status', orderStatus);
  let searchOrCondition: string | null = null;
  if (q) {
    // The database matches product names and is scoped to this vendor's
    // outlets, instead of loading up to 10,000 order items to filter here.
    // ponytail: matching order IDs are capped (they travel in one id.in.(...)
    // filter, which must stay a sane URL length); a broader search returns the
    // newest SEARCH_ID_LIMIT matches. Move to a search RPC if vendors need more.
    const pattern = `%${q}%`;
    const [{ data: itemMatches }, { data: matchingCustomerOrders }, { data: matchingOrders }] = await Promise.all([
      supabase.from('order_items').select('order_id').eq('vendor_id', vendorId).in('outlet_id', outletIds)
        .or(`product_name.ilike.${pattern},variant_name.ilike.${pattern}`)
        .order('created_at', { ascending: false }).limit(SEARCH_ID_LIMIT),
      supabase.from('orders').select('id, order_items!inner(vendor_id, outlet_id), users!inner(full_name, email)')
        .eq('order_items.vendor_id', vendorId).in('order_items.outlet_id', outletIds)
        .or(`full_name.ilike.${pattern},email.ilike.${pattern}`, { referencedTable: 'users' })
        .order('created_at', { ascending: false }).limit(SEARCH_ID_LIMIT),
      supabase.from('orders').select('id, order_items!inner(vendor_id, outlet_id)')
        .eq('order_items.vendor_id', vendorId).in('order_items.outlet_id', outletIds)
        .ilike('display_id', pattern)
        .order('created_at', { ascending: false }).limit(SEARCH_ID_LIMIT),
    ]);
    const matchingOrderIds = [
      ...(itemMatches || []).map((item: { order_id: string }) => item.order_id),
      ...(matchingCustomerOrders || []).map((item: { id: string }) => item.id),
      ...(matchingOrders || []).map((item: { id: string }) => item.id),
    ];
    const conditions = [`contact_name.ilike.${pattern}`, `contact_email.ilike.${pattern}`];
    const orderIds = [...new Set(matchingOrderIds)].slice(0, SEARCH_ID_LIMIT);
    if (orderIds.length) conditions.push(`id.in.(${orderIds.join(',')})`);
    searchOrCondition = conditions.join(',');
    query = query.or(searchOrCondition);
  }
  if (from) query = query.gte('created_at', from);
  if (to) query = query.lte('created_at', to);

  // Totals cover every filtered order, not just this page. The two tab counts
  // ignore the fulfilment tab, so opening "Completed" never hides open work. Unpaid, cancelled and
  // refunded orders are listed but are neither sales nor work for the vendor.
  type StatsRow = OrderMoney & { id: string; status: string; order_items: Array<{ id: string; vendor_id: string; outlet_id: string; fulfil_status: string; line_total: number | string | null }> };
  const { data: statsRows, error: statsError } = await readAllRows<StatsRow>((rangeFrom, rangeTo) => {
    let statsQuery = supabase.from('orders')
      .select('id, status, subtotal, total_amount, order_settlements(*), order_items!inner(id, vendor_id, outlet_id, fulfil_status, line_total)')
      .eq('order_items.vendor_id', vendorId)
      .in('order_items.outlet_id', outletIds)
      .in('status', EARNING_ORDER_STATUSES);
    if (linkedOrderId) statsQuery = statsQuery.eq('id', linkedOrderId);
    if (orderStatus && orderStatus !== 'all') statsQuery = statsQuery.eq('status', orderStatus);
    if (searchOrCondition) statsQuery = statsQuery.or(searchOrCondition);
    if (from) statsQuery = statsQuery.gte('created_at', from);
    if (to) statsQuery = statsQuery.lte('created_at', to);
    return statsQuery.order('id').range(rangeFrom, rangeTo);
  });
  if (statsError) return apiFail('DB_ERROR', 'Failed to load order totals', 500);

  const stats = { attention: 0, fulfilled: 0, totalSales: 0 };
  let salesSen = 0;
  const partlyFulfilledIds: string[] = [];
  for (const row of statsRows ?? []) {
    const scoped = (row.order_items ?? []).filter((item) => item.vendor_id === vendorId && outletIds.includes(item.outlet_id));
    if (!scoped.length) continue;
    const status = summarizeFulfilStatus(row.status, scoped.map((item) => item.fulfil_status));
    if (status === 'fulfilled') stats.fulfilled += 1;
    else if (status === 'pending') stats.attention += 1;
    if (fulfilStatus === 'fulfilled' && status !== 'fulfilled') {
      if (scoped.some((item) => item.fulfil_status === 'fulfilled')) partlyFulfilledIds.push(row.id);
      continue;
    }
    const listed = scoped.filter((item) => {
      if (!fulfilStatus) return true;
      const itemStatus = item.fulfil_status === 'ready' ? 'pending' : item.fulfil_status;
      return itemStatus === (fulfilStatus === 'attention' || fulfilStatus === 'ready' ? 'pending' : fulfilStatus);
    });
    if (listed.length) salesSen += Math.round(salesTotal(row, listed) * 100);
  }
  stats.totalSales = salesSen / 100;

  // The item filter alone would list an order as Completed after its first item
  // is handed over. The ids travel in the URL, so they share the search limit.
  if (partlyFulfilledIds.length) query = query.not('id', 'in', `(${partlyFulfilledIds.slice(0, SEARCH_ID_LIMIT).join(',')})`);
  const { data, error, count } = await query.range((page - 1) * pageSize, page * pageSize - 1);
  if (error) return apiFail('DB_ERROR', 'Failed to load orders', 500);

  // Handing over goods is blocked while a refund is open, so the list has to say why.
  const refunds = await findOrdersWithActiveRefund(supabase, (data ?? [])
    .filter((order: { status?: string }) => EARNING_ORDER_STATUSES.includes(order.status ?? ''))
    .map((order: { id: string }) => order.id));
  if (refunds.error) return apiFail('DB_ERROR', 'Failed to load orders', 500);

  const items = (data ?? []).map(({ subtotal, total_amount, order_settlements, ...order }: OrderMoney & { id: string; status?: string; order_items: Array<{ id: string; vendor_id: string; fulfil_status: string; line_total: number | string | null; outlets: { id?: string; name: string; } | { id?: string; name: string; }[] | null; quantity: number; product_name: string; stay_details?: StayBookingDetails | null; products?: { categories?: { slug: string } | { slug: string }[] | null } | { categories?: { slug: string } | { slug: string }[] | null }[] | null }>; [key: string]: unknown; }) => {
    // Defense in depth: never return another vendor's item or an outlet outside this user's scope.
    const vendorItems = (order.order_items || []).filter((item) => {
      const outlet = Array.isArray(item.outlets) ? item.outlets[0] : item.outlets;
      return item.vendor_id === vendorId && Boolean(outlet?.id && outletIds.includes(outlet.id));
    }).map((item) => {
      const product = Array.isArray(item.products) ? item.products[0] : item.products;
      const category = Array.isArray(product?.categories) ? product.categories[0] : product?.categories;
      // Guest details are meaningful only for accommodation and must not leak
      // through malformed non-stay order-item snapshots.
      const scopedItem = category?.slug === 'accommodation' ? item : { ...item, stay_details: null };
      return { ...scopedItem, fulfil_status: effectiveFulfilStatus(order.status, item.fulfil_status) };
    }).filter((item) => fulfilStatus !== 'cancelled' || item.fulfil_status === 'cancelled');
    const itemsSubtotal = vendorItems.reduce((sum: number, item: { line_total: number | string | null }) => sum + Math.round(Number(item.line_total || 0) * 100), 0) / 100;
    // The whole-order amounts stay on the server: an order can include other vendors.
    const total = salesTotal({ id: order.id, subtotal, total_amount, order_settlements }, vendorItems);
    const uniqueOutlets = [...new Set(vendorItems.map((item: { outlets: { name: string; } | { name: string; }[] | null }) => { const outletName = Array.isArray(item.outlets) ? item.outlets[0]?.name : item.outlets?.name; return outletName ? outletShortName(outletName) : null; }).filter(Boolean))];

    const fulfil_status = summarizeFulfilStatus(order.status, vendorItems.map((item) => item.fulfil_status));

    return {
      ...order,
      // Do not leak the unfiltered nested relation through the spread above.
      order_items: vendorItems,
      users: order.users ?? { full_name: order.contact_name ?? "Guest", email: order.contact_email ?? null, avatar_url: null },
      vendor_total: total,
      vendor_items_subtotal: itemsSubtotal,
      vendor_items: vendorItems,
      outlets_summary: uniqueOutlets.length > 1 ? 'Multiple outlets' : (uniqueOutlets[0] || 'Unknown outlet'),
      vendor_fulfil_status: fulfil_status,
      refund_active: refunds.orderIds.has(order.id),
      // Provide a product summary string
      product_summary: vendorItems.map((i: { quantity: number; product_name: string }) => `${i.quantity}x ${i.product_name}`).join(', ')
    };
  });

  return apiOk({
    items,
    stats,
    outletCount: outletIds.length,
    pagination: { page, pageSize, total: count || 0, totalPages: Math.max(1, Math.ceil((count || 0) / pageSize)) },
  });
}
