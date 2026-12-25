import type { SupabaseClient } from '@supabase/supabase-js';
import { emitVendorNotification } from '@/lib/vendor-notifications/emit';
import { enqueueVendorEmail } from '@/lib/vendor-notifications/email';

/** Names for a notice about who manages which outlet. Missing names fall back to general words. */
async function loadManagerNoticeNames(db: SupabaseClient, outletId: string, userId: string): Promise<{ managerName: string; outletName: string }> {
  const [user, outlet] = await Promise.all([
    db.from('users').select('full_name,email').eq('id', userId).maybeSingle(),
    db.from('outlets').select('name').eq('id', outletId).maybeSingle(),
  ]);
  const person = user.data as { full_name?: string | null; email?: string | null } | null;
  return {
    managerName: person?.full_name?.trim() || person?.email || 'An Outlet Manager',
    outletName: (outlet.data as { name?: string | null } | null)?.name?.trim() || 'your outlet',
  };
}

/** The owner hears that an outlet has a manager, whether the owner assigned them or they accepted an invitation. */
export async function notifyManagerAssigned(db: SupabaseClient, input: { vendorId: string; outletId: string; userId: string }): Promise<void> {
  const names = await loadManagerNoticeNames(db, input.outletId, input.userId);
  await emitVendorNotification({
    // The same person can be removed and assigned again.
    eventKey: `manager:grant:${input.vendorId}:${input.outletId}:${input.userId}:${Date.now()}`,
    vendorId: input.vendorId,
    outletId: input.outletId,
    audience: 'owner_and_assigned_outlet',
    category: 'vendor_account',
    type: 'vendor_manager_permission_granted',
    title: 'Outlet Manager assigned',
    body: `${names.managerName} is now an Outlet Manager of ${names.outletName}.`,
    link: '/vendor/outlets',
    email: true,
    reference: names.outletName,
    metadata: { action: 'grant', ...names },
    serviceDb: db,
  });
}

/**
 * Both sides hear about a removal. The owner receives the vendor portal notice and link;
 * the removed manager can no longer open /vendor/outlets, so their notice goes to the customer
 * bell (no vendor audience_role) and their email omits the dead Vendor Portal button.
 */
export async function notifyManagerRemoved(db: SupabaseClient, input: { vendorId: string; outletId: string; userId: string }): Promise<void> {
  const names = await loadManagerNoticeNames(db, input.outletId, input.userId);
  const stamp = Date.now();
  const baseKey = `manager:revoke:${input.vendorId}:${input.outletId}:${input.userId}:${stamp}`;
  const body = `${names.managerName} is no longer an Outlet Manager of ${names.outletName}.`;

  const ownerResult = await emitVendorNotification({
    // The same person can be removed, assigned again and removed again.
    eventKey: baseKey,
    vendorId: input.vendorId,
    outletId: input.outletId,
    audience: 'owner',
    category: 'vendor_account',
    type: 'vendor_manager_permission_revoked',
    title: 'Outlet Manager access removed',
    body,
    link: '/vendor/outlets',
    email: true,
    reference: names.outletName,
    metadata: { action: 'revoke', ...names },
    serviceDb: db,
  });

  if (ownerResult?.recipientIds?.includes(input.userId)) return;

  const { data: vendorRow } = await db.from('vendors').select('name').eq('id', input.vendorId).maybeSingle();
  const vendorName = (vendorRow as { name?: string | null } | null)?.name?.trim() || 'MYLawatan vendor';
  const managerEventKey = `${baseKey}:${input.userId}`;
  const notificationsTable = db.from('notifications') as unknown as {
    upsert?: (row: Record<string, unknown>, opts: { onConflict: string; ignoreDuplicates: boolean }) => Promise<{ error: unknown }>;
  };
  if (typeof notificationsTable.upsert === 'function') {
    const { error: noticeError } = await notificationsTable.upsert({
      user_id: input.userId,
      vendor_id: null,
      outlet_id: null,
      audience_role: null,
      type: 'vendor_manager_permission_revoked',
      title: 'Outlet Manager access removed',
      body,
      link: '/customer',
      category: 'account_security',
      metadata: { action: 'revoke', vendorId: input.vendorId, outletId: input.outletId, ...names },
      event_key: managerEventKey,
    }, { onConflict: 'event_key', ignoreDuplicates: true });
    if (noticeError) throw noticeError;
  }

  await enqueueVendorEmail({
    userId: input.userId,
    eventKey: managerEventKey,
    eventType: 'vendor_account_update',
    vendorName,
    reason: body,
    reference: names.outletName,
    occurredAt: new Date().toISOString(),
    actionPath: null,
    accountStatus: 'manager_removed',
  });
}
