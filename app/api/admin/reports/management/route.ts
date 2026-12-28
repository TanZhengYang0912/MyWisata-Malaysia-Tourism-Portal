import {
  CATALOGUE_QUEUE_PERMISSION,
  MANAGEMENT_REPORTS,
  MANAGEMENT_REPORTS_PERMISSION,
  VENDOR_QUEUE_PERMISSION,
  canOpenReport,
  parseReportPeriod,
  type ManagementReport,
  type ReportPeriod,
  type ReportQueues,
} from '@/lib/admin/management-reports';
import { hasStaffPermission, requireStaffPermission } from '@/lib/staff-permissions/server';
import { createServiceClient } from '@/lib/supabase/service';
import { apiFail, apiOk } from '@/lib/validation/schemas';

export const dynamic = 'force-dynamic';

function reportCall(report: ManagementReport, period: ReportPeriod, queues: ReportQueues) {
  const dates = { p_from: period.from, p_to: period.to };
  const allowed = { p_vendor_queue: queues.vendor, p_catalogue_queue: queues.catalogue };
  switch (report) {
    case 'funnel': return ['get_onboarding_funnel_report', dates] as const;
    case 'turnaround': return ['get_review_turnaround_report', { ...dates, ...allowed }] as const;
    case 'ai': return ['get_ai_usage_report', dates] as const;
    case 'reasons': return ['get_rejection_reason_report', { ...dates, ...allowed }] as const;
  }
}

/** One report for whole Malaysian days, calculated now. Totals only: no names or record ids. */
export async function GET(request: Request) {
  const { db, user, response } = await requireStaffPermission(MANAGEMENT_REPORTS_PERMISSION);
  if (response) return response;

  const params = new URL(request.url).searchParams;
  const report = MANAGEMENT_REPORTS.find((name) => name === params.get('report'));
  if (!report) return apiFail('VALIDATION_FAILED', 'Choose a report', 422);
  const period = parseReportPeriod(params.get('from'), params.get('to'));
  if (!period) return apiFail('INVALID_PERIOD', 'Choose a period of 1 to 366 days', 422);

  const [vendor, catalogue] = await Promise.all([
    hasStaffPermission(db, user.id, VENDOR_QUEUE_PERMISSION),
    hasStaffPermission(db, user.id, CATALOGUE_QUEUE_PERMISSION),
  ]);
  const queues = { vendor, catalogue };
  if (!canOpenReport(report, queues)) return apiFail('FORBIDDEN', 'Staff permission required', 403);

  const [name, args] = reportCall(report, period, queues);
  const { data, error } = await createServiceClient().rpc(name, args);
  if (error || !Array.isArray(data)) {
    console.error('[management-reports]', name, error?.message ?? 'unexpected result shape');
    return apiFail('REPORT_LOAD_FAILED', 'Unable to load the report', 500);
  }
  const result = apiOk({ report, ...period, queues, rows: data });
  result.headers.set('Cache-Control', 'private, no-store');
  return result;
}
