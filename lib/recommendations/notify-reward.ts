import type { SupabaseClient } from '@supabase/supabase-js';
import { enqueueUserTransactionEmail } from '@/lib/email/events';
import { formatMYR } from '@/lib/i18n/format';

export type RewardLifecycleItem = {
  commissionId: string;
  userId: string;
  amountSen: number;
};

/** Notify a customer (in-app + email) when a pending recommendation reward matures or is reversed. */
export async function notifyRewardLifecycle(
  service: SupabaseClient,
  reward: RewardLifecycleItem,
  action: 'available' | 'reversed',
  options?: { deferDelivery?: boolean },
): Promise<void> {
  const amountRm = reward.amountSen / 100;
  const amountLabel = formatMYR(amountRm);
  const available = action === 'available';
  const eventType = available ? 'recommendation_reward_available' : 'recommendation_reward_reversed';
  const title = available
    ? 'Your recommendation reward is now available'
    : 'Your pending recommendation reward was reversed';
  const body = available
    ? `${amountLabel} is now available in your wallet after the 7-day hold and KYC approval.`
    : `${amountLabel} was reversed because the related order was cancelled or refunded.`;

  const notification = service.from('notifications').upsert({
    user_id: reward.userId,
    type: eventType,
    title,
    body,
    link: '/customer/wallet',
    category: 'wallet',
    event_key: `${eventType}:in_app:${reward.commissionId}`,
    metadata: { commission_id: reward.commissionId, amount: amountLabel },
  }, { onConflict: 'event_key', ignoreDuplicates: true });

  const email = enqueueUserTransactionEmail({
    userId: reward.userId,
    eventType,
    eventKey: `${eventType}:${reward.commissionId}`,
    reference: 'Recommendation reward',
    amountRm,
    ...(options?.deferDelivery ? { deferDelivery: true } : {}),
  });

  const [notificationResult, emailResult] = await Promise.allSettled([notification, email]);
  if (notificationResult.status === 'rejected') {
    console.error('[recommendation-reward-clearing] notification failed', notificationResult.reason);
  } else if (notificationResult.value && 'error' in notificationResult.value && notificationResult.value.error) {
    console.error('[recommendation-reward-clearing] notification failed', notificationResult.value.error);
  }
  if (emailResult.status === 'rejected') {
    console.error('[recommendation-reward-clearing] email enqueue failed', emailResult.reason);
  }
}

export async function notifyRewardClearingBatch(
  service: SupabaseClient,
  result: { cleared?: RewardLifecycleItem[]; reversed?: RewardLifecycleItem[] } | null | undefined,
  options?: { deferDelivery?: boolean },
): Promise<void> {
  if (typeof service.from !== 'function') return;
  const cleared = Array.isArray(result?.cleared) ? result.cleared : [];
  const reversed = Array.isArray(result?.reversed) ? result.reversed : [];
  if (!cleared.length && !reversed.length) return;
  await Promise.all([
    ...cleared.map((reward) => notifyRewardLifecycle(service, reward, 'available', options)),
    ...reversed.map((reward) => notifyRewardLifecycle(service, reward, 'reversed', options)),
  ]);
}
