// Saves the buyer's affiliate referral onto an order the moment it is created.
//
// A click is remembered in two places: the mw_ref cookie of that browser (set by
// lib/affiliate/redirect.ts), and affiliate_clicks.clicker_id when the visitor was
// signed in, which follows the account to another device. The later one wins.
// Commissions are created later, often by a background job after a redirect payment
// (TNG, GrabPay, bank, FPX), so the click must be on the order before the buyer leaves.

import { cookies } from 'next/headers';
import { createServiceClient } from '@/lib/supabase/service';
import { databaseUuidSchema } from '@/lib/validation/schemas';
import { getAttributionCookieDays } from './settings';

export const MW_REF_COOKIE = 'mw_ref';

type ReferralClick = { id: string; created_at: string; affiliate_links: { user_id: string; is_active: boolean } };
const CLICK_FIELDS = 'id, created_at, affiliate_links!inner(user_id, is_active)';

/**
 * Puts the click that referred this order onto it. A forged or unknown cookie is
 * ignored, an order that already has a referral keeps it, and it never throws:
 * a referral problem must not block a checkout.
 */
export async function stampReferral(orderId: string | null | undefined): Promise<void> {
  if (!orderId) return;
  try {
    const cookieValue = (await cookies()).get(MW_REF_COOKIE)?.value;
    const cookieClickId = databaseUuidSchema.safeParse(cookieValue).success ? cookieValue! : null;
    const service = createServiceClient();
    const { data: order, error: orderError } = await service
      .from('orders').select('user_id, affiliate_click_id').eq('id', orderId).maybeSingle();
    if (orderError) throw new Error(orderError.message);
    if (!order || order.affiliate_click_id) return;
    const buyerId = order.user_id as string | null;
    if (!cookieClickId && !buyerId) return;

    const since = new Date(Date.now() - (await getAttributionCookieDays(service)) * 86_400_000).toISOString();
    const [cookieResult, accountResult] = await Promise.all([
      cookieClickId
        ? service.from('affiliate_clicks').select(CLICK_FIELDS).eq('id', cookieClickId).maybeSingle<ReferralClick>()
        : null,
      buyerId
        ? service.from('affiliate_clicks').select(CLICK_FIELDS)
          .eq('clicker_id', buyerId)
          .gte('created_at', since)
          .eq('affiliate_links.is_active', true)
          .neq('affiliate_links.user_id', buyerId)
          .order('created_at', { ascending: false })
          .limit(1)
          .maybeSingle<ReferralClick>()
        : null,
    ]);
    const cookieClick = cookieResult?.data ?? null;
    const accountClick = accountResult?.data ?? null;
    if (accountResult?.error) console.error('[affiliate] account click lookup failed', orderId, accountResult.error.message);

    const cookieCanEarn = cookieClick !== null
      && Date.parse(cookieClick.created_at) >= Date.parse(since)
      && cookieClick.affiliate_links.is_active
      && cookieClick.affiliate_links.user_id !== buyerId;
    // A cookie click that cannot earn is still stamped when there is nothing better:
    // onOrderPaid() then records why it was refused.
    const click = accountClick && (!cookieCanEarn || Date.parse(accountClick.created_at) > Date.parse(cookieClick.created_at))
      ? accountClick
      : cookieClick;
    if (!click) return;
    const { error } = await service.from('orders').update({ affiliate_click_id: click.id }).eq('id', orderId).is('affiliate_click_id', null);
    if (error) console.error('[affiliate] referral stamp failed', orderId, error.message);
  } catch (error) {
    console.error('[affiliate] referral stamp failed', orderId, error instanceof Error ? error.message : error);
  }
}
