import { requireStaffPermission } from '@/lib/staff-permissions/server';
import { createServiceClient } from '@/lib/supabase/service';
import { apiFail, apiOk } from '@/lib/validation/schemas';

export async function GET() {
  const { response } = await requireStaffPermission('admin.chat_reports.manage');
  if (response) return response;

  const service = createServiceClient();
  const { data, error } = await service
    .from('chat_reports')
    .select('id,thread_id,reporter_id,reason,details,status,resolution_reason,resolution_note,resolved_at,created_at,reporter:users!chat_reports_reporter_id_fkey(full_name,email),chat_threads(customer_id,created_at,customer:users!chat_threads_customer_id_fkey(full_name,email),outlets(name))')
    .order('created_at', { ascending: false });
  if (error) {
    console.error('[admin-chat-reports] load failed', error.message);
    return apiFail('DB_ERROR', 'Unable to load chat reports', 500);
  }

  const reports = data ?? [];

  // Reporter reputation (dismissed vs total) and same-thread crowd-signal are
  // both derivable from this one result set — no second query needed.
  const reporterStats = new Map<string, { total: number; dismissed: number }>();
  const threadReportCounts = new Map<string, number>();
  for (const r of reports) {
    const stats = reporterStats.get(r.reporter_id) ?? { total: 0, dismissed: 0 };
    stats.total += 1;
    if (r.status === 'dismissed') stats.dismissed += 1;
    reporterStats.set(r.reporter_id, stats);
    threadReportCounts.set(r.thread_id, (threadReportCounts.get(r.thread_id) ?? 0) + 1);
  }

  const reporterIds = [...new Set(reports.map((r) => r.reporter_id))];
  const bannedUntilByUser = new Map<string, string>();
  if (reporterIds.length > 0) {
    const { data: bans, error: bansError } = await service
      .from('chat_report_bans')
      .select('user_id,banned_until')
      .in('user_id', reporterIds)
      .gt('banned_until', new Date().toISOString());
    if (bansError) {
      console.error('[admin-chat-reports] ban lookup failed', bansError.message);
      return apiFail('DB_ERROR', 'Unable to load reporter ban status', 500);
    }
    for (const b of bans ?? []) bannedUntilByUser.set(b.user_id, b.banned_until);
  }

  const enriched = reports.map((r) => ({
    ...r,
    reporterStats: reporterStats.get(r.reporter_id) ?? { total: 1, dismissed: 0 },
    sameThreadReportCount: threadReportCounts.get(r.thread_id) ?? 1,
    reporterBannedUntil: bannedUntilByUser.get(r.reporter_id) ?? null,
  }));

  return apiOk(enriched);
}
