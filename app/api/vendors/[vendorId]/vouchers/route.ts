import { resolveVoucherModerationState } from '@/lib/vendor/moderation-policy';
// P2 — Member 2: Voucher CRUD (B3)

import { parseBody, apiOk, apiFail } from '@/lib/validation/schemas';
import { voucherCreateSchema } from '@/lib/validation/vendor-schemas';
import { outletShortName } from '@/lib/outlet-display';
import { authorizeVendor } from '@/lib/vendor-authorization';
import { isProductEligibleForVoucherOutlet } from '@/lib/vendor/voucher-scope';
import { postgrestSearchTerm } from '@/lib/validation/postgrest-filter';
import { revalidatePublicCatalogue } from '@/lib/cache/revalidate-catalogue';

interface Props { params: Promise<{ vendorId: string }> }

export async function GET(request: Request, { params }: Props) {
  const { vendorId } = await params;
  const access = await authorizeVendor(vendorId);
  if (!access.ok) return access.response;
  const supabase = access.access.serviceDb;
  const url = new URL(request.url);
  const page = Math.max(1, Number.parseInt(url.searchParams.get('page') || '1', 10) || 1);
  const pageSize = Math.min(50, Math.max(1, Number.parseInt(url.searchParams.get('pageSize') || '10', 10) || 10));
  const q = postgrestSearchTerm(url.searchParams.get('q'));
  const statusFilter = url.searchParams.get('status') || 'all';

  let query = supabase.from('vouchers').select('*, outlets(id,name,city,state)', { count: 'exact' }).eq('vendor_id', vendorId).order('created_at', { ascending: false });
  if (access.access.isOutletManager) query = query.in('outlet_id', access.access.outletIds);
  if (q) query = query.or(`code.ilike.%${q}%,name.ilike.%${q}%`);
  const { data, error } = await query;

  if (error) return apiFail('DB_ERROR', 'Failed to load vouchers', 500);
  const now = Date.now();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const allWithStatus = (data ?? []).map((voucher: any) => {
    if (voucher.vendor_review_status === 'pending' || voucher.vendor_review_status === 'rejected' || (voucher.review_status && voucher.review_status !== 'approved')) {
      const status = voucher.vendor_review_status === 'rejected' ? 'rejected'
        : voucher.vendor_review_status === 'pending' && voucher.review_status === 'approved' ? 'pending_review'
        : voucher.review_status;
      return { ...voucher, outlets: voucher.outlets ? { ...voucher.outlets, full_name: voucher.outlets.name, name: outletShortName(voucher.outlets.name) } : voucher.outlets, status };
    }
    const validFrom = voucher.valid_from ? new Date(voucher.valid_from).getTime() : null;
    const validUntil = voucher.valid_until ? new Date(voucher.valid_until).getTime() : null;
    const status = !voucher.is_active ? 'inactive' : validFrom && validFrom > now ? 'scheduled' : validUntil && validUntil < now ? 'expired' : voucher.max_uses && voucher.uses_count >= voucher.max_uses ? 'expired' : 'active';
    return { ...voucher, outlets: voucher.outlets ? { ...voucher.outlets, full_name: voucher.outlets.name, name: outletShortName(voucher.outlets.name) } : voucher.outlets, status };
  });
  // Compute status counts before filtering by the active tab so every status
  // tab badge keeps its true count instead of collapsing to zero.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const stats = allWithStatus.reduce((result: Record<string, number>, voucher: any) => {
    result[voucher.status] = (result[voucher.status] || 0) + 1;
    return result;
  }, {});
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const filtered = allWithStatus.filter((voucher: any) => statusFilter === 'all' || voucher.status === statusFilter);
  const start = (page - 1) * pageSize;
  const items = filtered.slice(start, start + pageSize);
  return apiOk({ items, stats, pagination: { page, pageSize, total: filtered.length, totalPages: Math.max(1, Math.ceil(filtered.length / pageSize)) } });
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

  const managerOutletId = access.access.isOutletManager && access.access.outletIds.length === 1 ? access.access.outletIds[0] : null;
  if (access.access.isOutletManager && !managerOutletId) {
    return apiFail('FORBIDDEN', 'Outlet managers must have exactly one assigned outlet to create vouchers.', 403);
  }
  if (access.access.isOutletManager && body.outletId && body.outletId !== managerOutletId) {
    return apiFail('FORBIDDEN', 'Outlet managers can only create vouchers for their assigned outlet.', 403);
  }
  const targetOutletId = managerOutletId ?? body.outletId ?? null;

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
    if (error.message.includes('unique') || error.message.includes('duplicate')) {
      return apiFail('CODE_TAKEN', `Voucher code "${body.code}" is already in use`, 409);
    }
    return apiFail('DB_ERROR', 'Failed to create voucher', 400);
  }
  revalidatePublicCatalogue({ promotions: true });
  return apiOk(data, { status: 201 });
}
