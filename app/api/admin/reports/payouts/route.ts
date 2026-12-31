import { requireStaffPermission } from '@/lib/staff-permissions/server';
import { createServiceClient } from '@/lib/supabase/service';
import { apiFail, apiOk } from '@/lib/validation/schemas';

function malaysiaMonthStart(value: string | null) {
  if (value && /^\d{4}-(0[1-9]|1[0-2])$/.test(value)) return `${value}-01`;
  if (value) return null;
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kuala_Lumpur', year: 'numeric', month: '2-digit' }).formatToParts(new Date());
  const year = parts.find((part) => part.type === 'year')?.value;
  const month = parts.find((part) => part.type === 'month')?.value;
  return year && month ? `${year}-${month}-01` : null;
}

export async function GET(request: Request) {
  const { response } = await requireStaffPermission('admin.payout_reports.read');
  if (response) return response;
  const periodStart = malaysiaMonthStart(new URL(request.url).searchParams.get('period'));
  if (!periodStart) return apiFail('VALIDATION_FAILED', 'period must use YYYY-MM format', 422);
  const service = createServiceClient();
  const { data, error } = await service.rpc('generate_monthly_payout_report', { p_period_start: periodStart, p_generated_by: 'super_admin' });
  if (error) return apiFail('REPORT_LOAD_FAILED', 'Unable to load payout report', 500);
  const res = apiOk(data);
  res.headers.set('Cache-Control', 'private, no-store');
  return res;
}
