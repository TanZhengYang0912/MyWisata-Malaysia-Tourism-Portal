import 'server-only';
import { z } from 'zod';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Activity, PriceRule, StayBookingDetails } from '@/backend/core/types';
import { unitPrice as computeRuleUnitPrice } from '@/backend/core/helpers';
import { databaseUuidSchema as uuid, stayBookingDetailsSchema } from '@/lib/validation/schemas';
import { voucherOutletFilter } from '@/lib/validation/postgrest-filter';
import { getCheckoutErrorMessage } from '@/lib/checkout/errors';

export const CART_ITEM_SELECT =
  'id,variant_id,slot_id,outlet_id,quantity,nights,unit_price,stay_details,product_variants(product_id),booking_slots(product_id)';

export const CART_MAX_ITEMS = 100;
export const CART_MAX_QTY_PER_LINE = 99;

export const cartAddItemSchema = z.object({
  activityId: uuid,
  variantId: z.union([uuid, z.literal('')]),
  slotId: uuid.optional(),
  outletId: uuid.optional(),
  qty: z.number().int().min(1).max(CART_MAX_QTY_PER_LINE),
  nights: z.number().int().min(1).max(30).optional(),
  // Accepted for backwards-compatibility with older callers and always ignored.
  priceOverride: z.number().optional(),
  stayDetails: stayBookingDetailsSchema.optional(),
}).strict();

export const cartAddBodySchema = z.object({
  item: cartAddItemSchema,
  idempotencyKey: uuid.optional(),
}).strict();

export const cartUpdateQuantitySchema = z.union([
  z.object({
    key: z.string().min(1).max(300),
    quantity: z.number().int().min(0).max(CART_MAX_QTY_PER_LINE),
  }).strict(),
  z.object({
    cartItemId: uuid,
    quantity: z.number().int().min(0).max(CART_MAX_QTY_PER_LINE),
  }).strict(),
]);

export const cartUpdateStayDetailsSchema = z.object({
  cartItemId: uuid,
  stayDetails: stayBookingDetailsSchema,
}).strict();

export const cartDeleteSchema = z.object({
  keys: z.array(z.string().min(1).max(300)).min(1).max(CART_MAX_ITEMS),
}).strict();

function relation<T>(value: T | T[] | null | undefined): T | null {
  return Array.isArray(value) ? value[0] ?? null : value ?? null;
}

export type ValidatedCartAdd = {
  productId: string;
  variantId: string | null;
  slotId: string | null;
  outletId: string;
  qty: number;
  nights: number;
  unitPrice: number;
  stayDetails: StayBookingDetails | null;
};

export type CartValidationResult =
  | { ok: true; data: ValidatedCartAdd }
  | { ok: false; status: number; code: string; message: string };

type PriceRuleRow = {
  id: string;
  outlet_id: string | null;
  rule_type: PriceRule['ruleType'];
  min_quantity: number | null;
  bundle_product_ids: string[] | null;
  fixed_amount: number | string | null;
  multiplier: number | string | null;
  valid_from: string | null;
  valid_until: string | null;
  priority: number | null;
  created_at?: string | null;
};

async function computeAuthoritativeNonStayUnitPrice(
  db: Pick<SupabaseClient, 'from'>,
  params: {
    productId: string;
    outletId: string;
    variantId: string | null;
    variantOffset: number;
    authoritativeBasePrice: number;
    quantity: number;
    cartProductIds?: string[];
  },
): Promise<number> {
  const { data: ruleRows, error: rulesError } = await db
    .from('price_rules')
    .select('id,outlet_id,rule_type,min_quantity,bundle_product_ids,fixed_amount,multiplier,valid_from,valid_until,priority,created_at')
    .eq('product_id', params.productId)
    .eq('is_active', true)
    .or(voucherOutletFilter(params.outletId))
    .limit(50);
  if (rulesError) throw new Error(`Unable to read price rules: ${rulesError.message}`);

  const rules: PriceRule[] = ((ruleRows ?? []) as PriceRuleRow[]).map((rule) => ({
    id: rule.id,
    productId: params.productId,
    outletId: rule.outlet_id ?? undefined,
    ruleType: rule.rule_type,
    minQuantity: rule.min_quantity ?? undefined,
    bundleProductIds: rule.bundle_product_ids ?? undefined,
    fixedAmount: rule.fixed_amount === null || rule.fixed_amount === undefined ? undefined : Number(rule.fixed_amount),
    multiplier: rule.multiplier === null || rule.multiplier === undefined ? undefined : Number(rule.multiplier),
    validFrom: rule.valid_from ?? undefined,
    validUntil: rule.valid_until ?? undefined,
    priority: Number(rule.priority ?? 0),
    createdAt: rule.created_at ?? undefined,
    isActive: true,
  }));

  const syntheticVariantId = params.variantId ?? '';
  const syntheticActivity: Activity = {
    id: params.productId,
    outletId: params.outletId,
    name: '',
    category: 'activity',
    description: '',
    image: '',
    price: params.authoritativeBasePrice,
    rating: 0,
    reviews: 0,
    duration: '',
    requiresBooking: false,
    variants: syntheticVariantId
      ? [{ id: syntheticVariantId, label: '', priceDelta: params.variantOffset }]
      : [],
    priceRules: rules,
  };
  return computeRuleUnitPrice(
    syntheticActivity,
    syntheticVariantId,
    params.quantity,
    new Date(),
    params.cartProductIds ?? [params.productId],
  );
}

async function computeMultiNightStayTotalPrice(
  db: Pick<SupabaseClient, 'from'>,
  params: {
    productId: string;
    outletId: string;
    startsAt: string | null;
    firstNightOverride: number | null;
    nights: number;
    baseNightlyPrice: number;
  },
): Promise<number> {
  if (params.nights <= 1 || !params.startsAt) {
    if (params.firstNightOverride !== null) {
      return Number(params.firstNightOverride.toFixed(2));
    }
    return Number((params.baseNightlyPrice * Math.max(1, params.nights)).toFixed(2));
  }

  const startMs = Date.parse(params.startsAt);
  if (!Number.isFinite(startMs)) {
    return Number((params.baseNightlyPrice * params.nights).toFixed(2));
  }

  const nightStartsIso = Array.from(
    { length: params.nights },
    (_, k) => new Date(startMs + k * 24 * 3600 * 1000).toISOString(),
  );
  const { data: nightRows } = await db
    .from('booking_slots')
    .select('starts_at,price_override')
    .eq('product_id', params.productId)
    .eq('outlet_id', params.outletId)
    .in('starts_at', nightStartsIso)
    .limit(30);

  const overrides = ((nightRows ?? []) as { price_override: number | string | null }[])
    .flatMap((row) => (row.price_override === null || row.price_override === undefined ? [] : [Number(row.price_override)]));
  const effectiveOverrides = overrides.length > 0
    ? overrides
    : params.firstNightOverride !== null
      ? [params.firstNightOverride]
      : [];
  const baseNights = Math.max(0, params.nights - effectiveOverrides.length);
  const overrideSum = effectiveOverrides.reduce((sum, value) => sum + value, 0);
  return Number((params.baseNightlyPrice * baseNights + overrideSum).toFixed(2));
}

export async function validateAndPriceCartAdd(
  db: Pick<SupabaseClient, 'from'>,
  item: z.infer<typeof cartAddItemSchema>,
): Promise<CartValidationResult> {
  if (!item.variantId && !item.slotId) {
    return { ok: false, status: 422, code: 'VALIDATION_FAILED', message: 'Choose an item option or slot' };
  }

  const { data: product, error: productError } = await db
    .from('products')
    .select('id,outlet_id,requires_booking,base_price,categories(slug),vendors!products_vendor_id_fkey!inner(status)')
    .eq('id', item.activityId)
    .eq('status', 'active')
    .eq('review_status', 'approved')
    // The guest cart uses the service client, which skips row-level security.
    .eq('vendors.status', 'approved')
    .maybeSingle();

  if (productError) {
    return { ok: false, status: 503, code: 'CART_UNAVAILABLE', message: 'Unable to verify item' };
  }
  if (!product) {
    return { ok: false, status: 404, code: 'NOT_FOUND', message: 'Item unavailable' };
  }

  const category = relation((product as { categories?: { slug: string } | { slug: string }[] | null }).categories)?.slug;
  if ((category === 'accommodation') !== Boolean(item.stayDetails)) {
    return {
      ok: false,
      status: 422,
      code: 'VALIDATION_FAILED',
      message: 'Accommodation guest details are required before adding this item',
    };
  }
  const nights = item.nights ?? 1;
  if (nights > 1 && (!product.requires_booking || category !== 'accommodation')) {
    return { ok: false, status: 422, code: 'VALIDATION_FAILED', message: 'Nights only apply to stays' };
  }
  if (product.requires_booking && !item.slotId) {
    return { ok: false, status: 422, code: 'VALIDATION_FAILED', message: 'Choose a booking slot' };
  }
  if (!product.requires_booking && item.slotId) {
    return {
      ok: false,
      status: 422,
      code: 'VALIDATION_FAILED',
      message: 'Booking slot cannot be attached to a non-booking item',
    };
  }

  const targetOutletId = item.outletId ?? (product.outlet_id as string | null) ?? null;
  if (!targetOutletId) {
    return { ok: false, status: 422, code: 'VALIDATION_FAILED', message: 'Choose an outlet for this item' };
  }

  let variantOffset = 0;
  if (item.variantId) {
    const { data: variantRow, error: variantError } = await db
      .from('product_variants')
      .select('id,price_offset')
      .eq('id', item.variantId)
      .eq('product_id', product.id)
      .eq('is_active', true)
      .maybeSingle();
    if (variantError) {
      return { ok: false, status: 503, code: 'CART_UNAVAILABLE', message: 'Unable to verify option' };
    }
    if (!variantRow) {
      return { ok: false, status: 422, code: 'VALIDATION_FAILED', message: 'Option unavailable' };
    }
    variantOffset = Number(variantRow.price_offset ?? 0);
  }

  let slotPriceOverride: number | null = null;
  let slotStartsAt: string | null = null;
  if (item.slotId) {
    const { data: slotRow, error: slotError } = await db
      .from('booking_slots')
      .select('id,outlet_id,starts_at,price_override')
      .eq('id', item.slotId)
      .eq('product_id', product.id)
      .maybeSingle();
    if (slotError) {
      return { ok: false, status: 503, code: 'CART_UNAVAILABLE', message: 'Unable to verify slot' };
    }
    if (!slotRow || slotRow.outlet_id !== targetOutletId) {
      return { ok: false, status: 422, code: 'VALIDATION_FAILED', message: 'Slot unavailable' };
    }
    slotStartsAt = typeof (slotRow as { starts_at?: unknown }).starts_at === 'string'
      ? (slotRow as { starts_at: string }).starts_at
      : null;
    if (slotRow.price_override !== null && slotRow.price_override !== undefined) {
      slotPriceOverride = Number(slotRow.price_override);
    }
  }

  let authoritativePrice = Number(product.base_price);
  const needsOutletOffer = product.outlet_id === null || product.outlet_id !== targetOutletId;
  if (needsOutletOffer) {
    const { data: offerRow, error: offerError } = await db
      .from('outlet_offers')
      .select('id,price')
      .eq('product_id', product.id)
      .eq('outlet_id', targetOutletId)
      .eq('status', 'active')
      .maybeSingle();
    if (offerError) {
      return { ok: false, status: 503, code: 'CART_UNAVAILABLE', message: 'Unable to verify outlet price' };
    }
    if (!offerRow) {
      return { ok: false, status: 422, code: 'VALIDATION_FAILED', message: 'Outlet unavailable' };
    }
    authoritativePrice = Number(offerRow.price);
  }

  const isStay = Boolean(product.requires_booking) && category === 'accommodation';
  const unitPrice = isStay
    ? await computeMultiNightStayTotalPrice(db, {
      productId: String(product.id),
      outletId: targetOutletId,
      startsAt: slotStartsAt,
      firstNightOverride: slotPriceOverride,
      nights,
      baseNightlyPrice: authoritativePrice + variantOffset,
    })
    : slotPriceOverride !== null
      ? Number(slotPriceOverride.toFixed(2))
      : await computeAuthoritativeNonStayUnitPrice(db, {
      outletId: targetOutletId,
        productId: String(product.id),
        variantId: item.variantId || null,
        variantOffset,
        authoritativeBasePrice: authoritativePrice,
        quantity: item.qty,
      });
  if (!Number.isFinite(unitPrice) || unitPrice < 0) {
    return { ok: false, status: 422, code: 'VALIDATION_FAILED', message: 'Item price unavailable' };
  }

  return {
    ok: true,
    data: {
      productId: String(product.id),
      variantId: item.variantId || null,
      slotId: item.slotId ?? null,
      outletId: targetOutletId,
      qty: item.qty,
      nights,
      unitPrice,
      stayDetails: item.stayDetails ?? null,
    },
  };
}

export async function repriceCartLineForQuantity(
  db: Pick<SupabaseClient, 'from'>,
  line: {
    productId: string;
    variantId: string | null;
    slotId: string | null;
    outletId: string | null;
    nights: number;
    currentUnitPrice: number;
    newQuantity: number;
    cartProductIds?: string[];
  },
): Promise<number | null> {
  if (!line.productId || !line.outletId || line.newQuantity < 1) return null;

  const { data: product, error: productError } = await db
    .from('products')
    .select('id,outlet_id,requires_booking,base_price,categories(slug),vendors!products_vendor_id_fkey!inner(status)')
    .eq('id', line.productId)
    .eq('status', 'active')
    .eq('review_status', 'approved')
    .eq('vendors.status', 'approved')
    .maybeSingle();
  if (productError || !product || product.base_price === null || product.base_price === undefined) {
    return null;
  }

  const category = relation((product as { categories?: { slug: string } | { slug: string }[] | null }).categories)?.slug;
  if (Boolean(product.requires_booking) && category === 'accommodation') {
    return null;
  }
  if (line.slotId) {
    const { data: slotRow } = await db
      .from('booking_slots')
      .select('id,price_override')
      .eq('id', line.slotId)
      .eq('product_id', line.productId)
      .maybeSingle();
    if (slotRow && slotRow.price_override !== null && slotRow.price_override !== undefined) {
      return Number(slotRow.price_override);
    }
  }

  let authoritativeBase = Number(product.base_price);
  if (!Number.isFinite(authoritativeBase)) return null;
  if (product.outlet_id === null || product.outlet_id !== line.outletId) {
    const { data: offerRow } = await db
      .from('outlet_offers')
      .select('id,price')
      .eq('product_id', line.productId)
      .eq('outlet_id', line.outletId)
      .eq('status', 'active')
      .maybeSingle();
    if (!offerRow) return null;
    authoritativeBase = Number(offerRow.price);
  }

  let variantOffset = 0;
  if (line.variantId) {
    const { data: variantRow } = await db
      .from('product_variants')
      .select('id,price_offset')
      .eq('id', line.variantId)
      .eq('product_id', line.productId)
      .eq('is_active', true)
      .maybeSingle();
    if (variantRow) variantOffset = Number(variantRow.price_offset ?? 0);
  }

  const recomputed = await computeAuthoritativeNonStayUnitPrice(db, {
    productId: line.productId,
    outletId: line.outletId,
    variantId: line.variantId,
    variantOffset,
    authoritativeBasePrice: authoritativeBase,
    quantity: line.newQuantity,
    cartProductIds: line.cartProductIds,
  });
  return Number.isFinite(recomputed) && recomputed !== line.currentUnitPrice ? recomputed : null;
}

export function resolveCartMutationError(
  error: { message?: string } | null | undefined,
  fallbackCode = 'CART_UNAVAILABLE',
  fallbackMessage = 'Unable to update cart',
): { status: number; code: string; message: string } {
  const raw = (error?.message ?? '').toLowerCase();
  if (raw.includes('cart_item_locked_by_active_checkout')) {
    return {
      status: 409,
      code: 'CHECKOUT_HOLD_ACTIVE',
      message: getCheckoutErrorMessage('CHECKOUT_HOLD_ACTIVE'),
    };
  }
  if (raw.includes('cart_limit_exceeded')) {
    return { status: 422, code: 'CART_LIMIT', message: 'Your cart is full' };
  }
  if (raw.includes('cart_item_not_found')) {
    return { status: 404, code: 'NOT_FOUND', message: 'Cart item not found' };
  }
  return { status: 503, code: fallbackCode, message: fallbackMessage };
}
