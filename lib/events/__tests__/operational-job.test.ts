import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getLateJobs, runEventOperationalJob } from '../operational-job';
import type { SupabaseClient } from '@supabase/supabase-js';

it('does not execute a financial sweep when its durable start record fails', async () => {
  const execute=vi.fn();
  const builder={select:()=>builder,single:async()=>({data:null,error:{message:'unavailable'}})};
  const service={from:()=>({insert:()=>builder})} as unknown as SupabaseClient;
  await expect(runEventOperationalJob(service,'process_event_refunds',execute)).rejects.toThrow('job_record_unavailable');
  expect(execute).not.toHaveBeenCalled();
});

describe('durable run completion',()=>{
 it('records failures without storing raw provider payloads',async()=>{
  const update=vi.fn(()=>({eq:async()=>({error:null})}));
  const builder={select:()=>builder,single:async()=>({data:{id:'run'},error:null})};
  const service={from:()=>({insert:()=>builder,update})} as unknown as SupabaseClient;
  await expect(runEventOperationalJob(service,'process_event_refunds',async()=>{throw new Error('private provider payload')})).rejects.toThrow();
  expect(update).toHaveBeenCalledWith(expect.objectContaining({status:'failed',result_counts:{}}));
  expect(JSON.stringify(update.mock.calls)).not.toContain('private provider payload');
 });
});

describe('old runs', () => {
  const now = Date.parse('2027-01-02T12:00:00Z');
  beforeEach(() => { vi.useFakeTimers({ now }); });
  afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

  function jobTable(deleteError: { message: string } | null = null) {
    const lt = vi.fn(async () => ({ error: deleteError }));
    const eq = vi.fn(() => ({ lt }));
    const remove = vi.fn(() => ({ eq }));
    const update = vi.fn((_values: Record<string, unknown>) => ({ eq: async () => ({ error: null }) }));
    const builder = { select: () => builder, single: async () => ({ data: { id: 'run' }, error: null }) };
    return { service: { from: () => ({ insert: () => builder, update, delete: remove }) } as unknown as SupabaseClient, remove, eq, lt, update };
  }

  it('deletes runs of its own job older than 30 days after a success', async () => {
    const { service, remove, eq, lt } = jobTable();
    await runEventOperationalJob(service, 'vendor_suspension_deadlines', async () => ({ released: 0 }));
    expect(remove).toHaveBeenCalledOnce();
    expect(eq).toHaveBeenCalledWith('job_key', 'vendor_suspension_deadlines');
    expect(lt).toHaveBeenCalledWith('started_at', '2026-12-03T12:00:00.000Z');
  });

  it('keeps the job successful when the old runs cannot be deleted', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const { service, update } = jobTable({ message: 'permission denied' });
    await expect(runEventOperationalJob(service, 'process_event_refunds', async () => ({ processed: 1 }))).resolves.toEqual({ processed: 1 });
    expect(update.mock.calls.map(([values]) => values.status)).toEqual(['succeeded']);
  });

  it('deletes nothing after a failure', async () => {
    const { service, remove } = jobTable();
    await expect(runEventOperationalJob(service, 'process_event_refunds', async () => { throw new Error('down'); })).rejects.toThrow('down');
    expect(remove).not.toHaveBeenCalled();
  });
});

describe('late jobs', () => {
  const now = Date.parse('2027-01-02T12:00:00Z');
  const minutesAgo = (minutes: number) => new Date(now - minutes * 60_000).toISOString();
  beforeEach(() => { vi.useFakeTimers({ now }); });
  afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); });

  type Run = { job_key: string; status: string; started_at: string };
  /** Answers like the table would, from the filters the code sends. */
  function runsTable(runs: Run[], error: { message: string } | null = null) {
    const query = (rows: Run[]) => ({
      select: () => query(rows),
      eq: (column: keyof Run, value: string) => query(rows.filter((row) => row[column] === value)),
      gte: (column: keyof Run, value: string) => query(rows.filter((row) => row[column] >= value)),
      limit: async (count: number) => (error ? { data: null, error } : { data: rows.slice(0, count), error: null }),
    });
    return { from: () => query(runs) } as unknown as SupabaseClient;
  }
  const healthy: Run[] = [
    { job_key: 'expire_checkout_sessions', status: 'succeeded', started_at: minutesAgo(1) },
    { job_key: 'process_event_refunds', status: 'succeeded', started_at: minutesAgo(4) },
  ];
  const deadlines = (...runs: Array<[status: string, minutes: number]>) => [
    ...healthy, ...runs.map(([status, minutes]) => ({ job_key: 'vendor_suspension_deadlines', status, started_at: minutesAgo(minutes) })),
  ];

  it.each([
    ['healthy', deadlines(['succeeded', 3]), []],
    ['one failure between two successes', deadlines(['succeeded', 1], ['failed', 6], ['succeeded', 11]), []],
    ['never run', deadlines(), ['vendor_suspension_deadlines']],
    ['failing every time', deadlines(['failed', 1], ['failed', 6], ['failed', 11], ['succeeded', 16]), ['vendor_suspension_deadlines']],
    ['hanging in running', deadlines(['running', 2], ['succeeded', 20]), ['vendor_suspension_deadlines']],
  ])('judges a job that is %s', async (_case, runs, late) => {
    await expect(getLateJobs(runsTable(runs))).resolves.toEqual(late);
  });

  it('uses the age that the report uses', async () => {
    vi.stubEnv('EVENT_JOB_MAX_AGE_MINUTES', '30');
    await expect(getLateJobs(runsTable(deadlines(['succeeded', 20])))).resolves.toEqual([]);
  });

  it('never reads a failed query as on time or late', async () => {
    await expect(getLateJobs(runsTable([], { message: 'down' }))).rejects.toThrow('job_runs_unavailable');
  });
});
