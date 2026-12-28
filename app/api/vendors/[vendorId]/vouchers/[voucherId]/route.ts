// P2 — Member 2: Single voucher PATCH (B3)

import { parseBody, apiOk, apiFail } from '@/lib/validation/schemas';
import { voucherCreateSchema, voucherUpdateSchema } from '@/lib/validation/vendor-schemas';
import { authorizeVendor } from '@/lib/vendor-authorization';
import { resolveVoucherModerationState } from '@/lib/vendor/moderation-policy';
import { isProductEligibleForVoucherOutlet, isUnassignedVoucherOutletError } from '@/lib/vendor/voucher-scope';
import { revalidatePublicCatalogue } from '@/lib/cache/revalidate-catalogue';
import { notifyOwnerOfPendingVouchers } from '@/lib/vendor-notifications/voucher-review';

interface Props { params: Promise<{ vendorId: string; voucherId: string }> }

export async function PATCH(request: Request, { params }: Props) {
  const { vendorId, voucherId } = await params;
  const access = await authorizeVendor(vendorId, undefined, { requireApproved: true });
  if (!access.ok) return access.response;
  const supabase = access.access.serviceDb;

  const parsed = await parseBody(request, voucherUpdateSchema);
  if (!parsed.ok) return parsed.response;
  const body = parsed.data;

  const { data: existing, error: existingError } = await supabase
    .from('vouchers')
    .select('*')
    .eq('id', voucherId)
    .eq('vendor_id', vendorId)
    .maybeSingle();
  if (existingError) return apiFail('DB_ERROR', 'Failed to load voucher', 500);
  if (!existing) return apiFail('NOT_FOUND', 'Voucher not found', 404);
  if (access.access.isOutletManager && (!existing.outlet_id || !access.access.outletIds.includes(existing.outlet_id))) {
    return apiFail('FORBIDDEN', 'This voucher is outside your assigned outlet scope', 403);
  }
  if (access.access.isOutletManager && body.isActive !== undefined) {
    return apiFail('FORBIDDEN', 'Voucher activation is available after HQ approval', 403);
  }
  if (body.submitForReview) {
    if (!access.access.isOutletManager) return apiFail('FORBIDDEN', 'Only an outlet manager sends vouchers to the owner', 403);
    if (existing.vendor_review_status !== 'draft' && existing.vendor_review_status !== 'pending') return apiFail('INVALID_STATE', 'Only a draft can be sent to the owner', 409);
  }
  if (body.maxUses != null && body.maxUses < Number(existing.uses_count ?? 0) + Number(existing.reserved_uses ?? 0)) {
    return apiFail('INVALID_STATE', 'Usage limit cannot be below used and reserved vouchers', 409);
  }
  const updateData: Record<string, unknown> = {};
  if (body.name !== undefined) updateData.name = body.name;
  if (body.discountValue !== undefined) updateData.discount_value = body.discountValue;
  if (body.minSpend !== undefined) updateData.min_spend = body.minSpend;
  if (body.maxUses !== undefined) updateData.max_uses = body.maxUses;
  if (body.perCustomerLimit !== undefined) updateData.per_customer_limit = body.perCustomerLimit;
  if (body.validFrom !== undefined) updateData.valid_from = body.validFrom;
  if (body.validUntil !== undefined) updateData.valid_until = body.validUntil;
  if (body.redemptionMode !== undefined) updateData.redemption_mode = body.redemptionMode;
  if (body.isClaimable !== undefined) updateData.is_claimable = body.isClaimable;
  if (body.outletId !== undefined) updateData.outlet_id = body.outletId;
  if (body.voucherType !== undefined) updateData.voucher_type = body.voucherType;
  if (body.productId !== undefined) updateData.product_id = body.productId;
  if (body.buyQuantity !== undefined) updateData.buy_quantity = body.buyQuantity;
  if (body.freeQuantity !== undefined) updateData.free_quantity = body.freeQuantity;
  if (body.isActive !== undefined) updateData.is_active = body.isActive;

  for (const [key, value] of Object.entries(updateData)) {
    const previous = existing[key];
    const unchanged = (key === 'valid_from' || key === 'valid_until') && typeof value === 'string' && typeof previous === 'string'
      ? Date.parse(value) === Date.parse(previous)
      : Object.is(value, previous);
    if (unchanged) delete updateData[key];
  }
  const isResubmission = body.submitForReview === true && existing.vendor_review_status === 'draft';
  if (!Object.keys(updateData).length && !isResubmission) return apiOk(existing);

  const contentChanged = isResubmission || Object.keys(updateData).some((key) => key !== 'is_active');
  if (!contentChanged && body.isActive === true && (existing.review_status !== 'approved' || existing.vendor_review_status !== 'approved')) {
    return apiFail('INVALID_STATE', 'Voucher must be approved before activation', 400);
  }

  if (contentChanged) {
    const targetOutletId = body.outletId !== undefined ? body.outletId : existing.outlet_id;
    if (access.access.isOutletManager && (!targetOutletId || !access.access.outletIds.includes(targetOutletId))) {
      return apiFail('FORBIDDEN', 'Outlet managers can only edit vouchers for their assigned outlet', 403);
    }
    const targetProductId = body.productId !== undefined ? body.productId : existing.product_id;
    if (targetOutletId) {
      const { data: outlet } = await supabase.from('outlets').select('id').eq('id', targetOutletId).eq('vendor_id', vendorId).maybeSingle();
      if (!outlet) return apiFail('INVALID_OUTLET', 'Outlet not found or not owned by this vendor', 400);
    }
    if (targetProductId) {
      const { data: product } = await supabase.from('products').select('id,outlet_id,outlet_offers(outlet_id,status)').eq('id', targetProductId).eq('vendor_id', vendorId).maybeSingle();
      if (!product) return apiFail('INVALID_PRODUCT', 'Product not found or not owned by this vendor', 400);
      if (targetOutletId && !isProductEligibleForVoucherOutlet({
        productOutletId: product.outlet_id,
        offers: (product.outlet_offers ?? []).map((offer: { outlet_id: string; status: string | null }) => ({ outletId: offer.outlet_id, status: offer.status })),
        selectedOutletId: targetOutletId,
      })) return apiFail('INVALID_PRODUCT_SCOPE', 'Product is not sold at the selected outlet', 400);
    }

    const effective = { ...existing, ...updateData };
    const validated = voucherCreateSchema.safeParse({
      code: effective.code,
      name: effective.name,
      voucherType: effective.voucher_type,
      discountValue: effective.voucher_type === 'bogo' ? undefined : Number(effective.discount_value),
      minSpend: Number(effective.min_spend),
      maxUses: effective.max_uses ?? undefined,
      perCustomerLimit: effective.per_customer_limit,
      validFrom: effective.valid_from ? new Date(effective.valid_from).toISOString() : undefined,
      validUntil: effective.valid_until ? new Date(effective.valid_until).toISOString() : undefined,
      redemptionMode: effective.redemption_mode,
      isClaimable: effective.is_claimable,
      outletId: targetOutletId ?? undefined,
      productId: targetProductId ?? undefined,
      buyQuantity: effective.buy_quantity ?? undefined,
      freeQuantity: effective.free_quantity ?? undefined,
    });
    if (!validated.success) return apiFail('VALIDATION_FAILED', 'Invalid voucher terms', 422, validated.error.flatten());
    const sendsDraft = access.access.isOutletManager && existing.vendor_review_status === 'draft';
    if (sendsDraft && effective.valid_until && Date.parse(effective.valid_until) <= Date.now()) {
      return apiFail('VOUCHER_ENDED', 'This voucher has already ended', 409);
    }

    Object.assign(updateData, resolveVoucherModerationState({
      isOutletManager: access.access.isOutletManager,
      requestedIsActive: body.isActive ?? (existing.review_status === 'approved' && existing.vendor_review_status === 'approved' ? existing.is_active : undefined),
      currentReviewStatus: existing.review_status,
      hasPriorAdminDecision: Boolean(existing.reviewed_by),
    }), {
      vendor_review_note: null,
      vendor_reviewed_by: null,
      vendor_reviewed_at: null,
      // The database checks this manager's assignment again and sets the time itself.
      ...(access.access.isOutletManager && { vendor_submitted_by: access.access.userId, vendor_submitted_at: new Date().toISOString() }),
    });
  }

  const { data, error } = await supabase
    .from('vouchers')
    .update(updateData)
    .eq('id', voucherId)
    .eq('vendor_id', vendorId)
    .eq('updated_at', existing.updated_at)
    .select()
    .maybeSingle();

  if (isUnassignedVoucherOutletError(error)) return apiFail('FORBIDDEN', 'Outlet managers can only edit vouchers for their assigned outlet', 403);
  if (error) return apiFail('DB_ERROR', 'Failed to update voucher', 500);
  if (!data) return apiFail('INVALID_STATE', 'Voucher changed. Refresh and try again.', 409);
  revalidatePublicCatalogue({ promotions: true });
  if (data.vendor_review_status === 'pending' && existing.vendor_review_status !== 'pending') {
    await notifyOwnerOfPendingVouchers(supabase, vendorId, data.outlet_id, [data])
      .catch((noticeError) => console.error('[vouchers] owner notice failed', noticeError));
  }
  return apiOk(data);
}
