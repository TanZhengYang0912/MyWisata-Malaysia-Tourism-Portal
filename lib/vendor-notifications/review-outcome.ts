import type { SupabaseClient } from '@supabase/supabase-js';
import { emitVendorNotification } from './emit';

type ReviewReceipt = { reviewId: string; entityId: string; entityType: string; status: string; vendorId: string | null; productId?: string };

async function reviewedOutletIds(db: SupabaseClient, { entityType, entityId, productId }: ReviewReceipt): Promise<string[]> {
  if (entityType === 'outlet') return [entityId];
  const isProduct = entityType === 'product' || entityType === 'product_version';
  const table = isProduct ? 'products' : { voucher: 'vouchers', hotel_profile: 'hotel_profile_submissions' }[entityType];
  if (!table) return [];
  const { data, error } = await db.from(table)
    .select(isProduct ? 'outlet_id,outlet_offers(outlet_id,status)' : 'outlet_id')
    .eq('id', entityType === 'product_version' ? productId : entityId).maybeSingle();
  if (error) throw error;
  const row = data as unknown as { outlet_id: string | null; outlet_offers?: Array<{ outlet_id: string; status: string | null }> } | null;
  if (row?.outlet_id) return [row.outlet_id];
  return (row?.outlet_offers ?? []).filter((offer) => offer.status !== 'inactive').map((offer) => offer.outlet_id);
}

/**
 * The database notifies the owner with the decision. Outlet managers write the listings and are the
 * ones who can correct them, so they receive the same message.
 */
export async function notifyOutletManagersOfReview(db: SupabaseClient, receipt: ReviewReceipt): Promise<void> {
  if (!receipt.vendorId) return;
  const [ownerNotice, vendor, outletIds] = await Promise.all([
    db.from('notifications').select('type,title,body,link,metadata').like('event_key', `listing:review:${receipt.reviewId}:%`).limit(1).maybeSingle(),
    db.from('vendors').select('name').eq('id', receipt.vendorId).maybeSingle(),
    reviewedOutletIds(db, receipt),
  ]);
  if (ownerNotice.error) throw ownerNotice.error;
  const notice = ownerNotice.data as { type: string; title: string; body: string; link: string; metadata: { entityName?: string | null; note?: string | null; reasonCategory?: string | null } | null } | null;
  if (!notice) return;
  for (const outletId of outletIds) {
    await emitVendorNotification({
      eventKey: `listing:review:${receipt.reviewId}:${outletId}`,
      vendorId: receipt.vendorId,
      outletId,
      audience: 'assigned_outlet',
      category: 'vendor_products',
      type: notice.type,
      title: notice.title,
      body: notice.body,
      link: notice.link,
      email: receipt.status !== 'approved',
      reference: receipt.entityId,
      metadata: { status: receipt.status, reviewId: receipt.reviewId, entityType: receipt.entityType, vendorName: vendor.data?.name ?? null, entityName: notice.metadata?.entityName ?? null, note: notice.metadata?.note ?? null, reasonCategory: notice.metadata?.reasonCategory ?? null },
      serviceDb: db,
    });
  }
}
