import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import { emitVendorNotification } from '@/lib/vendor-notifications/emit';

/**
 * Emits payout status notifications to all approved vendor profiles owned by the withdrawal user.
 */
export async function notifyApprovedVendorsForWithdrawal(input: {
  db: SupabaseClient;
  userId: string;
  eventKeyPrefix: string;
  type: 'vendor_payout_paid' | 'vendor_payout_failed';
  title: string;
  body: string;
  reference: string;
  amountRm: number;
  status: 'paid' | 'failed';
  logTag: string;
}): Promise<void> {
  let vendorIds: string[] = [];
  try {
    if (typeof input.db.from !== 'function') return;
    const { data } = await input.db
      .from('vendors')
      .select('id')
      .eq('owner_id', input.userId)
      .eq('status', 'approved');
    vendorIds = (data ?? []).map((vendor: { id: string }) => vendor.id);
  } catch (error) {
    console.error(`[${input.logTag}] vendor lookup failed`, error instanceof Error ? error.message : String(error));
    return;
  }

  if (vendorIds.length === 0) return;
  const results = await Promise.allSettled(vendorIds.map((vendorId) => emitVendorNotification({
    eventKey: `${input.eventKeyPrefix}:${vendorId}`,
    vendorId,
    audience: 'owner',
    category: 'vendor_wallet',
    type: input.type,
    title: input.title,
    body: input.body,
    link: '/vendor/wallet',
    email: true,
    reference: input.reference,
    metadata: { amount: input.amountRm, status: input.status },
    serviceDb: input.db,
  })));
  for (const outcome of results) {
    if (outcome.status === 'rejected') {
      console.error(`[${input.logTag}] vendor notification failed`, outcome.reason);
    }
  }
}
