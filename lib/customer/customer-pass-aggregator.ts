import type { SupabaseClient } from "@supabase/supabase-js";
import { getMalaysiaDateInputValue } from "@/lib/datetime/date-input";
import { signEventPickupToken } from "@/lib/events/event-pickup-token";
import { signFoodFulfilmentToken } from "@/lib/food/food-fulfilment-token";
import { signRetailPickupToken } from "@/lib/orders/retail-pickup-token";
import { isTicketEligibleProduct } from "@/lib/tickets/product-ticket-policy";
import { findOrdersWithActiveRefund } from "@/lib/orders/active-refund";
import { isCounterPickupItem } from "@/lib/checkout/order-code-coverage";
import { isBeforeCheckInWindow } from "@/lib/tickets/check-in-window";
import { signTicketPassToken } from "@/lib/tickets/tokens";
import { signVoucherStoreToken } from "@/lib/vouchers/store-token";

type Relation<T> = T | T[] | null | undefined;

function relation<T>(value: Relation<T>): T | null {
  return Array.isArray(value) ? value[0] ?? null : value ?? null;
}

const PAID_ORDER_STATES = ["paid", "completed"] as const;

export type CustomerPassItemKind =
  | "ticket"
  | "food_order"
  | "retail_pickup"
  | "event_pickup"
  | "voucher";

export interface CustomerPassOverviewItem {
  key: string;
  kind: CustomerPassItemKind;
  title: string;
  subtitle: string;
  vendorName: string;
  outletName: string | null;
  orderId: string | null;
  badgeText: string | null;
  startsAt: string | null;
}

export interface CustomerPassOverviewSummary {
  total: number;
  tickets: number;
  foodOrders: number;
  retailPickups: number;
  eventPickups: number;
  vouchers: number;
}

export interface CustomerPassOverviewResult {
  customerName: string;
  summary: CustomerPassOverviewSummary;
  items: CustomerPassOverviewItem[];
}

export type ResolvedCustomerPassItem =
  | {
      key: string;
      kind: "ticket";
      bookingId: string;
      orderId: string;
      passToken: string;
      outletId: string;
      outletName: string;
      vendorName: string;
      status: string;
      productName: string;
      quantity: number;
      /** Booked session time, so staff can spot a ticket for another day. */
      startsAt: string | null;
      pass: {
        id: string;
        policy: "single_entry" | "multi_entry" | "group_entry";
        entry_limit: number;
        entries_used: number;
        remaining: number;
        status: string;
        valid_from: string | null;
        valid_until: string | null;
      };
    }
  | {
      key: string;
      kind: "food_order";
      orderId: string;
      foodToken: string;
      outletId: string;
      outletName: string;
      vendorName: string;
      mode: "dine_in" | "takeaway";
      items: { id: string; name: string; variant: string | null; quantity: number }[];
    }
  | {
      key: string;
      kind: "retail_pickup";
      orderId: string;
      orderItemId: string;
      retailToken: string;
      vendorId: string;
      outletId: string;
      vendorName: string;
      outletName: string;
      status: string;
      name: string;
      variant: string | null;
      quantity: number;
    }
  | {
      key: string;
      kind: "event_pickup";
      orderId: string;
      eventToken: string;
      vendorName: string;
      pickupDate: string;
      items: { id: string; name: string; variant: string | null; quantity: number }[];
    }
  | {
      key: string;
      kind: "voucher";
      claimId: string;
      voucherId: string;
      voucherToken: string;
      outletId: string;
      code: string;
      name: string;
      voucherType: string;
      discountValue: number;
      validUntil: string | null;
      redemptionMode: string;
      vendorName: string;
      outletName: string;
    };

export type StationPassScope =
  // orderId: an order QR (O- code). Only that order's retail and food pickups at
  // this outlet, or its tickets when the outlet has no such pickups; never vouchers
  // and never a customer-wide lookup.
  | { mode: "outlet"; vendorId: string; outletId: string; orderId?: string }
  | { mode: "event"; vendorId: string; eventLocationId: string; pickupDate: string };

export interface ResolvedCustomerPassAtStation {
  kind: "customer_pass";
  customerName: string;
  vendorName: string;
  stationName: string;
  outletId: string | null;
  pickupDate: string | null;
  items: ResolvedCustomerPassItem[];
  /** Set when the scan was an order QR (O- code) rather than My Pass. */
  orderDisplayId?: string | null;
}

export class CustomerPassAggregatorError extends Error {
  code: string;
  status: number;

  details?: Record<string, string>;

  constructor(code: string, message: string, status = 500, details?: Record<string, string>) {
    super(message);
    this.code = code;
    this.status = status;
    this.details = details;
  }
}

interface UserProfileRow {
  id: string;
  full_name: string | null;
  display_name: string | null;
  email: string | null;
}

const IN_FILTER_CHUNK_SIZE = 100;

interface RefundRow {
  order_id: string;
  status: string;
  provider_refund_id: string | null;
  provider_failure_code: string | null;
  provider_failure_message: string | null;
}

interface ProductRelation {
  requires_booking: boolean | null;
  product_type: string | null;
  categories: Relation<{ slug: string }>;
  product_places: Relation<{ relation_type: string }>;
}

interface VendorRelation {
  id: string;
  name: string;
  status?: string | null;
}

interface OutletRelation {
  id: string;
  name: string;
  status?: string | null;
  vendor_id: string;
  vendors?: Relation<VendorRelation>;
}

interface OrderItemRow {
  id: string;
  order_id: string;
  vendor_id: string;
  outlet_id: string | null;
  product_name: string;
  variant_name: string | null;
  quantity: number;
  food_fulfilment_mode: string | null;
  food_qr_scanned_at: string | null;
  retail_qr_scanned_at: string | null;
  fulfil_status: string;
  event_location_id: string | null;
  event_listing_id: string | null;
  pickup_date: string | null;
  pickup_slot_id: string | null;
  slot_starts_at: string | null;
  products: Relation<ProductRelation>;
  outlets: Relation<OutletRelation>;
  vendors: Relation<VendorRelation>;
}

interface TicketPassRow {
  id: string;
  policy: "single_entry" | "multi_entry" | "group_entry";
  entry_limit: number;
  entries_used: number;
  status: string;
  valid_from: string | null;
  valid_until: string | null;
}

interface BookingOrderItemRelation {
  id: string;
  order_id: string;
  vendor_id: string;
  outlet_id: string;
  quantity: number;
  product_name: string;
  products: Relation<{
    requires_booking: boolean | null;
    product_places: Relation<{ relation_type: string }>;
  }>;
  outlets: Relation<OutletRelation>;
}

interface BookingRow {
  id: string;
  slot_id: string | null;
  status: string;
  order_items: Relation<BookingOrderItemRelation>;
  ticket_passes: Relation<TicketPassRow>;
}

interface BookingSlotRow {
  id: string;
  starts_at: string | null;
}

interface VoucherRow {
  id: string;
  vendor_id: string;
  outlet_id: string | null;
  code: string;
  name: string;
  voucher_type: string;
  discount_value: number;
  valid_from: string | null;
  valid_until: string | null;
  redemption_mode: string;
  is_active: boolean;
  review_status: string;
  outlets: Relation<OutletRelation>;
  vendors: Relation<VendorRelation>;
}

interface VoucherClaimRow {
  id: string;
  voucher_id: string;
  status: string;
  expires_at: string | null;
  vouchers: Relation<VoucherRow>;
}

function isRefundPaused(refund: RefundRow): boolean {
  const status = String(refund.status ?? "").toLowerCase();
  return (
    ["pending", "approved", "processed"].includes(status) ||
    !["failed", "rejected"].includes(status) ||
    Boolean(refund.provider_refund_id || refund.provider_failure_code || refund.provider_failure_message)
  );
}

function formatCustomerName(profile: UserProfileRow | null): string {
  const display = profile?.display_name?.trim();
  if (display) return display;
  const full = profile?.full_name?.trim();
  if (full) return full;
  const emailLocal = profile?.email?.split("@")[0]?.trim();
  if (emailLocal) return emailLocal;
  return "MYLawatan Guest";
}

function isValidTimestamp(value: string | null | undefined): boolean {
  return Boolean(value && Number.isFinite(new Date(value).getTime()));
}

function isPastTimestamp(value: string | null | undefined, nowMs: number): boolean {
  return Boolean(value && isValidTimestamp(value) && new Date(value).getTime() < nowMs);
}

function isFutureTimestamp(value: string | null | undefined, nowMs: number): boolean {
  return Boolean(value && isValidTimestamp(value) && new Date(value).getTime() > nowMs);
}

function summarizeItemNames(items: Array<{ name: string; quantity: number }>): string {
  if (items.length === 0) return "";
  const first = `${items[0].quantity} × ${items[0].name}`;
  if (items.length === 1) return first;
  return `${first} +${items.length - 1}`;
}

function chunkArray<T>(items: readonly T[], size = IN_FILTER_CHUNK_SIZE): T[][] {
  if (items.length === 0) return [];
  const chunks: T[][] = [];
  for (let i = 0; i < items.length; i += size) {
    chunks.push(items.slice(i, i + size));
  }
  return chunks;
}

async function loadRefundPausedOrderIds(
  serviceDb: SupabaseClient,
  orderIds: readonly string[],
): Promise<Set<string>> {
  const uniqueIds = [...new Set(orderIds)];
  const pausedIds = new Set<string>();
  if (uniqueIds.length === 0) return pausedIds;

  const results = await Promise.all(
    chunkArray(uniqueIds).map((chunk) =>
      serviceDb
        .from("refunds")
        .select("order_id,status,provider_refund_id,provider_failure_code,provider_failure_message")
        .in("order_id", chunk),
    ),
  );

  for (const { data, error } of results) {
    if (error) {
      throw new CustomerPassAggregatorError("DB_ERROR", "Unable to verify order refund status", 500);
    }
    for (const refund of (data ?? []) as RefundRow[]) {
      if (isRefundPaused(refund)) pausedIds.add(refund.order_id);
    }
  }
  return pausedIds;
}

async function loadBookingSlotStartsAtMap(
  serviceDb: SupabaseClient,
  slotIds: readonly string[],
): Promise<Map<string, string>> {
  const uniqueIds = [...new Set(slotIds)];
  const slotStartsAtById = new Map<string, string>();
  if (uniqueIds.length === 0) return slotStartsAtById;

  const results = await Promise.all(
    chunkArray(uniqueIds).map((chunk) =>
      serviceDb.from("booking_slots").select("id,starts_at").in("id", chunk),
    ),
  );

  for (const { data, error } of results) {
    if (error) {
      throw new CustomerPassAggregatorError("DB_ERROR", "Unable to load booking slots", 500);
    }
    for (const slot of (data ?? []) as BookingSlotRow[]) {
      if (slot.starts_at && isValidTimestamp(slot.starts_at)) {
        slotStartsAtById.set(slot.id, slot.starts_at);
      }
    }
  }
  return slotStartsAtById;
}

export async function loadCustomerActivePassOverview(
  serviceDb: SupabaseClient,
  userId: string,
  nowMs = Date.now(),
): Promise<CustomerPassOverviewResult> {
  const todayMalaysia = getMalaysiaDateInputValue(new Date(nowMs));

  const [
    { data: userRow, error: userError },
    { data: voucherClaims, error: claimsError },
    { data: itemRows, error: itemError },
    { data: bookingRows, error: bookingError },
  ] = await Promise.all([
    serviceDb.from("users").select("id,full_name,display_name,email").eq("id", userId).maybeSingle(),
    serviceDb
      .from("customer_voucher_claims")
      .select("id,voucher_id,status,expires_at,vouchers(id,vendor_id,outlet_id,code,name,voucher_type,discount_value,valid_from,valid_until,redemption_mode,is_active,review_status,outlets(id,name,vendor_id,status),vendors(id,name,status))")
      .eq("user_id", userId)
      .eq("status", "claimed"),
    serviceDb
      .from("order_items")
      .select("id,order_id,vendor_id,outlet_id,product_name,variant_name,quantity,food_fulfilment_mode,food_qr_scanned_at,retail_qr_scanned_at,fulfil_status,event_location_id,event_listing_id,pickup_date,pickup_slot_id,slot_starts_at,orders!inner(id,status,user_id),products(requires_booking,product_type,categories(slug),product_places(relation_type)),outlets(id,name,status,vendor_id,vendors!outlets_vendor_id_fkey(id,name,status)),vendors(id,name,status)")
      .eq("orders.user_id", userId)
      .in("orders.status", [...PAID_ORDER_STATES])
      .neq("fulfil_status", "cancelled"),
    serviceDb
      .from("bookings")
      .select("id,slot_id,status,order_items!inner(id,order_id,vendor_id,outlet_id,quantity,product_name,orders!inner(id,status,user_id),products(requires_booking,product_places(relation_type)),outlets(id,name,status,vendor_id,vendors!outlets_vendor_id_fkey(id,name,status))),ticket_passes(id,policy,entry_limit,entries_used,status,valid_from,valid_until)")
      .eq("order_items.orders.user_id", userId)
      .in("order_items.orders.status", [...PAID_ORDER_STATES])
      .in("status", ["confirmed", "in_use"]),
  ]);

  if (userError) throw new CustomerPassAggregatorError("DB_ERROR", "Unable to load customer profile", 500);
  if (claimsError) throw new CustomerPassAggregatorError("DB_ERROR", "Unable to load customer vouchers", 500);
  if (itemError) throw new CustomerPassAggregatorError("DB_ERROR", "Unable to load active order items", 500);
  if (bookingError) throw new CustomerPassAggregatorError("DB_ERROR", "Unable to load active ticket passes", 500);

  const customerName = formatCustomerName(userRow as UserProfileRow | null);
  const orderItems = (itemRows ?? []) as unknown as OrderItemRow[];
  const bookings = (bookingRows ?? []) as unknown as BookingRow[];

  const slotIds = bookings.map((b) => b.slot_id).filter((id): id is string => Boolean(id));
  const [refundPausedOrderIds, slotStartsAtById] = await Promise.all([
    loadRefundPausedOrderIds(serviceDb, orderItems.map((item) => item.order_id)),
    loadBookingSlotStartsAtMap(serviceDb, slotIds),
  ]);

  const overviewItems: CustomerPassOverviewItem[] = [];
  const summary: CustomerPassOverviewSummary = {
    total: 0,
    tickets: 0,
    foodOrders: 0,
    retailPickups: 0,
    eventPickups: 0,
    vouchers: 0,
  };

  // 1. Active Tickets
  for (const booking of bookings) {
    const orderItem = relation(booking.order_items);
    const pass = relation(booking.ticket_passes);
    if (!orderItem?.outlet_id || !pass?.id) continue;
    if (!isTicketEligibleProduct(orderItem.products)) continue;
    if (pass.status !== "active" || pass.entries_used >= pass.entry_limit) continue;
    if (isPastTimestamp(pass.valid_until, nowMs)) continue;
    const outlet = relation(orderItem.outlets);
    const vendor = relation(outlet?.vendors);
    if (!outlet?.name || !vendor?.name) continue;
    const remaining = Math.max(0, pass.entry_limit - pass.entries_used);
    overviewItems.push({
      key: `ticket:${booking.id}`,
      kind: "ticket",
      title: orderItem.product_name,
      subtitle: outlet.name,
      vendorName: vendor.name,
      outletName: outlet.name,
      orderId: orderItem.order_id,
      badgeText: `${remaining}/${pass.entry_limit}`,
      startsAt: booking.slot_id ? (slotStartsAtById.get(booking.slot_id) ?? null) : null,
    });
    summary.tickets += 1;
  }

  // 2. Active Food Orders (grouped by order + outlet)
  const foodGroups = new Map<string, OrderItemRow[]>();
  for (const item of orderItems) {
    const product = relation(item.products);
    const category = relation(product?.categories);
    if (category?.slug !== "food" || !item.outlet_id) continue;
    const groupKey = `${item.order_id}:${item.outlet_id}`;
    const existing = foodGroups.get(groupKey) ?? [];
    existing.push(item);
    foodGroups.set(groupKey, existing);
  }
  for (const [groupKey, groupRows] of foodGroups.entries()) {
    if (groupRows.some((row) => !["dine_in", "takeaway"].includes(row.food_fulfilment_mode ?? ""))) continue;
    if (groupRows.some((row) => Boolean(row.food_qr_scanned_at))) continue;
    if (groupRows.every((row) => row.fulfil_status === "fulfilled")) continue;
    const modes = [...new Set(groupRows.map((row) => row.food_fulfilment_mode))];
    if (modes.length !== 1) continue;
    const first = groupRows[0];
    if (refundPausedOrderIds.has(first.order_id)) continue;
    const outlet = relation(first.outlets);
    const vendor = relation(outlet?.vendors) ?? relation(first.vendors);
    if (!outlet?.name || !vendor?.name) continue;
    overviewItems.push({
      key: `food_order:${groupKey}`,
      kind: "food_order",
      title: summarizeItemNames(groupRows.map((row) => ({ name: row.product_name, quantity: row.quantity }))),
      subtitle: outlet.name,
      vendorName: vendor.name,
      outletName: outlet.name,
      orderId: first.order_id,
      badgeText: modes[0] ?? null,
      startsAt: null,
    });
    summary.foodOrders += 1;
  }

  // 3. Active Retail Pickups
  for (const item of orderItems) {
    const product = relation(item.products);
    const category = relation(product?.categories);
    if (
      category?.slug !== "retail" ||
      product?.requires_booking !== false ||
      product.product_type !== "product" ||
      item.event_location_id ||
      item.event_listing_id ||
      item.slot_starts_at ||
      !item.outlet_id
    ) {
      continue;
    }
    if (item.retail_qr_scanned_at || !["pending", "ready"].includes(item.fulfil_status)) continue;
    if (refundPausedOrderIds.has(item.order_id)) continue;
    const outlet = relation(item.outlets);
    const vendor = relation(outlet?.vendors) ?? relation(item.vendors);
    if (!outlet?.name || outlet.status !== "active" || !vendor?.name || (vendor.status && !["approved", "suspended"].includes(vendor.status))) continue;
    overviewItems.push({
      key: `retail_pickup:${item.id}`,
      kind: "retail_pickup",
      title: item.product_name,
      subtitle: item.variant_name ? `${outlet.name} · ${item.variant_name}` : outlet.name,
      vendorName: vendor.name,
      outletName: outlet.name,
      orderId: item.order_id,
      badgeText: `×${item.quantity}`,
      startsAt: null,
    });
    summary.retailPickups += 1;
  }

  // 4. Active Event Pickups (grouped by order + vendor + location + date + slot)
  const eventGroups = new Map<string, OrderItemRow[]>();
  for (const item of orderItems) {
    if (!item.event_location_id || !item.pickup_date) continue;
    if (item.pickup_date < todayMalaysia) continue;
    const groupKey = `${item.order_id}:${item.vendor_id}:${item.event_location_id}:${item.pickup_date}:${item.pickup_slot_id ?? "all"}`;
    const existing = eventGroups.get(groupKey) ?? [];
    existing.push(item);
    eventGroups.set(groupKey, existing);
  }
  for (const [groupKey, groupRows] of eventGroups.entries()) {
    if (groupRows.every((row) => row.fulfil_status === "fulfilled")) continue;
    const first = groupRows[0];
    if (refundPausedOrderIds.has(first.order_id)) continue;
    const vendor = relation(first.vendors);
    if (!vendor?.name) continue;
    overviewItems.push({
      key: `event_pickup:${groupKey}`,
      kind: "event_pickup",
      title: summarizeItemNames(groupRows.map((row) => ({ name: row.product_name, quantity: row.quantity }))),
      subtitle: first.pickup_date ?? "",
      vendorName: vendor.name,
      outletName: null,
      orderId: first.order_id,
      badgeText: first.pickup_date,
      startsAt: first.slot_starts_at,
    });
    summary.eventPickups += 1;
  }

  // 5. Claimed In-Store Vouchers
  for (const claim of (voucherClaims ?? []) as unknown as VoucherClaimRow[]) {
    if (claim.status !== "claimed") continue;
    if (isPastTimestamp(claim.expires_at, nowMs)) continue;
    const voucher = relation(claim.vouchers);
    if (!voucher || !voucher.is_active || voucher.review_status !== "approved") continue;
    if (!["in_store", "both"].includes(voucher.redemption_mode)) continue;
    if (isPastTimestamp(voucher.valid_until, nowMs)) continue;
    const vendor = relation(voucher.vendors);
    const outlet = relation(voucher.outlets);
    if (!vendor?.name || (vendor.status && vendor.status !== "approved")) continue;
    if (voucher.outlet_id && (!outlet?.name || (outlet.status && outlet.status !== "active"))) continue;
    overviewItems.push({
      key: `voucher:${claim.id}`,
      kind: "voucher",
      title: voucher.name,
      subtitle: outlet?.name ?? vendor.name,
      vendorName: vendor.name,
      outletName: outlet?.name ?? null,
      orderId: null,
      badgeText: voucher.code,
      startsAt: voucher.valid_from,
    });
    summary.vouchers += 1;
  }

  summary.total = overviewItems.length;
  return {
    customerName,
    summary,
    items: overviewItems,
  };
}

export async function resolveCustomerPassAtStation(
  serviceDb: SupabaseClient,
  userId: string | null,
  scope: StationPassScope,
  nowMs = Date.now(),
): Promise<ResolvedCustomerPassAtStation> {
  const [{ data: userRow, error: userError }, { data: vendorRow, error: vendorError }] = await Promise.all([
    userId
      ? serviceDb.from("users").select("id,full_name,display_name,email").eq("id", userId).maybeSingle()
      : Promise.resolve({ data: null, error: null }),
    serviceDb.from("vendors").select("id,name,status").eq("id", scope.vendorId).maybeSingle(),
  ]);

  if (userError || vendorError) {
    throw new CustomerPassAggregatorError("DB_ERROR", "Unable to verify customer pass", 500);
  }
  // A suspended vendor still hands over paid orders; its vouchers are left out below.
  if (!vendorRow?.name || !["approved", "suspended"].includes(vendorRow.status)) {
    throw new CustomerPassAggregatorError("FORBIDDEN", "This merchant is not available for redemptions", 403);
  }

  const customerName = formatCustomerName(userRow as UserProfileRow | null);

  // Event mode only resolves ready event pickups at (vendorId, eventLocationId, pickupDate)
  if (scope.mode === "event") {
    const todayMalaysia = getMalaysiaDateInputValue(new Date(nowMs));
    if (scope.pickupDate > todayMalaysia) {
      throw new CustomerPassAggregatorError("EVENT_PICKUP_NOT_YET", `This pickup is for ${scope.pickupDate}`, 409);
    }
    if (scope.pickupDate < todayMalaysia) {
      throw new CustomerPassAggregatorError("EVENT_PICKUP_EXPIRED", `This pickup expired after ${scope.pickupDate}`, 409);
    }

    const { data: rows, error: rowsError } = await serviceDb
      .from("order_items")
      .select("id,order_id,vendor_id,product_name,variant_name,quantity,fulfil_status,event_location_id,pickup_date,pickup_slot_id,slot_starts_at,orders!inner(id,status,user_id)")
      .eq("orders.user_id", userId)
      .in("orders.status", [...PAID_ORDER_STATES])
      .eq("vendor_id", scope.vendorId)
      .eq("event_location_id", scope.eventLocationId)
      .eq("pickup_date", scope.pickupDate)
      .neq("fulfil_status", "cancelled");
    if (rowsError) throw new CustomerPassAggregatorError("DB_ERROR", "Unable to load event pickups", 500);

    const eventRows = (rows ?? []) as Array<{
      id: string;
      order_id: string;
      vendor_id: string;
      product_name: string;
      variant_name: string | null;
      quantity: number;
      fulfil_status: string;
      event_location_id: string | null;
      pickup_date: string | null;
      pickup_slot_id: string | null;
      slot_starts_at: string | null;
    }>;

    const refundPausedOrderIds = await loadRefundPausedOrderIds(
      serviceDb,
      eventRows.map((row) => row.order_id),
    );

    const groups = new Map<string, typeof eventRows>();
    for (const row of eventRows) {
      const groupKey = `${row.order_id}:${row.pickup_slot_id ?? "all"}`;
      const existing = groups.get(groupKey) ?? [];
      existing.push(row);
      groups.set(groupKey, existing);
    }

    const items: ResolvedCustomerPassItem[] = [];
    for (const [groupKey, groupRows] of groups.entries()) {
      const openRows = groupRows.filter((row) => row.fulfil_status !== "fulfilled");
      if (openRows.length === 0) continue;
      const first = openRows[0];
      if (refundPausedOrderIds.has(first.order_id)) continue;
      if (openRows.some((row) => !isValidTimestamp(row.slot_starts_at))) continue;
      if (openRows.some((row) => isFutureTimestamp(row.slot_starts_at, nowMs))) continue;
      const eventToken = signEventPickupToken({
        orderId: first.order_id,
        vendorId: scope.vendorId,
        locationId: scope.eventLocationId,
        pickupDate: scope.pickupDate,
        ...(first.pickup_slot_id ? { pickupSlotId: first.pickup_slot_id } : {}),
        issuedAt: nowMs,
      });
      items.push({
        key: `event_pickup:${groupKey}`,
        kind: "event_pickup",
        orderId: first.order_id,
        eventToken,
        vendorName: vendorRow.name,
        pickupDate: scope.pickupDate,
        items: openRows.map((row) => ({
          id: row.id,
          name: row.product_name,
          variant: row.variant_name,
          quantity: row.quantity,
        })),
      });
    }

    return {
      kind: "customer_pass",
      customerName,
      vendorName: vendorRow.name,
      stationName: vendorRow.name,
      outletId: null,
      pickupDate: scope.pickupDate,
      items,
    };
  }

  // Outlet mode: strictly scoped to (scope.vendorId, scope.outletId)
  const orderScope = scope.orderId ?? null;
  if (!orderScope && !userId) {
    throw new CustomerPassAggregatorError("INVALID_CUSTOMER_PASS", "This customer pass code is invalid", 400);
  }
  const [
    { data: outletRow, error: outletError },
    { data: voucherClaims, error: claimsError },
    { data: itemRows, error: itemError },
    { data: bookingRows, error: bookingError },
  ] = await Promise.all([
    serviceDb
      .from("outlets")
      .select("id,name,status,vendor_id")
      .eq("id", scope.outletId)
      .eq("vendor_id", scope.vendorId)
      .maybeSingle(),
    orderScope || !userId || vendorRow.status !== "approved"
      ? Promise.resolve({ data: [], error: null })
      : serviceDb
        .from("customer_voucher_claims")
        .select("id,voucher_id,status,expires_at,vouchers!inner(id,vendor_id,outlet_id,code,name,voucher_type,discount_value,valid_from,valid_until,redemption_mode,is_active,review_status,outlets(id,name,vendor_id,status),vendors(id,name,status))")
        .eq("user_id", userId)
        .eq("status", "claimed")
        .eq("vouchers.vendor_id", scope.vendorId),
    serviceDb
      .from("order_items")
      .select("id,order_id,vendor_id,outlet_id,product_name,variant_name,quantity,food_fulfilment_mode,food_qr_scanned_at,retail_qr_scanned_at,fulfil_status,event_location_id,event_listing_id,pickup_date,pickup_slot_id,slot_starts_at,orders!inner(id,status,user_id),products(requires_booking,product_type,categories(slug),product_places(relation_type)),outlets(id,name,status,vendor_id,vendors!outlets_vendor_id_fkey(id,name,status)),vendors(id,name,status)")
      .eq(orderScope ? "order_id" : "orders.user_id", orderScope ?? userId)
      .in("orders.status", [...PAID_ORDER_STATES])
      .eq("vendor_id", scope.vendorId)
      .eq("outlet_id", scope.outletId)
      .neq("fulfil_status", "cancelled"),
    serviceDb
      .from("bookings")
      .select("id,slot_id,status,order_items!inner(id,order_id,vendor_id,outlet_id,quantity,product_name,orders!inner(id,status,user_id),products(requires_booking,product_places(relation_type)),outlets(id,name,status,vendor_id,vendors!outlets_vendor_id_fkey(id,name,status))),ticket_passes(id,policy,entry_limit,entries_used,status,valid_from,valid_until)")
      .eq(orderScope ? "order_items.order_id" : "order_items.orders.user_id", orderScope ?? userId)
      .in("order_items.orders.status", [...PAID_ORDER_STATES])
      .eq("order_items.vendor_id", scope.vendorId)
      .eq("order_items.outlet_id", scope.outletId)
      // A used-up booking is "checked_in"; an order scan reads it to say why.
      .in("status", orderScope ? ["confirmed", "in_use", "checked_in"] : ["confirmed", "in_use"]),
  ]);

  if (outletError || claimsError) {
    throw new CustomerPassAggregatorError("DB_ERROR", "Unable to resolve customer pass", 500);
  }
  if (!outletRow?.name || outletRow.vendor_id !== scope.vendorId || outletRow.status !== "active") {
    throw new CustomerPassAggregatorError("FORBIDDEN", "This outlet is not active for redemptions", 403);
  }
  if (itemError || bookingError) {
    throw new CustomerPassAggregatorError("DB_ERROR", "Unable to load outlet redemption items", 500);
  }

  const orderItems = (itemRows ?? []) as unknown as OrderItemRow[];
  const bookings = (bookingRows ?? []) as unknown as BookingRow[];
  const resolvedItems: ResolvedCustomerPassItem[] = [];
  // Same rule as the customer's order page: where this order has goods to hand
  // over, its tickets are scanned from their own code.
  const listTickets = !orderScope || !orderItems.some(isCounterPickupItem);
  // Why an order scan listed no ticket, so staff get the same answer as a ticket scan.
  let usedUp = false;
  let expired = false;
  let unavailable = false;
  let slotMissing = false;
  let notYetValid = false;
  let opensAt: string | null = null;

  if (orderItems.length > 0 || bookings.length > 0) {
    const slotIds = bookings.map((b) => b.slot_id).filter((id): id is string => Boolean(id));
    const [refundPausedOrderIds, slotStartsAtById, ticketRefunds] = await Promise.all([
      loadRefundPausedOrderIds(serviceDb, orderItems.map((item) => item.order_id)),
      loadBookingSlotStartsAtMap(serviceDb, slotIds),
      orderScope ? findOrdersWithActiveRefund(serviceDb, [orderScope]) : Promise.resolve(null),
    ]);
    if (ticketRefunds?.error) throw new CustomerPassAggregatorError("DB_ERROR", "Unable to verify order refund status", 500);
    // An order code must admit exactly what the ticket's own code admits.
    const ticketRefundOrderIds = ticketRefunds?.orderIds ?? refundPausedOrderIds;

    // 1. Eligible Tickets at this outlet
    for (const booking of listTickets ? bookings : []) {
      const orderItem = relation(booking.order_items);
      const pass = relation(booking.ticket_passes);
      if (!orderItem || orderItem.vendor_id !== scope.vendorId || orderItem.outlet_id !== scope.outletId) continue;
      if (!isTicketEligibleProduct(orderItem.products)) continue;
      if (orderScope && orderItem.order_id !== orderScope) continue;
      if (!pass?.id || ticketRefundOrderIds.has(orderItem.order_id)) continue;
      if (pass.status === "fully_redeemed" || pass.entries_used >= pass.entry_limit) { usedUp = true; continue; }
      if (pass.status === "expired" || isPastTimestamp(pass.valid_until, nowMs)) { expired = true; continue; }
      if (pass.status !== "active" || !["confirmed", "in_use"].includes(booking.status)) { unavailable = true; continue; }
      const startsAt = booking.slot_id ? slotStartsAtById.get(booking.slot_id) ?? null : null;
      if (booking.slot_id && (!startsAt || !isValidTimestamp(startsAt))) { slotMissing = true; continue; }
      if (startsAt && isBeforeCheckInWindow(startsAt, nowMs)) { if (!opensAt || new Date(startsAt).getTime() < new Date(opensAt).getTime()) opensAt = startsAt; continue; }
      if (isFutureTimestamp(pass.valid_from, nowMs)) { notYetValid = true; continue; }

      const passToken = signTicketPassToken({
        passId: pass.id,
        bookingId: booking.id,
        outletId: scope.outletId,
        policy: pass.policy,
        entryLimit: pass.entry_limit,
        issuedAt: nowMs,
        ...(pass.valid_until && isValidTimestamp(pass.valid_until)
          ? { exp: Math.floor(new Date(pass.valid_until).getTime() / 1000) }
          : {}),
      });

      resolvedItems.push({
        key: `ticket:${booking.id}`,
        kind: "ticket",
        bookingId: booking.id,
        orderId: orderItem.order_id,
        passToken,
        outletId: scope.outletId,
        outletName: outletRow.name,
        vendorName: vendorRow.name,
        status: booking.status,
        productName: orderItem.product_name || "Ticket",
        quantity: Number.isFinite(Number(orderItem.quantity)) ? Number(orderItem.quantity) : 1,
        startsAt,
        pass: {
          ...pass,
          remaining: Math.max(0, pass.entry_limit - pass.entries_used),
        },
      });
    }

    // 2. Eligible Food Orders at this outlet (grouped per orderId)
    const foodGroups = new Map<string, OrderItemRow[]>();
    for (const item of orderItems) {
      const product = relation(item.products);
      const category = relation(product?.categories);
      if (category?.slug !== "food") continue;
      const existing = foodGroups.get(item.order_id) ?? [];
      existing.push(item);
      foodGroups.set(item.order_id, existing);
    }

    for (const [orderId, groupRows] of foodGroups.entries()) {
      if (refundPausedOrderIds.has(orderId)) continue;
      if (groupRows.some((row) => !["dine_in", "takeaway"].includes(row.food_fulfilment_mode ?? ""))) continue;
      if (groupRows.some((row) => Boolean(row.food_qr_scanned_at))) continue;
      if (groupRows.every((row) => row.fulfil_status === "fulfilled")) continue;
      const modes = [...new Set(groupRows.map((row) => row.food_fulfilment_mode as "dine_in" | "takeaway"))];
      if (modes.length !== 1) continue;

      const foodToken = signFoodFulfilmentToken({
        orderId,
        outletId: scope.outletId,
        issuedAt: nowMs,
      });

      resolvedItems.push({
        key: `food_order:${orderId}:${scope.outletId}`,
        kind: "food_order",
        orderId,
        foodToken,
        outletId: scope.outletId,
        outletName: outletRow.name,
        vendorName: vendorRow.name,
        mode: modes[0],
        items: groupRows.map((row) => ({
          id: row.id,
          name: row.product_name,
          variant: row.variant_name,
          quantity: row.quantity,
        })),
      });
    }

    // 3. Eligible Retail Pickups at this outlet
    for (const item of orderItems) {
      const product = relation(item.products);
      const category = relation(product?.categories);
      if (
        category?.slug !== "retail" ||
        product?.requires_booking !== false ||
        product.product_type !== "product" ||
        item.event_location_id ||
        item.event_listing_id ||
        item.slot_starts_at
      ) {
        continue;
      }
      if (item.retail_qr_scanned_at || !["pending", "ready"].includes(item.fulfil_status)) continue;
      if (refundPausedOrderIds.has(item.order_id)) continue;

      const retailToken = signRetailPickupToken({
        orderId: item.order_id,
        orderItemId: item.id,
        vendorId: scope.vendorId,
        outletId: scope.outletId,
        issuedAt: Math.floor(nowMs / 1000),
      });

      resolvedItems.push({
        key: `retail_pickup:${item.id}`,
        kind: "retail_pickup",
        orderId: item.order_id,
        orderItemId: item.id,
        retailToken,
        vendorId: scope.vendorId,
        outletId: scope.outletId,
        vendorName: vendorRow.name,
        outletName: outletRow.name,
        status: item.fulfil_status,
        name: item.product_name,
        variant: item.variant_name,
        quantity: item.quantity,
      });
    }
  }

  // 4. Eligible Claimed In-Store Vouchers at this outlet
  for (const claim of (voucherClaims ?? []) as unknown as VoucherClaimRow[]) {
    if (claim.status !== "claimed") continue;
    if (isPastTimestamp(claim.expires_at, nowMs)) continue;
    const voucher = relation(claim.vouchers);
    if (!voucher || voucher.vendor_id !== scope.vendorId) continue;
    if (voucher.outlet_id && voucher.outlet_id !== scope.outletId) continue;
    if (!voucher.is_active || voucher.review_status !== "approved") continue;
    if (!["in_store", "both"].includes(voucher.redemption_mode)) continue;
    if (isFutureTimestamp(voucher.valid_from, nowMs) || isPastTimestamp(voucher.valid_until, nowMs)) continue;

    const expiryCandidate = claim.expires_at ?? voucher.valid_until;
    const expSeconds = expiryCandidate && isValidTimestamp(expiryCandidate)
      ? Math.floor(new Date(expiryCandidate).getTime() / 1000)
      : Math.floor((nowMs + 86_400_000) / 1000);

    const voucherToken = signVoucherStoreToken({
      claimId: claim.id,
      voucherId: voucher.id,
      outletId: scope.outletId,
      exp: expSeconds,
    });

    resolvedItems.push({
      key: `voucher:${claim.id}`,
      kind: "voucher",
      claimId: claim.id,
      voucherId: voucher.id,
      voucherToken,
      outletId: scope.outletId,
      code: voucher.code,
      name: voucher.name,
      voucherType: voucher.voucher_type,
      discountValue: Number(voucher.discount_value),
      validUntil: voucher.valid_until,
      redemptionMode: voucher.redemption_mode,
      vendorName: vendorRow.name,
      outletName: outletRow.name,
    });
  }

  if (orderScope && resolvedItems.length === 0) {
    if (opensAt) throw new CustomerPassAggregatorError("TICKET_NOT_YET_VALID", "Check-in opens 1 hour before the booked time", 409, { startsAt: opensAt });
    if (notYetValid) throw new CustomerPassAggregatorError("TICKET_NOT_YET_VALID", "This ticket is not valid yet", 409);
    if (slotMissing) throw new CustomerPassAggregatorError("BOOKING_SLOT_UNAVAILABLE", "The booked time is no longer available", 409);
    if (unavailable) throw new CustomerPassAggregatorError("TICKET_UNAVAILABLE", "This ticket pass is not active", 409);
    if (expired) throw new CustomerPassAggregatorError("TICKET_EXPIRED", "This ticket has expired", 409);
    if (usedUp) throw new CustomerPassAggregatorError("TICKET_FULLY_REDEEMED", "This ticket has no entries remaining", 409);
  }

  return {
    kind: "customer_pass",
    customerName,
    vendorName: vendorRow.name,
    stationName: outletRow.name,
    outletId: scope.outletId,
    pickupDate: null,
    items: resolvedItems,
  };
}
