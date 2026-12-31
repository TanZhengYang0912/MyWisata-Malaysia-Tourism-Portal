import { isValidCronAuth } from '@/lib/auth/cron-auth';
import { createServiceClient } from '@/lib/supabase/service';
import { clearMaturedRecommendationRewards } from '@/lib/recommendations/reward-clearing';
import { notifyRewardClearingBatch } from '@/lib/recommendations/notify-reward';
import { runVendorSettlementMaintenance } from '@/lib/vendor/settlement';
import { apiFail, apiOk } from '@/lib/validation/schemas';
import { getFinancialOperationsHealth } from '@/lib/operations/queue-health';

function currentMalaysiaMonthStart(now = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kuala_Lumpur', year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(now);
  const year = parts.find((part) => part.type === 'year')?.value;
  const month = parts.find((part) => part.type === 'month')?.value;
  if (!year || !month) throw new Error('Unable to calculate Malaysia month');
  return `${year}-${month}-01`;
}

export async function POST(request: Request) {
  const expected = process.env.CRON_SECRET;
  if (!expected) return apiFail('MAINTENANCE_NOT_CONFIGURED', 'Maintenance secret is not configured', 503);
  const authHeader = request.headers.get('authorization');
  const legacySecret = request.headers.get('x-cron-secret');
  const candidateHeader = authHeader ?? (legacySecret ? `Bearer ${legacySecret}` : null);
  if (!isValidCronAuth(candidateHeader, expected)) return apiFail('UNAUTHORIZED', 'Invalid maintenance secret', 401);

  const service = createServiceClient();
  const now = new Date();
  const { data: escalated, error: escalationError } = await service.rpc('escalate_withdrawals', { p_now: now.toISOString() });
  if (escalationError) return apiFail('ESCALATION_FAILED', 'Unable to escalate overdue withdrawals', 500);

  let rewardsCleared: unknown;
  try {
    const result = await clearMaturedRecommendationRewards(service);
    await notifyRewardClearingBatch(service, result, { deferDelivery: true });
    rewardsCleared = result;
  } catch (error) {
    console.error('[wallet-maintenance] reward clearance failed', error);
    return apiFail('REWARD_CLEARANCE_FAILED', 'Unable to clear matured rewards', 500);
  }

  let vendorSettlements: Awaited<ReturnType<typeof runVendorSettlementMaintenance>>;
  try {
    vendorSettlements = await runVendorSettlementMaintenance(service);
  } catch (error) {
    console.error('[wallet-maintenance] vendor settlement maintenance failed', error);
    return apiFail('SETTLEMENT_MAINTENANCE_FAILED', 'Unable to run vendor settlement maintenance', 500);
  }

  const periodStart = currentMalaysiaMonthStart(now);
  const { data: report, error: reportError } = await service.rpc('generate_monthly_payout_report', {
    p_period_start: periodStart, p_generated_by: 'scheduler',
  });
  if (reportError) return apiFail('REPORT_GENERATION_FAILED', 'Unable to generate the monthly payout report', 500);
  let financialOperationsHealth;
  try {
    financialOperationsHealth = await getFinancialOperationsHealth();
  } catch {
    financialOperationsHealth = { availability: 'unavailable', unavailableReasons: ['financial_operations_health_unavailable'] };
  }
  const settlementFailures = 'failed' in vendorSettlements && typeof vendorSettlements.failed === 'number'
    ? vendorSettlements.failed
    : 0;
  if (settlementFailures > 0) {
    console.error('[wallet-maintenance] vendor settlement maintenance completed with failures', {
      periodStart,
      failed: settlementFailures,
    });
    return apiFail('SETTLEMENT_MAINTENANCE_PARTIAL_FAILURE', 'Vendor settlement maintenance had failed items', 500, {
      periodStart,
      escalated: Number(escalated ?? 0),
      vendorSettlements,
    });
  }
  return apiOk({ periodStart, escalated: Number(escalated ?? 0), rewardsCleared, vendorSettlements, report, financialOperationsHealth });
}
