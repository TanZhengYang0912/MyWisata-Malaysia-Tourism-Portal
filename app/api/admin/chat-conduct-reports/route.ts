// P4 — CLAUDE-SUPPORT-MUTE-REPORT.md Feature 4: reported-chat list.
// GET /api/admin/chat-conduct-reports — every human-submitted chat report,
// newest first.

import { requireStaffPermission } from '@/lib/staff-permissions/server';
import { createServiceClient } from '@/lib/supabase/service';
import { apiOk } from '@/lib/validation/schemas';
import { getChatConductReports } from '@/lib/moderation/chat-conduct-reports';

export async function GET() {
  const { response } = await requireStaffPermission('admin.staff_conduct.manage');
  if (response) return response;

  const reports = await getChatConductReports(createServiceClient());
  return apiOk(reports);
}
