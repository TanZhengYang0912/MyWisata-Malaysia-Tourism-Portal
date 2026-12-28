// P2 — Member 2: Single outlet GET/PATCH/DELETE (B2)

import type { SupabaseClient } from '@supabase/supabase-js';
import type { OperatingHours } from '@/backend/core/types';
import { getMalaysiaDateKey, getMalaysiaTodayKey, getOperatingHoursOnDate } from '@/lib/customer/operating-hours';
import { parseBody, apiOk, apiFail } from '@/lib/validation/schemas';
import { hotelProfileSchema, outletUpdateSchema } from '@/lib/validation/vendor-schemas';
import { authorizeOutlet, authorizeVendor } from '@/lib/vendor-authorization';
import { isHotelOutlet } from '@/lib/customer/hotel-outlet';
import { getPendingHotelProfile, loadLiveHotelProfile, upsertPendingHotelProfile } from '@/lib/vendor/hotel-profile';
import { AuditPersistenceError, requireRecordAudit } from '@/lib/audit';
import { revalidatePublicCatalogue } from '@/lib/cache/revalidate-catalogue';
import { notifyOutletStatus } from '@/lib/vendor-notifications/outlet-status';
import { isOutletBadgeError, OUTLET_BADGE_LINKS, outletBadgeChoice, sameBadges } from '@/lib/outlet-badges';

interface Props { params: Promise<{ vendorId: string; outletId: string }> }

const CORE_OUTLET_COLUMNS = [
  'name',
  'address',
  'city',
  'state',
  'postcode',
  'country',
  'lat',
  'lng',
] as const;

const INVALID_BADGES = () => apiFail('INVALID_BADGES', 'A chosen badge is no longer available. Refresh and choose again.', 422);

function valuesDiffer(currentValue: unknown, nextValue: unknown): boolean {
  if (currentValue === undefined) return true;
  if (currentValue === nextValue) return false;
  if ((currentValue === null || currentValue === '') && (nextValue === null || nextValue === '')) return false;
  if (typeof currentValue === 'object' || typeof nextValue === 'object') {
    return JSON.stringify(currentValue) !== JSON.stringify(nextValue);
  }
  return true;
}

/** Closing a day does not cancel its time slots, so the shop is told which ones customers can still book. */
async function findSlotsOnClosedDays(db: SupabaseClient, outletId: string, hours: OperatingHours) {
  const { data, error } = await db.from('booking_slots').select('starts_at')
    .eq('outlet_id', outletId).in('status', ['available', 'full'])
    .gt('starts_at', new Date().toISOString()).order('starts_at').limit(500);
  // The hours are saved already; a failed check only means no hint.
  if (error) return { count: 0, dates: [] };
  const closedDates = ((data ?? []) as Array<{ starts_at: string }>).flatMap((slot) => {
    const startsAt = new Date(slot.starts_at);
    const dateKey = getMalaysiaDateKey(startsAt);
    return getOperatingHoursOnDate(hours, dateKey)[getMalaysiaTodayKey(startsAt)]?.closed ? [dateKey] : [];
  });
  return { count: closedDates.length, dates: [...new Set(closedDates)].slice(0, 5) };
}

export async function GET(_request: Request, { params }: Props) {
  const { vendorId, outletId } = await params;
  const access = await authorizeOutlet(vendorId, outletId, undefined, { allowSuspended: true });
  if (!access.ok) return access.response;
  const supabase = access.access.serviceDb;

  const { data, error } = await supabase
    .from('outlets')
    .select('*, products(count), outlet_managers(user_id, users(full_name, email))')
    .eq('id', outletId)
    .single();

  if (error || !data) return apiFail('NOT_FOUND', 'Outlet not found', 404);
  const isAccommodationOutlet = await isHotelOutlet(supabase, outletId);
  return apiOk({ ...data, isAccommodationOutlet });
}

export async function PATCH(request: Request, { params }: Props) {
  const { vendorId, outletId } = await params;
  const access = await authorizeOutlet(vendorId, outletId);
  if (!access.ok) return access.response;
  const supabase = access.access.serviceDb;

  const parsed = await parseBody(request, outletUpdateSchema);
  if (!parsed.ok) return parsed.response;
  const body = parsed.data;
  const taxonomyFields = ['badgeSlugs', 'accommodationTypeSlugs'];
  const managerEditableFields = ['operatingHours', 'welcomeMessage', 'welcomeEnabled'];
  if (body.operatingHours !== undefined && !access.access.isOutletManager) {
    return apiFail('FORBIDDEN', 'Only Outlet Managers can update operating hours', 403);
  }
  if (access.access.isOutletManager && Object.keys(body).some((key) => !managerEditableFields.includes(key))) {
    return apiFail('FORBIDDEN', 'Outlet managers can update operating hours and welcome message only', 403);
  }

  const contentChanged = Object.keys(body).some((key) => !managerEditableFields.includes(key) && !taxonomyFields.includes(key));

  if (body.accommodationTypeSlugs?.length && !await isHotelOutlet(supabase, outletId)) {
    return apiFail('INVALID_PROPERTY_TYPES', 'Accommodation property types can only be assigned to an outlet selling accommodation', 422);
  }

  // Hotels (D13): owner edits wait for admin review while the hotel stays live; manager fields still apply directly.
  if (contentChanged && !access.access.isOutletManager && await isHotelOutlet(supabase, outletId)) {
    // The outlet form re-sends every field filled from the live outlet, so only values that differ from
    // live are changes; anything else keeps whatever is already pending.
    const live = await loadLiveHotelProfile(supabase, outletId);
    const pending = await getPendingHotelProfile(supabase, outletId);
    const base = pending?.payload ?? live;
    const amenityCodes = new Set(base.amenityCodes);
    const liveHas = (code: string) => live.amenityCodes.includes(code);
    if (typeof body.wheelchairAccessible === 'boolean' && body.wheelchairAccessible !== liveHas('accessible')) amenityCodes[body.wheelchairAccessible ? 'add' : 'delete']('accessible');
    if (typeof body.petFriendly === 'boolean' && body.petFriendly !== liveHas('pets_allowed')) amenityCodes[body.petFriendly ? 'add' : 'delete']('pets_allowed');
    const merged = hotelProfileSchema.safeParse({
      ...base,
      ...Object.fromEntries((['name', 'address', 'city', 'state', 'postcode', 'country', 'phone', 'email', 'lat', 'lng'] as const)
        .filter((key) => body[key] !== undefined && body[key] !== live[key]).map((key) => [key, body[key]])),
      amenityCodes: [...amenityCodes],
    });
    if (!merged.success) return apiFail('VALIDATION_FAILED', 'Hotel details failed validation', 422, merged.error.flatten());
    const profile = merged.data;
    // Saving the form untouched must not queue a review of the page customers already see.
    const current = hotelProfileSchema.safeParse(base);
    const profileChanged = !current.success || valuesDiffer(current.data, profile);
    if (profileChanged) await upsertPendingHotelProfile(supabase, { outletId, vendorId, userId: access.access.userId, profile });
    const directUpdate: Record<string, unknown> = {};
    if (body.welcomeMessage !== undefined) directUpdate.welcome_message = body.welcomeMessage || null;
    if (body.welcomeEnabled !== undefined) directUpdate.welcome_enabled = body.welcomeEnabled;
    if (body.badgeSlugs !== undefined) {
      const { data: links, error } = await supabase.from('outlets').select(OUTLET_BADGE_LINKS).eq('id', outletId).eq('vendor_id', vendorId).single();
      if (error) return apiFail('DB_ERROR', 'Failed to update outlet details', 500);
      if (!sameBadges(outletBadgeChoice(links.outlet_badges).chosen, body.badgeSlugs)) directUpdate.badge_slugs = body.badgeSlugs;
    }
    if (Object.keys(directUpdate).length) {
      const { error } = await supabase.from('outlets').update(directUpdate).eq('id', outletId).eq('vendor_id', vendorId).select().single();
      if (isOutletBadgeError(error)) return INVALID_BADGES();
      if (error) return apiFail('DB_ERROR', 'Failed to update outlet details', 500);
      revalidatePublicCatalogue({ outlets: true, vendors: true, activities: true });
    }
    const pendingReview = profileChanged || Boolean(pending);
    return apiOk({ pendingReview }, { status: pendingReview ? 202 : 200 });
  }

  const { data: existingOutlet, error: existingError } = await supabase
    .from('outlets')
    .select(`id,name,address,city,state,postcode,country,lat,lng,phone,email,operating_hours,welcome_message,welcome_enabled,wheelchair_accessible,pet_friendly,food_service_modes,badge_slugs,accommodation_type_slugs,status,review_status,${OUTLET_BADGE_LINKS}`)
    .eq('id', outletId)
    .eq('vendor_id', vendorId)
    .single();

  if (existingError || !existingOutlet) return apiFail('NOT_FOUND', 'Outlet not found', 404);
  const { outlet_badges: badgeLinks, ...currentRow } = existingOutlet as Record<string, unknown>;

  const candidateUpdates: Record<string, unknown> = {};
  if (body.name !== undefined) candidateUpdates.name = body.name;
  if (body.address !== undefined) candidateUpdates.address = body.address;
  if (body.city !== undefined) candidateUpdates.city = body.city;
  if (body.state !== undefined) candidateUpdates.state = body.state;
  if (body.postcode !== undefined) candidateUpdates.postcode = body.postcode;
  if (body.country !== undefined) candidateUpdates.country = body.country;
  if (body.lat !== undefined) candidateUpdates.lat = body.lat;
  if (body.lng !== undefined) candidateUpdates.lng = body.lng;
  if (body.phone !== undefined) candidateUpdates.phone = body.phone;
  if (body.email !== undefined) candidateUpdates.email = body.email || null;
  if (body.operatingHours !== undefined) candidateUpdates.operating_hours = body.operatingHours;
  if (body.welcomeMessage !== undefined) candidateUpdates.welcome_message = body.welcomeMessage || null;
  if (body.welcomeEnabled !== undefined) candidateUpdates.welcome_enabled = body.welcomeEnabled;
  if (body.wheelchairAccessible !== undefined) candidateUpdates.wheelchair_accessible = body.wheelchairAccessible;
  if (body.petFriendly !== undefined) candidateUpdates.pet_friendly = body.petFriendly;
  if (body.foodServiceModes !== undefined) candidateUpdates.food_service_modes = body.foodServiceModes;
  if (body.accommodationTypeSlugs !== undefined) candidateUpdates.accommodation_type_slugs = body.accommodationTypeSlugs;

  // Skip unchanged values so submitting identical fields performs a zero-write no-op.
  const updateData: Record<string, unknown> = {};
  for (const [column, value] of Object.entries(candidateUpdates)) {
    if (valuesDiffer(currentRow[column], value)) {
      updateData[column] = value;
    }
  }

  // The live column holds approved badges only, so a new choice is compared with the last choice.
  if (body.badgeSlugs !== undefined && !sameBadges(outletBadgeChoice(badgeLinks).chosen, body.badgeSlugs)) updateData.badge_slugs = body.badgeSlugs;

  if (Object.keys(updateData).length === 0) {
    return apiOk(currentRow);
  }

  // Task 4.2: Approved non-hotel outlets stay live on edit (zero downtime).
  // Core identity/location changes are audited for post-moderation visibility instead of taking the outlet offline.
  const changedCoreColumns = CORE_OUTLET_COLUMNS.filter((column) => column in updateData);

  const { data, error } = await supabase
    .from('outlets')
    .update(updateData)
    .eq('id', outletId)
    .eq('vendor_id', vendorId)
    .select()
    .single();

  if (isOutletBadgeError(error)) return INVALID_BADGES();
  if (error) return apiFail('DB_ERROR', 'Failed to update outlet details', 500);

  if (
    changedCoreColumns.length > 0 &&
    !access.access.isOutletManager &&
    currentRow.review_status === 'approved'
  ) {
    const beforeData = Object.fromEntries(changedCoreColumns.map((column) => [column, currentRow[column] ?? null]));
    const afterData = Object.fromEntries(changedCoreColumns.map((column) => [column, updateData[column] ?? null]));
    try {
      await requireRecordAudit({
        action: 'outlet.core_details_updated',
        entityType: 'outlet',
        entityId: outletId,
        beforeData,
        afterData,
      });
    } catch (auditError) {
      if (auditError instanceof AuditPersistenceError) {
        return apiFail('AUDIT_UNAVAILABLE', 'Unable to record outlet audit event', 503);
      }
      throw auditError;
    }
  }

  revalidatePublicCatalogue({ outlets: true, vendors: true, activities: true });
  if (updateData.operating_hours === undefined) return apiOk(data);
  return apiOk({ ...data, slotsOnClosedDays: await findSlotsOnClosedDays(supabase, outletId, updateData.operating_hours as OperatingHours) });
}

export async function DELETE(_request: Request, { params }: Props) {
  const { vendorId, outletId } = await params;
  const access = await authorizeVendor(vendorId, ['vendor_owner']);
  if (!access.ok) return access.response;
  if (!access.access.outletIds.includes(outletId)) return apiFail('NOT_FOUND', 'Outlet not found', 404);
  const supabase = access.access.serviceDb;

  // Soft close: only the status changes. Orders, bookings, products and
  // manager assignments are left untouched; reopening sets it back to active.
  const { data, error } = await supabase
    .from('outlets')
    .update({ status: 'closed' })
    .eq('id', outletId)
    .eq('vendor_id', vendorId)
    .neq('status', 'closed')
    .select('id,status')
    .maybeSingle();

  if (error) return apiFail('DB_ERROR', 'Failed to close outlet', 500);
  if (!data) {
    // Closing an outlet that is closed already changes nothing and tells nobody.
    const { data: current } = await supabase.from('outlets').select('id,status').eq('id', outletId).eq('vendor_id', vendorId).maybeSingle();
    return current?.status === 'closed' ? apiOk({ id: outletId, status: 'closed' }) : apiFail('NOT_FOUND', 'Outlet not found', 404);
  }
  void notifyOutletStatus(supabase, vendorId, [outletId], 'closed')
    .catch((notificationError) => console.error('[vendor-notifications] outlet closed event failed', notificationError));
  revalidatePublicCatalogue({ outlets: true, vendors: true, activities: true });
  return apiOk({ id: data.id, status: data.status });
}
