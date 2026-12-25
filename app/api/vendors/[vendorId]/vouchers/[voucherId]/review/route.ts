import { z } from 'zod';
import { apiFail, apiOk, parseBody } from '@/lib/validation/schemas';
import { authorizeVendor } from '@/lib/vendor-authorization';
import { canVendorOwnerReviewVoucher, getVendorReviewUpdate } from '@/lib/vendor/voucher-review';
import { revalidatePublicCatalogue } from '@/lib/cache/revalidate-catalogue';
import { notifyManagerOfVoucherDecision } from '@/lib/vendor-notifications/voucher-review';

interface Props { params: Promise<{ vendorId: string; voucherId: string }> }

const reviewSchema = z.object({
  version: z.string().datetime({ offset: true }),
  action: z.enum(['approve', 'reject']),
  note: z.string().trim().max(500).optional(),
}).strict().refine((data) => data.action !== 'reject' || Boolean(data.note), { message: 'Give the outlet manager a reason for the rejection.', path: ['note'] });

export async function PATCH(request: Request, { params }: Props) {
  const { vendorId, voucherId } = await params;
  const access = await authorizeVendor(vendorId, ['vendor_owner'], { requireApproved: true });
  if (!access.ok) return access.response;

  const parsed = await parseBody(request, reviewSchema);
  if (!parsed.ok) return parsed.response;
  const db = access.access.serviceDb;
  const [{ data: vendor, error: vendorError }, { data: voucher, error: voucherError }] = await Promise.all([
    db.from('vendors').select('owner_id').eq('id', vendorId).maybeSingle(),
    db.from('vouchers').select('id,review_status,vendor_review_status').eq('id', voucherId).eq('vendor_id', vendorId).maybeSingle(),
  ]);
  if (vendorError || voucherError) {
    console.error('[vouchers/review] lookup failed:', (vendorError ?? voucherError)?.message);
    return apiFail('DB_ERROR', 'Could not load voucher review.', 500);
  }
  if (!vendor || !voucher) return apiFail('NOT_FOUND', 'Voucher not found.', 404);
  if (!canVendorOwnerReviewVoucher({ actorId: access.access.userId, vendorOwnerId: vendor.owner_id, reviewStatus: voucher.review_status, vendorReviewStatus: voucher.vendor_review_status })) {
    return apiFail('FORBIDDEN', 'Only the HQ owner can review a pending outlet voucher.', 403);
  }

  const decision = getVendorReviewUpdate({
    action: parsed.data.action, reviewStatus: voucher.review_status,
    reviewerId: access.access.userId, note: parsed.data.note,
  });
  const { data, error } = await db.rpc('review_vendor_voucher_atomic', {
    p_vendor: vendorId, p_actor: access.access.userId, p_voucher: voucherId,
    p_version: parsed.data.version, p_action: parsed.data.action, p_note: decision.vendor_review_note,
  });
  if (error?.message === 'vendor_scope_changed') return apiFail('FORBIDDEN', 'Vendor permission changed', 403);
  if (error?.message === 'voucher_review_conflict') return apiFail('INVALID_STATE', 'Voucher changed. Refresh and try again.', 409);
  if (error || !data) {
    console.error('[vouchers/review] transaction failed', error?.code);
    return apiFail('AUDIT_UNAVAILABLE', 'Could not confirm the review. Refresh before retrying.', 503);
  }
  revalidatePublicCatalogue({ promotions: true });
  await notifyManagerOfVoucherDecision(db, vendorId, data)
    .catch((noticeError) => console.error('[vouchers/review] manager notice failed', noticeError));
  return apiOk(data);
}
