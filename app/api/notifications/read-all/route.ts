import { STAFF_NOTIFICATION_TYPES, STAFF_NOTIFICATION_FILTER, CUSTOMER_LEGACY_NOTIFICATION_FILTER, VENDOR_NOTIFICATION_CATEGORIES } from '@/lib/notifications/scope';
import { createClient } from '@/lib/supabase/server';
import { authorizeVendor } from '@/lib/vendor-authorization';
import { requireStaffNotificationAccess } from '@/lib/notifications/staff-access';
import { apiFail, apiOk } from '@/lib/validation/schemas';

const VENDOR_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function POST(request: Request) {
  const db = await createClient();
  const { data: { user } } = await db.auth.getUser();
  if (!user) return apiFail('UNAUTHORIZED', 'Sign in required', 401);
  const url = new URL(request.url);
  const scope = url.searchParams.get('scope') ?? 'customer';
  if (scope !== 'customer' && scope !== 'vendor' && scope !== 'staff') return apiFail('INVALID_SCOPE', 'Unknown notification scope', 400);
  let queryDb = db;
  if (scope === 'staff') {
    const staffResponse = await requireStaffNotificationAccess(db, user.id);
    if (staffResponse) return staffResponse;
  }
  const vendorId = url.searchParams.get('vendorId');
  const access = scope === 'vendor'
    ? (vendorId && VENDOR_ID.test(vendorId) ? await authorizeVendor(vendorId, undefined, { allowEventVendor: true, allowSuspended: true }) : null)
    : null;
  if (scope === 'vendor') {
    if (!access) return apiFail('INVALID_VENDOR', 'A valid vendorId is required for vendor notifications', 400);
    if (!access.ok) return access.response;
    queryDb = access.access.serviceDb as typeof db;
  }
  let query = queryDb.from('notifications').update({ read_at: new Date().toISOString() }).eq('user_id', user.id).is('read_at', null);
  if (scope === 'staff') query = query.or(STAFF_NOTIFICATION_FILTER);
  if (scope === 'customer') query = query.is('vendor_id', null).not('category', 'in', `(${VENDOR_NOTIFICATION_CATEGORIES})`).not('type', 'in', `(${STAFF_NOTIFICATION_TYPES})`).or(CUSTOMER_LEGACY_NOTIFICATION_FILTER);
  if (scope === 'vendor' && access?.ok) {
    query = query.eq('vendor_id', access.access.vendorId);
    if (access.access.isOutletManager) {
      query = query.in('outlet_id', access.access.outletIds).eq('audience_role', 'outlet_manager').not('category', 'in', '(vendor_wallet,vendor_account)');
    }
  }
  const { error } = await query;
  if (error) return apiFail('DB_ERROR', 'Notification request unavailable', 500);
  return apiOk({ readAll: true });
}
