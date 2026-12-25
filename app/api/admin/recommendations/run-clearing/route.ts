import { createClient } from '@/lib/supabase/server';
import { createServiceClient } from '@/lib/supabase/service';
import { apiFail, apiOk } from '@/lib/validation/schemas';
import { isRecommendationRewardAdmin } from '@/lib/recommendations/admin-guard';
import { clearMaturedRecommendationRewards } from '@/lib/recommendations/reward-clearing';
import { notifyRewardClearingBatch } from '@/lib/recommendations/notify-reward';
import { scheduleEmailDelivery } from '@/lib/email/events';

/** Manual clearing entry point. Scheduled jobs may use the same database RPC,
 * but browser callers must prove their Admin / Approver role before a service
 * client is created. */
export async function POST() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return apiFail('UNAUTHORIZED', 'Sign in required', 401);
  if (!(await isRecommendationRewardAdmin(supabase, user.id))) {
    return apiFail('FORBIDDEN', 'Only an Admin or Super Admin can run reward clearing', 403);
  }

  const service = createServiceClient();
  try {
    const result = await clearMaturedRecommendationRewards(service);
    await notifyRewardClearingBatch(service, result, { deferDelivery: true });
    if (result.cleared.length || result.reversed.length) scheduleEmailDelivery();
    return apiOk(result);
  } catch (error) {
    console.error('[recommendation-reward-clearing] failed', error);
    return apiFail('REWARD_CLEARING_FAILED', 'Unable to clear recommendation rewards', 500);
  }
}
