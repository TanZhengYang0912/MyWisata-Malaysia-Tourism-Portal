import { z } from 'zod';
import { requireStaffPermission } from '@/lib/staff-permissions/server';
import { createServiceClient } from '@/lib/supabase/service';
import { apiFail, apiOk, databaseUuidSchema, parseBody } from '@/lib/validation/schemas';

export const dynamic = 'force-dynamic';

const resolveSchema = z.object({
  queueId: databaseUuidSchema,
  withdrawalId: databaseUuidSchema.optional(),
  note: z.string().trim().min(10).max(500),
}).strict();

export async function GET() {
  const { db, user, response } = await requireStaffPermission('admin.withdrawal.approve');
  if (response) return response;
  const { data: isSuperAdmin, error: roleError } = await db.rpc('is_super_admin', { uid: user.id });
  if (roleError) return apiFail('AUTHORIZATION_UNAVAILABLE', 'Unable to verify staff authorization right now', 503);
  if (isSuperAdmin !== true) return apiFail('FORBIDDEN', 'Super Admin access required', 403);

  const service = createServiceClient();
  const { data, error } = await service.rpc('list_connect_payout_recovery_events', { p_limit: 50 });
  if (error) return apiFail('DB_ERROR', 'Unable to load payout recovery queue', 503);
  const res = apiOk({ events: Array.isArray(data) ? data : [] });
  res.headers.set('Cache-Control', 'private, no-store');
  return res;
}

export async function POST(request: Request) {
  const { db, user, response } = await requireStaffPermission('admin.withdrawal.approve');
  if (response) return response;
  const { data: isSuperAdmin, error: roleError } = await db.rpc('is_super_admin', { uid: user.id });
  if (roleError) return apiFail('AUTHORIZATION_UNAVAILABLE', 'Unable to verify staff authorization right now', 503);
  if (isSuperAdmin !== true) return apiFail('FORBIDDEN', 'Super Admin access required', 403);

  const parsed = await parseBody(request, resolveSchema, { maxBytes: 4_096 });
  if (!parsed.ok) return parsed.response;

  const service = createServiceClient();
  const { error } = await service.rpc('resolve_connect_payout_recovery_event', {
    p_queue_id: parsed.data.queueId,
    p_withdrawal_id: parsed.data.withdrawalId ?? null,
    p_note: parsed.data.note,
    p_actor_id: user.id,
  });
  if (error) {
    if (error.code === 'P0002' || error.message?.includes('recovery_event_not_found')) {
      return apiFail('NOT_FOUND', 'Payout recovery event not found', 404);
    }
    return apiFail('DB_ERROR', 'Unable to resolve payout recovery event', 503);
  }
  return apiOk({ resolved: true, queueId: parsed.data.queueId });
}
