import { createClient } from '@/lib/supabase/server';
import { createServiceClient } from '@/lib/supabase/service';
import { readAllRows } from '@/lib/supabase/read-all';
import { EVENT_SALES_ID, EVENT_SALES_LABEL } from '@/lib/vendor/event-sales';
import { isRatingEligibleProduct, isVisibleActiveProduct } from '@/lib/vendor/product-scope';
import { allocateDashboardRevenue, classifyDashboardSale, matchesDashboardSalesMode, type DashboardPayment, type DashboardSaleClass, type DashboardSalesMode, type OrderSettlementAmount } from '@/lib/vendor/dashboard-metrics';
import { malaysiaTwelveMonthStart } from '@/lib/datetime/malaysia';

export type AnalyticsFilter = '7d' | '30d' | '12m';

export type AnalyticsItem = {
  order_id: string;
  outlet_id: string;
  product_id: string | null;
  product_name: string;
  quantity: number;
  line_total: number;
  created_at: string;
  slot_starts_at: string | null;
  order_status: string;
  /**
   * Payment provenance, classified the same way as the Vendor Dashboard
   * (classifyDashboardSale). When present it decides revenue, so both pages
   * use one sales definition; absent only for pure builder inputs in tests.
   */
  sale_class?: DashboardSaleClass;
};

export type AnalyticsProduct = {
  id: string;
  name: string;
  base_price: number;
  status: string | null;
  outlet_id: string | null;
  outlet_offers?: Array<{ outlet_id: string; status?: string | null }> | null;
};

export type AnalyticsReview = { product_id: string; rating: number; created_at: string };
export type AnalyticsOutlet = { id: string; name: string; city: string | null; state: string | null };

export type AnalyticsInput = {
  range: { start: string; end: string };
  items: AnalyticsItem[];
  products: AnalyticsProduct[];
  reviews: AnalyticsReview[];
  outlets: AnalyticsOutlet[];
};

export type AnalyticsTrendPoint = {
  label: string;
  bucketKey?: string;
  bucketGranularity?: 'week' | 'month';
  revenue: number;
  orders: number;
  averageOrderValue: number;
};

export type AnalyticsDemandCell = { weekday: number; hour: number; orders: number };

export type AnalyticsProductPerformance = {
  id: string;
  name: string;
  units: number;
  orders: number;
  revenue: number;
  averageOrderValue: number;
  rating: number | null;
  reviews: number;
  price: number;
  outletName: string;
};

export type AnalyticsOutletPerformance = {
  id: string;
  name: string;
  location: string;
  revenue: number;
  orders: number;
  averageOrderValue: number;
  revenueShare: number;
  products: number;
};

export type AnalyticsInsight = {
  kind: 'top_product' | 'peak_window' | 'outlet_concentration';
  titleKey: string;
  value: string;
};

export type VendorAnalyticsSnapshot = {
  /** Set by getVendorAnalyticsData so the page can subscribe to this vendor's changes. */
  vendorId?: string;
  range: AnalyticsInput['range'];
  filter: AnalyticsFilter;
  outletsAvailable: AnalyticsOutlet[];
  selectedOutletId: string | null;
  metrics: {
    revenue: number;
    orders: number;
    averageOrderValue: number;
    revenuePerOutlet: number;
    topProductShare: number;
    productsWithSales: number;
    peakWindowOrders: number;
    activeProducts: number;
    activeOutlets: number;
    averageRating: number | null;
    reviewCount: number;
  };
  bookingMix: { bookedOrders: number; nonBookedOrders: number; bookingShare: number };
  trend: AnalyticsTrendPoint[];
  demand: AnalyticsDemandCell[];
  products: AnalyticsProductPerformance[];
  outlets: AnalyticsOutletPerformance[];
  ratingDistribution: Array<{ rating: number; count: number }>;
  insights: AnalyticsInsight[];
};

type LocalParts = { year: number; month: number; day: number; hour: number; weekday: number };

const TIME_ZONE = 'Asia/Kuala_Lumpur';
const REVENUE_STATUSES = new Set(['paid', 'completed']);

function number(value: unknown) {
  const result = Number(value);
  return Number.isFinite(result) ? result : 0;
}

function round(value: number, digits = 1) {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

function localParts(value: string | Date): LocalParts {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: TIME_ZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    weekday: 'short',
    hourCycle: 'h23',
  }).formatToParts(new Date(value));
  const values = Object.fromEntries(parts.filter((part) => part.type !== 'literal').map((part) => [part.type, part.value]));
  const weekday = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].indexOf(values.weekday);
  return {
    year: Number(values.year),
    month: Number(values.month),
    day: Number(values.day),
    hour: Number(values.hour),
    weekday: weekday < 0 ? 0 : weekday,
  };
}

function isRevenueItem(item: AnalyticsItem, salesMode: DashboardSalesMode = 'live') {
  // Uses the Dashboard's sales classes, so both pages count the same orders in the same scope.
  if (item.sale_class) return matchesDashboardSalesMode(item.sale_class, salesMode);
  return REVENUE_STATUSES.has(item.order_status);
}

function money(value: number) {
  return round(value, 2);
}

function rangeDuration(start: string, end: string) {
  return new Date(end).getTime() - new Date(start).getTime();
}

function trendBucket(time: string | Date, input: AnalyticsInput) {
  const local = localParts(time);
  const duration = rangeDuration(input.range.start, input.range.end);
  if (duration > 45 * 86400000) return `${local.year}-${String(local.month).padStart(2, '0')}`;
  const date = new Date(Date.UTC(local.year, local.month - 1, local.day));
  const mondayOffset = (date.getUTCDay() + 6) % 7;
  date.setUTCDate(date.getUTCDate() - mondayOffset);
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}-${String(date.getUTCDate()).padStart(2, '0')}`;
}

function trendLabel(key: string, input: AnalyticsInput) {
  const duration = rangeDuration(input.range.start, input.range.end);
  const date = duration > 45 * 86400000
    ? new Date(`${key}-01T00:00:00+08:00`)
    : new Date(`${key}T00:00:00+08:00`);
  return new Intl.DateTimeFormat('en-MY', duration > 45 * 86400000
    ? { timeZone: TIME_ZONE, month: 'short', year: '2-digit' }
    : { timeZone: TIME_ZONE, day: '2-digit', month: 'short' }).format(date);
}


function average(total: number, count: number) {
  return count ? money(total / count) : 0;
}

export function buildAnalyticsSnapshot(
  input: AnalyticsInput,
  filter: AnalyticsFilter = '30d',
  selectedOutletId: string | null = null,
  salesMode: DashboardSalesMode = 'live',
): VendorAnalyticsSnapshot {
  const viewOutlets = selectedOutletId ? input.outlets.filter((outlet) => outlet.id === selectedOutletId) : input.outlets;
  const viewOutletIds = viewOutlets.map((outlet) => outlet.id);
  const scopedItems = input.items.filter((item) => isRevenueItem(item, salesMode));
  const orderMap = new Map<string, AnalyticsItem[]>();
  for (const item of scopedItems) orderMap.set(item.order_id, [...(orderMap.get(item.order_id) || []), item]);

  const revenue = scopedItems.reduce((sum, item) => sum + number(item.line_total), 0);
  const orders = orderMap.size;
  const productById = new Map(input.products.map((product) => [product.id, product]));
  const reviewRows = input.reviews.filter((review) => {
    if (review.rating <= 0) return false;
    if (!selectedOutletId) return true;
    const product = productById.get(review.product_id);
    return product ? isRatingEligibleProduct(product, viewOutletIds) : false;
  });
  const reviewTotal = reviewRows.reduce((sum, review) => sum + number(review.rating), 0);
  const outletById = new Map(input.outlets.map((outlet) => [outlet.id, outlet]));
  const outletNames = new Map(input.outlets.map((outlet) => [outlet.id, outlet.name]));
  outletNames.set(EVENT_SALES_ID, EVENT_SALES_LABEL);
  const reviewMap = new Map<string, { total: number; count: number }>();
  for (const review of reviewRows) {
    const current = reviewMap.get(review.product_id) || { total: 0, count: 0 };
    current.total += number(review.rating);
    current.count += 1;
    reviewMap.set(review.product_id, current);
  }

  const trendMap = new Map<string, { revenue: number; orders: Set<string> }>();
  for (const item of scopedItems) {
    const key = trendBucket(item.created_at, input);
    const bucket = trendMap.get(key) || { revenue: 0, orders: new Set<string>() };
    bucket.revenue += number(item.line_total);
    bucket.orders.add(item.order_id);
    trendMap.set(key, bucket);
  }
  // Weeks or months without sales are points of zero, otherwise the line looks like steady sales.
  if (trendMap.size > 0) {
    for (let time = new Date(input.range.start).getTime(); time <= new Date(input.range.end).getTime(); time += 86400000) {
      const key = trendBucket(new Date(time), input);
      if (!trendMap.has(key)) trendMap.set(key, { revenue: 0, orders: new Set() });
    }
  }
  const trend = [...trendMap.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([key, bucket]) => ({
    label: trendLabel(key, input),
    bucketKey: key,
    bucketGranularity: rangeDuration(input.range.start, input.range.end) > 45 * 86400000 ? 'month' as const : 'week' as const,
    revenue: money(bucket.revenue),
    orders: bucket.orders.size,
    averageOrderValue: average(bucket.revenue, bucket.orders.size),
  }));

  const demandMap = new Map<string, { weekday: number; hour: number; orders: Set<string> }>();
  for (const item of scopedItems) {
    const local = localParts(item.created_at);
    const key = `${local.weekday}-${local.hour}`;
    const cell = demandMap.get(key) || { weekday: local.weekday, hour: local.hour, orders: new Set<string>() };
    cell.orders.add(item.order_id);
    demandMap.set(key, cell);
  }
  const demand = [...demandMap.values()].map((cell) => ({ weekday: cell.weekday, hour: cell.hour, orders: cell.orders.size }));

  const productMap = new Map<string, { units: number; orders: Set<string>; revenue: number; outletIds: Set<string> }>();
  for (const item of scopedItems) {
    const key = item.product_id || item.product_name;
    const current = productMap.get(key) || { units: 0, orders: new Set<string>(), revenue: 0, outletIds: new Set<string>() };
    current.units += number(item.quantity);
    current.orders.add(item.order_id);
    current.revenue += number(item.line_total);
    current.outletIds.add(item.outlet_id);
    productMap.set(key, current);
  }
  const products = [...productMap.entries()].map(([id, stats]) => {
    const product = productById.get(id);
    const rating = product ? reviewMap.get(product.id) : undefined;
    return {
      id,
      name: product?.name || scopedItems.find((item) => (item.product_id || item.product_name) === id)?.product_name || 'Unnamed experience',
      units: stats.units,
      orders: stats.orders.size,
      revenue: money(stats.revenue),
      averageOrderValue: average(stats.revenue, stats.orders.size),
      rating: rating ? round(rating.total / rating.count) : null,
      reviews: rating?.count || 0,
      price: number(product?.base_price),
      // Where it was sold, so this agrees with the outlet figures below.
      outletName: stats.outletIds.size > 1 ? 'Multiple outlets' : outletNames.get([...stats.outletIds][0]) || 'Unassigned outlet',
    } satisfies AnalyticsProductPerformance;
  }).sort((a, b) => b.revenue - a.revenue || b.units - a.units);

  const outletMap = new Map<string, { orders: Set<string>; revenue: number; products: Set<string> }>();
  for (const item of scopedItems) {
    const current = outletMap.get(item.outlet_id) || { orders: new Set<string>(), revenue: 0, products: new Set<string>() };
    current.orders.add(item.order_id);
    current.revenue += number(item.line_total);
    current.products.add(item.product_id || item.product_name);
    outletMap.set(item.outlet_id, current);
  }
  const outlets = [...outletMap.entries()].map(([id, stats]) => {
    const outlet = outletById.get(id);
    return {
      id,
      name: outlet?.name || outletNames.get(id) || 'Unknown outlet',
      location: [outlet?.city, outlet?.state].filter(Boolean).join(', ') || 'Malaysia',
      revenue: money(stats.revenue),
      orders: stats.orders.size,
      averageOrderValue: average(stats.revenue, stats.orders.size),
      revenueShare: revenue ? round((stats.revenue / revenue) * 100) : 0,
      products: stats.products.size,
    } satisfies AnalyticsOutletPerformance;
  }).sort((a, b) => b.revenue - a.revenue);

  const bookedOrders = new Set(scopedItems.filter((item) => item.slot_starts_at).map((item) => item.order_id)).size;
  const nonBookedOrders = Math.max(0, orders - bookedOrders);
  const ratingDistribution = [5, 4, 3, 2, 1].map((rating) => ({ rating, count: reviewRows.filter((review) => Math.round(review.rating) === rating).length }));
  const peakCell = [...demand].sort((a, b) => b.orders - a.orders || a.weekday - b.weekday || a.hour - b.hour)[0];
  const peakProduct = products[0];
  const peakOutlet = outlets.find((outlet) => outlet.id !== EVENT_SALES_ID);
  const insights: AnalyticsInsight[] = [];
  if (peakProduct) insights.push({ kind: 'top_product', titleKey: 'ui.analytics.insights.topProductTitle', value: peakProduct.name });
  if (peakCell) insights.push({ kind: 'peak_window', titleKey: 'ui.analytics.insights.peakWindowTitle', value: `${['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'][peakCell.weekday]} ${peakCell.hour}:00` });
  if (peakOutlet) insights.push({ kind: 'outlet_concentration', titleKey: 'ui.analytics.insights.outletConcentrationTitle', value: `${peakOutlet.revenueShare}%` });

  return {
    range: input.range,
    filter,
    outletsAvailable: input.outlets,
    selectedOutletId,
    metrics: {
      revenue: money(revenue),
      orders,
      averageOrderValue: average(revenue, orders),
      revenuePerOutlet: average(revenue - (outletMap.get(EVENT_SALES_ID)?.revenue ?? 0), Math.max(1, viewOutlets.length)),
      topProductShare: revenue && products[0] ? round((products[0].revenue / revenue) * 100) : 0,
      productsWithSales: products.length,
      peakWindowOrders: peakCell?.orders || 0,
      activeProducts: input.products.filter((product) => isVisibleActiveProduct(product, viewOutletIds)).length,
      activeOutlets: viewOutlets.length,
      averageRating: reviewRows.length ? round(reviewTotal / reviewRows.length) : null,
      reviewCount: reviewRows.length,
    },
    bookingMix: { bookedOrders, nonBookedOrders, bookingShare: orders ? round((bookedOrders / orders) * 100) : 0 },
    trend,
    demand,
    products,
    outlets,
    ratingDistribution,
    insights,
  };
}

function malaysiaMidnight(date: Date) {
  const local = localParts(date);
  return new Date(Date.UTC(local.year, local.month - 1, local.day) - 8 * 60 * 60 * 1000);
}

function analyticsRange(filter: AnalyticsFilter) {
  const end = new Date();
  const today = malaysiaMidnight(end);
  let start = today;
  if (filter === '7d') start = new Date(today.getTime() - 6 * 86400000);
  if (filter === '30d') start = new Date(today.getTime() - 29 * 86400000);
  if (filter === '12m') start = malaysiaTwelveMonthStart(end);
  return { start: start.toISOString(), end: end.toISOString() };
}

function normalizeFilter(value: string | undefined): AnalyticsFilter {
  return value === '7d' || value === '12m' ? value : '30d';
}

export async function getVendorAnalyticsData(filterValue: AnalyticsFilter = '30d', outletId?: string, salesMode: DashboardSalesMode = 'live') {
  const authDb = await createClient();
  const { data: { user } } = await authDb.auth.getUser();
  if (!user) return null;

  // The owner may still view a suspended vendor, but only when no approved vendor is theirs to open.
  const { data: ownedVendors, error: vendorError } = await authDb.from('vendors').select('id,name,status').eq('owner_id', user.id).in('status', ['approved', 'suspended']).order('status').limit(1);
  if (vendorError) throw vendorError;
  const ownedVendor = ownedVendors?.[0];
  let vendor = ownedVendor?.status === 'approved' ? ownedVendor : undefined;
  let scopedOutletIds: string[] | null = null;
  if (!vendor) {
    const { data: assignments, error: assignmentError } = await authDb.from('outlet_managers').select('outlet_id,outlets(vendor_id)').eq('user_id', user.id);
    if (assignmentError) throw assignmentError;
    const rows = assignments || [];
    const vendorIds = [...new Set(rows.map((row: { outlets: { vendor_id: string } | { vendor_id: string }[] }) => Array.isArray(row.outlets) ? row.outlets[0]?.vendor_id : row.outlets?.vendor_id).filter(Boolean))];
    const managerVendorId = vendorIds[0];
    if (managerVendorId) {
      const { data: managerVendors, error: managerVendorError } = await authDb.from('vendors').select('id,name,status').eq('id', managerVendorId).eq('status', 'approved').limit(1);
      if (managerVendorError) throw managerVendorError;
      vendor = managerVendors?.[0];
      scopedOutletIds = rows.filter((row: { outlet_id?: string; outlets: { vendor_id: string } | { vendor_id: string }[] }) => {
        const related = Array.isArray(row.outlets) ? row.outlets[0] : row.outlets;
        return related?.vendor_id === managerVendorId && row.outlet_id;
      }).map((row: { outlet_id: string }) => row.outlet_id);
    }
  }
  if (!vendor && ownedVendor) {
    vendor = ownedVendor;
    scopedOutletIds = null;
  }
  if (!vendor) return null;

  const db = createServiceClient();
  const { data: allOutlets, error: outletError } = await db.from('outlets').select('id,name,city,state,status').eq('vendor_id', vendor.id).order('name');
  if (outletError) throw outletError;
  const outlets = (scopedOutletIds ? (allOutlets || []).filter((outlet: { id: string }) => scopedOutletIds?.includes(outlet.id)) : allOutlets || []) as AnalyticsOutlet[];
  const outletIds = outlets.map((outlet) => outlet.id);
  const filter = normalizeFilter(filterValue);
  const range = analyticsRange(filter);
  const selectedOutletId = outletId && outletIds.includes(outletId) ? outletId : null;
  const queryOutletIds = selectedOutletId ? [selectedOutletId] : outletIds;
  const isOutletScoped = Boolean(selectedOutletId || scopedOutletIds);

  const columns = 'id,order_id,outlet_id,product_id,product_name,quantity,line_total,created_at,slot_starts_at,orders!inner(status,subtotal,total_amount,payments(status,provider,is_live),order_settlements(*))';
  const [itemsResult, productsResult, reviewsResult, eventItemsResult] = await Promise.all([
    queryOutletIds.length
      ? readAllRows((from, to) => db.from('order_items').select(columns).in('outlet_id', queryOutletIds).gte('created_at', range.start).lte('created_at', range.end).order('created_at', { ascending: false }).order('id').range(from, to))
      : Promise.resolve({ data: [], error: null }),
    readAllRows((from, to) => db.from('products').select('id,name,base_price,status,outlet_id,outlet_offers(outlet_id,status)').eq('vendor_id', vendor.id).order('id').range(from, to)),
    readAllRows((from, to) => {
      const query = db.from('reviews').select('product_id,rating,created_at').eq('vendor_id', vendor.id).eq('is_visible', true).gte('created_at', range.start).lte('created_at', range.end);
      // A manager, or an owner looking at one outlet, only sees that outlet's reviews (same rule as the Dashboard).
      return (isOutletScoped ? query.in('outlet_id', queryOutletIds) : query).order('created_at').order('id').range(from, to);
    }),
    isOutletScoped
      ? Promise.resolve({ data: [], error: null })
      : readAllRows((from, to) => db.from('order_items').select(columns).eq('vendor_id', vendor.id).is('outlet_id', null).not('event_location_id', 'is', null).gte('created_at', range.start).lte('created_at', range.end).order('created_at', { ascending: false }).order('id').range(from, to)),
  ]);
  if (itemsResult.error) throw itemsResult.error;
  if (productsResult.error) throw productsResult.error;
  if (reviewsResult.error) throw reviewsResult.error;
  if (eventItemsResult.error) throw eventItemsResult.error;

  const products = ((productsResult.data || []) as Array<AnalyticsProduct & { base_price: number | string | null }>).map((product) => ({ ...product, base_price: number(product.base_price) }));
  const productIds = new Set(products.map((product) => product.id));
  type AnalyticsOrderJoin = { status?: string | null; subtotal?: number | string | null; total_amount?: number | string | null; order_settlements?: OrderSettlementAmount[] | null; payments?: DashboardPayment[] | null };
  type AnalyticsItemRow = AnalyticsItem & { id: string; orders?: AnalyticsOrderJoin | AnalyticsOrderJoin[] };
  const itemRows = [
    ...((itemsResult.data || []) as AnalyticsItemRow[]),
    ...((eventItemsResult.data || []) as AnalyticsItemRow[]).map((row) => ({ ...row, outlet_id: EVENT_SALES_ID })),
  ];
  // Revenue is what the vendor received after order-level voucher discounts,
  // allocated across the order's lines exactly like the Dashboard, so both
  // pages report the same figure for the same orders.
  const netRevenueByItem = allocateDashboardRevenue(itemRows.map((row) => ({
    id: row.id,
    order_id: row.order_id,
    line_total: row.line_total,
    orders: Array.isArray(row.orders) ? row.orders[0] : row.orders,
  })));
  const items = itemRows.map(({ orders, id, ...item }) => {
    const order = Array.isArray(orders) ? orders[0] : orders;
    return {
      ...item,
      quantity: number(item.quantity),
      line_total: netRevenueByItem.get(id) ?? number(item.line_total),
      order_status: order?.status || 'unknown',
      sale_class: classifyDashboardSale(order?.status, order?.payments),
    };
  }).filter((item) => !item.product_id || productIds.has(item.product_id));
  const reviews = ((reviewsResult.data || []) as AnalyticsReview[]).filter((review) => {
    const product = products.find((candidate) => candidate.id === review.product_id);
    return product ? isRatingEligibleProduct(product, queryOutletIds) : false;
  });

  return { ...buildAnalyticsSnapshot({ range, items, products, reviews, outlets }, filter, selectedOutletId, salesMode), vendorId: vendor.id };
}
