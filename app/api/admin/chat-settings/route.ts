import { requireStaffPermission } from '@/lib/staff-permissions/server';
import { createServiceClient } from '@/lib/supabase/service';
import { apiFail, apiOk } from '@/lib/validation/schemas';
import { getChatArchiveDays } from '@/lib/chat/settings';

export async function GET() {
  const { response } = await requireStaffPermission('admin.chat_reports.manage');
  if (response) return response;

  const archiveDays = await getChatArchiveDays(createServiceClient());
  return apiOk({ archiveDays });
}

export async function PATCH(request: Request) {
  const { user, response } = await requireStaffPermission('admin.chat_reports.manage');
  if (response) return response;
  if (!user) return apiFail('UNAUTHORIZED', 'Sign in required', 401);

  let body: { archiveDays?: number } = {};
  try { body = await request.json(); } catch { return apiFail('INVALID_BODY', 'archiveDays is required', 400); }
  const archiveDays = Number(body.archiveDays);
  if (!Number.isFinite(archiveDays) || archiveDays < 1 || archiveDays > 3650) {
    return apiFail('INVALID_BODY', 'archiveDays must be between 1 and 3650', 422);
  }

  const service = createServiceClient();
  const { error } = await service
    .from('platform_settings')
    .upsert({ key: 'chat.archive_days', value: String(Math.round(archiveDays)), description: 'Days of inactivity before an open chat thread is auto-archived', updated_by: user.id }, { onConflict: 'key' });
  if (error) {
    console.error('[admin-chat-settings] save failed', error.message);
    return apiFail('DB_ERROR', 'Unable to save chat archive settings', 500);
  }
  return apiOk({ archiveDays: Math.round(archiveDays) });
}
