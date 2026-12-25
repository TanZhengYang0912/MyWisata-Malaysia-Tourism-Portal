import type { SupabaseClient } from '@supabase/supabase-js';
import { emitVendorNotification } from '@/lib/vendor-notifications/emit';

/** A closed outlet disappears from the customer site, so the people who run it must hear about it. */
export async function notifyOutletStatus(db: SupabaseClient, vendorId: string, outletIds: string[], status: 'closed' | 'active'): Promise<void> {
  if (!outletIds.length) return;
  const { data, error } = await db.from('outlets').select('id,name').in('id', outletIds);
  if (error) throw error;
  for (const outlet of (data ?? []) as Array<{ id: string; name: string }>) {
    await emitVendorNotification({
      // An outlet can be closed and reopened many times.
      eventKey: `outlet:${status}:${outlet.id}:${Date.now()}`,
      vendorId,
      outletId: outlet.id,
      audience: 'assigned_outlet',
      category: 'vendor_account',
      type: status === 'closed' ? 'vendor_outlet_closed' : 'vendor_outlet_reopened',
      title: status === 'closed' ? 'Outlet closed' : 'Outlet open again',
      body: status === 'closed'
        ? `${outlet.name} was closed by the shop owner. Customers can no longer see it or order from it.`
        : `${outlet.name} was opened again by the shop owner. Customers can see it and order from it.`,
      link: '/vendor/dashboard',
      email: true,
      reference: outlet.name,
      metadata: { outletName: outlet.name },
      serviceDb: db,
    });
  }
}
