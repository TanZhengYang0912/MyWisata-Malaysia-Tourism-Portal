import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import { createServiceClient } from '@/lib/supabase/service';
import { emitVendorNotification } from '@/lib/vendor-notifications/emit';

/**
 * Emits payout status notifications to all approved vendor profiles owned by the withdrawal user.
 * Returns the number of approved vendor profiles whose notifications succeeded.
 */
export async function notifyApprovedVendorsForWithdrawal(input: {
  db?: SupabaseClient;
  userId: string;
  eventKeyPrefix: string;
  type: 'vendor_payout_submitted' | 'vendor_payout_approved' | 'vendor_payout_rejected' | 'vendor_payout_paid' | 'vendor_payout_failed';
  title: string;
  body: string;
  reference: string;
  amountRm: number;
  status: 'submitted' | 'approved' | 'rejected' | 'paid' | 'failed';
  logTag: string;
  /** False when the withdrawal mail already covers this step. */
  email?: boolean;
}): Promise<number> {
  let vendorIds: string[] = [];
  let db: SupabaseClient;
  try {
    db = input.db ?? (createServiceClient() as SupabaseClient);
    if (typeof db.from !== 'function') return 0;
    const { data, error } = await db
      .from('vendors')
      .select('id')
      .eq('owner_id', input.userId)
      .eq('status', 'approved');
    if (error) {
      console.error(`[${input.logTag}] vendor lookup failed`, error.message);
      return 0;
    }
    vendorIds = (data ?? []).map((vendor: { id: string }) => vendor.id);
  } catch (error) {
    console.error(`[${input.logTag}] vendor lookup failed`, error instanceof Error ? error.message : String(error));
    return 0;
  }

  if (vendorIds.length === 0) return 0;
  const results = await Promise.allSettled(vendorIds.map((vendorId) => emitVendorNotification({
    eventKey: `${input.eventKeyPrefix}:${vendorId}`,
    vendorId,
    audience: 'owner',
    category: 'vendor_wallet',
    type: input.type,
    title: input.title,
    body: input.body,
    link: '/vendor/wallet',
    email: input.email ?? true,
    reference: null,
    metadata: { amount: input.amountRm, status: input.status },
    serviceDb: db,
  })));
  let fulfilled = 0;
  for (const outcome of results) {
    if (outcome.status === 'fulfilled') {
      fulfilled += 1;
    } else {
      console.error(`[${input.logTag}] vendor notification failed`, outcome.reason);
    }
  }
  return fulfilled;
}
