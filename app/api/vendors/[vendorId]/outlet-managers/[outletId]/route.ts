import { apiFail, apiOk, databaseUuidSchema } from '@/lib/validation/schemas';
import { authorizeVendor } from '@/lib/vendor-authorization';
import { emitVendorNotification } from '@/lib/vendor-notifications/emit';

interface Props { params: Promise<{ vendorId: string; outletId: string }> }

export async function DELETE(request: Request, { params }: Props) {
  const { vendorId, outletId } = await params;
  const access = await authorizeVendor(vendorId, ['vendor_owner'], { includeOutlets: false });
  if (!access.ok) return access.response;
  if (!databaseUuidSchema.safeParse(outletId).success) return apiFail('NOT_FOUND', 'Outlet not found', 404);

  const db = access.access.serviceDb;
  const requestedUserId = new URL(request.url).searchParams.get('userId');
  if (requestedUserId !== null && !databaseUuidSchema.safeParse(requestedUserId).success) {
    return apiFail('NOT_FOUND', 'This manager is not assigned to this outlet', 404);
  }

  const { data, error } = await db.rpc('remove_existing_outlet_manager', {
    p_vendor_id: vendorId, p_outlet_id: outletId, p_actor_id: access.access.userId, p_user_id: requestedUserId,
  });
  if (error || !data) return apiFail('DB_ERROR', 'Unable to remove outlet manager', 500);
  if (data.outcome === 'INVALID_OUTLET') return apiFail('NOT_FOUND', 'Outlet not found', 404);
  if (data.outcome === 'MANAGER_REQUIRED') return apiFail('MANAGER_REQUIRED', 'Choose which manager to remove', 409);
  if (data.outcome === 'NOT_FOUND') return apiFail('NOT_FOUND', 'This manager is not assigned to this outlet', 404);
  if (data.outcome !== 'removed' || typeof data.userId !== 'string') {
    return apiFail('DB_ERROR', 'Unable to remove outlet manager', 500);
  }
  const userId = data.userId;
  // Emit only after both mutations succeed. The explicit override preserves
  // the affected manager as a recipient after the assignment row is gone.
  void emitVendorNotification({
    eventKey: `manager:revoke:${vendorId}:${outletId}:${userId}`,
    vendorId,
    outletId,
    audience: 'owner_and_assigned_outlet',
    category: 'vendor_account',
    type: 'vendor_manager_permission_revoked',
    title: 'Outlet Manager access removed',
    body: 'Your Outlet Manager access for this outlet was removed.',
    link: '/vendor/outlets',
    email: true,
    reference: outletId,
    metadata: { action: 'revoke' },
    recipientOverrides: [{ userId: userId, role: 'outlet_manager', outletId }],
    serviceDb: db,
  }).catch((notificationError) => console.error('[vendor-notifications] manager revoke event failed', notificationError));
  return apiOk({ outletId, userId });
}
