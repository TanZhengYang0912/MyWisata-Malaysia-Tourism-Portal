// P2 — Member 2: Voucher validation contract (B3)
// Used by Member 4 (D1 Cart/Checkout) to validate voucher codes
// POST /api/vouchers/validate

import { createClient } from '@/lib/supabase/server';
import { createServiceClient } from '@/lib/supabase/service';
import { parseBody, apiFail, apiOk } from '@/lib/validation/schemas';
import { voucherValidateSchema } from '@/lib/validation/vendor-schemas';
import { bogoFreeQuantity, hasValidVoucherTerms } from '@/backend/core/helpers';
import { applyPercent, roundRM } from '@/lib/money';
import { formatMYR } from '@/lib/i18n/format';

export async function POST(request: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();

  const parsed = await parseBody(request, voucherValidateSchema);
  if (!parsed.ok) return parsed.response;
  const { code, cartSubtotal, vendorId, items, intent } = parsed.data;

  // Find voucher
  const { data: voucher, error: lookupError } = await supabase
    .from('vouchers')
    .select('*')
    .eq('code', code)
    .maybeSingle();

  if (lookupError) return apiFail('DB_ERROR', 'Could not verify the voucher', 503);

  if (!voucher) {
    return apiOk({ valid: false, reason: 'Voucher code not found', reasonCode: 'notFound' });
  }

  async function recordEvent(eventType: 'viewed' | 'entered' | 'apply_success' | 'apply_failed', metadata: Record<string, unknown> = {}) {
    if (!user) return;
    // Only the server may write these: they are the shop's voucher figures.
    const events = createServiceClient().from('voucher_events');
    // The cart re-checks every candidate voucher whenever its total or
    // selection changes, so a "view" per check inflated vendor analytics.
    // Count one view per customer per voucher per Malaysian calendar day.
    // This read skips the usual repeat; the unique index from migration
    // 20261106010022_voucher_view_once_per_day refuses the rare simultaneous
    // one, and that insert error is deliberately ignored below.
    if (eventType === 'viewed') {
      const MYT_OFFSET_MS = 8 * 60 * 60 * 1000; // Malaysia has no daylight saving.
      const DAY_MS = 24 * 60 * 60 * 1000;
      const since = new Date(Math.floor((Date.now() + MYT_OFFSET_MS) / DAY_MS) * DAY_MS - MYT_OFFSET_MS).toISOString();
      const { data: seen } = await events.select('id')
        .eq('voucher_id', voucher.id).eq('user_id', user.id).eq('event_type', 'viewed').gte('created_at', since).limit(1);
      if (seen?.length) return;
    }
    await events.insert({ voucher_id: voucher.id, user_id: user.id, event_type: eventType, metadata });
  }

  // `reasonCode` lets the cart show the refusal in the customer's language; `reason` stays for logs and older clients.
  async function invalid(reasonCode: string, reason: string, reasonParams: Record<string, string | number> = {}) {
    await recordEvent(intent === 'view' ? 'viewed' : 'apply_failed', { reason, cartSubtotal });
    return apiOk({ valid: false, reason, reasonCode, reasonParams });
  }

  if (intent === 'apply') await recordEvent('entered', { cartSubtotal });

  // Check active
  if (!voucher.is_active) {
    return invalid('inactive', 'This voucher is no longer active');
  }
  if (!['online', 'both'].includes(voucher.redemption_mode)) {
    return invalid('inStoreOnly', 'This voucher is for in-store redemption');
  }

  if (voucher.review_status !== 'approved' || voucher.vendor_review_status !== 'approved') {
    return invalid('notFound', 'This voucher is still awaiting approval');
  }
  if (!hasValidVoucherTerms({
    type: voucher.voucher_type, value: voucher.discount_value, minSpend: voucher.min_spend,
    buyQuantity: voucher.buy_quantity, freeQuantity: voucher.free_quantity,
  })) return invalid('notFound', 'Invalid voucher terms');

  // Check vendor match (if vendorId provided)
  if (vendorId && voucher.vendor_id !== null && voucher.vendor_id !== vendorId) {
    return invalid('otherShop', 'This voucher is not valid for this vendor');
  }

  // Check validity period
  const now = new Date();
  if (voucher.valid_from && new Date(voucher.valid_from) > now) {
    return invalid('notStarted', 'This voucher is not yet valid');
  }
  if (voucher.valid_until && new Date(voucher.valid_until) < now) {
    return invalid('expired', 'This voucher has expired');
  }

  // Check usage limit
  if (voucher.max_uses !== null && voucher.uses_count >= voucher.max_uses) {
    return invalid('usedUp', 'This voucher has reached its usage limit');
  }
  if (voucher.max_uses !== null && Number(voucher.uses_count ?? 0) + Number(voucher.reserved_uses ?? 0) >= voucher.max_uses) {
    return invalid('reserved', 'This voucher is temporarily reserved at capacity');
  }
  const candidateItems = items ?? [];
  if (!candidateItems.length && (voucher.vendor_id || voucher.outlet_id || voucher.product_id)) {
    return invalid('selectItems', 'Select eligible items before applying this voucher');
  }
  const productIds = [...new Set(candidateItems.map((item) => item.productId))];
  const outletIds = [...new Set(candidateItems.map((item) => item.outletId).filter((id): id is string => Boolean(id)))];
  const [{ data: productRows, error: productError }, { data: outletRows, error: outletError }] = await Promise.all([
    productIds.length
      ? supabase.from('products').select('id,vendor_id,outlet_id,outlet_offers(outlet_id,status)').in('id', productIds)
      : Promise.resolve({ data: [], error: null }),
    outletIds.length
      ? supabase.from('outlets').select('id,vendor_id').in('id', outletIds)
      : Promise.resolve({ data: [], error: null }),
  ]);
  if (productError || outletError) return apiFail('DB_ERROR', 'Unable to verify voucher coverage', 503);

  const productsById = new Map((productRows ?? []).map((product: {
    id: string;
    vendor_id: string;
    outlet_id: string | null;
    outlet_offers?: { outlet_id: string; status: string | null }[] | null;
  }) => [product.id, product]));
  const outletsById = new Map((outletRows ?? []).map((outlet: { id: string; vendor_id: string }) => [outlet.id, outlet]));
  const verifiedItems = candidateItems.flatMap((item) => {
    const product = productsById.get(item.productId);
    const outlet = item.outletId ? outletsById.get(item.outletId) : undefined;
    if (!product || !outlet || outlet.vendor_id !== product.vendor_id) return [];
    const soldAtOutlet = product.outlet_id === outlet.id || (product.outlet_offers ?? []).some(
      (offer) => offer.outlet_id === outlet.id && offer.status === 'active',
    );
    if (!soldAtOutlet) return [];
    if (voucher.vendor_id && product.vendor_id !== voucher.vendor_id) return [];
    if (voucher.outlet_id && outlet.id !== voucher.outlet_id) return [];
    if (voucher.product_id && product.id !== voucher.product_id) return [];
    return [{ ...item, productId: product.id, vendorId: product.vendor_id }];
  });
  if (!verifiedItems.length) return invalid('notForItems', 'This voucher is not valid for the selected items');
  const subtotal = verifiedItems.reduce((sum, item) => sum + item.quantity * item.unitPrice, 0);
  if (subtotal > 1_000_000_000 || roundRM(subtotal) > cartSubtotal) {
    return invalid('cartChanged', 'Voucher items exceed the cart subtotal');
  }
  const eligibleSubtotal = roundRM(subtotal);
  if (voucher.per_customer_limit !== null && user) {
    // Only the RPC accounts for held, online and in-store uses together.
    const { data: usedCount, error } = await supabase.rpc('get_customer_voucher_usage_count', { p_voucher_id: voucher.id });
    if (error || typeof usedCount !== 'number' || !Number.isSafeInteger(usedCount) || usedCount < 0) {
      return apiFail('DB_ERROR', 'Unable to confirm voucher usage. Please retry.', 503);
    }
    if (usedCount >= Number(voucher.per_customer_limit)) {
      return invalid('customerLimit', 'You have reached this voucher’s per-customer limit');
    }
  }

  // Check minimum spend
  if (eligibleSubtotal < voucher.min_spend) {
    return invalid('minSpend', `Minimum spend of ${formatMYR(voucher.min_spend)} required (current: ${formatMYR(eligibleSubtotal)})`, { amount: formatMYR(voucher.min_spend), current: formatMYR(eligibleSubtotal) });
  }

  // Calculate discount
  let discountAmount: number;
  if (voucher.voucher_type === 'bogo') {
    const buyQuantity = Number(voucher.buy_quantity ?? 0);
    const freeQuantity = Number(voucher.free_quantity ?? 0);
    if (buyQuantity < 1 || freeQuantity < 1) {
      return invalid('notForItems', 'Add the eligible product to your cart to use this voucher');
    }
    discountAmount = Math.min(eligibleSubtotal, verifiedItems.reduce((sum, eligible) => (
      sum + bogoFreeQuantity(eligible.quantity, buyQuantity, freeQuantity) * eligible.unitPrice
    ), 0));
    if (discountAmount <= 0) return invalid('needMore', `Add at least ${buyQuantity + freeQuantity} of the same item to use this voucher`, { quantity: buyQuantity + freeQuantity });
  } else if (voucher.voucher_type === 'percent') {
    discountAmount = applyPercent(eligibleSubtotal, voucher.discount_value);
  } else {
    // Fixed amount — cannot exceed the voucher-eligible subtotal
    discountAmount = Math.min(voucher.discount_value, eligibleSubtotal);
  }

  discountAmount = roundRM(Math.min(discountAmount, voucher.platform_cap ?? Infinity));
  if (voucher.platform_cap != null && discountAmount >= cartSubtotal) {
    return invalid('positiveBalance', 'Platform vouchers require a positive balance after discount');
  }
  if (discountAmount <= 0) return invalid('noDiscount', 'No eligible discount for the selected items');
  await recordEvent(intent === 'view' ? 'viewed' : 'apply_success', { cartSubtotal, discountAmount });
  return apiOk({
    valid: true,
    voucherId: voucher.id,
    vendorId: voucher.vendor_id,
    outletId: voucher.outlet_id,
    voucherType: voucher.voucher_type,
    discountValue: voucher.discount_value,
    discountAmount,
    code: voucher.code,
    name: voucher.name,
  });
}
