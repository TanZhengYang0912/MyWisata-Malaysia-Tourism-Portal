// P2 — Member 2 owns B1: Admin approve/reject vendor
// The secured database RPC records the state-change audit transactionally.

import { createServiceClient } from '@/lib/supabase/service';
import { sendNotification } from '@/lib/audit';
import { requireStaffPermission } from '@/lib/staff-permissions/server';
import { parseBody, apiOk, apiFail, databaseUuidSchema } from '@/lib/validation/schemas';
import { vendorApproveSchema } from '@/lib/validation/vendor-schemas';
import { emitVendorNotification } from '@/lib/vendor-notifications/emit';
import { formatMalaysiaDate } from '@/lib/vendor-notifications/suspension';
import { revalidatePublicCatalogue } from '@/lib/cache/revalidate-catalogue';

interface Props { params: Promise<{ id: string }> }

export async function POST(request: Request, { params }: Props) {
  const { id: vendorId } = await params;
  const { db: supabase, user, response } = await requireStaffPermission('admin.vendor.manage');
  if (response) return response;
  if (!user) return apiFail('UNAUTHORIZED', 'Sign in required', 401);

  if (!databaseUuidSchema.safeParse(vendorId).success) {
    return apiFail('VALIDATION_FAILED', 'vendorId must be a valid UUID', 400);
  }

  // Parse body
  const parsed = await parseBody(request, vendorApproveSchema);
  if (!parsed.ok) return parsed.response;
  const { action, reason, reasonCategory, overrideMissingDocuments } = parsed.data;

  // Fetch current vendor
  const { data: vendor, error: fetchErr } = await supabase
    .from('vendors')
    .select('id,name,status,owner_id,kind')
    .eq('id', vendorId)
    .single();

  if (fetchErr || !vendor) return apiFail('NOT_FOUND', 'Vendor not found', 404);
  // Documents of an approved shop: staff ask for them, and accept what the shop sent.
  const isDocumentRequest = vendor.status === 'approved' && (action === 'request_information' || action === 'accept_information');
  if (!['pending', 'rejected'].includes(vendor.status) && !isDocumentRequest) {
    return apiFail('INVALID_STATE', `Vendor is already ${vendor.status}`, 400);
  }

  if (action === 'approve' && vendor.kind === 'shop' && !overrideMissingDocuments) {
    const serviceDb = createServiceClient();
    const [documentsResult, claimsResult] = await Promise.all([
      serviceDb
        .from('vendor_documents')
        .select('id', { count: 'exact', head: true })
        .eq('vendor_id', vendorId),
      serviceDb
        .from('vendor_recommendation_claims')
        .select('vendor_id', { count: 'exact', head: true })
        .eq('vendor_id', vendorId),
    ]);
    if (documentsResult.error || claimsResult.error) {
      return apiFail('DB_ERROR', 'Unable to verify supporting vendor documents', 500);
    }
    const hasDocuments = (documentsResult.count ?? 0) > 0;
    const isClaimedRecommendation = (claimsResult.count ?? 0) > 0;
    if (!hasDocuments && !isClaimedRecommendation) {
      return apiFail(
        'BUSINESS_DOCUMENT_REQUIRED',
        'Upload at least one supporting business document before approving this shop vendor.',
        422,
      );
    }
  }

  const { data: reviewData, error: reviewError } = await supabase.rpc('staff_review_vendor', {
    p_vendor_id: vendorId,
    p_action: action,
    p_reason: reason?.trim() || null,
    p_override_missing_documents: Boolean(overrideMissingDocuments),
    p_reason_category: reasonCategory ?? null,
  });
  if (reviewError) {
    const message = reviewError.message ?? '';
    if (message.includes('vendor_permission_required') || message.includes('admin_required')) return apiFail('FORBIDDEN', 'Vendor management permission required', 403);
    if (message.includes('vendor_not_found')) return apiFail('NOT_FOUND', 'Vendor not found', 404);
    if (message.includes('business_document_required')) {
      return apiFail(
        'BUSINESS_DOCUMENT_REQUIRED',
        'Upload at least one supporting business document before approving this shop vendor.',
        422,
      );
    }
    if (message.includes('override_reason_required')) {
      return apiFail(
        'VALIDATION_FAILED',
        'Overriding missing business documents requires a reason of at least 5 characters.',
        422,
      );
    }
    if (message.includes('vendor_information_not_supported')) return apiFail('INFORMATION_NOT_SUPPORTED', 'Event vendors cannot send documents in the portal. Contact them directly.', 422);
    if (message.includes('vendor_not_approvable') || message.includes('vendor_invalid_state')) return apiFail('INVALID_STATE', 'Vendor is not in a valid state for this action', 409);
    if (message.includes('self_dealing')) return apiFail('SELF_DEALING', 'You cannot review a vendor you own, manage or recommended.', 403);
    if (message.includes('recommendation_not_ready_for_conversion') || message.includes('claim_link_not_found')) return apiFail('INVALID_RECOMMENDATION_STATE', 'The claimed recommendation is not ready for conversion', 409);
    if (message.includes('owner_kyc_required')) return apiFail('OWNER_KYC_REQUIRED', 'The owner must pass KYC before an event vendor can be approved', 409);
    if (message.includes('vendor_review_action_invalid')) return apiFail('VALIDATION_FAILED', 'Vendor review action is invalid', 422);
    console.error('[vendor-approval] governed review failed:', reviewError);
    return apiFail('RPC_ERROR', 'Vendor review could not be completed', 500);
  }

  const review = reviewData as {
    vendor_id: string;
    status: string;
    onboarding_status?: string;
    information_due_at?: string | null;
    converted?: boolean;
    recommendation_id?: string | null;
    conversion_id?: string | null;
    approved_outlet_id?: string | null;
    document_exception_recorded?: boolean;
  } | null;
  if (!review) return apiFail('RPC_ERROR', 'Vendor review returned no result', 500);

  const isEventVendor = vendor.kind === 'event';
  const vendorLink = isEventVendor ? '/vendor/events' : '/vendor/dashboard';
  const applicationLink = '/customer/profile/register-vendor';
  // An application can be reviewed again after a resubmission, and each result must reach the owner.
  const reviewKey = `${vendorId}:${Date.now()}`;

  if (action === 'accept_information') return apiOk({ id: vendorId, status: vendor.status, onboardingStatus: 'approved' });

  if (action === 'request_information' && review.information_due_at) {
    const dueDate = formatMalaysiaDate(Date.parse(review.information_due_at));
    try {
      await emitVendorNotification({
        eventKey: `vendor:information-requested:${vendorId}:${Date.parse(review.information_due_at)}`,
        vendorId,
        audience: 'owner',
        category: 'vendor_account',
        type: 'vendor_information_requested',
        title: `More information is needed for "${vendor.name}"`,
        body: `${reason?.trim() ?? ''} Send it by ${dueDate}. Your shop stays open until then.`.trim(),
        link: '/vendor/profile',
        email: true,
        reference: vendorId,
        metadata: { vendorName: vendor.name, status: 'documents_needed' },
        serviceDb: createServiceClient(),
      });
    } catch (notificationError) {
      // The request must not run towards a ban the shop never heard about.
      console.error('[vendor-notifications] document request event failed', notificationError);
      return apiFail('NOTICE_NOT_SENT', 'The request is saved, but the shop could not be told. Send it again.', 503);
    }
    return apiOk({ id: vendorId, status: vendor.status, onboardingStatus: 'needs_information', dueAt: review.information_due_at });
  }

  if (action === 'request_information') {
    if (vendor.owner_id) {
      await sendNotification({
        userId: vendor.owner_id,
        type: 'vendor_information_requested',
        title: `More information is needed for "${vendor.name}"`,
        body: reason ?? 'Please update your vendor application.',
        link: applicationLink,
        metadata: { vendorName: vendor.name },
      });
    }
    void emitVendorNotification({
      eventKey: `vendor:information-requested:${reviewKey}`,
      vendorId,
      audience: 'owner',
      category: 'vendor_account',
      type: 'vendor_information_requested',
      title: `More information is needed for "${vendor.name}"`,
      body: reason ?? 'Please update your vendor application.',
      link: applicationLink,
      email: true,
      reference: vendorId,
      metadata: { vendorName: vendor.name, status: 'needs_information' },
      serviceDb: createServiceClient(),
    }).catch((notificationError) => console.error('[vendor-notifications] information request event failed', notificationError));
    return apiOk({ id: vendorId, status: vendor.status, onboardingStatus: 'needs_information' });
  }

  if (action === 'approve') {
    if (vendor.owner_id) {
      await sendNotification({
        userId: vendor.owner_id,
        type: 'vendor_approved',
        title: `Your vendor "${vendor.name}" has been approved!`,
        body: isEventVendor
          ? 'You can now join events and manage your stall reservations.'
          : 'You can now manage your outlets and products.',
        link: vendorLink,
        metadata: { vendorName: vendor.name },
      });
    }
    void emitVendorNotification({
      eventKey: `vendor:approved:${reviewKey}`,
      vendorId,
      audience: 'owner',
      category: 'vendor_account',
      type: 'vendor_approved',
      title: `Vendor "${vendor.name}" approved`,
      body: isEventVendor
        ? 'Your event vendor account is approved and ready to join events.'
        : 'Your vendor account is approved and ready to manage.',
      link: vendorLink,
      email: true,
      reference: vendorId,
      metadata: { vendorName: vendor.name, status: 'approved' },
      serviceDb: createServiceClient(),
    }).catch((notificationError) => console.error('[vendor-notifications] approval event failed', notificationError));

    revalidatePublicCatalogue({ vendors: true, outlets: true, activities: true });
    return apiOk({
      id: vendorId,
      status: 'approved',
      converted: review.converted ?? false,
      recommendationId: review.recommendation_id ?? null,
      conversionId: review.conversion_id ?? null,
      approvedOutletId: review.approved_outlet_id ?? null,
    });
  }

  if (action === 'reject') {
    if (vendor.owner_id) {
      await sendNotification({
        userId: vendor.owner_id,
        type: 'vendor_rejected',
        title: `Your vendor "${vendor.name}" was rejected`,
        body: reason ?? 'No reason provided.',
        link: applicationLink,
        metadata: { vendorName: vendor.name },
      });
    }
    void emitVendorNotification({
      eventKey: `vendor:rejected:${reviewKey}`,
      vendorId,
      audience: 'owner',
      category: 'vendor_account',
      type: 'vendor_rejected',
      title: `Vendor "${vendor.name}" rejected`,
      body: reason ?? 'Your vendor application was rejected.',
      link: applicationLink,
      email: true,
      reference: vendorId,
      metadata: { vendorName: vendor.name, status: 'rejected' },
      serviceDb: createServiceClient(),
    }).catch((notificationError) => console.error('[vendor-notifications] rejection event failed', notificationError));

    revalidatePublicCatalogue({ vendors: true, outlets: true, activities: true });
    return apiOk({ id: vendorId, status: 'rejected' });
  }

  return apiFail('VALIDATION_FAILED', 'Vendor review action is invalid', 422);
}
