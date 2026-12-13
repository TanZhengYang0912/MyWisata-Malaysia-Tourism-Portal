import type { SupabaseClient } from '@supabase/supabase-js';
import { requireStaffAssurance } from '@/lib/auth/staff-assurance';
import { verifyActiveGlobalRoles } from '@/lib/entitlements/admin-guard';

/** Recommendation reward operations are platform administration, not an
 * approver workflow. Keep this guard separate from Affiliate's approver guard. */
export async function isRecommendationRewardAdmin(
  supabase: SupabaseClient,
  userId: string,
): Promise<boolean> {
  if (await requireStaffAssurance(supabase)) return false;
  return (await verifyActiveGlobalRoles(supabase, userId, ['admin', 'super_admin'])) === 'ok';
}
