import { apiFail, apiOk } from '@/lib/validation/schemas';
import { outletShortName } from '@/lib/outlet-display';
import { authorizeVendor } from '@/lib/vendor-authorization';
import { postgrestSearchTerm } from '@/lib/validation/postgrest-filter';
import { parseMalaysiaDateFilterParam } from '@/lib/datetime/malaysia';

interface Props { params: Promise<{ vendorId: string }> }

export async function GET(request: Request, { params }: Props) {
  const { vendorId } = await params;
  const access = await authorizeVendor(vendorId);
  if (!access.ok) return access.response;
  const service = access.access.serviceDb;
  const url = new URL(request.url);
  const page = Math.max(1, Number.parseInt(url.searchParams.get('page') || '1', 10) || 1);
  const pageSize = Math.min(50, Math.max(1, Number.parseInt(url.searchParams.get('pageSize') || '10', 10) || 10));
  const rawQ = (url.searchParams.get('q') || '').trim().replace(/^#/, '');
  const q = postgrestSearchTerm(rawQ);
  const status = url.searchParams.get('status');
  const from = url.searchParams.get('from');
  const to = url.searchParams.get('to');
  const outletId = url.searchParams.get('outletId');
  const productId = url.searchParams.get('productId');
  const linkedBookingId = url.searchParams.get('bookingId');
  const parsedFrom = parseMalaysiaDateFilterParam(from, 'start');
  const parsedTo = parseMalaysiaDateFilterParam(to, 'end');
  if (!parsedFrom.ok || !parsedTo.ok) {
    return apiFail('INVALID_DATE', 'Date filters must be valid YYYY-MM-DD dates or ISO timestamps.', 422);
  }
  const vendorOutletIds = access.access.outletIds;
  if (linkedBookingId && !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(linkedBookingId)) {
    return apiOk({ items: [], pagination: { page, pageSize, total: 0, totalPages: 1 }, stats: {} });
  }
  const outletIds = outletId && vendorOutletIds.includes(outletId) ? [outletId] : vendorOutletIds;
  if (!outletIds.length) return apiOk({ items: [], pagination: { page, pageSize, total: 0, totalPages: 1 }, stats: {} });

  // Reservations are owned by order_items. Older bookings can reference a
  // booking slot whose outlet was later rehomed, while the order item still
  // retains the vendor/outlet that sold the reservation. Scope through the
  // embedded order item so legacy and current bookings remain visible.
  let query = service.from('bookings').select('id,display_id,status,created_at,check_in_at,demo_qr_code,customer_id,slot_id,order_item_id,order_items!inner(orders(contact_name,contact_email),product_name,quantity,nights,line_total,slot_starts_at,product_id,vendor_id,outlet_id,products(name,cover_url,categories(slug)),outlets(id,name,city,state)),users(full_name,email,avatar_url),booking_slots!inner(starts_at,ends_at,capacity,booked,products(name,cover_url),outlets(id,name,city,state))', { count: 'exact' })
    .eq('order_items.vendor_id', vendorId)
    .in('order_items.outlet_id', outletIds);
  if (linkedBookingId) query = query.eq('id', linkedBookingId);
  if (productId) query = query.eq('order_items.product_id', productId);
  if (parsedFrom.iso) query = query.gte('booking_slots.starts_at', parsedFrom.iso);
  if (parsedTo.iso) query = query.lte('booking_slots.starts_at', parsedTo.iso);
  if (status && status !== 'all') query = query.eq('status', status);

  if (q) {
    const pattern = `%${q}%`;
    const [{ data: matchingCustomerBookings }, { data: matchingItems }, { data: bookingIds }] = await Promise.all([
      service
        .from('bookings')
        .select('id, order_items!inner(vendor_id, outlet_id), users!inner(full_name, email)')
        .eq('order_items.vendor_id', vendorId)
        .in('order_items.outlet_id', outletIds)
        .or(`full_name.ilike.${pattern},email.ilike.${pattern}`, { referencedTable: 'users' })
        .order('created_at', { ascending: false })
        .limit(200),
      service
        .from('order_items')
        .select('id')
        .eq('vendor_id', vendorId)
        .in('outlet_id', outletIds)
        .ilike('product_name', pattern)
        .order('created_at', { ascending: false })
        .limit(200),
      service
        .from('bookings')
        .select('id, order_items!inner(vendor_id, outlet_id)')
        .eq('order_items.vendor_id', vendorId)
        .in('order_items.outlet_id', outletIds)
        .ilike('display_id', pattern)
        .order('created_at', { ascending: false })
        .limit(200),
    ]);
    const itemIds = (matchingItems || []).map((item: { id: string }) => item.id);
    const matchingBookingIds = [
      ...new Set([
        ...(matchingCustomerBookings || []).map((item: { id: string }) => item.id),
        ...(bookingIds || []).map((item: { id: string }) => item.id),
      ]),
    ].slice(0, 200);
    const conditions = [];
    if (itemIds.length) conditions.push(`order_item_id.in.(${itemIds.join(',')})`);
    if (matchingBookingIds.length) conditions.push(`id.in.(${matchingBookingIds.join(',')})`);
    if (!conditions.length) return apiOk({ items: [], pagination: { page, pageSize, total: 0, totalPages: 1 }, stats: {} });
    query = query.or(conditions.join(','));
  }

  const { data, error, count } = await query.order('created_at', { ascending: false }).range((page - 1) * pageSize, page * pageSize - 1);
  if (error) return apiFail('DB_ERROR', 'Failed to load bookings', 500);
  const { data: statRows } = await service
    .from('bookings')
    .select('status,order_items!inner(vendor_id,outlet_id)')
    .eq('order_items.vendor_id', vendorId)
    .in('order_items.outlet_id', outletIds)
    .limit(5000);
  const stats = (statRows || []).reduce((result: Record<string, number>, item: { status: string }) => {
    result[item.status] = (result[item.status] || 0) + 1;
    return result;
  }, {});
  const items = (data || []).map((booking: { users: unknown; order_items: unknown; booking_slots: unknown; [key: string]: unknown }) => ({
    ...booking,
    customer: (() => {
      const customer = Array.isArray(booking.users) ? booking.users[0] : booking.users;
      const item = Array.isArray(booking.order_items) ? booking.order_items[0] : booking.order_items;
      const order = Array.isArray(item?.orders) ? item.orders[0] : item?.orders;
      return customer ?? { full_name: order?.contact_name ?? "Guest", email: order?.contact_email ?? null, avatar_url: null };
    })(),
    orderItem: (() => { const item = Array.isArray(booking.order_items) ? booking.order_items[0] : booking.order_items; return item ? { ...item, outlets: item.outlets ? { ...item.outlets, full_name: item.outlets.name, name: outletShortName(item.outlets.name) } : item.outlets } : item; })(),
    slot: (() => { const slot = Array.isArray(booking.booking_slots) ? booking.booking_slots[0] : booking.booking_slots; return slot ? { ...slot, outlets: slot.outlets ? { ...slot.outlets, full_name: slot.outlets.name, name: outletShortName(slot.outlets.name) } : slot.outlets } : slot; })(),
  }));
  return apiOk({ items, pagination: { page, pageSize, total: count || 0, totalPages: Math.max(1, Math.ceil((count || 0) / pageSize)) }, stats });
}
