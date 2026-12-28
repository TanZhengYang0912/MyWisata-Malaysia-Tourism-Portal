import type { SupabaseClient } from '@supabase/supabase-js';
import { emitVendorNotification } from '@/lib/vendor-notifications/emit';

/**
 * Notices around a shop ban. The suspend route and the five-minute job both send them, with keys built
 * from stored values, so a notice that one of them lost is sent by the other and never twice.
 * `run_vendor_suspension_deadlines` looks for the same keys in the mail outbox: change both together.
 */
type Notice = { vendorId: string; serviceDb: SupabaseClient };

export function formatMalaysiaDate(ms: number): string {
  return new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Kuala_Lumpur' }).format(ms);
}

export function notifyVendorSuspended(input: Notice & { vendorName: string; suspendedAtMs: number; reason: string }) {
  return emitVendorNotification({
    eventKey: `vendor:suspend:${input.vendorId}:${input.suspendedAtMs}`,
    vendorId: input.vendorId,
    audience: 'owner',
    category: 'vendor_account',
    type: 'vendor_suspended',
    title: `Vendor "${input.vendorName}" suspended`,
    body: input.reason,
    link: '/vendor/suspension',
    email: true,
    reference: input.vendorId,
    metadata: { vendorName: input.vendorName, status: 'suspended' },
    serviceDb: input.serviceDb,
  });
}

export function notifyStallReleased(input: Notice & { registrationId: string; campaignId: string; eventTitle: string }) {
  return emitVendorNotification({
    eventKey: `vendor:stall-released:${input.registrationId}`,
    vendorId: input.vendorId,
    audience: 'owner',
    category: 'vendor_account',
    type: 'vendor_stall_removed',
    title: 'Your stall was removed from an event',
    body: `Your shop is suspended, so your stall at ${input.eventTitle} was removed and its customers are being refunded.`,
    link: '/vendor/suspension',
    email: true,
    reference: input.eventTitle,
    metadata: { eventTitle: input.eventTitle, status: 'stall_removed', campaignId: input.campaignId },
    serviceDb: input.serviceDb,
  });
}

export function notifyInformationReminder(input: Notice & { vendorName: string; dueAtMs: number }) {
  const dueDate = formatMalaysiaDate(input.dueAtMs);
  return emitVendorNotification({
    eventKey: `vendor:information-reminder:${input.vendorId}:${input.dueAtMs}`,
    vendorId: input.vendorId,
    audience: 'owner',
    category: 'vendor_account',
    type: 'vendor_information_reminder',
    title: `"${input.vendorName}" still needs to send documents`,
    body: `Send the documents we asked for by ${dueDate}, or your shop will be suspended.`,
    link: '/vendor/profile',
    email: true,
    reference: input.vendorId,
    metadata: { vendorName: input.vendorName, status: 'documents_reminder', dueDate },
    serviceDb: input.serviceDb,
  });
}
