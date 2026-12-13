// P4 — Member 4: editable commission tiers (CLAUDE-PHASE2.md Feature B)
// PATCH /api/admin/affiliate/tiers/[id] — body { ratePercent?, minReferrals? }
// Gated on super_admin, checked server-side.

import { requireStaffPermission } from '@/lib/staff-permissions/server';
import { createServiceClient } from '@/lib/supabase/service';
import { parseBody, apiOk, apiFail } from '@/lib/validation/schemas';
import { updateTierSchema } from '@/lib/validation/affiliate-schemas';

interface Props {
  params: Promise<{ id: string }>;
}

export async function PATCH(request: Request, { params }: Props) {
  const { id } = await params;
  const { response } = await requireStaffPermission('admin.affiliate.manage');
  if (response) return response;

  const parsed = await parseBody(request, updateTierSchema);
  if (!parsed.ok) return parsed.response;
  const { ratePercent, minReferrals, minSalesAmountRM, activePeriodDays, maxFraudRatePercent } = parsed.data;

  const updates: {
    ongoing_rate?: number;
    min_conversions?: number;
    min_sales_amount_sen?: number;
    active_period_days?: number | null;
    max_fraud_rate_percent?: number | null;
  } = {};
  if (ratePercent !== undefined) updates.ongoing_rate = ratePercent / 100;
  if (minReferrals !== undefined) updates.min_conversions = minReferrals;
  if (minSalesAmountRM !== undefined) updates.min_sales_amount_sen = Math.round(minSalesAmountRM * 100);
  if (activePeriodDays !== undefined) updates.active_period_days = activePeriodDays;
  if (maxFraudRatePercent !== undefined) updates.max_fraud_rate_percent = maxFraudRatePercent;

  // Note: this updates commission_rules directly, not through
  // lib/affiliate/tier.ts — that file only reads. Historical attributions
  // already have their resolved rate frozen onto commission_rate at
  // attribution time (see attribution.ts), so changing a tier here never
  // rewrites past commissions — only what future ones resolve to.
  const service = createServiceClient();
  const { data, error } = await service
    .from('commission_rules')
    .update(updates)
    .eq('id', id)
    .eq('rule_type', 'affiliate')
    .select('id, tier_name, ongoing_rate, min_conversions, min_sales_amount_sen, active_period_days, max_fraud_rate_percent')
    .maybeSingle();

  if (error) {
    console.error('[affiliate/tiers] update failed:', error);
    return apiFail('DB_ERROR', 'Unable to update tier', 500);
  }
  if (!data) return apiFail('NOT_FOUND', 'Tier not found', 404);

  return apiOk({
    id: data.id,
    tierName: data.tier_name,
    rate: Number(data.ongoing_rate),
    minReferrals: data.min_conversions,
    minSalesAmountSen: Number(data.min_sales_amount_sen ?? 0),
    activePeriodDays: data.active_period_days,
    maxFraudRatePercent: data.max_fraud_rate_percent === null ? null : Number(data.max_fraud_rate_percent),
  });
}
