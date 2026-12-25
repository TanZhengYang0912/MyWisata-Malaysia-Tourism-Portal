import { applyPercent } from "@/lib/money";
import { round2 } from "./money";
import type { Activity, CartItem, OrderStatus, PricedVoucher, PriceRule, StayBookingDetails, Voucher, VoucherProblem } from "./types";

/**
 * Canonical identity of a cart line. Defined once here because the client, the
 * cart domain and the checkout route all have to produce byte-identical keys —
 * a mismatch silently selects nothing (checkout) or deletes nothing (cart
 * clean-up) rather than failing loudly.
 *
 * The outlet is part of the identity: the same variant sold at two outlets has
 * two prices and two stock pools, so it must stay two lines.
 */
type CartItemIdentity = Pick<CartItem, "activityId" | "variantId" | "slotId" | "outletId" | "nights"> &
  Partial<Pick<CartItem, "cartItemId" | "stayDetails" | "qty">>;

export function cartItemTupleKey(item: Pick<CartItem, "activityId" | "variantId" | "slotId" | "outletId" | "nights">): string {
  return `${item.activityId}|${item.variantId}|${item.slotId ?? ""}|${item.outletId ?? ""}${(item.nights ?? 1) > 1 ? `|${item.nights}` : ""}`;
}

export function cartItemKey(item: CartItemIdentity): string {
  return item.cartItemId ? `cart-item:${item.cartItemId}` : cartItemTupleKey(item);
}

export function sameStayDetails(a: StayBookingDetails | null | undefined, b: StayBookingDetails | null | undefined): boolean {
  if (!a || !b) return !a && !b;
  return a.primaryGuestName === b.primaryGuestName
    && (a.additionalGuestNames ?? []).length === (b.additionalGuestNames ?? []).length
    && (a.additionalGuestNames ?? []).every((name, index) => name === (b.additionalGuestNames ?? [])[index])
    && a.adults === b.adults
    && a.estimatedArrival === b.estimatedArrival
    && (a.specialRequest ?? null) === (b.specialRequest ?? null);
}

/** Whether an existing cart line may absorb another quantity of the same selection. */
export function canMergeCartItemLines(existing: CartItemIdentity, incoming: CartItemIdentity): boolean {
  return cartItemTupleKey(existing) === cartItemTupleKey(incoming)
    && sameStayDetails(existing.stayDetails, incoming.stayDetails);
}

/** The database only accepts cart lines backed by a variant or booking slot. */
export function assertCartItemHasBackingRecord(item: Pick<CartItem, "variantId" | "slotId">): void {
  if (!item.variantId?.trim() && !item.slotId?.trim()) throw new Error("cart_item_requires_variant_or_slot");
}

// ─── Contract #4: order state machine ──────────────────────────────────────
const ALLOWED_TRANSITIONS: Record<OrderStatus, OrderStatus[]> = {
  DRAFT: ["PENDING_PAYMENT"],
  PENDING_PAYMENT: ["PAID", "CANCELLED"],
  PAID: ["COMPLETED", "CANCELLED", "REFUNDED"],
  COMPLETED: [],
  CANCELLED: [],
  REFUNDED: [],
};

export function canTransition(from: OrderStatus, to: OrderStatus): boolean {
  return ALLOWED_TRANSITIONS[from].includes(to);
}

// ─── Voucher validation ────────────────────────────────────────────────────
export type VoucherValidation = { ok: true } | ({ ok: false; reason: string } & VoucherProblem);

export function hasValidVoucherTerms(voucher: Pick<Voucher, "type" | "value" | "minSpend" | "buyQuantity" | "freeQuantity">): boolean {
  if (!Number.isFinite(voucher.minSpend) || voucher.minSpend < 0) return false;
  if (!Number.isFinite(voucher.value) || voucher.value < 0) return false;
  if (voucher.type === "bogo") {
    return [voucher.buyQuantity, voucher.freeQuantity].every(
      (quantity) => Number.isSafeInteger(quantity) && (quantity ?? 0) > 0,
    );
  }
  return voucher.value > 0 && (voucher.type === "fixed" || (voucher.type === "percent" && voucher.value <= 100));
}

export function validateVoucher(
  voucher: Voucher | undefined,
  subtotal: number,
  now: Date = new Date(),
): VoucherValidation {
  if (!voucher) return { ok: false, code: "unavailable", reason: "Voucher code not found." };
  if (!hasValidVoucherTerms(voucher) || !Number.isFinite(subtotal) || subtotal < 0) {
    return { ok: false, code: "unavailable", reason: "Invalid voucher terms." };
  }
  if (new Date(voucher.expiresAt) < now) return { ok: false, code: "expired", reason: "This voucher has expired." };
  if (voucher.usageCount >= voucher.usageCap) return { ok: false, code: "usedUp", reason: "This voucher has reached its usage limit." };
  if (subtotal < voucher.minSpend) {
    return { ok: false, code: "minSpend", missingRm: round2(voucher.minSpend - subtotal), reason: `Minimum spend of RM ${voucher.minSpend} not met.` };
  }
  return { ok: true };
}

function voucherEligibleLines(voucher: Voucher, items: CartItem[], activities: Activity[], now = new Date()) {
  return items.flatMap((cartItem) => {
    const activity = activities.find((candidate) => candidate.id === cartItem.activityId);
    if (!activity) return [];
    const outletId = cartItem.outletId ?? activity.outletId;
    if (voucher.vendorId && activity.vendorId !== voucher.vendorId) return [];
    if (voucher.outletId && outletId !== voucher.outletId) return [];
    if (voucher.productId && activity.id !== voucher.productId) return [];
    const resolved = resolveCartLinePrice(activity, cartItem, {now,productIds:items.map(item=>item.activityId)});
    return resolved.available ? [{cartItem,activity,linePrice:resolved.unitPrice}] : [];
  });
}

/** "Buy 2 get 1" needs three pieces in the cart: the free ones are part of the quantity, not added on top. */
export function bogoFreeQuantity(quantity: number, buyQuantity: number, freeQuantity: number): number {
  return Math.floor(quantity / (buyQuantity + freeQuantity)) * freeQuantity;
}

export function voucherDiscount(voucher: Voucher, subtotal: number, items: CartItem[] = [], activities: Activity[] = [], now: Date = new Date()): number {
  if (!hasValidVoucherTerms(voucher) || !Number.isFinite(subtotal) || subtotal <= 0) return 0;
  const eligibleLines = voucherEligibleLines(voucher, items, activities, now);
  const hasScopedRule = Boolean(voucher.vendorId || voucher.outletId || voucher.productId);
  const eligibleSubtotal = hasScopedRule
    ? round2(eligibleLines.reduce((sum, line) => sum + line.linePrice * line.cartItem.qty, 0))
    : subtotal;
  if (!Number.isFinite(eligibleSubtotal) || eligibleSubtotal <= 0) return 0;

  if (voucher.type === "bogo") {
    if (!voucher.buyQuantity || !voucher.freeQuantity) return 0;
    const rawDiscount = eligibleLines.reduce((sum, { cartItem, linePrice }) => (
      sum + bogoFreeQuantity(cartItem.qty, voucher.buyQuantity!, voucher.freeQuantity!) * linePrice
    ), 0);
    return round2(Math.max(0, Math.min(rawDiscount, eligibleSubtotal, subtotal)));
  }
  const raw = voucher.type === "percent" ? applyPercent(eligibleSubtotal, voucher.value) : voucher.value;
  if (voucher.platformCap !== undefined && (!Number.isFinite(voucher.platformCap) || voucher.platformCap <= 0)) return 0;
  return round2(Math.min(raw, eligibleSubtotal, subtotal, voucher.platformCap ?? Infinity));
}

// ─── Cart totals ────────────────────────────────────────────────────────────
function malaysiaDateAndWeekday(now: Date): { date: string; weekday: number } {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kuala_Lumpur",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    weekday: "short",
  }).formatToParts(now);
  const year = parts.find((part) => part.type === "year")?.value ?? "1970";
  const month = parts.find((part) => part.type === "month")?.value ?? "01";
  const day = parts.find((part) => part.type === "day")?.value ?? "01";
  const weekdayLabel = parts.find((part) => part.type === "weekday")?.value ?? "Mon";
  const weekdayMap: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
  return { date: `${year}-${month}-${day}`, weekday: weekdayMap[weekdayLabel] ?? now.getDay() };
}

function ruleApplies(rule: PriceRule, activity: Activity, quantity: number, now: Date, cartProductIds: string[]): boolean {
  const kl = malaysiaDateAndWeekday(now);
  const today = kl.date;
  // Every outlet sets its own prices, so another outlet's rule never applies here.
  if (rule.outletId && rule.outletId !== activity.outletId) return false;
  if (rule.validFrom && today < rule.validFrom) return false;
  if (rule.validUntil && today > rule.validUntil) return false;
  if (rule.ruleType === "weekend") {
    return kl.weekday === 0 || kl.weekday === 6;
  }
  if (["group_size", "tiered"].includes(rule.ruleType)) return quantity >= (rule.minQuantity ?? 1);
  if (rule.ruleType === "bundle") return (rule.bundleProductIds ?? []).every((id) => cartProductIds.includes(id));
  return true;
}

/** checkout_transaction_core picks its rule in this same order; a different pick or rounding makes it refuse the payment. */
function byRulePrecedence(a: PriceRule, b: PriceRule): number {
  return b.priority - a.priority
    || (b.minQuantity ?? -1) - (a.minQuantity ?? -1)
    || (b.createdAt ?? "").localeCompare(a.createdAt ?? "")
    || a.id.localeCompare(b.id);
}

/** Whole numbers only, so half a sen rounds up exactly as Postgres numeric does (multipliers keep 4 decimals). */
function multiplyPrice(price: number, multiplier: number): number {
  return Math.round((Math.round(price * 100) * Math.round(multiplier * 10_000)) / 10_000) / 100;
}

export function unitPrice(activity: Activity, variantId: string, quantity = 1, now: Date = new Date(), cartProductIds: string[] = [activity.id]): number {
  const variant = activity.variants.find((v) => v.id === variantId);
  const base = activity.price + (variant?.priceDelta ?? 0);
  const rule = (activity.priceRules ?? []).filter((candidate) => ruleApplies(candidate, activity, quantity, now, cartProductIds)).sort(byRulePrecedence)[0];
  if (!rule) return round2(base);
  if (rule.fixedAmount !== undefined) return round2(Math.max(0, rule.fixedAmount));
  if (rule.multiplier !== undefined) return multiplyPrice(base, rule.multiplier);
  return round2(base);
}

export type CartLinePrice = {available:true; unitPrice:number} | {available:false; reason:"outlet_unavailable" | "invalid_price"};

/** UI estimates and voucher lines share outlet pricing; checkout still re-quotes from the database. */
export function resolveCartLinePrice(activity: Activity, item: CartItem, context: {now:Date; productIds:string[]; slotPriceOverride?:number}): CartLinePrice {
  const outletId = item.outletId ?? activity.outletId;
  const offer = activity.offers?.find(candidate=>candidate.outletId === outletId && candidate.status === "active");
  if (activity.offers?.length ? !offer : outletId !== activity.outletId) return {available:false,reason:"outlet_unavailable"};
  const base = offer?.price ?? activity.price;
  const price = item.priceOverride ?? context.slotPriceOverride ?? unitPrice({...activity,outletId,price:base}, item.variantId, item.qty, context.now, context.productIds);
  return Number.isFinite(base) && base >= 0 && Number.isFinite(price) && price >= 0 ? {available:true,unitPrice:price} : {available:false,reason:"invalid_price"};
}

export type CartTotals = { subtotal: number; discount: number; total: number; vouchers: PricedVoucher[] };

/**
 * One voucher per vendor, then one platform voucher on what is left to pay.
 * The order of `vouchers` does not matter. A voucher that cannot be used takes
 * nothing off and carries its problem; checkout repeats all of this in the database.
 */
export function cartTotals(
  items: CartItem[],
  activities: Activity[],
  vouchers: Voucher[] = [],
  now: Date = new Date(),
): CartTotals {
  const subtotal = round2(
    items.reduce((sum, item) => {
      const activity = activities.find((a) => a.id === item.activityId);
      if (!activity) return sum;
      const cartProductIds = items.map((cartItem) => cartItem.activityId);
      const resolved = resolveCartLinePrice(activity, item, {now,productIds:cartProductIds});
      return resolved.available ? sum + resolved.unitPrice * item.qty : sum;
    }, 0),
  );

  let discount = 0;
  const usedSlots = new Set<string>();
  const priced = new Map<Voucher, PricedVoucher>();
  const isScoped = (voucher: Voucher) => Boolean(voucher.vendorId || voucher.outletId || voucher.productId);
  const ordered = [...vouchers].sort((a, b) =>
    Number(isScoped(b)) - Number(isScoped(a)) || (a.id < b.id ? -1 : 1));

  for (const voucher of ordered) {
    const refuse = (problem: VoucherProblem) => { priced.set(voucher, { voucher, discount: 0, problem }); };
    const slot = voucher.vendorId ?? "";
    if (usedSlots.has(slot)) { refuse({ code: "duplicate" }); continue; }
    usedSlots.add(slot);

    const remaining = round2(subtotal - discount);
    const lines = voucherEligibleLines(voucher, items, activities, now);
    const eligible = isScoped(voucher) ? round2(lines.reduce((sum, line) => sum + line.linePrice * line.cartItem.qty, 0)) : remaining;
    if (lines.length === 0) { refuse({ code: "noItems" }); continue; }
    const validation = validateVoucher(voucher, eligible, now);
    if (!validation.ok) {
      refuse(validation.missingRm === undefined ? { code: validation.code } : { code: validation.code, missingRm: validation.missingRm });
      continue;
    }
    const amount = voucherDiscount(voucher, remaining, items, activities, now);
    if (amount <= 0) { refuse({ code: voucher.type === "bogo" && eligible > 0 ? "needMore" : "noItems" }); continue; }
    if (amount >= remaining) { refuse({ code: "coversOrder" }); continue; }
    discount = round2(discount + amount);
    priced.set(voucher, { voucher, discount: amount });
  }

  return { subtotal, discount, total: round2(subtotal - discount), vouchers: vouchers.map((voucher) => priced.get(voucher)!) };
}

// ─── Distance (Near Me) ─────────────────────────────────────────────────────
export function haversineKm(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const R = 6371;
  const dLat = ((b.lat - a.lat) * Math.PI) / 180;
  const dLng = ((b.lng - a.lng) * Math.PI) / 180;
  const lat1 = (a.lat * Math.PI) / 180;
  const lat2 = (b.lat * Math.PI) / 180;
  const h =
    Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) ** 2;
  return round2(2 * R * Math.asin(Math.sqrt(h)));
}
