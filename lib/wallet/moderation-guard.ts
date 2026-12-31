import { createServiceClient } from '@/lib/supabase/service';
import { moderateWalletReason } from '@/lib/moderation';
import type { WalletReasonAction } from '@/lib/validation/wallet-reason-schemas';

type GuardInput = {
  actorId: string;
  withdrawalId?: string;
  action: WalletReasonAction;
  reasonCategory: string;
  reason: string;
};

export type WalletModerationAdvisory = {
  reasons: Array<'relevance' | 'tone'>;
  message: string;
};

export type WalletModerationGuardResult =
  | { ok: true; categories: string[]; advisory: WalletModerationAdvisory | null }
  | { ok: false; code: 'RATE_LIMITED' | 'MODERATION_UNAVAILABLE' | 'CONTENT_REJECTED' | 'IRRELEVANT' | 'PERSONAL_DATA_REMOVE'; message: string };

async function recordAttempt(input: GuardInput, result: 'accepted' | 'flagged' | 'irrelevant' | 'unavailable' | 'invalid', categories: string[]) {
  try {
    const { error } = await createServiceClient().from('wallet_moderation_attempts').insert({
      actor_id: input.actorId,
      withdrawal_id: input.withdrawalId ?? null,
      action: input.action,
      reason_category: input.reasonCategory,
      result,
      model_categories: categories,
    });
    if (error) {
      console.error('[wallet-moderation] attempt audit failed', error.message);
    }
  } catch (error) {
    console.error('[wallet-moderation] attempt audit failed', error);
  }
}

export async function moderateWalletAction(input: GuardInput): Promise<WalletModerationGuardResult> {
  const db = createServiceClient();
  const since = new Date(Date.now() - 10 * 60 * 1000).toISOString();
  let rateQuery = db
    .from('wallet_moderation_attempts')
    .select('id', { count: 'exact', head: true })
    .eq('actor_id', input.actorId)
    .eq('action', input.action)
    .gte('created_at', since);
  rateQuery = input.withdrawalId ? rateQuery.eq('withdrawal_id', input.withdrawalId) : rateQuery.is('withdrawal_id', null);
  const { count, error: countError } = await rateQuery;
  if (countError) {
    console.error('[wallet-moderation] rate-limit lookup failed', countError);
    return { ok: false, code: 'MODERATION_UNAVAILABLE', message: 'Content review is temporarily unavailable; please try again.' };
  }
  if ((count ?? 0) >= 5) {
    return { ok: false, code: 'RATE_LIMITED', message: 'Too many review attempts. Please wait 10 minutes and try again.' };
  }

  const result = await moderateWalletReason(input.reason, input.action, input.reasonCategory);
  if ('error' in result) {
    await recordAttempt(input, 'unavailable', []);
    if (result.error === 'sensitive_data_detected') {
      return { ok: false, code: 'PERSONAL_DATA_REMOVE', message: 'Your full explanation was not sent to AI review because it may contain personal details. Remove identity, bank, phone, email, or private-address details and submit it again; AI-free submission is unavailable for this action.' };
    }
    return { ok: false, code: 'MODERATION_UNAVAILABLE', message: 'Content review is temporarily unavailable; please try again.' };
  }
  if (result.flagged) {
    await recordAttempt(input, 'flagged', result.categories);
    return { ok: false, code: 'CONTENT_REJECTED', message: `Reason rejected by Wallet policy${result.categories.length ? `: ${result.categories.join(', ')}` : '.'}` };
  }
  const advisoryReasons = [
    ...(!result.relevant ? ['relevance' as const] : []),
    ...(!result.professional ? ['tone' as const] : []),
  ];
  if (!result.relevant) {
    await recordAttempt(input, 'irrelevant', result.categories);
  } else {
    await recordAttempt(input, 'accepted', result.categories);
  }
  return {
    ok: true,
    categories: result.categories,
    advisory: advisoryReasons.length > 0
      ? { reasons: advisoryReasons, message: result.advisoryMessage ?? 'Review the reason for relevance and professional tone.' }
      : null,
  };
}
