import { requireStaffPermission } from '@/lib/staff-permissions/server';
import { apiFail, apiOk, databaseUuidSchema } from '@/lib/validation/schemas';
import { notifyUserPayoutSetup } from '@/lib/wallet/notify-payout-setup';

export const dynamic = 'force-dynamic';

const idSchema = databaseUuidSchema;

export async function POST(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { user, response } = await requireStaffPermission('admin.withdrawal.approve');
  if (response || !user) return response ?? apiFail('UNAUTHORIZED', 'Sign in required', 401);

  const { id } = await params;
  if (!idSchema.safeParse(id).success) {
    return apiFail('VALIDATION_FAILED', 'Invalid withdrawal ID', 422);
  }

  try {
    const result = await notifyUserPayoutSetup({
      withdrawalId: id,
      actorId: user.id,
    });
    if (!result.ok) {
      return apiFail(
        result.code,
        result.message,
        result.status,
        result.retryAfterAt ? { retryAfterAt: result.retryAfterAt } : undefined,
      );
    }
    return apiOk(result.data);
  } catch (error) {
    console.error('[admin-notify-payout-setup] Unexpected error:', error);
    return apiFail('NOTIFICATION_FAILED', 'Unable to deliver payout setup alert right now', 503);
  }
}
