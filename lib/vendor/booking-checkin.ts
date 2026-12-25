import { apiOk, apiFail } from '@/lib/validation/schemas';
import type { VendorAccess } from '@/lib/vendor-authorization';
import { emitVendorNotification } from '@/lib/vendor-notifications/emit';
import { getBookingOrderItem } from '@/lib/vendor/booking-scope';
import { verifyTicketPassToken } from '@/lib/tickets/tokens';
import { findOrdersWithActiveRefund } from '@/lib/orders/active-refund';
import { isBeforeCheckInWindow } from '@/lib/tickets/check-in-window';

export async function checkInBooking(request: Request, vendorId: string, bookingId: string, access: VendorAccess) {
  const supabase = access.serviceDb;
  const outletIds = access.outletIds;
  let tokenClaims: ReturnType<typeof verifyTicketPassToken>["claims"];

  let body: { passToken?: string; entriesAdmitted?: number } = {};
  try {
    body = await request.json();
  } catch {
    // Empty body is allowed for standard single-scan
  }

  if (body.passToken) {
    const verification = verifyTicketPassToken(body.passToken);
    if (!verification.valid) {
      return apiFail('INVALID_TOKEN', verification.error || 'Invalid ticket token', 401);
    }
    if (verification.claims?.bookingId !== bookingId) {
      return apiFail('TOKEN_MISMATCH', 'Ticket token does not match this booking', 400);
    }
    tokenClaims = verification.claims;
  }

  // Get booking
  const { data: booking } = await supabase
    .from('bookings')
    .select('*, order_items(order_id,vendor_id,outlet_id,quantity)')
    .eq('id', bookingId)
    .single();

  if (!booking) return apiFail('NOT_FOUND', 'Booking not found', 404);

  // Vendor-facing booking ownership comes from the order item.
  const { vendorId: bookingVendorId, outletId: bookingOutletId } = getBookingOrderItem(booking.order_items);
  if (bookingVendorId !== vendorId || !bookingOutletId || !outletIds.includes(bookingOutletId)) {
    return apiFail('FORBIDDEN', 'Booking is not at your outlet', 403);
  }
  if (booking.status !== 'confirmed' && booking.status !== 'in_use') {
    return apiFail('INVALID_STATE', `Booking is ${booking.status}, cannot check in`, 400);
  }
  if (tokenClaims && tokenClaims.outletId !== bookingOutletId) return apiFail('TOKEN_MISMATCH', 'Ticket token does not match this outlet', 400);

  const bookingItem = Array.isArray(booking.order_items) ? booking.order_items[0] : booking.order_items;
  const orderId = bookingItem && typeof bookingItem === 'object' && 'order_id' in bookingItem ? bookingItem.order_id : null;
  if (typeof orderId !== 'string') return apiFail('INVALID_STATE', 'Booking has no associated order', 409);
  const { data: order, error: orderError } = await supabase.from('orders').select('status').eq('id', orderId).maybeSingle();
  if (orderError) return apiFail('DB_ERROR', orderError.message, 500);
  if (!order || !['paid', 'completed'].includes(String(order.status).toLowerCase())) {
    return apiFail('ORDER_NOT_PAID', 'This ticket cannot be admitted until its order is paid', 409);
  }
  const refunds = await findOrdersWithActiveRefund(supabase, [orderId]);
  if (refunds.error) return apiFail('DB_ERROR', 'Unable to verify the refund status', 500);
  if (refunds.orderIds.has(orderId)) {
    return apiFail('REFUND_ACTIVE', 'This order has a refund request, so its ticket cannot be admitted', 409);
  }

  const slotId = (booking as { slot_id?: unknown }).slot_id;
  if (typeof slotId === 'string' && slotId) {
    const { data: slot, error: slotError } = await supabase
      .from('booking_slots')
      .select('starts_at')
      .eq('id', slotId)
      .maybeSingle();
    if (slotError) return apiFail('DB_ERROR', slotError.message, 500);
    if (!slot?.starts_at || !Number.isFinite(new Date(slot.starts_at).getTime())) {
      return apiFail('BOOKING_SLOT_UNAVAILABLE', 'The booked time is no longer available', 409);
    }
    if (isBeforeCheckInWindow(slot.starts_at)) {
      return apiFail('TICKET_NOT_YET_VALID', 'Check-in opens 1 hour before the booked time', 409, { startsAt: slot.starts_at });
    }
  }

  // Retrieve or lazy-initialize ticket_pass
  let { data: pass } = await supabase
    .from('ticket_passes')
    .select('*')
    .eq('booking_id', bookingId)
    .maybeSingle();

  if (!pass) {
    const rawQty = (bookingItem as { quantity?: number } | null)?.quantity ?? 1;
    const initialLimit = Math.max(1, rawQty);
    const { data: createdPass, error: createPassErr } = await supabase
      .from('ticket_passes')
      .insert({
        booking_id: bookingId,
        order_item_id: booking.order_item_id,
        customer_id: booking.customer_id,
        policy: initialLimit > 1 ? 'group_entry' : 'single_entry',
        entry_limit: initialLimit,
        entries_used: 0,
        status: 'active',
      })
      .select('*')
      .single();

    if (createPassErr || !createdPass) {
      return apiFail('DB_ERROR', createPassErr?.message || 'Could not initialize ticket pass', 500);
    }
    pass = createdPass;
  }
  if (tokenClaims && tokenClaims.passId !== pass.id) return apiFail('TOKEN_MISMATCH', 'Ticket token does not match the current pass', 400);
  if (pass.valid_from && new Date(pass.valid_from).getTime() > Date.now()) {
    return apiFail('TICKET_NOT_YET_VALID', 'This ticket is not valid yet', 409);
  }
  if (pass.valid_until && new Date(pass.valid_until).getTime() < Date.now()) {
    return apiFail('TICKET_EXPIRED', 'This ticket has expired', 409);
  }

  // Determine requested admissions
  const remaining = pass.entry_limit - pass.entries_used;
  let entriesToAdmit = 1;
  if (typeof body.entriesAdmitted === 'number' && body.entriesAdmitted > 0) {
    entriesToAdmit = Math.floor(body.entriesAdmitted);
  } else if (pass.policy === 'group_entry') {
    // Default group admission: admit all remaining
    entriesToAdmit = Math.max(1, remaining);
  }

  if (pass.policy !== 'group_entry' && entriesToAdmit !== 1) {
    return apiFail('INVALID_ADMISSION_COUNT', 'Single-entry and multi-entry tickets admit one visit per scan', 400);
  }

  // Atomic admission check and audit recording via RPC
  const { data: admissionResult, error: admissionError } = await supabase.rpc('admit_ticket_pass', {
    p_pass_id: pass.id,
    p_vendor_id: vendorId,
    p_outlet_id: bookingOutletId,
    p_operator_id: access.userId,
    p_entries_to_admit: entriesToAdmit,
    p_scan_token_id: body.passToken ?? null,
    p_metadata: { source: 'vendor_checkin_api' },
  });

  if (admissionError) {
    return apiFail('DB_ERROR', admissionError.message, 500);
  }

  const result = admissionResult as {
    success: boolean;
    code?: string;
    message?: string;
    pass_status?: string;
    entries_admitted?: number;
    entries_used?: number;
    entry_limit?: number;
    remaining?: number;
  };

  if (!result.success) {
    return apiFail(result.code || 'ADMISSION_FAILED', result.message || 'Check-in rejected', 400, result);
  }

  const now = new Date().toISOString();
  const isFullyRedeemed = result.pass_status === 'fully_redeemed';

  if (isFullyRedeemed) {
    const bookingReference = booking.display_id ?? bookingId;
    void emitVendorNotification({
      eventKey: `booking:checkin:${bookingId}`,
      vendorId,
      outletId: bookingOutletId,
      audience: 'owner_and_assigned_outlet',
      category: 'vendor_bookings',
      type: 'vendor_booking_checkin',
      title: 'Booking checked in',
      body: `Booking ${bookingReference} was fully checked in at your outlet.`,
      link: `/vendor/bookings?bookingId=${bookingId}`,
      email: false,
      reference: bookingReference,
      metadata: { bookingReference, status: 'checked_in', pass_status: result.pass_status ?? null },
      serviceDb: supabase,
    }).catch((notificationError) => console.error('[vendor-notifications] check-in event failed', notificationError));
  }

  return apiOk({
    id: bookingId,
    status: isFullyRedeemed ? 'checked_in' : 'in_use',
    check_in_at: now,
    pass: result,
  });
}
