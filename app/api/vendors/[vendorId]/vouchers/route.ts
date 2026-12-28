import { resolveVoucherModerationState } from '@/lib/vendor/moderation-policy';
// P2 — Member 2: Voucher CRUD (B3)

import { parseBody, apiOk, apiFail } from '@/lib/validation/schemas';
import { voucherCreateSchema } from '@/lib/validation/vendor-schemas';
import { outletShortName } from '@/lib/outlet-display';
import { authorizeVendor } from '@/lib/vendor-authorization';
import { isProductEligibleForVoucherOutlet, isUnassignedVoucherOutletError, managerVoucherOutlet } from '@/lib/vendor/voucher-scope';
import { postgrestSearchTerm } from '@/lib/validation/postgrest-filter';
import { revalidatePublicCatalogue } from '@/lib/cache/revalidate-catalogue';
import { notifyOwnerOfPendingVouchers } from '@/lib/vendor-notifications/voucher-review';

interface Props { params: Promise<{ vendorId: string }> }

export async function GET(request: Request, { params }: Props) {
  const { vendorId } = await params;
  const access = await authorizeVendor(vendorId, undefined, { allowSuspended: true });
  if (!access.ok) return access.response;
  const supabase = access.access.serviceDb;
  const url = new URL(request.url);
  const page = Math.max(1, Number.parseInt(url.searchParams.get('page') || '1', 10) || 1);
  const pageSize = Math.min(50, Math.max(1, Number.parseInt(url.searchParams.get('pageSize') || '10', 10) || 10));
  const q = postgrestSearchTerm(url.searchParams.get('q'));
  const statusFilter = url.searchParams.get('status') || 'all';

  if (!Number.isSafeInteger(page) || page > 2_147_483_647) return apiFail('INVALID_PAGE', 'Invalid page', 422);
  const { data, error } = await supabase.rpc('vendor_voucher_page', {
    p_vendor: vendorId, p_outlets: access.access.isOutletManager ? access.access.outletIds : null,
    p_query: q, p_status: statusFilter, p_page: page, p_size: pageSize,
  });
  if (error || !Array.isArray(data?.items) || !Number.isSafeInteger(data.total)) {
    return apiFail('DB_ERROR', 'Failed to load vouchers', 500);
  }
  const items = data.items.map((voucher: { outlets: { name: string } | null }) => ({
    ...voucher,
    outlets: voucher.outlets ? {
      ...voucher.outlets, full_name: voucher.outlets.name, name: outletShortName(voucher.outlets.name),
    } : null,
  }));
  return apiOk({
    items, stats: data.stats,
    pagination: { page, pageSize, total: data.total, totalPages: Math.max(1, Math.ceil(data.total / pageSize)) },
  });
}

export async function POST(request: Request, { params }: Props) {
  const { vendorId } = await params;
  const access = await authorizeVendor(vendorId);
  if (!access.ok) return access.response;
  const supabase = access.access.serviceDb;

  const { data: vendor } = await supabase
    .from('vendors')
    .select('owner_id, status')
    .eq('id', vendorId)
    .single();
  if (!vendor) return apiFail('FORBIDDEN', 'Not your vendor', 403);
  if (vendor.status !== 'approved') return apiFail('INVALID_STATE', 'Vendor not approved', 400);

  const parsed = await parseBody(request, voucherCreateSchema);
  if (!parsed.ok) return parsed.response;
  const body = parsed.data;

  let targetOutletId = body.outletId ?? null;
  if (access.access.isOutletManager) {
    const choice = managerVoucherOutlet(access.access.outletIds, body.outletId);
    if ('error' in choice) {
      return choice.error === 'missing'
        ? apiFail('OUTLET_REQUIRED', 'Choose one of your outlets.', 422, { fieldErrors: { outletId: ['Choose one of your outlets.'] } })
        : apiFail('FORBIDDEN', 'Outlet managers can only create vouchers for their assigned outlets.', 403);
    }
    targetOutletId = choice.outletId;
  }

  // If outlet specified, verify it belongs to vendor
  if (targetOutletId) {
    const { data: outlet } = await supabase
      .from('outlets')
      .select('id')
      .eq('id', targetOutletId)
      .eq('vendor_id', vendorId)
      .single();
    if (!outlet) return apiFail('INVALID_OUTLET', 'Outlet not found or not owned by this vendor', 400);
  }

  if (body.productId) {
    const { data: product } = await supabase.from('products').select('id,outlet_id,outlet_offers(outlet_id,status)').eq('id', body.productId).eq('vendor_id', vendorId).maybeSingle();
    if (!product) return apiFail('INVALID_PRODUCT', 'Product not found or not owned by this vendor', 400);
     if (targetOutletId && !isProductEligibleForVoucherOutlet({
       productOutletId: product.outlet_id,
       offers: (product.outlet_offers ?? []).map((offer: { outlet_id: string; status: string | null }) => ({ outletId: offer.outlet_id, status: offer.status })),
       selectedOutletId: targetOutletId,
     })) return apiFail('INVALID_PRODUCT_SCOPE', 'Product is not sold at the selected outlet', 400);
  }

  const { data, error } = await supabase.from('vouchers').insert({
    vendor_id: vendorId,
    created_by: access.access.userId,
    outlet_id: targetOutletId,
    code: body.code,
    name: body.name,
    voucher_type: body.voucherType,
    discount_value: body.discountValue ?? 0,
    min_spend: body.minSpend,
    max_uses: body.maxUses ?? null,
    per_customer_limit: body.perCustomerLimit ?? null,
    valid_from: body.validFrom ?? null,
    valid_until: body.validUntil ?? null,
    redemption_mode: body.redemptionMode,
    is_claimable: body.isClaimable,
    product_id: body.productId ?? null,
    buy_quantity: body.buyQuantity ?? null,
    free_quantity: body.freeQuantity ?? null,
    ...resolveVoucherModerationState({ isOutletManager: access.access.isOutletManager, requestedIsActive: body.isActive }),
  }).select().single();

  if (error) {
    if (isUnassignedVoucherOutletError(error)) return apiFail('FORBIDDEN', 'Outlet managers can only create vouchers for their assigned outlets.', 403);
    if (error.message.includes('unique') || error.message.includes('duplicate')) {
      return apiFail('CODE_TAKEN', `Voucher code "${body.code}" is already in use`, 409);
    }
    return apiFail('DB_ERROR', 'Failed to create voucher', 400);
  }
  revalidatePublicCatalogue({ promotions: true });
  if (data.vendor_review_status === 'pending') {
    // The voucher is saved; a missed notice must not make the manager create it again.
    await notifyOwnerOfPendingVouchers(supabase, vendorId, data.outlet_id, [data])
      .catch((noticeError) => console.error('[vouchers] owner notice failed', noticeError));
  }
  return apiOk(data, { status: 201 });
}
