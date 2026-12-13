// P4 — Member 4: fraud detection sweep (CLAUDE-PHASE2.md Feature C)
// POST /api/admin/affiliate/fraud-sweep — scans every affiliate link for
// click-velocity, visitor-clustering, and zero-conversion patterns. Gated
// on super_admin, checked server-side. This is the manual "Run
// fraud sweep" button; it also runs automatically inside the clearing job
// (lib/affiliate/clearing.ts).

import { requireStaffPermission } from '@/lib/staff-permissions/server';
import { createServiceClient } from '@/lib/supabase/service';
import { apiOk } from '@/lib/validation/schemas';
import { runFraudSweep } from '@/lib/affiliate/fraud';

export async function POST() {
  const { response } = await requireStaffPermission('admin.affiliate.manage');
  if (response) return response;

  const service = createServiceClient();
  const result = await runFraudSweep(service);
  return apiOk(result);
}
