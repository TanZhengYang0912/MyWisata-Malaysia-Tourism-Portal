// Vendor platform fee tiers + event fees.
// GET: anyone with admin.vendor.manage (read-only view). PUT: Super Admin only.
// Changes apply to orders paid from now on; settlements snapshot their fee.

import { createServiceClient } from '@/lib/supabase/service';
import { requireStaffPermission } from '@/lib/staff-permissions/server';
import { isSuperAdmin } from '@/lib/affiliate/admin-guard';
import { apiFail, apiOk, parseBody } from '@/lib/validation/schemas';
import { EVENT_FEE_SETTING_KEY, effectiveRank, feeSettingsSchema, loadFeeTiers } from '@/lib/vendor/fee-tiers';

type CampaignRow = { id: string; title: string; status: string; ends_at: string; platform_fee_per_item_sen: number | string | null };

export async function GET() {
  const { db, user, response } = await requireStaffPermission('admin.vendor.manage');
  if (response) return response;
  if (!user) return apiFail('UNAUTHORIZED', 'Sign in required', 401);

  const service = createServiceClient();
  try {
    const [tiers, setting, campaigns, vendors, canEdit] = await Promise.all([
      loadFeeTiers(service),
      service.from('platform_settings').select('value').eq('key', EVENT_FEE_SETTING_KEY).maybeSingle(),
      service.from('promotion_campaigns').select('id,title,status,ends_at,platform_fee_per_item_sen')
        .neq('status', 'archived').gte('ends_at', new Date(Date.now() - 30 * 86_400_000).toISOString())
        .order('starts_at', { ascending: true }).limit(200),
      service.from('vendors').select('fee_tier_rank,fee_tier_pinned').eq('status', 'approved'),
      isSuperAdmin(db, user.id),
    ]);
    if (campaigns.error || vendors.error) throw new Error('fee_settings_load_failed');
    const vendorCounts = { 1: 0, 2: 0, 3: 0 } as Record<number, number>;
    for (const vendor of vendors.data ?? []) vendorCounts[effectiveRank(vendor)] = (vendorCounts[effectiveRank(vendor)] ?? 0) + 1;
    const eventDefault = Number(setting.data?.value);
    return apiOk({
      tiers,
      vendorCounts,
      eventDefaultPerItemSen: setting.data?.value && Number.isInteger(eventDefault) ? eventDefault : null,
      campaigns: ((campaigns.data ?? []) as CampaignRow[]).map((campaign) => ({
        id: campaign.id, title: campaign.title, status: campaign.status, endsAt: campaign.ends_at,
        perItemSen: campaign.platform_fee_per_item_sen === null ? null : Number(campaign.platform_fee_per_item_sen),
      })),
      canEdit,
    });
  } catch {
    return apiFail('FEE_SETTINGS_LOAD_FAILED', 'Unable to load platform fee settings', 500);
  }
}

export async function PUT(request: Request) {
  const { db, user, response } = await requireStaffPermission('admin.vendor.manage');
  if (response) return response;
  if (!user) return apiFail('UNAUTHORIZED', 'Sign in required', 401);
  if (!(await isSuperAdmin(db, user.id))) return apiFail('FORBIDDEN', 'Only Super Admin can change platform fees', 403);

  const parsed = await parseBody(request, feeSettingsSchema);
  if (!parsed.ok) return parsed.response;
  const { tiers, eventDefaultPerItemSen, campaignFees, reason } = parsed.data;

  const service = createServiceClient();
  const { error } = await service.rpc('save_vendor_platform_fee_settings', {
    p_actor_id: user.id,
    p_tiers: tiers,
    p_event_default_sen: eventDefaultPerItemSen,
    p_campaign_fees: campaignFees,
    p_reason: reason,
  });
  if (error) {
    if (error.message.includes('campaign_not_found') || error.message.includes('campaign_fees_invalid')) {
      return apiFail('EVENT_FEE_UPDATE_FAILED', 'Unable to save an event fee', 500);
    }
    return apiFail('FEE_TIERS_UPDATE_FAILED', 'Unable to save fee tiers', 500);
  }
  return apiOk({ saved: true });
}
