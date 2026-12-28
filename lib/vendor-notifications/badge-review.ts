import type { SupabaseClient } from '@supabase/supabase-js';
import { emitVendorNotification } from './emit';

export type BadgeReviewReceipt = { outletId: string; outletName: string; vendorId: string; status: 'approved' | 'rejected'; version: string };

export async function notifyOwnerOfBadgeDecision(db: SupabaseClient, receipt: BadgeReviewReceipt, note: string | null, reasonCategory: string | null): Promise<void> {
  const isApproved = receipt.status === 'approved';
  await emitVendorNotification({
    eventKey: `badges:reviewed:${receipt.outletId}:${receipt.version}`,
    vendorId: receipt.vendorId,
    outletId: receipt.outletId,
    audience: 'owner',
    category: 'vendor_products',
    type: isApproved ? 'vendor_listing_approve' : 'vendor_listing_reject',
    title: isApproved ? 'Outlet badges approved' : 'Outlet badges rejected',
    body: `The badges you chose for "${receipt.outletName}" were ${receipt.status}${!isApproved && note ? `: ${note}` : '.'}`,
    link: '/vendor/outlets',
    email: true,
    reference: receipt.outletId,
    metadata: {
      status: receipt.status, entityType: 'outlet_badges', entityName: receipt.outletName,
      note: isApproved ? null : note, reasonCategory: isApproved ? null : reasonCategory,
    },
    serviceDb: db,
  });
}
