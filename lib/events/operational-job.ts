import type { SupabaseClient } from '@supabase/supabase-js';
import { log } from '@/lib/log';

/** Each watched job and its name under `eventOperations` in admin.json. */
export const OPERATIONAL_JOBS = {
  expire_checkout_sessions: 'expiryJob',
  process_event_refunds: 'refundJob',
  vendor_suspension_deadlines: 'deadlineJob',
} as const;
export type JobKey = keyof typeof OPERATIONAL_JOBS;
export const OPERATIONAL_JOB_KEYS = Object.keys(OPERATIONAL_JOBS) as JobKey[];

const RUN_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;

export function getEventJobMaxAgeMinutes(): number {
  const maxAgeMinutes = Number(process.env.EVENT_JOB_MAX_AGE_MINUTES ?? 15);
  if (!Number.isFinite(maxAgeMinutes) || maxAgeMinutes <= 0) throw new Error('event_job_health_configuration_invalid');
  return maxAgeMinutes;
}

/** Jobs without a recent success. One that hangs or fails every time is late too. */
export async function getLateJobs(service: SupabaseClient): Promise<JobKey[]> {
  const since = new Date(Date.now() - getEventJobMaxAgeMinutes() * 60_000).toISOString();
  // One row per job: a shared list could reach the row limit and hide the job that runs least often.
  const late = await Promise.all(OPERATIONAL_JOB_KEYS.map(async (job) => {
    const { data, error } = await service.from('event_operational_job_runs').select('id')
      .eq('job_key', job).eq('status', 'succeeded').gte('started_at', since).limit(1);
    if (error) throw new Error('job_runs_unavailable');
    return data.length === 0;
  }));
  return OPERATIONAL_JOB_KEYS.filter((_job, index) => late[index]);
}

/** Record durable start before running a sweep; never persist provider payloads. */
export async function runEventOperationalJob<T extends Record<string, number>>(
  service: SupabaseClient, job: JobKey, execute: () => Promise<T>,
): Promise<T> {
  const { data, error } = await service.from('event_operational_job_runs')
    .insert({ job_key: job }).select('id').single();
  if (error || !data?.id) throw new Error('job_record_unavailable');
  try {
    const result = await execute();
    const { error: finishError } = await service.from('event_operational_job_runs').update({
      status: 'succeeded', finished_at: new Date().toISOString(), result_counts: result,
    }).eq('id', data.id);
    if (finishError) throw new Error('job_completion_record_unavailable');
    const { error: cleanupError } = await service.from('event_operational_job_runs').delete()
      .eq('job_key', job).lt('started_at', new Date(Date.now() - RUN_RETENTION_MS).toISOString());
    if (cleanupError) log('warn', '[operational-job] old runs not deleted', { job, error: cleanupError.message });
    return result;
  } catch (error) {
    await service.from('event_operational_job_runs').update({
      status: 'failed', finished_at: new Date().toISOString(), result_counts: {},
    }).eq('id', data.id);
    throw error;
  }
}
