import { EVENT_SALES_ID, EVENT_SALES_LABEL } from '@/lib/vendor/event-sales';
import { createClient } from '@/lib/supabase/server';
import { createServiceClient } from '@/lib/supabase/service';
import type { RecentOrder } from '@/components/vendor/recent-transactions';
import { outletLocation, outletShortName } from '@/lib/outlet-display';
import { isInventoryConfiguredForOutlets, isRatingEligibleProduct, isVisibleActiveProduct, resolveProductOutlet } from '@/lib/vendor/product-scope';
import { productImageUrl } from '@/lib/storage/product-image';
import { readAllRows } from '@/lib/supabase/read-all';
import { isOperatingHoursOpenNow } from '@/lib/customer/operating-hours';
import type { OperatingHours } from '@/backend/core/types';
import { hasOpenBooking } from '@/lib/food/generic-fulfil-policy';
import { findOrdersWithActiveRefund } from '@/lib/orders/active-refund';
import { effectiveFulfilStatus, summarizeFulfilStatus } from '@/lib/orders/fulfilment-status';
import { allocateDashboardRevenue, classifyDashboardSale, matchesDashboardSalesMode, summarizeDashboardPayments, type DashboardPayment, type DashboardSaleClass, type DashboardSalesMode } from '@/lib/vendor/dashboard-metrics';
import type { AppLocale } from '@/lib/i18n/locale';
import { malaysiaTwelveMonthStart } from '@/lib/datetime/malaysia';

export type DashboardFilter = 'today' | '7d' | '30d' | '12m' | 'custom';
export type DashboardCustomRange = { from?: string; to?: string };

type DashboardRow = {
  id: string;
  order_id: string;
  outlet_id: string;
  product_id: string | null;
  product_name: string;
  quantity: number;
  line_total: number;
  fulfil_status: string;
  slot_id: string | null;
  slot_starts_at: string | null;
  created_at: string;
  status?: string;
  name?: string;
  city?: string | null;
  state?: string | null;
  cover_url?: string | null;
  product_type?: string | null;
  requires_booking?: boolean | null;
  rating?: number;
  operating_hours?: OperatingHours | null;
  orders?: { display_id?: string | null; user_id?: string | null; status?: string | null; subtotal?: number | string | null; total_amount?: number | string | null; order_settlements?: Array<{ gross_sen: number | string | null }> | null; paid_at?: string | null; completed_at?: string | null; payments?: DashboardPayment[] | null };
};

type DashboardProduct = {
  id: string;
  name: string;
  status: string | null;
  outlet_id: string | null;
  cover_url?: string | null;
  product_type?: string | null;
  requires_booking?: boolean | null;
  outlet_offers?: Array<{ outlet_id: string; status?: string | null }> | null;
  product_variants?: Array<{ id: string; is_active?: boolean | null; inventory?: Array<{ outlet_id: string }> | null }> | null;
};

type DashboardReviewMetric = {
  scope_id: string;
  context_scope_id: string | null;
  rating: number | string;
  review_count: number | string;
};

type RecentOrderDraft = RecentOrder & { display_id?: string | null; fulfil_statuses: string[] };
export type StockAlert = { variantId: string; productId: string; productName: string; variantName: string; outletId: string; quantity: number; reserved: number; available: number; threshold: number; updatedAt?: string | null; coverUrl: string | null };
export type InventorySetupItem = { productId: string; productName: string; outletId: string; outletName: string; coverUrl: string | null };
export type DashboardProductRow = { productId: string | null; name: string; coverUrl: string | null; quantity: number; revenue: number; rating: number | null; reviews: number; stock: number | null; isLowStock: boolean };
export type DashboardOutletRow = { id: string; name: string; location: string; revenue: number; orders: number; share: number; isOpen: boolean | null; isActive: boolean };
/** One order line waiting for the vendor, for the dashboard's quick-fulfil panel (oldest first). */
const SALES_COLUMNS = 'id,order_id,outlet_id,product_id,product_name,quantity,line_total,fulfil_status,slot_id,slot_starts_at,created_at,orders!inner(display_id,user_id,status,subtotal,total_amount,created_at,paid_at,completed_at,payments(status,provider,is_live),order_settlements(*))';

export type DashboardPendingItem = { id: string; orderId: string; orderReference: string; productName: string; quantity: number; fulfilStatus: string; orderStatus: string; categorySlug?: string; foodQrScannedAt?: string | null; retailQrScannedAt?: string | null; productType?: string | null; requiresBooking?: boolean | null; isEventPickup?: boolean; awaitsCheckIn?: boolean; outletName: string; createdAt: string };
export type DashboardReview = { id: string; productName: string; rating: number; body: string; createdAt: string };

const TIME_ZONE = 'Asia/Kuala_Lumpur';
const REVIEW_PRODUCT_ID_BATCH_SIZE = 100;
const REVIEW_METRIC_PAGE_SIZE = 500;

function number(value: unknown) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function parts(date: Date) {
  const values = new Intl.DateTimeFormat('en-CA', {
    timeZone: TIME_ZONE,
    year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(date);
  return Object.fromEntries(values.filter((part) => part.type !== 'literal').map((part) => [part.type, part.value]));
}

function malaysiaMidnight(date: Date) {
  const local = parts(date);
  return new Date(Date.UTC(Number(local.year), Number(local.month) - 1, Number(local.day)) - 8 * 60 * 60 * 1000);
}

/** Longer custom ranges keep only the days with sales. */
const MAX_FILLED_CHART_DAYS = 370;

function rangeFor(filter: DashboardFilter, customRange?: DashboardCustomRange) {
  const now = new Date();
  const today = malaysiaMidnight(now);
  let start = today;
  let end = now;
  if (filter === 'custom' && customRange?.from) {
    const from = new Date(`${customRange.from}T00:00:00+08:00`);
    const to = new Date(`${customRange.to || customRange.from}T23:59:59.999+08:00`);
    if (!Number.isNaN(from.getTime()) && !Number.isNaN(to.getTime()) && from <= to) {
      start = from;
      end = to < now ? to : now;
    }
  }
  if (filter === '7d') start = new Date(today.getTime() - 6 * 86400000);
  if (filter === '30d') start = new Date(today.getTime() - 29 * 86400000);
  if (filter === '12m') start = malaysiaTwelveMonthStart(now);
  const duration = Math.max(1, end.getTime() - start.getTime());
  if (filter === 'today') {
    const previousStart = new Date(start.getTime() - 86400000);
    return { now: end, start, previousStart, previousEnd: new Date(previousStart.getTime() + duration) };
  }
  return { now: end, start, previousStart: new Date(start.getTime() - duration), previousEnd: start };
}

function bucketKey(date: Date, filter: DashboardFilter) {
  const local = parts(date);
  if (filter === 'today') return `${local.year}-${local.month}-${local.day}-${local.hour}`;
  if (filter === '12m') return `${local.year}-${local.month}`;
  return `${local.year}-${local.month}-${local.day}`;
}

function bucketLabel(key: string, filter: DashboardFilter, locale: AppLocale) {
  const date = filter === 'today'
    ? new Date(`${key.slice(0, 10)}T${key.slice(11)}:00:00+08:00`)
    : filter === '12m'
      ? new Date(`${key}-01T00:00:00+08:00`)
      : new Date(`${key}T00:00:00+08:00`);
  return new Intl.DateTimeFormat(locale === 'en' ? 'en-MY' : locale, filter === 'today'
    ? { timeZone: TIME_ZONE, hour: 'numeric' }
    : filter === '12m'
      ? { timeZone: TIME_ZONE, month: 'short', year: '2-digit' }
      : { timeZone: TIME_ZONE, day: '2-digit', month: 'short' }).format(date);
}

function saleClass(item: DashboardRow): DashboardSaleClass {
  return classifyDashboardSale(item.orders?.status, item.orders?.payments);
}

function sumRevenue(items: DashboardRow[], mode: DashboardSalesMode) {
  const selectedItems = items.filter((item) => matchesDashboardSalesMode(saleClass(item), mode));
  return [...allocateDashboardRevenue(selectedItems)].reduce((total, [, amount]) => total + amount, 0);
}

function sumClassRevenue(items: DashboardRow[], target: DashboardSaleClass) {
  const scopedItems = items.filter((item) => saleClass(item) === target);
  return [...allocateDashboardRevenue(scopedItems)].reduce((total, [, amount]) => total + amount, 0);
}

function percentChange(current: number, previous: number): number | null {
  if (!previous) return current ? null : 0;
  return Math.round(((current - previous) / previous) * 1000) / 10;
}

export async function getVendorDashboardData(filter: DashboardFilter = '7d', customRange?: DashboardCustomRange, salesMode: DashboardSalesMode = 'live', locale: AppLocale = 'en') {
  const authDb = await createClient();
  const { data: { user } } = await authDb.auth.getUser();
  if (!user) return null;

  // The owner may still view a suspended vendor, but only when no approved vendor is theirs to open.
  const { data: ownedVendors, error: vendorError } = await authDb
    .from('vendors').select('id,name,status').eq('owner_id', user.id).in('status', ['approved', 'suspended']).order('status').limit(1);
  if (vendorError) throw vendorError;
  const ownedVendor = ownedVendors?.[0];
  let vendor = ownedVendor?.status === 'approved' ? ownedVendor : undefined;
  let role: 'vendor_owner' | 'outlet_manager' = 'vendor_owner';
  let scopedOutletIds: string[] | null = null;

  if (!vendor) {
    const { data: assignments, error: assignmentError } = await authDb
      .from('outlet_managers')
      .select('outlet_id,outlets(vendor_id)')
      .eq('user_id', user.id);
    if (assignmentError) throw assignmentError;
    const managerAssignments = assignments || [];
    const managerVendorIds = [...new Set(managerAssignments.map((assignment: { outlets: { vendor_id: string } | { vendor_id: string }[]; outlet_id?: string }) => {
      const outlet = Array.isArray(assignment.outlets) ? assignment.outlets[0] : assignment.outlets;
      return outlet?.vendor_id;
    }).filter(Boolean))];
    const managerVendorId = managerVendorIds[0];
    if (managerVendorId) {
      const { data: managerVendors, error: managerVendorError } = await authDb
        .from('vendors').select('id,name,status').eq('id', managerVendorId).eq('status', 'approved').limit(1);
      if (managerVendorError) throw managerVendorError;
      vendor = managerVendors?.[0];
      role = 'outlet_manager';
      scopedOutletIds = managerAssignments.filter((assignment: { outlets: { vendor_id: string } | { vendor_id: string }[]; outlet_id?: string }) => {
        const outlet = Array.isArray(assignment.outlets) ? assignment.outlets[0] : assignment.outlets;
        return outlet?.vendor_id === managerVendorId && assignment.outlet_id;
      }).map((assignment: { outlet_id: string }) => assignment.outlet_id);
    }
  }
  if (!vendor && ownedVendor) {
    vendor = ownedVendor;
    role = 'vendor_owner';
    scopedOutletIds = null;
  }
  if (!vendor) return null;

  // The checked-in orders RLS policy joins back to order_items. Querying the
  // two tables through the anon session triggers Postgres policy recursion.
  // Ownership is verified above with the user session; this server-only
  // service client is then restricted to that verified vendor scope.
  const db = createServiceClient();

  const { data: outlets, error: outletError } = await db
    .from('outlets').select('id,name,city,state,status,operating_hours').eq('vendor_id', vendor.id).order('name');
  if (outletError) throw outletError;
  const outletRows = ((scopedOutletIds ? (outlets || []).filter((outlet: { id: string }) => scopedOutletIds?.includes(outlet.id)) : outlets || [])) as unknown as DashboardRow[];
  const outletIds = outletRows.map((outlet) => outlet.id);
  const { now, start, previousStart, previousEnd } = rangeFor(filter, customRange);

  const [itemsResult, productsResult, pendingResult, inventoryResult, eventItemsResult] = await Promise.all([
    outletIds.length
      ? readAllRows<DashboardRow>((from, to) => db.from('order_items').select(SALES_COLUMNS).in('outlet_id', outletIds).gte('created_at', previousStart.toISOString()).lte('created_at', now.toISOString()).order('created_at', { ascending: false }).order('id').range(from, to))
      : Promise.resolve({ data: [], error: null }),
    outletIds.length
      ? readAllRows<DashboardProduct>((from, to) => db.from('products').select('id,name,base_price,product_type,requires_booking,status,outlet_id,cover_url,outlet_offers(outlet_id,status),product_variants(id,is_active,inventory(outlet_id))').eq('vendor_id', vendor.id).or(`outlet_id.in.(${outletIds.join(',')}),outlet_id.is.null`).order('id').range(from, to))
      : Promise.resolve({ data: [], error: null }),
    outletIds.length
      ? readAllRows((from, to) => db.from('order_items').select('id,order_id,product_name,quantity,fulfil_status,outlet_id,created_at,food_fulfilment_mode,food_qr_scanned_at,retail_qr_scanned_at,event_location_id,event_listing_id,slot_starts_at,products(product_type,requires_booking,categories(slug)),bookings(status),orders!inner(display_id,status)').in('outlet_id', outletIds).in('fulfil_status', ['pending', 'ready']).eq('orders.status', 'paid').order('created_at', { ascending: true }).order('id').range(from, to))
      : Promise.resolve({ data: [], error: null }),
    // Scoped in the database: the service client must never scan every vendor's stock rows.
    outletIds.length
      ? readAllRows((from, to) => db.from('inventory').select('variant_id,outlet_id,quantity,reserved,low_stock_threshold,updated_at,product_variants!inner(id,name,product_id,is_active,products!inner(id,name,status,outlet_id,cover_url,outlet_offers(outlet_id,status)))').in('outlet_id', outletIds).order('id').range(from, to))
      : Promise.resolve({ data: [], error: null }),
    scopedOutletIds
      ? Promise.resolve({ data: [], error: null })
      : readAllRows<DashboardRow>((from, to) => db.from('order_items').select(SALES_COLUMNS).eq('vendor_id', vendor.id).is('outlet_id', null).not('event_location_id', 'is', null).gte('created_at', previousStart.toISOString()).lte('created_at', now.toISOString()).order('created_at', { ascending: false }).order('id').range(from, to)),
  ]);
  if (itemsResult.error) throw itemsResult.error;
  if (eventItemsResult.error) throw eventItemsResult.error;
  if (productsResult.error) throw productsResult.error;
  if (pendingResult.error) throw pendingResult.error;
  if (inventoryResult.error) throw inventoryResult.error;

  // Latest visible reviews in the caller's scope; read-only (vendors cannot reply yet).
  let reviewsQuery = db.from('reviews').select('id,product_id,rating,title,body,created_at')
    .eq('vendor_id', vendor.id).eq('is_visible', true);
  if (scopedOutletIds) reviewsQuery = reviewsQuery.in('outlet_id', outletIds);
  const [latestReviewsResult, unreadMessages] = await Promise.all([
    outletIds.length ? reviewsQuery.order('created_at', { ascending: false }).limit(3) : Promise.resolve({ data: [], error: null }),
    // The caller's own unread chat count (user session, same RPC as the sidebar badge). A failure hides the tile.
    (async () => {
      try {
        const { data, error } = await authDb.rpc('get_chat_unread_count');
        return !error && typeof data === 'number' ? data : null;
      } catch {
        return null;
      }
    })(),
  ]);
  if (latestReviewsResult.error) throw latestReviewsResult.error;

  const allItems = [
    ...((itemsResult.data || []) as DashboardRow[]),
    ...((eventItemsResult.data || []) as DashboardRow[]).map((item) => ({ ...item, outlet_id: EVENT_SALES_ID })),
  ];
  const currentItems = allItems.filter((item) => new Date(item.created_at) >= start);
  const previousItems = allItems.filter((item) => new Date(item.created_at) >= previousStart && new Date(item.created_at) < previousEnd);
  const currentOrderIds = new Set(currentItems.map((item) => item.order_id));
  type PendingRow = { food_fulfilment_mode: string | null; food_qr_scanned_at: string | null; retail_qr_scanned_at: string | null; event_location_id: string | null; event_listing_id: string | null; slot_starts_at: string | null; bookings?: unknown; products: { product_type?: string | null; requires_booking?: boolean | null; categories: { slug: string } | Array<{ slug: string }> | null } | Array<{ product_type?: string | null; requires_booking?: boolean | null; categories: { slug: string } | Array<{ slug: string }> | null }> | null; id: string; order_id: string; product_name: string; quantity: number | string; fulfil_status: string; outlet_id: string; created_at: string; orders: { display_id?: string | null; status?: string | null } | Array<{ display_id?: string | null; status?: string | null }> | null };
  const waitingRows = (pendingResult.data || []) as unknown as PendingRow[];
  // An order with a refund request cannot be handed over, so it is not work waiting for the shop.
  const refunds = await findOrdersWithActiveRefund(db, waitingRows.map((item) => item.order_id));
  if (refunds.error) throw refunds.error;
  const pendingRows = waitingRows.filter((item) => !refunds.orderIds.has(item.order_id));
  const pendingOrdersCount = new Set(pendingRows.map((item) => item.order_id)).size;
  const previousOrderIds = new Set(previousItems.map((item) => item.order_id));
  const products = (productsResult.data || []) as unknown as DashboardProduct[];
  const ratingScopeType = role === 'outlet_manager' ? 'product_outlet' : 'product';
  const productIdBatches = Array.from({ length: Math.ceil(products.length / REVIEW_PRODUCT_ID_BATCH_SIZE) }, (_, index) =>
    products.slice(index * REVIEW_PRODUCT_ID_BATCH_SIZE, (index + 1) * REVIEW_PRODUCT_ID_BATCH_SIZE).map((product) => product.id),
  );
  const reviewMetrics = (await Promise.all(productIdBatches.map(async (productIds) => {
    const rows: DashboardReviewMetric[] = [];
    for (let from = 0; ; from += REVIEW_METRIC_PAGE_SIZE) {
      let query = db
        .from('review_rating_metrics_by_scope')
        .select('scope_id,context_scope_id,rating,review_count')
        .eq('scope_type', ratingScopeType)
        .in('scope_id', productIds)
        .order('scope_id')
        .order('context_scope_id')
        .order('rating')
        .range(from, from + REVIEW_METRIC_PAGE_SIZE - 1);
      if (role === 'outlet_manager') query = query.in('context_scope_id', outletIds);
      const { data, error } = await query;
      if (error) throw error;
      const page = (data || []) as unknown as DashboardReviewMetric[];
      rows.push(...page);
      if (page.length < REVIEW_METRIC_PAGE_SIZE) break;
    }
    return rows;
  }))).flat();
  const outletNames: Record<string, string | undefined> = Object.fromEntries(outletRows.map((outlet) => [outlet.id, outlet.name]));
  outletNames[EVENT_SALES_ID] = EVENT_SALES_LABEL;
  // Strip the vendor brand prefix from each outlet name to get a unique location label.
  // e.g. "Rasa Malaysia — Ipoh Old Town" → "Ipoh Old Town"
  // Falls back to city or the full name if no dash separator is found.
  const rawShortNames = outletRows.map((outlet) => ({ id: outlet.id, shortName: outletShortName(outlet.name, vendor.name) }));
  // Disambiguate duplicates: if two outlets resolve to the same label, append (2), (3) …
  const seenCounts = new Map<string, number>();
  const outletShortNames = Object.fromEntries(
    rawShortNames.map(({ id, shortName }) => {
      const count = (seenCounts.get(shortName) ?? 0) + 1;
      seenCounts.set(shortName, count);
      return [id, count === 1 ? shortName : `${shortName} (${count})`];
    }),
  );
  const outletLocations = Object.fromEntries(outletRows.map((outlet) => [outlet.id, outletLocation(outlet.city, outlet.state)]));
  const productNames = Object.fromEntries(products.map((product) => [product.id, product.name]));
  const productById = Object.fromEntries(products.map((product) => [product.id, product]));
  const activeOutletRows = outletRows.filter((outlet) => outlet.status === 'active');
  const activeOutletIds = activeOutletRows.map((outlet) => outlet.id);
  const stockSetupRows = products.flatMap((product) => {
    if (product.status !== 'active' || product.requires_booking || product.product_type === 'digital' || !isVisibleActiveProduct(product, activeOutletIds)) return [];
    return activeOutletIds.flatMap((outletId) => {
      if (!resolveProductOutlet(product, [outletId]) || isInventoryConfiguredForOutlets(product.product_variants ?? [], [outletId])) return [];
      return [{
        productId: product.id,
        productName: product.name,
        outletId,
        outletName: outletNames[outletId] || 'Unknown outlet',
        coverUrl: productImageUrl(product.cover_url) || null,
      }];
    });
  });
  const inventorySetupCount = stockSetupRows.length;
  const inventorySetupItems = stockSetupRows.slice(0, 12) as InventorySetupItem[];
  const productOutletIds = Object.fromEntries(products.flatMap((product) => {
    const outlet = resolveProductOutlet(product, outletIds);
    return outlet ? [[product.id, outlet.id]] : [];
  }));
  const productStock = new Map<string, number>();
  const allStockAlerts = ((inventoryResult.data || []) as Array<{ outlet_id: string; product_variants: unknown; quantity: number | string | null; reserved: number | string | null; low_stock_threshold: number | string | null; updated_at?: string | null; variant_id: string }>).flatMap((row) => {
    const variant = Array.isArray(row.product_variants) ? row.product_variants[0] : row.product_variants;
    const product = Array.isArray(variant?.products) ? variant.products[0] : variant?.products;
    const resolvedOutlet = product && outletIds.includes(row.outlet_id) ? resolveProductOutlet(product, [row.outlet_id]) : null;
    if (!variant || variant.is_active === false || !product || product.status !== 'active' || !resolvedOutlet) return [];
    const quantity = number(row.quantity);
    const reserved = number(row.reserved);
    const available = Math.max(0, quantity - reserved);
    const threshold = Math.max(0, number(row.low_stock_threshold ?? 5));
    productStock.set(product.id, (productStock.get(product.id) ?? 0) + available);
    return available <= threshold ? [{ variantId: row.variant_id, productId: product.id, productName: product.name, variantName: variant.name, outletId: resolvedOutlet.id, quantity, reserved, available, threshold, updatedAt: row.updated_at ?? null, coverUrl: productImageUrl(product.cover_url) || null }] : [];
  }).sort((a, b) => a.available - b.available) as StockAlert[];
  const stockAlerts = allStockAlerts.slice(0, 12);

  const chartMap = new Map<string, { revenue: number; orders: Set<string> }>();
  const selectedSalesItems = currentItems.filter((item) => matchesDashboardSalesMode(saleClass(item), salesMode));
  const salesRevenueByItem = allocateDashboardRevenue(selectedSalesItems);
  const orderAmountByItem = allocateDashboardRevenue(currentItems);
  for (const item of selectedSalesItems) {
    const key = bucketKey(new Date(item.created_at), filter);
    const point = chartMap.get(key) || { revenue: 0, orders: new Set<string>() };
    point.revenue += salesRevenueByItem.get(item.id) ?? 0;
    point.orders.add(item.order_id);
    chartMap.set(key, point);
  }
  // Hours, days or months without sales are points of zero, otherwise the line looks like steady sales.
  if (chartMap.size > 0 && now.getTime() - start.getTime() <= MAX_FILLED_CHART_DAYS * 86400000) {
    const step = filter === 'today' ? 3600000 : 86400000;
    for (let time = start.getTime(); time <= now.getTime(); time += step) {
      const key = bucketKey(new Date(time), filter);
      if (!chartMap.has(key)) chartMap.set(key, { revenue: 0, orders: new Set() });
    }
  }
  const chart = [...chartMap.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([key, point]) => ({
    label: bucketLabel(key, filter, locale), revenue: Math.round(point.revenue * 100) / 100, orders: point.orders.size,
  }));

  const outletMap = new Map<string, number>();
  for (const item of selectedSalesItems) outletMap.set(item.outlet_id, (outletMap.get(item.outlet_id) || 0) + (salesRevenueByItem.get(item.id) ?? 0));
  const salesByOutlet = [...outletMap.entries()].sort(([, a], [, b]) => b - a).map(([outletId, revenue], index) => ({
    name: outletShortNames[outletId] || outletNames[outletId] || 'Unknown outlet', fullName: outletNames[outletId] || 'Unknown outlet', revenue: Math.round(revenue * 100) / 100, color: ['#010066', '#1d2a8a', '#b45309', '#be123c', '#7c3aed'][index % 5],
  }));

  const productMap = new Map<string, { name: string; quantity: number; revenue: number; coverUrl: string | null; outletName: string }>();
  for (const item of selectedSalesItems) {
    const key = item.product_id || item.product_name;
    const product = productMap.get(key) || { name: item.product_name, quantity: 0, revenue: 0, coverUrl: productImageUrl(productById[key]?.cover_url) || null, outletName: outletShortNames[item.outlet_id] || outletNames[item.outlet_id] || 'Unknown outlet' };
    product.quantity += number(item.quantity);
    product.revenue += salesRevenueByItem.get(item.id) ?? 0;
    productMap.set(key, product);
  }

  const ratingMap = new Map<string, { total: number; count: number }>();
  for (const review of reviewMetrics) {
    const key = review.scope_id;
    const product = productById[key];
    if (!product || !isRatingEligibleProduct(product, outletIds)) continue;
    const ratingValue = number(review.rating);
    const reviewCount = number(review.review_count);
    if (!Number.isInteger(ratingValue) || ratingValue < 1 || ratingValue > 5 || !Number.isInteger(reviewCount) || reviewCount < 1) continue;
    const rating = ratingMap.get(key) || { total: 0, count: 0 };
    rating.total += ratingValue * reviewCount;
    rating.count += reviewCount;
    ratingMap.set(key, rating);
  }
  const topRated = [...ratingMap.entries()].sort(([, a], [, b]) => (b.total / b.count) - (a.total / a.count) || b.count - a.count).slice(0, 5).map(([productId, rating]) => ({
    name: productNames[productId] || 'Unnamed experience', coverUrl: productImageUrl(productById[productId]?.cover_url) || null, rating: Math.round((rating.total / rating.count) * 10) / 10, reviews: rating.count, outletName: outletShortNames[productOutletIds[productId] || ''] || 'Unknown outlet',
  }));

  const lowStockProductIds = new Set(allStockAlerts.map((alert) => alert.productId));
  const productRow = (productId: string | null, fallbackName: string): DashboardProductRow => {
    const sales = productMap.get(productId || fallbackName);
    const rating = productId ? ratingMap.get(productId) : undefined;
    return {
      productId,
      name: (productId && productNames[productId]) || sales?.name || fallbackName,
      coverUrl: sales?.coverUrl ?? (productId ? productImageUrl(productById[productId]?.cover_url) || null : null),
      quantity: sales?.quantity ?? 0,
      revenue: Math.round((sales?.revenue ?? 0) * 100) / 100,
      rating: rating ? Math.round((rating.total / rating.count) * 10) / 10 : null,
      reviews: rating?.count ?? 0,
      stock: productId && productStock.has(productId) ? productStock.get(productId)! : null,
      isLowStock: Boolean(productId && lowStockProductIds.has(productId)),
    };
  };
  const topSelling = [...productMap.entries()].sort(([, a], [, b]) => b.quantity - a.quantity).slice(0, 6)
    .map(([key, product]) => productRow(productById[key] ? key : null, product.name));
  const topRatedProducts = [...ratingMap.entries()].sort(([, a], [, b]) => (b.total / b.count) - (a.total / a.count) || b.count - a.count).slice(0, 6)
    .map(([productId]) => productRow(productId, 'Unnamed experience'));

  const recentOrderMap = new Map<string, RecentOrderDraft>();
  for (const item of currentItems) {
    const isEventSale = item.outlet_id === EVENT_SALES_ID;
    const itemWithNames = { ...item, outlet_name: outletShortNames[item.outlet_id] || outletNames[item.outlet_id] || 'Unknown outlet', outlet_location: isEventSale ? undefined : outletLocations[item.outlet_id] || 'Malaysia', order_status: item.orders?.status || 'unknown' };
    if (!recentOrderMap.has(item.order_id)) {
      const product = item.product_id ? productById[item.product_id] : null;
      recentOrderMap.set(item.order_id, { order_id: item.order_id, display_id: item.orders?.display_id, created_at: item.created_at, order_status: itemWithNames.order_status, order_total: 0, order_amount: 0, payment: summarizeDashboardPayments(item.orders?.payments), quantity: 0, item_count: 0, product_name: item.product_name, productType: product?.product_type, coverUrl: productImageUrl(product?.cover_url), outlet_name: itemWithNames.outlet_name, outlet_id: isEventSale ? undefined : item.outlet_id, outlet_location: itemWithNames.outlet_location, fulfil_status: 'pending', fulfil_statuses: [], items: [] });
    }
    const order = recentOrderMap.get(item.order_id)!;
    order.created_at = new Date(item.created_at) > new Date(order.created_at) ? item.created_at : order.created_at;
    order.order_total += number(item.line_total);
    order.order_amount += orderAmountByItem.get(item.id) ?? 0;
    order.quantity += number(item.quantity);
    order.item_count += 1;
    const fulfilStatus = effectiveFulfilStatus(item.orders?.status, item.fulfil_status);
    order.fulfil_statuses.push(fulfilStatus);
    order.items.push({ id: item.id, product_name: item.product_name, quantity: item.quantity, line_total: item.line_total, fulfil_status: fulfilStatus, outlet_name: itemWithNames.outlet_name, outlet_id: isEventSale ? undefined : item.outlet_id, outlet_location: itemWithNames.outlet_location });
  }
  const recentTransactions = [...recentOrderMap.values()]
    .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime())
    .slice(0, 8)
    .map((order) => ({
      ...order,
      fulfil_status: summarizeFulfilStatus(order.order_status, order.fulfil_statuses),
    }));
  const totalRevenue = sumRevenue(currentItems, salesMode);
  const previousRevenue = sumRevenue(previousItems, salesMode);
  const simulatedItems = currentItems.filter((item) => saleClass(item) === 'simulated');
  const unverifiedItems = currentItems.filter((item) => saleClass(item) === 'unverified');
  const simulatedOrderIds = new Set(simulatedItems.map((item) => item.order_id));
  const unverifiedOrderIds = new Set(unverifiedItems.map((item) => item.order_id));
  const activeProducts = products.filter((product) => isVisibleActiveProduct(product, outletIds)).length;
  const activeOutlets = outletRows.filter((outlet) => outlet.status === 'active').length;
  const bookingItems = selectedSalesItems.filter((item) => item.slot_id || item.slot_starts_at).length;
  const totalOutletSales = salesByOutlet.reduce((total, outlet) => total + outlet.revenue, 0);

  const selectedOrderIds = new Set(selectedSalesItems.map((item) => item.order_id));
  const previousSelectedOrderIds = new Set(previousItems.filter((item) => matchesDashboardSalesMode(saleClass(item), salesMode)).map((item) => item.order_id));
  const averageOrder = selectedOrderIds.size ? totalRevenue / selectedOrderIds.size : 0;
  const previousAverageOrder = previousSelectedOrderIds.size ? previousRevenue / previousSelectedOrderIds.size : 0;
  const averageOrderGrowth = selectedOrderIds.size && previousSelectedOrderIds.size
    ? percentChange(averageOrder, previousAverageOrder)
    : null;
  // Repeat customers: share of this period's buyers (selected sales) with more than one order in the period.
  const ordersByCustomer = new Map<string, Set<string>>();
  for (const item of selectedSalesItems) {
    const customerId = item.orders?.user_id;
    if (!customerId) continue;
    const customerOrders = ordersByCustomer.get(customerId) ?? new Set<string>();
    customerOrders.add(item.order_id);
    ordersByCustomer.set(customerId, customerOrders);
  }
  const repeatCustomers = [...ordersByCustomer.values()].filter((orders) => orders.size > 1).length;
  const repeatCustomerShare = ordersByCustomer.size ? Math.round((repeatCustomers / ordersByCustomer.size) * 100) : null;

  const outletOrderIds = new Map<string, Set<string>>();
  for (const item of selectedSalesItems) {
    const ids = outletOrderIds.get(item.outlet_id) ?? new Set<string>();
    ids.add(item.order_id);
    outletOrderIds.set(item.outlet_id, ids);
  }
  const outletSummaries: DashboardOutletRow[] = outletRows.map((outlet) => {
    const revenue = Math.round((outletMap.get(outlet.id) ?? 0) * 100) / 100;
    return {
      id: outlet.id,
      name: outletShortNames[outlet.id] || outlet.name || 'Unknown outlet',
      location: outletLocations[outlet.id] || 'Malaysia',
      revenue,
      orders: outletOrderIds.get(outlet.id)?.size ?? 0,
      share: totalOutletSales > 0 ? Math.round((revenue / totalOutletSales) * 100) : 0,
      isOpen: outlet.operating_hours ? outlet.status === 'active' && isOperatingHoursOpenNow(outlet.operating_hours) : null,
      isActive: outlet.status === 'active',
    };
  }).sort((a, b) => b.revenue - a.revenue || a.name.localeCompare(b.name)).slice(0, 6);

  const pendingItems: DashboardPendingItem[] = pendingRows.slice(0, 20).map((row) => {
    const order = Array.isArray(row.orders) ? row.orders[0] : row.orders;
    const product = Array.isArray(row.products) ? row.products[0] : row.products;
    const category = Array.isArray(product?.categories) ? product.categories[0] : product?.categories;
    return {
      id: row.id,
      orderId: row.order_id,
      orderReference: order?.display_id || `#${row.order_id.slice(0, 8)}`,
      productName: row.product_name,
      quantity: number(row.quantity),
      fulfilStatus: row.fulfil_status,
      orderStatus: order?.status || 'paid',
      categorySlug: row.food_fulfilment_mode ? 'food' : category?.slug,
      foodQrScannedAt: row.food_qr_scanned_at,
      retailQrScannedAt: row.retail_qr_scanned_at,
      productType: product?.product_type ?? null,
      requiresBooking: product?.requires_booking ?? null,
      isEventPickup: Boolean(row.event_location_id || row.event_listing_id || row.slot_starts_at),
      awaitsCheckIn: hasOpenBooking(row.bookings),
      outletName: outletShortNames[row.outlet_id] || outletNames[row.outlet_id] || 'Unknown outlet',
      createdAt: row.created_at,
    };
  });

  const latestReviews: DashboardReview[] = ((latestReviewsResult.data || []) as Array<{ id: string; product_id: string | null; rating: number | string; title: string | null; body: string | null; created_at: string }>).map((review) => ({
    id: review.id,
    productName: (review.product_id && productNames[review.product_id]) || '',
    rating: number(review.rating),
    body: (review.body || review.title || '').trim(),
    createdAt: review.created_at,
  }));

  const salesByProduct = [...productMap.entries()]
    .sort(([, a], [, b]) => b.revenue - a.revenue)
    .map(([, product], index) => ({
      name: product.name,
      revenue: Math.round(product.revenue * 100) / 100,
      color: ['#010066', '#1d2a8a', '#b45309', '#be123c', '#7c3aed'][index % 5],
    }));
  const totalProductSales = salesByProduct.reduce((total, product) => total + product.revenue, 0);

  return {
    vendor,
    role,
    outletId: role === 'outlet_manager' ? outletIds[0] || null : null,
    filter,
    salesMode,
    range: { start: start.toISOString(), end: now.toISOString() },
    stats: {
      totalRevenue: Math.round(totalRevenue * 100) / 100,
      totalOrders: currentOrderIds.size,
      salesOrders: selectedOrderIds.size,
      simulatedRevenue: Math.round(sumClassRevenue(currentItems, 'simulated') * 100) / 100,
      simulatedOrders: simulatedOrderIds.size,
      unverifiedRevenue: Math.round(sumClassRevenue(currentItems, 'unverified') * 100) / 100,
      unverifiedOrders: unverifiedOrderIds.size,
      pendingOrders: pendingOrdersCount,
      activeProducts,
      activeOutlets,
      bookingItems,
      revenueGrowth: percentChange(totalRevenue, previousRevenue),
      ordersGrowth: percentChange(currentOrderIds.size, previousOrderIds.size),
      salesOrdersGrowth: percentChange(selectedOrderIds.size, previousSelectedOrderIds.size),
      averageOrder: Math.round(averageOrder * 100) / 100,
      averageOrderGrowth,
      repeatCustomerShare,
      unreadMessages,
      lowStockCount: allStockAlerts.length,
    },
    outlets: outletSummaries,
    outletCount: outletRows.length,
    pendingItems,
    pendingItemsTotal: pendingRows.length,
    latestReviews,
    topRatedProducts,
    chart,
    salesByOutlet,
    totalOutletSales: Math.round(totalOutletSales * 100) / 100,
    salesByProduct,
    totalProductSales: Math.round(totalProductSales * 100) / 100,
    topSelling,
    topRated,
    recentTransactions,
    stockAlerts,
    inventorySetupCount,
    inventorySetupItems,
  };
}

export function formatGrowth(value: number | null) {
  if (value === null) return 'No prior period data';
  return `${value >= 0 ? '+' : ''}${value}% vs previous period`;
}
