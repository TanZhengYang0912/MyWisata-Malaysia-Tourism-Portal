// P4 — Member 4: chatbot admin stats (CLAUDE-PHASE2.md Feature A)
// GET /api/admin/chatbot/stats — total questions, answer rate, top
// unanswered questions. Gated on admin.chatbot.manage, checked server-side.

import { requireStaffPermission } from '@/lib/staff-permissions/server';
import { createServiceClient } from '@/lib/supabase/service';
import { apiOk } from '@/lib/validation/schemas';
import { getChatbotAdminStats } from '@/lib/chatbot/admin-stats';

export async function GET() {
  const { response } = await requireStaffPermission('admin.chatbot.manage');
  if (response) return response;

  const service = createServiceClient();
  const stats = await getChatbotAdminStats(service);
  return apiOk(stats);
}
