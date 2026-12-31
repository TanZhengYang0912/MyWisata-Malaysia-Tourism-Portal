import { privateCheckoutJson } from '@/lib/checkout/guest-session';
import { enforceAuthenticatedCheckoutRateLimit, resolveCheckoutSubject, resolveCheckoutContact } from '@/lib/checkout/subject';
import { verifyTurnstileChallenge } from '@/lib/security/turnstile';
import { createServiceClient } from '@/lib/supabase/service';
import { parseBody, checkoutPrepareSchema } from '@/lib/validation/schemas';
import { buildCheckoutRequestHash, normalizeCheckoutRequest } from '@/lib/checkout/idempotency';
import { getActivitiesByIds } from '@/backend/domains/catalogue';
import { cartItemKey, cartItemTupleKey, cartTotals, unitPrice } from '@/backend/core/helpers';
import type { CartItem, StayBookingDetails, Voucher, VoucherProblemCode } from '@/backend/core/types';
import { activeCheckoutOrderId, getCheckoutErrorCode, getCheckoutErrorMessage, type CheckoutErrorCode } from '@/lib/checkout/errors';
import { planCheckoutPayment, startCheckoutPayment } from '@/lib/checkout/start-payment';
import { stampReferral } from '@/lib/affiliate/referral-cookie';
import { stayBookingDetailsSchema } from '@/lib/validation/schemas';

type Relation<T> = T | T[] | null;
type CartRow = {
  id: string;
  variant_id: string | null;
  slot_id: string | null;
  outlet_id: string | null;
  quantity: number;
  nights: number | null;
  stay_details: StayBookingDetails | null;
  product_variants: Relation<{ id: string; product_id: string; name: string }>;
  booking_slots: Relation<{ id: string; product_id: string; outlet_id: string; starts_at: string; price_override: number | null }>;
};

function relation<T>(value: Relation<T>): T | null {
  return Array.isArray(value) ? value[0] ?? null : value;
}

const VOUCHER_PROBLEM_ERRORS: Record<VoucherProblemCode, CheckoutErrorCode> = {
  minSpend: 'VOUCHER_MINIMUM_SPEND',
  noItems: 'VOUCHER_PRODUCT_NOT_APPLICABLE',
  needMore: 'VOUCHER_PRODUCT_NOT_APPLICABLE',
  usedUp: 'VOUCHER_LIMIT_REACHED',
  customerLimit: 'VOUCHER_CUSTOMER_LIMIT_REACHED',
  expired: 'VOUCHER_EXPIRED',
  coversOrder: 'VOUCHER_COVERS_ORDER',
  duplicate: 'VOUCHER_COMBINATION_INVALID',
  unavailable: 'VOUCHER_NOT_AVAILABLE',
};

function voucherRefused(code: CheckoutErrorCode) {
  return privateCheckoutJson({ error: { code, message: getCheckoutErrorMessage(code) } }, { status: 422 });
}

export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  const context = await resolveCheckoutSubject(request);
  if (!context.ok) return context.response;
  const { db, subject } = context;
  const parsed = await parseBody(request, checkoutPrepareSchema, context.subject.kind === 'guest' ? { maxBytes: 32768 } : {});
  if (!parsed.ok) return parsed.response;
  const body = parsed.data;
  const contact = await resolveCheckoutContact(context, body.contact);
  if (!contact) return privateCheckoutJson({ error: { code: 'CONTACT_REQUIRED', message: 'Enter a valid contact email.' } }, { status: 422 });
  if (subject.kind === 'guest' && (body.voucherCodes?.length || ['wallet', 'wallet_split'].includes(body.paymentMethod))) return privateCheckoutJson({ error: { code: 'GUEST_ACCOUNT_FEATURE_DENIED', message: 'Sign in to use account benefits.' } }, { status: 403 });
  const user = { subject, contact };
  const normalized = normalizeCheckoutRequest(body);
  const planned = planCheckoutPayment(normalized.paymentMethod, normalized.paymentProvider ?? undefined, user);
  if (!planned.ok) return planned.response;
  const { data: cart, error: cartError } = await db.from('carts').select('id').eq(subject.kind === 'account' ? 'user_id' : 'guest_subject_id', subject.kind === 'account' ? subject.userId : subject.guestSubjectId).maybeSingle();
  if (cartError) return privateCheckoutJson({ error: { code: 'CART_LOOKUP_FAILED', message: 'Unable to load cart.' } }, { status: 500 });
  if (!cart) return privateCheckoutJson({ error: 'Cart is empty' }, { status: 400 });

  const { data: rows, error: rowsError } = await db
    .from('cart_items')
    .select('id,variant_id,slot_id,outlet_id,quantity,nights,stay_details,product_variants(id,product_id,name),booking_slots(id,product_id,outlet_id,starts_at,price_override)')
    .eq('cart_id', cart.id)
    .order('created_at')
    .limit(101);
  if (rowsError) return privateCheckoutJson({ error: { code: 'CART_LOOKUP_FAILED', message: 'Unable to load cart items.' } }, { status: 500 });
  if ((rows ?? []).length > 100) return privateCheckoutJson({ error: { code: 'CART_LIMIT_EXCEEDED', message: 'Cart exceeds the 100-item limit. Remove items before checkout.' } }, { status: 400 });

  const typedRows = (rows ?? []) as unknown as CartRow[];
  const selectedRows = typedRows.filter((row) => {
    const variant = relation(row.product_variants);
    const slot = relation(row.booking_slots);
    const productId = variant?.product_id ?? slot?.product_id;
    // Must stay byte-identical to cartItemKey() in components/providers/cart.tsx —
    // the client sends those keys and a mismatch silently selects nothing.
    const lineIdentity = { cartItemId: row.id, activityId: productId ?? '', variantId: row.variant_id ?? '', slotId: row.slot_id ?? undefined, outletId: row.outlet_id ?? undefined, nights: row.nights ?? 1 };
    const savedKey = cartItemKey(lineIdentity);
    const legacyTupleKey = cartItemTupleKey(lineIdentity);
    return !body.selectedKeys?.length || body.selectedKeys.includes(savedKey) || body.selectedKeys.includes(legacyTupleKey);
  });
  if (!selectedRows.length) return privateCheckoutJson({ error: 'Select at least one cart item' }, { status: 400 });

  // Prices are decided here, so only the chosen listings are read, live: the shared catalogue
  // cache can be out of date, and one read of every listing stops at the database's row limit.
  let activities;
  try {
    activities = await getActivitiesByIds(selectedRows.map((row) => relation(row.product_variants)?.product_id ?? relation(row.booking_slots)?.product_id ?? ''), createServiceClient());
  } catch {
    return privateCheckoutJson({ error: { code: 'PRODUCT_LOOKUP_FAILED', message: 'Unable to load catalogue.' } }, { status: 503 });
  }
  const activityMap = new Map(activities.map((activity) => [activity.id, activity]));

  const voucherCodes = normalized.voucherCodes;
  let vouchers: Voucher[] = [];
  if (voucherCodes.length > 0) {
    const { data: voucherRows, error: voucherError } = await db.from('vouchers')
      .select('id,code,name,voucher_type,discount_value,min_spend,max_uses,uses_count,valid_until,vendor_id,outlet_id,product_id,buy_quantity,free_quantity,platform_cap')
      // Exact match, like the checkout RPC's upper(trim(code)); .ilike would treat % _ * as wildcards.
      .in('code', voucherCodes)
      .eq('is_active', true)
      .eq('review_status', 'approved')
      .eq('vendor_review_status', 'approved')
      .in('redemption_mode', ['online', 'both']);
    if (voucherError) return privateCheckoutJson({ error: { code: 'VOUCHER_LOOKUP_FAILED', message: 'Unable to load voucher.' } }, { status: 500 });
    if ((voucherRows ?? []).length < voucherCodes.length) return voucherRefused('VOUCHER_NOT_AVAILABLE');
    vouchers = (voucherRows ?? []).map((voucherRow) => ({
      id: voucherRow.id,
      platformCap: voucherRow.platform_cap ?? undefined,
      code: voucherRow.code,
      name: voucherRow.name ?? undefined,
      type: voucherRow.voucher_type,
      value: Number(voucherRow.discount_value),
      minSpend: Number(voucherRow.min_spend ?? 0),
      usageCap: voucherRow.max_uses ?? Infinity,
      usageCount: Number(voucherRow.uses_count ?? 0),
      expiresAt: voucherRow.valid_until ?? '',
      vendorId: voucherRow.vendor_id ?? undefined,
      outletId: voucherRow.outlet_id ?? undefined,
      productId: voucherRow.product_id ?? undefined,
      buyQuantity: voucherRow.buy_quantity ?? undefined,
      freeQuantity: voucherRow.free_quantity ?? undefined,
    }));
  }

  const productIds = [...new Set(selectedRows.flatMap((row) => {
    const variant = relation(row.product_variants);
    const slot = relation(row.booking_slots);
    const productId = variant?.product_id ?? slot?.product_id ?? '';
    return productId ? [productId] : [];
  }))];
  const { data: productRows, error: productRowsError } = await db.from('products')
    .select('id,outlet_id,vendor_id,name,cover_url,base_price,requires_booking,category_id,categories(slug)')
    .in('id', productIds);
  if (productRowsError) return privateCheckoutJson({
    error: {
      code: 'PRODUCT_LOOKUP_FAILED',
      message: 'We could not verify cart items right now. Please try again shortly.',
    },
  }, { status: 503 });
  const productMap = new Map((productRows ?? []).map((row) => [row.id, row]));
  const ACCOMMODATION = '11111111-0000-0000-0000-000000000008';

  for (const row of selectedRows) {
    const variant = relation(row.product_variants);
    const slot = relation(row.booking_slots);
    const productId = variant?.product_id ?? slot?.product_id ?? '';
    const product = productMap.get(productId) as { category_id?: string; requires_booking?: boolean } | undefined;
    const isStay = Boolean(product?.requires_booking) && product?.category_id === ACCOMMODATION;
    if (isStay && !stayBookingDetailsSchema.safeParse(row.stay_details).success) {
      return privateCheckoutJson({ error: { code: 'STAY_DETAILS_REQUIRED', message: 'Complete the guest details for every accommodation item in your cart before checkout.' } }, { status: 422 });
    }
    if (!isStay && row.stay_details !== null) {
      return privateCheckoutJson({ error: { code: 'CART_ITEM_UNAVAILABLE', message: 'One or more cart items are no longer available. Refresh your cart and try again.' } }, { status: 409 });
    }
  }
  const stayLineDetails = selectedRows.flatMap((row) => row.stay_details ? [{ cartItemId: row.id, stayDetails: row.stay_details }] : [])
    .sort((a, b) => a.cartItemId.localeCompare(b.cartItemId));

  const offerProductIds = [...new Set(selectedRows.flatMap((row) => {
    const variant = relation(row.product_variants);
    const slot = relation(row.booking_slots);
    const productId = variant?.product_id ?? slot?.product_id ?? '';
    const product = productMap.get(productId);
    const needsOffer = product && row.outlet_id && (product.outlet_id === null || product.outlet_id !== row.outlet_id);
    return needsOffer ? [productId] : [];
  }))];
  const offerOutletIds = [...new Set(selectedRows.flatMap((row) => {
    const variant = relation(row.product_variants);
    const slot = relation(row.booking_slots);
    const productId = variant?.product_id ?? slot?.product_id ?? '';
    return offerProductIds.includes(productId) && row.outlet_id ? [row.outlet_id] : [];
  }))];
  let outletOffers: { product_id: string; outlet_id: string; price: number | string }[] = [];
  if (offerProductIds.length > 0 && offerOutletIds.length > 0) {
    const { data, error } = await db.from('outlet_offers')
      .select('product_id,outlet_id,price')
      .in('product_id', offerProductIds)
      .in('outlet_id', offerOutletIds)
      .eq('status', 'active');
    if (error) return privateCheckoutJson({
      error: {
        code: 'PRODUCT_LOOKUP_FAILED',
        message: 'We could not verify cart items right now. Please try again shortly.',
      },
    }, { status: 503 });
    outletOffers = data ?? [];
  }
  const outletOfferMap = new Map(outletOffers.map((offer) => [`${offer.product_id}|${offer.outlet_id}`, Number(offer.price)]));

  // Multi-night stays: fetch each night's price_override in a single batched query so the total matches the SQL authority.
  const stayOverrides = new Map<string, number[]>();
  const stayRequests = selectedRows.flatMap((row) => {
    const slot = relation(row.booking_slots);
    const nights = row.nights ?? 1;
    if (!slot || nights < 2) return [];
    const product = productMap.get(slot.product_id) as { category_id?: string } | undefined;
    if (product?.category_id !== ACCOMMODATION) return [];
    const startMs = new Date(slot.starts_at).getTime();
    const startsMs = Array.from({ length: nights }, (_, k) => startMs + k * 24 * 3600 * 1000);
    return [{ rowId: row.id, productId: slot.product_id, outletId: slot.outlet_id, startsMs }];
  });
  if (stayRequests.length > 0) {
    const stayProductIds = [...new Set(stayRequests.map((req) => req.productId))];
    const stayOutletIds = [...new Set(stayRequests.map((req) => req.outletId))];
    const stayStartTimes = [...new Set(stayRequests.flatMap((req) => req.startsMs.map((ms) => new Date(ms).toISOString())))];
    const { data, error } = await db.from('booking_slots')
      .select('product_id,outlet_id,starts_at,price_override')
      .in('product_id', stayProductIds)
      .in('outlet_id', stayOutletIds)
      .in('starts_at', stayStartTimes);
    if (error) return privateCheckoutJson({
      error: { code: 'PRODUCT_LOOKUP_FAILED', message: 'We could not verify cart items right now. Please try again shortly.' },
    }, { status: 503 });
    const overrideBySlotKey = new Map<string, number>();
    for (const night of (data ?? []) as { product_id: string; outlet_id: string; starts_at: string; price_override: number | null }[]) {
      if (night.price_override === null) continue;
      overrideBySlotKey.set(`${night.product_id}|${night.outlet_id}|${Date.parse(night.starts_at)}`, Number(night.price_override));
    }
    for (const req of stayRequests) {
      const overridesForRow: number[] = [];
      for (const ms of req.startsMs) {
        const match = overrideBySlotKey.get(`${req.productId}|${req.outletId}|${ms}`);
        if (match !== undefined) overridesForRow.push(match);
      }
      stayOverrides.set(req.rowId, overridesForRow);
    }
  }

  const candidateLines = selectedRows.map((row) => {
    const variant = relation(row.product_variants);
    const slot = relation(row.booking_slots);
    const productId = variant?.product_id ?? slot?.product_id ?? '';
    const activity = activityMap.get(productId);
    const product = productMap.get(productId);
    if (
      !activity
      || !product
      || (!variant && (!product.requires_booking || row.variant_id !== null))
      || (product.requires_booking && !slot)
      || (!product.requires_booking && row.slot_id !== null)
    ) return null;
    const isSharedProduct = product.outlet_id === null;
    const needsOutletOffer = isSharedProduct || product.outlet_id !== row.outlet_id;
    const offerPrice = needsOutletOffer && row.outlet_id
      ? outletOfferMap.get(`${productId}|${row.outlet_id}`)
      : undefined;
    if (needsOutletOffer && offerPrice === undefined) return null;
    const basePrice = offerPrice ?? Number(product.base_price);
    if (!Number.isFinite(basePrice) || basePrice < 0) return null;
    const nights = row.nights ?? 1;
    const isStay = Boolean(product.requires_booking) && (product as { category_id?: string }).category_id === ACCOMMODATION;
    if (!isStay && nights !== 1) return null;
    const overrides = stayOverrides.get(row.id) ?? (slot?.price_override !== null && slot?.price_override !== undefined ? [Number(slot.price_override)] : []);
    const stayNightly = isStay ? basePrice + (activity.variants.find((v) => v.id === variant?.id)?.priceDelta ?? 0) : 0;
    const linePrice = isStay
      ? Number((stayNightly * (nights - overrides.length) + overrides.reduce((sum, value) => sum + value, 0)).toFixed(2))
      : slot?.price_override !== null && slot?.price_override !== undefined
      ? Number(slot.price_override)
      : unitPrice({ ...activity, outletId: row.outlet_id ?? activity.outletId, price: basePrice }, variant?.id ?? '', row.quantity, new Date(), productIds);
    if (!Number.isFinite(linePrice) || linePrice < 0) return null;
    return {
      cartItem: {
        cartItemId: row.id,
        activityId: productId,
        variantId: row.variant_id ?? '',
        slotId: row.slot_id ?? undefined,
        qty: row.quantity,
        nights,
        outletId: row.outlet_id ?? undefined,
        // cartTotals must use the same outlet-resolved price sent to the DB RPC.
        priceOverride: linePrice,
        stayDetails: isStay ? row.stay_details : null,
      } satisfies CartItem,
      line: {
        cart_item_id: row.id,
        product_id: productId,
        variant_id: variant?.id ?? null,
        slot_id: row.slot_id,
        vendor_id: product.vendor_id,
        outlet_id: row.outlet_id,
        product_name: product.name,
        image_url: product.cover_url,
        variant_name: variant?.name ?? null,
        slot_starts_at: slot?.starts_at ?? null,
        unit_price: linePrice,
        quantity: row.quantity,
        nights,
        line_total: Number((linePrice * row.quantity).toFixed(2)),
        requires_booking: product.requires_booking,
        stay_details: isStay ? row.stay_details : null,
      },
    };
  });
  if (candidateLines.some((line) => line === null)) return privateCheckoutJson({
    error: {
      code: 'CART_ITEM_UNAVAILABLE',
      message: 'One or more cart items are no longer available. Refresh your cart and try again.',
    },
  }, { status: 409 });
  const pricedLines = candidateLines.filter((line) => line !== null);
  const lines = pricedLines.map(({ line }) => line);
  const totals = cartTotals(pricedLines.map(({ cartItem }) => cartItem), activities, vouchers);
  const problem = totals.vouchers.find((entry) => entry.problem)?.problem;
  if (problem) return voucherRefused(VOUCHER_PROBLEM_ERRORS[problem.code]);
  if (
    body.expectedTotalRm !== undefined
    && Math.round(body.expectedTotalRm * 100) !== Math.round(totals.total * 100)
  ) {
    return privateCheckoutJson({
      error: {
        code: 'CHECKOUT_PRICE_CHANGED',
        message: getCheckoutErrorMessage('CHECKOUT_PRICE_CHANGED'),
        authoritativeTotalRm: totals.total,
        authoritativeSubtotalRm: totals.subtotal,
        authoritativeDiscountRm: totals.discount,
        authoritativeLines: lines.map((line) => ({
          cartItemId: line.cart_item_id,
          unitPrice: line.unit_price,
          quantity: line.quantity,
          nights: line.nights,
          lineTotal: line.line_total,
        })),
      },
    }, { status: 409 });
  }
  const requestHash = buildCheckoutRequestHash({
    ...normalized,
    stayLineDetails,
    lineSnapshots: lines.map((line) => ({
      cartItemId: line.cart_item_id,
      quantity: line.quantity,
      unitPrice: line.unit_price,
      nights: line.nights,
      outletId: line.outlet_id,
    })),
    subject,
    contact,
  });

  const selectedFoodOutlets = [...new Set(lines.flatMap((line) => {
    const product = productMap.get(line.product_id) as { categories?: { slug?: string } | { slug?: string }[] | null } | undefined;
    const category = Array.isArray(product?.categories) ? product.categories[0] : product?.categories;
    return category?.slug === 'food' && line.outlet_id ? [line.outlet_id] : [];
  }))];
  const selectedModes = normalized.foodServiceModes;
  if (selectedModes.length !== selectedFoodOutlets.length || new Set(selectedModes.map((selection) => selection.outletId)).size !== selectedModes.length) {
    return privateCheckoutJson({
      data: null,
      error: { code: 'FOOD_SERVICE_MODE_REQUIRED', message: 'Choose dine-in or takeaway for every food outlet in checkout.' },
    }, { status: 422 });
  }
  if (selectedFoodOutlets.length > 0) {
    const { data: foodOutlets, error: outletModesError } = await db.from('outlets')
      .select('id,food_service_modes')
      .in('id', selectedFoodOutlets);
    if (outletModesError) return privateCheckoutJson({ error: 'Food service options could not be verified. Please try again.' }, { status: 503 });
    const allowedModes = new Map((foodOutlets ?? []).map((outlet: { id: string; food_service_modes: string[] }) => [outlet.id, outlet.food_service_modes]));
    if (selectedModes.some((selection) => !selectedFoodOutlets.includes(selection.outletId) || !allowedModes.get(selection.outletId)?.includes(selection.mode))) {
      return privateCheckoutJson({
        data: null,
        error: { code: 'FOOD_SERVICE_MODE_UNAVAILABLE', message: 'The selected food service option is unavailable at this outlet. Refresh checkout and try again.' },
      }, { status: 422 });
    }
  }

  const turnstile = await verifyTurnstileChallenge(request);
  if (!turnstile.ok) {
    return privateCheckoutJson(
      { data: null, error: { code: turnstile.code, message: turnstile.message } },
      { status: turnstile.status },
    );
  }
  if (subject.kind === 'account') {
    const rateLimited = await enforceAuthenticatedCheckoutRateLimit(request, subject.userId);
    if (rateLimited) return rateLimited;
  }

  const checkoutArgs = {
    p_cart_id: cart.id,
    p_selected_item_ids: selectedRows.map((row) => row.id),
    p_idempotency_key: body.idempotencyKey,
    p_request_hash: requestHash,
    p_payment_method: normalized.paymentMethod,
    p_subtotal: totals.subtotal,
    p_discount: totals.discount,
    p_total: totals.total,
    p_voucher_code: voucherCodes.join(',') || null,
    p_lines: lines,
  };
  const checkoutFunction = selectedFoodOutlets.length > 0 ? 'prepare_checkout_with_food_service_modes' : 'prepare_checkout';
  const rpcArgs = selectedFoodOutlets.length > 0
    ? { ...checkoutArgs, p_claim_id: null, p_food_service_modes: selectedModes.map(({ outletId, mode }) => ({ outlet_id: outletId, mode })) }
    : checkoutArgs;
  const rpcName = subject.kind === 'guest' ? `guest_${checkoutFunction}` : `account_${checkoutFunction}`;
  const fullRpcArgs = {
    ...rpcArgs,
    ...(subject.kind === 'guest' ? { p_guest_subject_id: subject.guestSubjectId, p_contact: contact } : { p_contact: contact }),
  };
  let { data: prepared, error: prepareError } = await db.rpc(rpcName, fullRpcArgs);
  if (prepareError) {
    const initialCode = getCheckoutErrorCode(prepareError.message ?? 'checkout_failed');
    if (['INVENTORY_UNAVAILABLE', 'BOOKING_CAPACITY_UNAVAILABLE', 'STAY_NIGHT_UNAVAILABLE'].includes(initialCode)) {
      // Reclaim expired holds in an independent service_role transaction so a buyer rollback
      // never un-expires other users' holds and auth.uid() never trips checkout_not_owned.
      try {
        const variantIds = [...new Set(lines.flatMap((line) => (line.variant_id ? [line.variant_id] : [])))];
        const slotIds = [...new Set(lines.flatMap((line) => (line.slot_id ? [line.slot_id] : [])))];
        const { data: reclaimed } = await createServiceClient().rpc('reclaim_expired_holds_for_checkout', {
          p_variant_ids: variantIds,
          p_slot_ids: slotIds,
        });
        if (Number(reclaimed ?? 0) > 0) {
          const retry = await db.rpc(rpcName, fullRpcArgs);
          prepared = retry.data;
          prepareError = retry.error;
        }
      } catch {
        // Keep the original prepareError if lazy reclaim is unavailable.
      }
    }
  }
  if (prepareError) {
    const rawMessage = prepareError.message ?? 'checkout_failed';
    const code = getCheckoutErrorCode(rawMessage);
    const status = code === 'CHECKOUT_FAILED' || code === 'CHECKOUT_SERVICE_UNAVAILABLE' ? 503 : 409;
    return privateCheckoutJson(
      { error: { code, message: getCheckoutErrorMessage(code), ...(code === 'ACTIVE_CHECKOUT_EXISTS' ? { activeOrderId: activeCheckoutOrderId(prepareError.details) } : {}) } },
      { status },
    );
  }

  // Before payment starts: free/wallet orders are paid inside startCheckoutPayment,
  // and redirect payments leave the site, so the referral must be saved now.
  await stampReferral((prepared as { order_id?: string } | null)?.order_id);
  return startCheckoutPayment({ db, user, request, prepared, total: totals.total, plan: planned.plan });
}
