import type { SupabaseClient } from '@supabase/supabase-js';
import { isValidCronAuth } from '@/lib/auth/cron-auth';
import { revalidatePublicCatalogue } from '@/lib/cache/revalidate-catalogue';
import { runEventOperationalJob } from '@/lib/events/operational-job';
import { log } from '@/lib/log';
import { processQueuedEventRefunds } from '@/lib/refunds/process-queued-event-refunds';
import { getRequestId } from '@/lib/request-id';
import { createServiceClient } from '@/lib/supabase/service';
import { apiFail, apiOk } from '@/lib/validation/schemas';
import { notifyInformationReminder, notifyStallReleased, notifyVendorSuspended } from '@/lib/vendor-notifications/suspension';

export const dynamic = 'force-dynamic';

type DeadlineRun = {
  released: Array<{ registrationId: string; vendorId: string; campaignId: string; eventTitle: string }>;
  suspended: Array<{ vendorId: string; vendorName: string; suspendedAtMs: number; reason: string | null }>;
  informationReminders: Array<{ vendorId: string; vendorName: string; dueAtMs: number }>;
  failed: Array<{ vendorId: string; step: string }>;
};

/**
 * Every five minutes: bans shops whose documents are overdue, removes stalls whose appeal time is over,
 * and sends the notices that go with it. The database decides and is safe to call again; every notice
 * has a key of its own, so a retry sends only what is missing.
 */
async function runVendorSuspensionDeadlines(request: Request) {
  const requestId = getRequestId(request);
  if (!isValidCronAuth(request.headers.get('authorization'), process.env.CRON_SECRET)) return apiFail('UNAUTHORIZED', 'Unauthorized', 401);

  const serviceDb = createServiceClient() as SupabaseClient;
  let failure = null as Response | null;
  try {
    return apiOk(await runEventOperationalJob(serviceDb, 'vendor_suspension_deadlines', async () => {
      const outcome = await applyDeadlines(serviceDb, requestId);
      if (!(outcome instanceof Response)) return outcome;
      failure = outcome;
      // Only a throw marks the run as failed; the answer itself is returned below.
      throw new Error('vendor_deadlines_failed');
    }));
  } catch (error) {
    if (failure) return failure;
    log('error', '[vendor-suspension-deadlines] run failed', { requestId, error: error instanceof Error ? error.message : String(error) });
    return apiFail('DEADLINES_FAILED', 'The vendor deadline run failed', 500);
  }
}

/** The counts of a complete run, or the answer for a failed one. */
async function applyDeadlines(serviceDb: SupabaseClient, requestId: string) {
  const { data, error } = await serviceDb.rpc('run_vendor_suspension_deadlines');
  if (error || !data) {
    log('error', '[vendor-suspension-deadlines] run failed', { requestId, error: error?.message ?? 'empty' });
    return apiFail('DEADLINES_UNAVAILABLE', 'Vendor deadlines could not run', 503);
  }
  const run = data as DeadlineRun;

  if (run.suspended.length || run.released.length) {
    revalidatePublicCatalogue({ vendors: true, outlets: true, activities: true, promotions: true });
  }
  if (run.released.length) {
    const refunds = await processQueuedEventRefunds(serviceDb);
    if (refunds.error) log('error', '[vendor-suspension-deadlines] refunds left for the refund job', { requestId, error: refunds.error });
  }

  const notices = [
    ...run.suspended.map((vendor) => ({
      vendorId: vendor.vendorId,
      send: () => notifyVendorSuspended({ ...vendor, reason: vendor.reason ?? 'Your shop has been suspended.', serviceDb }),
    })),
    ...run.released.map((stall) => ({ vendorId: stall.vendorId, send: () => notifyStallReleased({ ...stall, serviceDb }) })),
    ...run.informationReminders.map((vendor) => ({ vendorId: vendor.vendorId, send: () => notifyInformationReminder({ ...vendor, serviceDb }) })),
  ];
  const failed = [...run.failed];
  for (const notice of notices) {
    try {
      await notice.send();
    } catch (noticeError) {
      log('error', '[vendor-suspension-deadlines] notice failed', {
        requestId, vendorId: notice.vendorId, error: noticeError instanceof Error ? noticeError.message : String(noticeError),
      });
      failed.push({ vendorId: notice.vendorId, step: 'notice' });
    }
  }

  const summary = { suspended: run.suspended.length, released: run.released.length, reminders: run.informationReminders.length };
  if (failed.length) {
    log('error', '[vendor-suspension-deadlines] finished with failures', { requestId, failed });
    // The scheduler shows a failed run; everything that could be done is done.
    return Response.json({ data: { ...summary, failed }, error: { code: 'DEADLINES_INCOMPLETE', message: 'Some vendor deadlines failed', requestId } }, { status: 500 });
  }
  return summary;
}

export const GET = runVendorSuspensionDeadlines;
export const POST = runVendorSuspensionDeadlines;
