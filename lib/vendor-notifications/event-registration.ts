import type { SupabaseClient } from '@supabase/supabase-js';
import { malaysiaToday } from '@/lib/promotion-campaigns/applications';
import { emitVendorNotification } from './emit';

export type EventRegistrationOutcome = 'changes_requested' | 'rejected' | 'removed' | 'cancelled' | 'event_paused' | 'event_resumed';

/** Used when a whole event is archived: the admin gives no reason then. Mail translates this sentence. */
export const EVENT_CANCELLED_REASON = 'The organiser cancelled this event.';
export const EVENT_PAUSED_REASON = 'New reservations are paused. Reservations already made stay valid.';
export const EVENT_RESUMED_REASON = 'Customers can make reservations again.';
const STANDARD_REASONS: string[] = [EVENT_CANCELLED_REASON, EVENT_PAUSED_REASON, EVENT_RESUMED_REASON];

type Named = { name: string } | { name: string }[] | null;
type RegistrationRow = {
  id: string;
  vendor_id: string;
  updated_at: string;
  vendors: Named;
  promotion_campaigns: { title: string } | { title: string }[] | null;
  location: { name: string; ends_on: string } | { name: string; ends_on: string }[] | null;
};
export type OpenEventRegistration = { id: string; vendorId: string; updatedAt: string; vendorName: string; eventTitle: string; locationName: string };

const TYPES: Record<EventRegistrationOutcome, { type: string; title: string }> = {
  changes_requested: { type: 'vendor_stall_changes_requested', title: 'Your stall application needs changes' },
  rejected: { type: 'vendor_stall_rejected', title: 'Your stall application was not approved' },
  removed: { type: 'vendor_stall_removed', title: 'Your stall was removed from an event' },
  cancelled: { type: 'vendor_stall_cancelled', title: 'An event you applied for was cancelled' },
  event_paused: { type: 'vendor_stall_event_paused', title: 'The organiser paused an event' },
  event_resumed: { type: 'vendor_stall_event_resumed', title: 'An event is taking reservations again' },
};

const single = <T>(value: T | T[] | null): T | null => (Array.isArray(value) ? value[0] ?? null : value);

/**
 * The stalls an admin action is about to close or send back. Read before the action: the database
 * changes their status at once. Locations that already ended are left out, nothing changes for them.
 */
export async function loadOpenEventRegistrations(
  db: SupabaseClient,
  scope: { registrationId: string } | { locationId: string } | { campaignId: string },
): Promise<OpenEventRegistration[]> {
  const [column, id] = 'registrationId' in scope ? ['id', scope.registrationId]
    : 'locationId' in scope ? ['event_location_id', scope.locationId]
      : ['campaign_id', scope.campaignId];
  const { data, error } = await db.from('promotion_campaign_vendors')
    .select('id,vendor_id,updated_at,vendors(name),promotion_campaigns(title),location:promotion_campaign_locations(name,ends_on)')
    .eq(column, id)
    .in('status', ['pending', 'approved', 'changes_requested']);
  if (error) throw error;
  const today = malaysiaToday(Date.now());
  return ((data ?? []) as unknown as RegistrationRow[])
    .filter((row) => (single(row.location)?.ends_on ?? today) >= today)
    .map((row) => ({
      id: row.id,
      vendorId: row.vendor_id,
      updatedAt: row.updated_at,
      vendorName: single(row.vendors)?.name ?? '',
      eventTitle: single(row.promotion_campaigns)?.title ?? '',
      locationName: single(row.location)?.name ?? '',
    }));
}

/** Tells each stall's owner (bell and mail) what the organiser decided and why. */
export async function notifyEventRegistrationOutcome(
  db: SupabaseClient,
  registrations: OpenEventRegistration[],
  outcome: EventRegistrationOutcome,
  reason: string,
  /** Pausing changes the event, not the stall, so the event's own version tells two pauses apart. */
  version?: string,
): Promise<void> {
  const { type, title } = TYPES[outcome];
  for (const registration of registrations) {
    try {
      await emitVendorNotification({
        // updatedAt is the version that was decided on, so a second round gets its own notice.
        eventKey: `event:stall:${outcome}:${registration.id}:${version ?? registration.updatedAt}`,
        vendorId: registration.vendorId,
        audience: 'owner',
        category: 'vendor_account',
        type,
        title,
        body: reason,
        link: '/vendor/events',
        email: true,
        reference: [registration.eventTitle, registration.locationName].filter(Boolean).join(' · '),
        metadata: {
          status: `stall_${outcome}`,
          vendorName: registration.vendorName,
          eventTitle: registration.eventTitle,
          locationName: registration.locationName,
          // The localised bell title already says this; only an admin's own words are added to it.
          note: STANDARD_REASONS.includes(reason) ? null : reason,
        },
        serviceDb: db,
      });
    } catch (error) {
      // The decision is already saved; one failed notice must not stop the others.
      console.error('[vendor-notifications] event stall notice failed', error);
    }
  }
}
