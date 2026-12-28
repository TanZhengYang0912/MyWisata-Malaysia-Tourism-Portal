// GET /api/chat/unread-count — total unread chat messages across every thread
// the caller participates in. Explicitly scope threads because legacy RLS
// still grants Wallet Approver a broader administrative read permission.
//
// CLAUDE-SUPPORT-MUTE-REPORT.md Feature 2: messages in a thread the caller
// has muted don't count toward this badge — "no notifications for that
// thread for the muting user." The thread and its messages are otherwise
// untouched; this only affects what this one count reports.
//
// The count is one aggregate RPC (get_chat_unread_count applies the thread
// scope and mutes). There is deliberately no app-side fallback: the old one
// loaded every message in every thread on each refresh. If the RPC fails,
// the badge keeps its last-known count.

import { createClient } from '@/lib/supabase/server';
import { apiOk, apiFail, databaseUuidSchema } from '@/lib/validation/schemas';
import { getClaimsUserId } from '@/lib/auth/claims-user';
import { WORKSPACE_COOKIE } from '@/lib/vendor/workspace-key';
import { cookies } from 'next/headers';

// The vendor portal asks with ?scope=vendor: a manager of several outlets then sees only the messages
// of the outlet they chose. The RPC still counts only threads the caller may read, so an outlet id
// from a forged cookie counts nothing.

export async function GET(request: Request) {
  const supabase = await createClient();
  const userId = await getClaimsUserId(supabase);
  if (!userId) return apiFail('UNAUTHORIZED', 'Sign in required', 401);

  let outletId: string | null = null;
  if (new URL(request.url).searchParams.get('scope') === 'vendor') {
    const workspace = (await cookies()).get(WORKSPACE_COOKIE)?.value ?? '';
    const parsed = databaseUuidSchema.safeParse(workspace.replace(/^outlet:/, ''));
    if (workspace.startsWith('outlet:') && parsed.success) outletId = parsed.data;
  }
  const { data: count, error } = await supabase.rpc('get_chat_unread_count', outletId ? { p_outlet_ids: [outletId] } : {});
  if (error || typeof count !== 'number') {
    console.error('[chat/unread-count] get_chat_unread_count failed', error?.message ?? 'non-numeric result');
    return apiFail('UNREAD_COUNT_UNAVAILABLE', 'Unread count is unavailable right now', 503);
  }
  return apiOk({ count });
}
