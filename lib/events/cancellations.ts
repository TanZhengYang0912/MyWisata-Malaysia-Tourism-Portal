import { z } from 'zod';
import type { SupabaseClient } from '@supabase/supabase-js';
import { apiFail, apiOk } from '@/lib/validation/schemas';
import { createServiceClient } from '@/lib/supabase/service';
import { processQueuedEventRefunds } from '@/lib/refunds/process-queued-event-refunds';
import { revalidatePublicCatalogue } from '@/lib/cache/revalidate-catalogue';
import { loadOpenEventRegistrations, notifyEventRegistrationOutcome } from '@/lib/vendor-notifications/event-registration';

// Cancelling a location or closing a vendor's stall. The database cancels the
// affected reservations and queues their refunds (cancel_event_reservations);
// automatic refunds are then processed straight away, and the cron sweep
// retries any that were not.

export const cancellationSchema = z.object({ reason: z.string().trim().min(5).max(500) }).strict();

function failure(message: string) {
  if (message.includes('not_found')) return apiFail('NOT_FOUND', 'Not found', 404);
  if (message.includes('permission_required') || message.includes('forbidden')) return apiFail('FORBIDDEN', 'You cannot cancel this', 403);
  if (message.includes('already_cancelled') || message.includes('not_editable')) return apiFail('INVALID_STATE', 'This is already closed', 409);
  if (message.includes('cancellation_reason_required')) return apiFail('VALIDATION_FAILED', 'A reason of at least 5 characters is required', 422);
  return apiFail('DB_ERROR', 'The cancellation could not be completed', 500);
}

async function refundNow() {
  // Best effort: a failure here leaves the refunds queued for the cron sweep.
  const result = await processQueuedEventRefunds(createServiceClient()).catch((error) => ({
    processed: 0,
    awaitingProvider: 0,
    handedToAdmin: 0,
    error: error instanceof Error ? error.message : String(error),
  }));
  if (result?.error) {
    console.error('[event-cancellations] queued refund sweep failed', { error: result.error });
  }
  return result ?? { processed: 0, awaitingProvider: 0, handedToAdmin: 0, error: null };
}

export async function cancelLocation(db: SupabaseClient, locationId: string, reason: string) {
  const service = createServiceClient();
  const stalls = await loadOpenEventRegistrations(service, { locationId }).catch(() => []);
  const { error } = await db.rpc('cancel_promotion_campaign_location', { p_location_id: locationId, p_reason: reason });
  if (error) return failure(error.message ?? '');
  revalidatePublicCatalogue({ promotions: true });
  const refunds = await refundNow();
  await notifyEventRegistrationOutcome(service, stalls, 'cancelled', reason);
  return apiOk({ ok: true, refundsProcessed: refunds.processed, ...(refunds.error ? { refundSweepError: refunds.error } : {}) });
}

export async function closeRegistration(db: SupabaseClient, registrationId: string, action: 'withdraw' | 'remove', reason: string) {
  const service = createServiceClient();
  // A vendor who withdraws already knows; only a removal by the organiser is news.
  const stalls = action === 'remove' ? await loadOpenEventRegistrations(service, { registrationId }).catch(() => []) : [];
  const { error } = await db.rpc('close_campaign_registration', { p_registration_id: registrationId, p_action: action, p_reason: reason });
  if (error) return failure(error.message ?? '');
  revalidatePublicCatalogue({ promotions: true });
  const refunds = await refundNow();
  await notifyEventRegistrationOutcome(service, stalls, 'removed', reason);
  return apiOk({ ok: true, refundsProcessed: refunds.processed, ...(refunds.error ? { refundSweepError: refunds.error } : {}) });
}

/** After an event is archived (which cancels its reservations in SQL). */
export async function processRefundsAfterArchive() {
  await refundNow();
}
