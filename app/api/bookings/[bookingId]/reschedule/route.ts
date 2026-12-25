import { authorizeOrder } from '@/lib/checkout/order-access';
import { apiFail, apiOk, parseBody, databaseUuidSchema } from '@/lib/validation/schemas';
import { z } from 'zod';
import { createClient } from '@/lib/supabase/server';
import { createServiceClient } from '@/lib/supabase/service';
import { emitVendorNotification } from '@/lib/vendor-notifications/emit';

const schema = z.object({ slotId: databaseUuidSchema }).strict();
interface Props { params: Promise<{ bookingId: string }> }

export async function POST(request: Request, { params }: Props) {
  const parsed = await parseBody(request, schema);
  if (!parsed.ok) return parsed.response;
  const bookingId = (await params).bookingId;
  const service = createServiceClient();
  const account = await createClient();
  const { data: { user } } = await account.auth.getUser();
  const { data: parent } = await (user ? account : service).from('bookings').select('order_items!inner(order_id)').eq('id', bookingId).maybeSingle();
  const itemParent = Array.isArray(parent?.order_items) ? parent.order_items[0] : parent?.order_items;
  const access = itemParent?.order_id ? await authorizeOrder(request,itemParent.order_id) : null;
  if (!access) return apiFail('NOT_FOUND','Booking not found',404);
  const { data, error } = await access.db.rpc(access.guestSubjectId ? 'guest_reschedule_booking' : 'reschedule_booking', { p_booking_id: bookingId, p_new_slot_id: parsed.data.slotId, ...(access.guestSubjectId ? {p_guest_subject_id:access.guestSubjectId} : {}) });
  if (error) {
    if (/not_owned|auth_required/.test(error.message)) return apiFail('FORBIDDEN', 'Booking access denied', 403);
    if (/unavailable|reschedulable/.test(error.message)) return apiFail('INVALID_STATE', 'The selected slot is no longer available', 409);
    return apiFail('DB_ERROR', error.message, 500);
  }
  const { data: booking } = await access.db.from('bookings').select('id,order_item_id').eq('id', bookingId).maybeSingle();
  if (booking?.order_item_id) {
    const { data: item } = await access.db.from('order_items').select('vendor_id,outlet_id').eq('id', booking.order_item_id).maybeSingle();
    if (item?.vendor_id) {
      void emitVendorNotification({
        eventKey: `booking:reschedule:${bookingId}`,
        vendorId: item.vendor_id,
        outletId: item.outlet_id,
        audience: 'owner_and_assigned_outlet',
        category: 'vendor_bookings',
        type: 'vendor_booking_rescheduled',
        title: 'Booking rescheduled',
        body: `Booking ${bookingId} was rescheduled by the customer.`,
        link: `/vendor/bookings?bookingId=${encodeURIComponent(bookingId)}`,
        email: false,
        reference: bookingId,
        metadata: { status: 'rescheduled' },
        serviceDb: service,
      }).catch((notificationError) => console.error('[vendor-notifications] reschedule event failed', notificationError));
    }
  }
  return apiOk(data);
}
