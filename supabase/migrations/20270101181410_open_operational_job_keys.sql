-- The names of the jobs are limited by OPERATIONAL_JOBS in lib/events/operational-job.ts and only
-- service_role can write here, so a new job needs no migration. Without IF EXISTS: a wrong name must fail.
SET lock_timeout = '5s';

ALTER TABLE public.event_operational_job_runs DROP CONSTRAINT event_operational_job_runs_job_key_check;

-- Every job deletes its own runs older than 30 days.
GRANT DELETE ON public.event_operational_job_runs TO service_role;
