import type { SupabaseClient } from '@supabase/supabase-js';
import { emitVendorNotification } from './emit';

/** The mail and the bell translate this sentence. */
const PAY_TO_GO_LIVE = 'Pay the fee on the Promote Event page to make it go live.';

const REVIEWED = {
  approved: { type: 'vendor_promotion_approved', title: 'Your event promotion was approved' },
  rejected: { type: 'vendor_promotion_rejected', title: 'Your event promotion was not approved' },
  changes_requested: { type: 'vendor_promotion_changes_requested', title: 'Your event promotion needs changes' },
} as const;

/** Tells the shop owner (bell and mail) what was decided about their event promotion and why. */
export async function notifyEventPromotionReview(db: SupabaseClient, promotionId: string): Promise<void> {
  try {
    const { data, error } = await db.from('vendor_event_promotions')
      .select('id,vendor_id,title,status,reviewed_at,rejection_reason,changes_requested_reason,vendors(name)')
      .eq('id', promotionId)
      .maybeSingle();
    if (error) throw error;
    if (!data || !Object.hasOwn(REVIEWED, data.status)) return;
    const status = data.status as keyof typeof REVIEWED;
    const vendor = Array.isArray(data.vendors) ? data.vendors[0] : data.vendors as { name?: string } | null;
    const note: string | null = data.rejection_reason ?? data.changes_requested_reason ?? null;
    await emitVendorNotification({
      // reviewed_at makes a second round of review its own notice.
      eventKey: `event:promotion:${status}:${data.id}:${data.reviewed_at}`,
      vendorId: data.vendor_id,
      audience: 'owner',
      category: 'vendor_account',
      type: REVIEWED[status].type,
      title: REVIEWED[status].title,
      body: note ?? PAY_TO_GO_LIVE,
      link: '/vendor/event-promotions',
      email: true,
      reference: data.title,
      metadata: { status: `promotion_${status}`, vendorName: vendor?.name ?? '', promotionTitle: data.title, note },
      serviceDb: db,
    });
  } catch (error) {
    // The decision is saved; a failed notice must not turn it into an error.
    console.error('[vendor-notifications] event promotion notice failed', error);
  }
}

const VISIBILITY = {
  pause: { type: 'vendor_promotion_paused', status: 'promotion_paused', title: 'Your event promotion is paused', body: 'Customers cannot see it for now. Contact support if you have questions.' },
  resume: { type: 'vendor_promotion_resumed', status: 'promotion_resumed', title: 'Your event promotion is visible again', body: 'Customers can see it again.' },
} as const;

/** Tells the shop owner (bell and mail) that a paid promotion was hidden from customers or shown again. */
export async function notifyEventPromotionVisibility(db: SupabaseClient, promotionId: string, action: keyof typeof VISIBILITY): Promise<void> {
  try {
    const { data, error } = await db.from('vendor_event_promotions')
      .select('id,vendor_id,title,updated_at,vendors(name)')
      .eq('id', promotionId)
      .maybeSingle();
    if (error) throw error;
    if (!data) return;
    const vendor = Array.isArray(data.vendors) ? data.vendors[0] : data.vendors as { name?: string } | null;
    const { type, status, title, body } = VISIBILITY[action];
    await emitVendorNotification({
      // updated_at makes every pause and every return its own notice.
      eventKey: `event:promotion:${action}:${data.id}:${data.updated_at}`,
      vendorId: data.vendor_id,
      audience: 'owner',
      category: 'vendor_account',
      type,
      title,
      body,
      link: '/vendor/event-promotions',
      email: true,
      reference: data.title,
      metadata: { status, vendorName: vendor?.name ?? '', promotionTitle: data.title },
      serviceDb: db,
    });
  } catch (error) {
    console.error('[vendor-notifications] event promotion visibility notice failed', error);
  }
}
