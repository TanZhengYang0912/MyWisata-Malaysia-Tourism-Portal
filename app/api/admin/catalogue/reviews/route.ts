import { apiFail, apiOk, parseBody } from '@/lib/validation/schemas';
import { contentReviewSchema } from '@/lib/validation/vendor-schemas';
import { createServiceClient } from '@/lib/supabase/service';
import { notifyOutletManagersOfReview } from '@/lib/vendor-notifications/review-outcome';
import { scheduleEmailDelivery } from '@/lib/email/events';
import { scheduleProductTranslation } from '@/lib/content-translations/worker';
import { requireStaffPermission } from '@/lib/staff-permissions/server';
import { STAY_HORIZON_DAYS } from '@/lib/vendor/stay-nights';
import { revalidateTag } from 'next/cache';
import type { SupabaseClient } from '@supabase/supabase-js';
import { z } from 'zod';

const queueQuerySchema = z.object({
  page: z.coerce.number().int().min(1).max(100000).default(1),
  pageSize: z.coerce.number().int().refine((value) => value === 10 || value === 25 || value === 50).default(10),
  entityType: z.enum(['outlet', 'product', 'product_version', 'voucher', 'hotel_profile']).optional(),
  voucherCode: z.string().trim().min(3).max(50).toUpperCase().optional(),
});

async function requireCatalogueReview(): Promise<{ error: Response } | { db: SupabaseClient; serviceDb: ReturnType<typeof createServiceClient> }> {
  const auth = await requireStaffPermission("admin.catalogue.review");
  if (auth.response) return { error: auth.response };
  if (!auth.user) return { error: apiFail('UNAUTHORIZED', 'Sign in required', 401) };
  return { db: auth.db, serviceDb: createServiceClient() };
}

export async function GET(request: Request) {
  const auth = await requireCatalogueReview();
  if ('error' in auth) return auth.error;
  const { serviceDb: db } = auth;
  const parsed = queueQuerySchema.safeParse(Object.fromEntries(new URL(request.url).searchParams));
  if (!parsed.success) return apiFail('VALIDATION_FAILED', 'Invalid catalogue queue filters', 422, parsed.error.flatten());
  const { page, pageSize, entityType, voucherCode } = parsed.data;
  if (voucherCode) {
    const { data: voucher, error: voucherError } = await db.from('vouchers')
      .select('id,code,name,vendor_id,created_at,updated_at')
      .eq('code', voucherCode)
      .not('vendor_id', 'is', null)
      .eq('review_status', 'approved')
      .maybeSingle();
    if (voucherError) return apiFail('DB_ERROR', 'Unable to look up the voucher', 500);
    if (!voucher) return apiFail('NOT_FOUND', 'Approved voucher not found', 404);
    return apiOk(voucher);
  }
  const { data, error } = await db.rpc('list_catalogue_review_queue', {
    p_page: page,
    p_page_size: pageSize,
    p_entity_type: entityType ?? null,
  });
  if (error) return apiFail('DB_ERROR', 'Unable to load the catalogue review queue', 500);
  return apiOk(data);
}

export async function POST(request: Request) {
  const auth = await requireCatalogueReview();
  if ('error' in auth) return auth.error;
  const { db } = auth;
  const parsed = await parseBody(request, contentReviewSchema);
  if (!parsed.ok) return parsed.response;
  const { entityType, entityId, action, note, reasonCategory, expectedVersion } = parsed.data;

  const { data, error } = await db.rpc('review_catalogue_item', {
    p_entity_type: entityType,
    p_entity_id: entityId,
    p_expected_updated_at: expectedVersion,
    p_action: action,
    p_note: note ?? null,
    p_reason_category: reasonCategory ?? null,
  });
  if (error) {
    const message = error.message ?? '';
    if (message.includes('catalogue_item_not_found')) return apiFail('NOT_FOUND', 'Review item not found', 404);
    if (message.includes('self_dealing')) return apiFail('SELF_DEALING', 'You cannot review or change items from a vendor you own or manage.', 403);
    if (message.includes('permission_required')) return apiFail('FORBIDDEN', 'Catalogue review permission required', 403);
    if (message.includes('catalogue_item_changed') || message.includes('catalogue_item_not_pending') || message.includes('voucher_vendor_owner_approval_required')) {
      return apiFail('REVIEW_CONFLICT', 'Another reviewer or the vendor changed this item. Reload it and review the current version.', 409);
    }
    if (message.includes('proposed_category_missing')) return apiFail('CATEGORY_MISSING', 'The proposed category no longer exists. Request changes instead.', 422);
    if (message.includes('expected_version_required')) return apiFail('VERSION_REQUIRED', 'Reload the review queue before deciding on this item', 422);
    console.error('[catalogue-review] transaction failed', { entityType, entityId, error: message });
    return apiFail('DB_ERROR', 'Unable to complete the review. No review decision was committed.', 500);
  }

  const receipt = data as { reviewId: string; entityId: string; entityType: string; status: string; reviewedBy: string; reviewedAt: string; vendorId: string | null; productId?: string };
  if (!receipt?.reviewId) return apiFail('DB_ERROR', 'Review transaction returned no receipt', 500);
  if (['hotel_profile', 'product', 'product_version', 'outlet'].includes(entityType)) {
    try {
      revalidateTag('activities', { expire: 0 });
      // The public event list shows product names and images.
      if (entityType === 'product_version') revalidateTag('promotions', { expire: 0 });
    }
    catch { console.warn('[catalogue-review] committed decision requires cache refresh'); }
  }
  if (entityType === 'outlet' || entityType === 'hotel_profile') {
    try { revalidateTag('outlets', { expire: 0 }); revalidateTag('vendors', { expire: 0 }); }
    catch { console.warn('[catalogue-review] committed decision requires outlet cache refresh'); }
  }
  // The review transaction already persisted the owner notification and email.
  if (receipt.vendorId) {
    try { await notifyOutletManagersOfReview(auth.serviceDb, receipt); }
    catch (notificationError) { console.error('[catalogue-review] outlet manager notification failed', { reviewId: receipt.reviewId, notificationError }); }
    scheduleEmailDelivery();
  }
  const approvedProductId = receipt.status !== 'approved' ? null : entityType === 'product' ? entityId : receipt.productId;
  if (approvedProductId) {
    scheduleProductTranslation(approvedProductId);
    // A room can only be booked on nights that exist. Without this a newly approved room waits for the nightly job.
    const { error: nightsError } = await auth.serviceDb.rpc('ensure_stay_nights', { p_days: STAY_HORIZON_DAYS });
    if (nightsError) console.error('[catalogue-review] room nights not opened yet; the nightly job retries', { entityId, error: nightsError.message });
  }

  return apiOk({ ...receipt, id: entityId, review_status: receipt.status });
}
