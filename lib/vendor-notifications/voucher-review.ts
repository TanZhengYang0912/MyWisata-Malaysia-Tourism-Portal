import type { SupabaseClient } from '@supabase/supabase-js';
import { emitVendorNotification } from './emit';

type PendingVoucher = { id: string; name: string; updated_at: string };
type ReviewedVoucher = PendingVoucher & { outlet_id: string | null; vendor_review_status: string; vendor_review_note: string | null };

/** A manager's voucher only goes live once the owner approves it, so the owner has to hear about it. */
export async function notifyOwnerOfPendingVouchers(db: SupabaseClient, vendorId: string, outletId: string | null, vouchers: PendingVoucher[]): Promise<void> {
  const [first] = vouchers;
  if (!first) return;
  const count = vouchers.length;
  await emitVendorNotification({
    eventKey: `voucher:submitted:${first.id}:${first.updated_at}`,
    vendorId,
    outletId,
    audience: 'owner',
    category: 'vendor_products',
    type: 'vendor_voucher_submitted',
    title: 'Voucher waiting for your approval',
    body: count === 1 ? `${first.name} is waiting for your approval.` : `${count} vouchers are waiting for your approval.`,
    link: '/vendor/vouchers',
    email: true,
    reference: first.id,
    metadata: { entityName: first.name, count },
    serviceDb: db,
  });
}

export async function notifyManagerOfVoucherDecision(db: SupabaseClient, vendorId: string, voucher: ReviewedVoucher): Promise<void> {
  if (!voucher.outlet_id) return;
  const isApproved = voucher.vendor_review_status === 'approved';
  await emitVendorNotification({
    eventKey: `voucher:reviewed:${voucher.id}:${voucher.updated_at}`,
    vendorId,
    outletId: voucher.outlet_id,
    audience: 'assigned_outlet',
    category: 'vendor_products',
    type: isApproved ? 'vendor_listing_approve' : 'vendor_listing_reject',
    title: isApproved ? 'Voucher approved' : 'Voucher rejected',
    body: `Your voucher review for "${voucher.name}" was ${isApproved ? 'approved' : 'rejected'}${voucher.vendor_review_note ? `: ${voucher.vendor_review_note}` : '.'}`,
    link: '/vendor/vouchers',
    email: !isApproved,
    reference: voucher.id,
    metadata: { status: isApproved ? 'approved' : 'rejected', entityType: 'voucher', entityName: voucher.name, note: voucher.vendor_review_note },
    serviceDb: db,
  });
}
