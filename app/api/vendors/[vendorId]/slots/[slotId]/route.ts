// P2 — Member 2: Single slot PATCH/DELETE (B3)

import { parseBody, apiOk, apiFail } from '@/lib/validation/schemas';
import { slotUpdateSchema } from '@/lib/validation/vendor-schemas';
import { authorizeVendor } from '@/lib/vendor-authorization';

interface Props { params: Promise<{ vendorId: string; slotId: string }> }

export async function PATCH(request: Request, { params }: Props) {
  const { vendorId, slotId } = await params;
  const access = await authorizeVendor(vendorId);
  if (!access.ok) return access.response;
  const supabase = access.access.serviceDb;

  const parsed = await parseBody(request, slotUpdateSchema);
  if (!parsed.ok) return parsed.response;
  const body = parsed.data;
  if (access.access.isOutletManager && body.priceOverride !== undefined) {
    return apiFail('FORBIDDEN', 'Outlet managers cannot change slot pricing', 403);
  }

  if (!access.access.outletIds.length) return apiFail('NOT_FOUND', 'Slot not found', 404);

  const { data: existing, error: lookupError } = await supabase
    .from('booking_slots')
    .select('id, booked, capacity, status, capacity_before_stop')
    .eq('id', slotId)
    .in('outlet_id', access.access.outletIds)
    .maybeSingle();

  if (lookupError) {
    console.error('[slots] lookup failed:', lookupError.message);
    return apiFail('DB_ERROR', 'Unable to load booking slot', 500);
  }
  if (!existing) return apiFail('NOT_FOUND', 'Slot not found', 404);

  if (body.capacity !== undefined && body.capacity < Number(existing.booked ?? 0)) {
    return apiFail('INVALID_CAPACITY', `Capacity cannot be less than current bookings (${existing.booked})`, 409);
  }
  if (body.status === 'cancelled' && Number(existing.booked ?? 0) > 0) {
    return apiFail('HAS_BOOKINGS', `Cannot cancel: ${existing.booked} booking(s) exist`, 409);
  }

  if (body.onSale !== undefined) {
    const isStopped = existing.capacity_before_stop != null;
    if (isStopped === !body.onSale) return apiOk(existing);
    if (!['available', 'full'].includes(existing.status)) return apiFail('SLOT_CLOSED', 'This time slot is cancelled or over', 409);
    const capacity = body.onSale ? Number(existing.capacity_before_stop) : Number(existing.booked);
    const { data: changed, error: saleError } = await supabase
      .from('booking_slots')
      .update({
        capacity: Math.max(capacity, Number(existing.booked)),
        capacity_before_stop: body.onSale ? null : existing.capacity,
        status: body.onSale && Number(existing.booked) < capacity ? 'available' : 'full',
      })
      .eq('id', slotId)
      .in('outlet_id', access.access.outletIds)
      // A guest who booked a moment ago changes these, and the shop has to look again.
      .eq('booked', existing.booked).eq('capacity', existing.capacity).eq('status', existing.status)
      .select().maybeSingle();
    if (saleError) {
      console.error('[slots] sale change failed:', saleError.message);
      return apiFail('DB_ERROR', 'Unable to update booking slot', 500);
    }
    if (!changed) return apiFail('CONFLICT', 'Slot bookings changed concurrently. Refresh and try again.', 409);
    return apiOk(changed);
  }

  const updateData: Record<string, unknown> = {};
  if (body.capacity !== undefined) {
    updateData.capacity = body.capacity;
    if (existing.capacity_before_stop != null) updateData.capacity_before_stop = null;
  }
  if (body.priceOverride !== undefined) updateData.price_override = body.priceOverride;
  if (body.status !== undefined) updateData.status = body.status;
  if (Object.keys(updateData).length === 0) return apiOk(existing);
  // Checkout only sells `available` slots and marks one `full` at capacity, so a
  // capacity change (or reopening a slot) must settle which of the two it is.
  const nextStatus = body.status ?? existing.status;
  const isStatusDerived = (body.capacity !== undefined || body.status !== undefined)
    && (nextStatus === 'available' || (nextStatus === 'full' && body.status === undefined));
  if (isStatusDerived) {
    const isFull = Number(existing.booked ?? 0) >= Number(body.capacity ?? existing.capacity);
    updateData.status = isFull ? 'full' : 'available';
  }

  // Apply atomic database-level guards against concurrent bookings during PATCH.
  let updateQuery = supabase
    .from('booking_slots')
    .update(updateData)
    .eq('id', slotId)
    .in('outlet_id', access.access.outletIds);
  // The derived status is only true for the booking count it was read with.
  if (isStatusDerived) updateQuery = updateQuery.eq('booked', existing.booked).eq('status', existing.status);
  if (body.capacity !== undefined) updateQuery = updateQuery.lte('booked', body.capacity);
  if (body.status === 'cancelled') updateQuery = updateQuery.eq('booked', 0);

  const { data, error } = await updateQuery.select().maybeSingle();
  if (error) {
    console.error('[slots] update failed:', error.message);
    return apiFail('DB_ERROR', 'Unable to update booking slot', 500);
  }
  if (!data) {
    return apiFail('CONFLICT', 'Slot bookings changed concurrently. Refresh and try again.', 409);
  }
  return apiOk(data);
}

export async function DELETE(_request: Request, { params }: Props) {
  const { vendorId, slotId } = await params;
  const access = await authorizeVendor(vendorId);
  if (!access.ok) return access.response;
  const supabase = access.access.serviceDb;

  if (!access.access.outletIds.length) return apiFail('NOT_FOUND', 'Slot not found', 404);

  // Atomic conditional cancel eliminates TOCTOU race with concurrent checkouts.
  const { data: cancelled, error: cancelError } = await supabase
    .from('booking_slots')
    .update({ status: 'cancelled' })
    .eq('id', slotId)
    .in('outlet_id', access.access.outletIds)
    .eq('booked', 0)
    .select('id')
    .maybeSingle();

  if (cancelError) {
    console.error('[slots] cancel failed:', cancelError.message);
    return apiFail('DB_ERROR', 'Unable to cancel booking slot', 500);
  }
  if (cancelled) return apiOk({ id: slotId, status: 'cancelled' });

  const { data: slot, error: lookupError } = await supabase
    .from('booking_slots')
    .select('booked')
    .eq('id', slotId)
    .in('outlet_id', access.access.outletIds)
    .maybeSingle();
  if (lookupError) {
    console.error('[slots] cancel lookup failed:', lookupError.message);
    return apiFail('DB_ERROR', 'Unable to verify booking slot', 500);
  }
  if (!slot) return apiFail('NOT_FOUND', 'Slot not found', 404);
  return apiFail('HAS_BOOKINGS', `Cannot cancel: ${slot.booked} booking(s) exist`, 409);
}
