// P4 — Member 4: staff conduct flags list. CLAUDE-ADMIN-CONDUCT.md.
// GET /api/admin/conduct-flags — every admin-authored profanity/slur flag,
// newest first.

import { requireStaffPermission } from '@/lib/staff-permissions/server';
import { apiOk } from '@/lib/validation/schemas';
import { getAdminConductFlags } from '@/lib/moderation/admin-conduct';

export async function GET() {
  const { db: supabase, response } = await requireStaffPermission('admin.staff_conduct.manage');
  if (response) return response;

  const flags = await getAdminConductFlags(supabase);
  return apiOk(flags);
}
