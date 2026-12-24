// P4 — Member 4: moderation flags list. CLAUDE-MODERATION.md.
// GET /api/admin/moderation/flags — every slur flag across chatbot messages
// and tickets, newest first. Same admin gate as the rest of the support/
// affiliate admin surface.

import { createClient } from '@/lib/supabase/server';
import { createServiceClient } from '@/lib/supabase/service';
import { apiOk, apiFail } from '@/lib/validation/schemas';
import { isSuperAdmin } from '@/lib/affiliate/admin-guard';
import { getModerationFlags } from '@/lib/moderation/flags';

export async function GET() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return apiFail('UNAUTHORIZED', 'Sign in required', 401);
  if (!(await isSuperAdmin(supabase, user.id))) {
    return apiFail('FORBIDDEN', 'Only Super Admin can view moderation flags', 403);
  }

  // moderation_flags has an is_admin()-only SELECT policy (migration 036) —
  // the cookie-aware client reads the flags, same as the affiliate fraud panel.
  try {
    return apiOk(await getModerationFlags(supabase, createServiceClient()));
  } catch (error) {
    console.error('[moderation-flags] load failed', error);
    return apiFail('DB_ERROR', 'Unable to load moderation flags', 500);
  }
}
