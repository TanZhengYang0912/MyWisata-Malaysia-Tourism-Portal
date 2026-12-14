// P4 — CLAUDE-SUPPORT-MUTE-REPORT.md Feature 4: mark a chat report reviewed.
// PATCH /api/admin/chat-conduct-reports/[id] — no body. Super-admin only.

import { requireStaffPermission } from '@/lib/staff-permissions/server';
import { createServiceClient } from '@/lib/supabase/service';
import { apiOk, apiFail } from '@/lib/validation/schemas';
import { reviewChatConductReport } from '@/lib/moderation/chat-conduct-reports';

interface Props {
  params: Promise<{ id: string }>;
}

export async function PATCH(_request: Request, { params }: Props) {
  const { id } = await params;
  const { user, response } = await requireStaffPermission('admin.staff_conduct.manage');
  if (response) return response;
  if (!user) return apiFail('UNAUTHORIZED', 'Sign in required', 401);

  const service = createServiceClient();
  let reviewed: boolean;
  try {
    reviewed = await reviewChatConductReport(service, id, user.id);
  } catch {
    return apiFail('DB_ERROR', 'Unable to update chat report', 500);
  }
  if (!reviewed) return apiFail('NOT_FOUND', 'Chat report not found or already reviewed', 404);

  return apiOk({ id, status: 'reviewed' });
}
