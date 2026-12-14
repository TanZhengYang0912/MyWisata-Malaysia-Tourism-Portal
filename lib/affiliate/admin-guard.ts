// General platform administration. Wallet Approver authority is checked
// separately by withdrawal routes and must not grant cross-domain access.

import type { SupabaseClient } from '@supabase/supabase-js';
import { requireStaffAssurance } from '@/lib/auth/staff-assurance';
import { verifyActiveGlobalRoles } from '@/lib/entitlements/admin-guard';

export async function isSuperAdmin(supabase: SupabaseClient, userId: string): Promise<boolean> {
  if (await requireStaffAssurance(supabase)) return false;
  // A user's own super-admin power needs an authenticator-verified (aal2) session.
  // Plan: Docs/plans/2026-10-14-1543-staff-two-factor-login.md
  const { data: claimsData, error: claimsError } = await supabase.auth.getClaims();
  if (claimsError) return false;
  const claims = claimsData?.claims;
  if (claims?.sub === userId && claims.aal !== 'aal2') return false;

  return (await verifyActiveGlobalRoles(supabase, userId, ['super_admin'])) === 'ok';
}
