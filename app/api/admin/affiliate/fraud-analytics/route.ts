// P4 — Member 4: fraud analytics (CLAUDE-P4-EXTRAS.md Extra 2)
// GET /api/admin/affiliate/fraud-analytics?range=7d|30d|90d — trends,
// type/severity breakdown, headline stats, and top-flagged affiliates over
// affiliate_fraud_flags. Gated on super_admin, same as every other
// route on this admin page (fraud-flags, fraud-sweep, links).

import { requireStaffPermission } from '@/lib/staff-permissions/server';
import { createServiceClient } from '@/lib/supabase/service';
import { apiOk, apiFail } from '@/lib/validation/schemas';
import { getFraudAnalytics, type FraudAnalyticsRange } from '@/lib/affiliate/fraud-analytics';

const VALID_RANGES: FraudAnalyticsRange[] = ['7d', '30d', '90d'];

export async function GET(request: Request) {
  const { response } = await requireStaffPermission('admin.affiliate.manage');
  if (response) return response;

  const rangeParam = new URL(request.url).searchParams.get('range');
  const range: FraudAnalyticsRange = VALID_RANGES.includes(rangeParam as FraudAnalyticsRange)
    ? (rangeParam as FraudAnalyticsRange)
    : '30d';

  const service = createServiceClient();
  try {
    const analytics = await getFraudAnalytics(service, range);
    return apiOk(analytics);
  } catch {
    return apiFail('ANALYTICS_UNAVAILABLE', 'Affiliate fraud analytics are temporarily unavailable', 503);
  }
}
