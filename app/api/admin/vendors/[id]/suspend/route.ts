// P2 — Member 2 owns B1: Admin suspend/unsuspend vendor

import { parseBody, apiOk, apiFail, databaseUuidSchema } from '@/lib/validation/schemas';
import { vendorSuspendSchema } from '@/lib/validation/vendor-schemas';
import { createServiceClient } from '@/lib/supabase/service';
import { requireStaffPermission } from '@/lib/staff-permissions/server';
import { emitVendorNotification } from '@/lib/vendor-notifications/emit';
import { notifyVendorSuspended } from '@/lib/vendor-notifications/suspension';
import { processQueuedEventRefunds } from '@/lib/refunds/process-queued-event-refunds';
import { revalidatePublicCatalogue } from '@/lib/cache/revalidate-catalogue';

interface Props { params: Promise<{ id: string }> }

export async function POST(request: Request, { params }: Props) {
  const { id: vendorId } = await params;
  const { db: supabase, user, response } = await requireStaffPermission('admin.vendor.manage');
  if (response) return response;
  if (!user) return apiFail('UNAUTHORIZED', 'Sign in required', 401);
  if (!databaseUuidSchema.safeParse(vendorId).success) {
    return apiFail('INVALID_ID', 'Vendor id is invalid', 422);
  }

  const parsed = await parseBody(request, vendorSuspendSchema);
  if (!parsed.ok) return parsed.response;
  const { action, reason } = parsed.data;

  const { data: vendor } = await supabase
    .from('vendors')
    .select('id,name,status,owner_id')
    .eq('id', vendorId)
    .single();

  if (!vendor) return apiFail('NOT_FOUND', 'Vendor not found', 404);

  if (action === 'suspend' && vendor.status !== 'approved') {
    return apiFail('INVALID_STATE', 'Only approved vendors can be suspended', 400);
  }
  if (action === 'unsuspend' && vendor.status !== 'suspended') {
    return apiFail('INVALID_STATE', 'Only suspended vendors can be unsuspended', 400);
  }

  const newStatus = action === 'suspend' ? 'suspended' : 'approved';

  const { data: statusData, error } = await supabase.rpc('staff_set_vendor_suspension', {
    p_vendor_id: vendorId,
    p_action: action,
    p_reason: reason ?? null,
  });

  if (error) {
    const message = error.message ?? '';
    if (message.includes('vendor_permission_required')) return apiFail('FORBIDDEN', 'Vendor management permission required', 403);
    if (message.includes('self_dealing')) return apiFail('SELF_DEALING', 'You cannot change a vendor you own or manage.', 403);
    if (message.includes('vendor_not_found')) return apiFail('NOT_FOUND', 'Vendor not found', 404);
    if (message.includes('vendor_invalid_state')) return apiFail('INVALID_STATE', 'Vendor is not in a valid state for this action', 409);
    if (message.includes('vendor_suspension_reason_required')) return apiFail('VALIDATION_FAILED', 'Write a reason of at least 5 characters', 422);
    if (message.includes('vendor_suspension_action_invalid')) return apiFail('VALIDATION_FAILED', 'Vendor suspension action is invalid', 422);
    return apiFail('DB_ERROR', 'Vendor status could not be changed', 500);
  }
  if (!statusData) return apiFail('DB_ERROR', 'Vendor status change returned no result', 500);

  const result = statusData as { suspended_at_ms?: number | null; released_stalls?: number };
  const serviceDb = createServiceClient();
  try {
    if (action === 'suspend') {
      await notifyVendorSuspended({ vendorId, vendorName: vendor.name, suspendedAtMs: result.suspended_at_ms ?? Date.now(), reason: reason ?? '', serviceDb });
    } else {
      await emitVendorNotification({
        // A vendor can be reactivated more than once, so every change needs its own key.
        eventKey: `vendor:${action}:${vendorId}:${Date.now()}`,
        vendorId,
        audience: 'owner',
        category: 'vendor_account',
        type: 'vendor_unsuspended',
        title: `Vendor "${vendor.name}" reactivated`,
        body: reason ?? 'Your vendor account is active again.',
        link: '/vendor/dashboard',
        email: true,
        reference: vendorId,
        metadata: { vendorName: vendor.name, status: newStatus },
        serviceDb,
      });
    }
  } catch (notificationError) {
    // The five-minute job sends a suspension notice that is missing.
    console.error('[vendor-notifications] vendor status event failed', notificationError);
  }
  // An event less than a day away: its stalls went at once, so its customers are refunded at once.
  if (result.released_stalls) {
    await processQueuedEventRefunds(serviceDb).catch((refundError) => console.error('[vendor-suspension] refunds left for the refund job', refundError));
  }

  revalidatePublicCatalogue({ vendors: true, outlets: true, activities: true, promotions: true });
  return apiOk({ id: vendorId, status: newStatus, releasedStalls: result.released_stalls ?? 0 });
}
