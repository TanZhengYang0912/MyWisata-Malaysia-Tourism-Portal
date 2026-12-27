-- Standalone KYC OCR job queue table and atomic claim RPC.
-- Enables decoupling Tesseract OCR off the Hostinger web process with zero
-- Supabase Storage Image Transformations usage (workers download raw objects).

CREATE TABLE IF NOT EXISTS public.kyc_ocr_jobs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  draft_id uuid NOT NULL,
  document_type text NOT NULL CHECK (document_type IN ('national_id', 'passport', 'driving_license')),
  front_path text NOT NULL,
  back_path text,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'processing', 'completed', 'failed')),
  result_holder_name text,
  result_document_number text,
  result_expiry_date text,
  result_confidence double precision,
  result_provider_model text,
  result_status text,
  failure_code text,
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  max_attempts integer NOT NULL DEFAULT 3 CHECK (max_attempts >= 1 AND max_attempts <= 10),
  locked_until timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS kyc_ocr_jobs_claim_idx
  ON public.kyc_ocr_jobs (status, locked_until, created_at)
  WHERE status IN ('pending', 'processing');

CREATE INDEX IF NOT EXISTS kyc_ocr_jobs_user_idx
  ON public.kyc_ocr_jobs (user_id, created_at DESC);

ALTER TABLE public.kyc_ocr_jobs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS kyc_ocr_jobs_owner_select ON public.kyc_ocr_jobs;
CREATE POLICY kyc_ocr_jobs_owner_select
  ON public.kyc_ocr_jobs
  FOR SELECT
  TO authenticated
  USING (auth.uid() = user_id);

REVOKE ALL ON TABLE public.kyc_ocr_jobs FROM PUBLIC, anon, authenticated;
GRANT SELECT (id, user_id, draft_id, document_type, status, result_holder_name, result_document_number, result_expiry_date, result_confidence, result_provider_model, result_status, failure_code, attempts, created_at, updated_at)
  ON TABLE public.kyc_ocr_jobs TO authenticated;
GRANT ALL ON TABLE public.kyc_ocr_jobs TO service_role;

CREATE OR REPLACE FUNCTION public.claim_next_kyc_ocr_job(p_lease_seconds integer DEFAULT 60)
RETURNS SETOF public.kyc_ocr_jobs
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_lease_seconds integer := GREATEST(10, LEAST(COALESCE(p_lease_seconds, 60), 300));
BEGIN
  RETURN QUERY
  WITH candidate AS (
    SELECT j.id
    FROM public.kyc_ocr_jobs j
    WHERE j.attempts < j.max_attempts
      AND (
        j.status = 'pending'
        OR (j.status = 'processing' AND j.locked_until IS NOT NULL AND j.locked_until < now())
      )
    ORDER BY j.created_at ASC
    LIMIT 1
    FOR UPDATE SKIP LOCKED
  )
  UPDATE public.kyc_ocr_jobs j
  SET status = 'processing',
      attempts = j.attempts + 1,
      locked_until = now() + make_interval(secs => v_lease_seconds),
      updated_at = now()
  FROM candidate
  WHERE j.id = candidate.id
  RETURNING j.*;
END;
$$;

REVOKE ALL ON FUNCTION public.claim_next_kyc_ocr_job(integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_next_kyc_ocr_job(integer) TO service_role;
