-- 20261224000000 (two-sided passports) replaced kyc_evidence_revision with a version that left out the
-- liveness video, so a missing or swapped video no longer changed the reviewed evidence. This restores the
-- liveness binding and accepts a passport with front and back, or with the front only (older applications).
-- The hash is computed as before, so revisions already stored stay valid.
CREATE OR REPLACE FUNCTION app_private.kyc_evidence_revision(p_submission uuid)
RETURNS text
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, app_private, pg_temp
AS $$
DECLARE
  v_doc_type text;
  v_liveness_required boolean;
  v_doc_hash text;
  v_liveness_id uuid;
  v_liveness_sha text;
BEGIN
  SELECT s.document_type, s.liveness_required
    INTO v_doc_type, v_liveness_required
    FROM public.kyc_submissions s
   WHERE s.id = p_submission;
  IF NOT FOUND THEN RETURN NULL; END IF;

  SELECT CASE WHEN bool_and(d.purge_claimed_at IS NULL) AND (
      (v_doc_type = 'passport' AND count(*) = 1 AND bool_and(d.side = 'front'))
      OR (count(*) = 2 AND count(DISTINCT d.side) = 2)
    )
    THEN md5(string_agg(d.id::text || ':' || d.side, ',' ORDER BY d.side, d.id))
  END
  INTO v_doc_hash
  FROM public.kyc_submission_documents d
  WHERE d.submission_id = p_submission;

  IF v_doc_hash IS NULL THEN RETURN NULL; END IF;
  IF NOT v_liveness_required THEN RETURN v_doc_hash; END IF;

  SELECT c.id, c.sha256
    INTO v_liveness_id, v_liveness_sha
    FROM app_private.kyc_liveness_challenges c
   WHERE c.submission_id = p_submission
     AND c.status = 'bound'
     AND c.storage_path IS NOT NULL
     AND c.purge_claimed_at IS NULL
     AND c.purged_at IS NULL;
  IF NOT FOUND THEN RETURN NULL; END IF;

  RETURN md5(v_doc_hash || ':liveness:' || v_liveness_id::text || ':' || v_liveness_sha);
END;
$$;
REVOKE ALL ON FUNCTION app_private.kyc_evidence_revision(uuid) FROM PUBLIC, anon, authenticated, service_role;
