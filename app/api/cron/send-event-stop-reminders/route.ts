import { createServiceClient } from '@/lib/supabase/service';
import { apiFail, apiOk } from '@/lib/validation/schemas';

/** Daily at 09:00 Malaysia time: in-app notice for every event location that starts tomorrow. */
export async function POST(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || request.headers.get('authorization') !== `Bearer ${secret}`) return apiFail('UNAUTHORIZED', 'Unauthorized', 401);
  // The RPC records each delivery with its notification, so a retry or a second run sends nothing twice.
  const { data, error } = await createServiceClient().rpc('send_event_stop_reminders');
  if (error || typeof data !== 'number') {
    console.error('event_stop_reminders_failed', { code: error?.code });
    return apiFail('REMINDERS_UNAVAILABLE', 'Event reminders could not be sent', 503);
  }
  return apiOk({ sent: data });
}

// Vercel Cron invokes GET; POST stays for manual runs.
export const GET = POST;
