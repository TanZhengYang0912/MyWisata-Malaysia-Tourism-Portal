import type { VendorAccess } from '@/lib/vendor-authorization';
import { activeEventStaffLocationIds } from '@/lib/events/event-staff';
import { apiFail } from '@/lib/validation/schemas';

/**
 * Who may open or collect a reservation at this stall. The owner always may,
 * staff only at stalls they joined, and an outlet manager only when the owner
 * also approved them as staff there: managing an outlet grants nothing at events.
 * Returns the refusal, or null when allowed.
 */
export async function refuseEventPickup(access: VendorAccess, vendorId: string, locationId: string): Promise<Response | null> {
  if (access.role !== 'event_staff' && access.role !== 'outlet_manager') return null;
  let locationIds = access.eventLocationIds;
  if (access.role === 'outlet_manager') {
    const staff = await activeEventStaffLocationIds(access.serviceDb, access.userId, vendorId);
    if (staff.error) return apiFail('DB_ERROR', 'Unable to verify event access', 500);
    locationIds = staff.locationIds;
  }
  return locationIds.includes(locationId) ? null : apiFail('FORBIDDEN', 'This location is outside your stall', 403);
}
