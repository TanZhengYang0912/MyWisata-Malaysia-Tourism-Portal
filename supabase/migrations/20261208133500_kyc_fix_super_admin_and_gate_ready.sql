-- Fix super_admin primary confirmation under service_role, preserve recently uploaded
-- liveness challenges when a draft upload fails and is deleted, backfill historical
-- approved MY_IC bindings as legacy_reserved, and open the KYC identity gate.

CREATE OR REPLACE FUNCTION app_private.schedule_kyc_liveness_purge_on_terminal_status()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'app_private', 'pg_temp'
AS $function$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.status = 'draft' THEN
      UPDATE app_private.kyc_liveness_challenges c
         SET status = CASE
               WHEN c.status = 'purged' THEN 'purged'
               WHEN c.status = 'bound'
                AND c.storage_path IS NOT NULL
                AND c.uploaded_at IS NOT NULL
                AND c.uploaded_at >= clock_timestamp() - interval '30 minutes'
                AND NOT EXISTS (
                  SELECT 1
                  FROM app_private.kyc_liveness_challenges other
                  WHERE other.user_id = c.user_id
                    AND other.id <> c.id
                    AND other.submission_id IS NULL
                    AND other.status IN ('issued', 'uploaded')
                )
               THEN 'uploaded'
               ELSE 'abandoned'
             END,
             submission_id = NULL,
             bound_at = CASE
               WHEN c.status = 'bound'
                AND c.storage_path IS NOT NULL
                AND c.uploaded_at IS NOT NULL
                AND c.uploaded_at >= clock_timestamp() - interval '30 minutes'
                AND NOT EXISTS (
                  SELECT 1
                  FROM app_private.kyc_liveness_challenges other
                  WHERE other.user_id = c.user_id
                    AND other.id <> c.id
                    AND other.submission_id IS NULL
                    AND other.status IN ('issued', 'uploaded')
                )
               THEN NULL
               ELSE c.bound_at
             END,
             purge_eligible_at = CASE
               WHEN c.status = 'bound'
                AND c.storage_path IS NOT NULL
                AND c.uploaded_at IS NOT NULL
                AND c.uploaded_at >= clock_timestamp() - interval '30 minutes'
                AND NOT EXISTS (
                  SELECT 1
                  FROM app_private.kyc_liveness_challenges other
                  WHERE other.user_id = c.user_id
                    AND other.id <> c.id
                    AND other.submission_id IS NULL
                    AND other.status IN ('issued', 'uploaded')
                )
               THEN clock_timestamp() + interval '2 hours'
               ELSE COALESCE(c.purge_eligible_at, clock_timestamp())
             END,
             updated_at = clock_timestamp()
       WHERE c.submission_id = OLD.id
         AND c.purged_at IS NULL;
      RETURN OLD;
    END IF;

    UPDATE app_private.kyc_liveness_challenges
       SET status = CASE WHEN status = 'purged' THEN 'purged' ELSE 'abandoned' END,
           submission_id = NULL,
           purge_eligible_at = COALESCE(purge_eligible_at, clock_timestamp()),
           updated_at = clock_timestamp()
     WHERE submission_id = OLD.id
       AND purged_at IS NULL;
    RETURN OLD;
  END IF;

  IF OLD.status IS DISTINCT FROM NEW.status
     AND NEW.status IN ('approved', 'rejected', 'withdrawn', 'superseded') THEN
    UPDATE app_private.kyc_liveness_challenges
       SET purge_eligible_at = COALESCE(purge_eligible_at, clock_timestamp()),
           updated_at = clock_timestamp()
     WHERE submission_id = NEW.id
       AND storage_path IS NOT NULL
       AND purged_at IS NULL;
  END IF;

  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION app_private.stage_kyc_identity_confirmation_v2(
  p_expected_actor_id uuid,
  p_expected_session_id uuid,
  p_submission_id uuid,
  p_review_version bigint,
  p_evidence_revision text,
  p_actual_document_type text,
  p_issuer_country text,
  p_identifier_kind text,
  p_confirmed_holder_name text,
  p_confirmed_number_hmac text,
  p_source text,
  p_observation_id uuid,
  p_document_access_refs uuid[],
  p_reason_code text,
  p_reason_detail text,
  p_risk_level text,
  p_purpose text,
  p_ttl_seconds integer,
  p_liveness_access_ref uuid DEFAULT NULL::uuid,
  p_liveness_verified boolean DEFAULT false
)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'app_private', 'pg_temp'
AS $function$
DECLARE
  v_id uuid;
  v_case public.kyc_submissions%ROWTYPE;
  v_ttl integer;
  v_required_count integer;
  v_viewed_count integer;
  v_liveness_challenge_id uuid := NULL;
BEGIN
  IF auth.role() <> 'service_role' THEN RAISE EXCEPTION 'service_role_required'; END IF;
  SELECT confirmation_ttl_seconds INTO v_ttl FROM app_private.kyc_identity_control WHERE singleton;
  IF v_ttl IS NULL OR p_ttl_seconds IS DISTINCT FROM v_ttl THEN RAISE EXCEPTION 'confirmation_ttl_unconfigured'; END IF;
  SELECT * INTO v_case FROM public.kyc_submissions WHERE id = p_submission_id FOR UPDATE;
  IF NOT FOUND OR v_case.status <> 'pending' OR v_case.review_version <> p_review_version THEN RAISE EXCEPTION 'kyc_case_changed'; END IF;
  IF app_private.kyc_evidence_revision(p_submission_id) IS DISTINCT FROM p_evidence_revision THEN RAISE EXCEPTION 'kyc_evidence_changed'; END IF;

  v_required_count := CASE WHEN v_case.document_type = 'passport' THEN 1 ELSE 2 END;
  SELECT count(DISTINCT a.after_data ->> 'side')
    INTO v_viewed_count
    FROM public.audit_logs a
   WHERE a.id = ANY(coalesce(p_document_access_refs, '{}'))
     AND a.actor_id = p_expected_actor_id
     AND a.action = 'kyc.document_viewed'
     AND a.entity_type = 'kyc_submission'
     AND a.entity_id = p_submission_id
     AND a.after_data ->> 'evidence_revision' = p_evidence_revision
     AND a.after_data ->> 'side' IN ('front', 'back')
     AND (v_case.document_type <> 'passport' OR a.after_data ->> 'side' = 'front');
  IF cardinality(coalesce(p_document_access_refs, '{}')) <> v_required_count OR v_viewed_count <> v_required_count THEN
    RAISE EXCEPTION 'kyc_document_review_evidence_required';
  END IF;

  IF v_case.liveness_required THEN
    IF NOT coalesce(p_liveness_verified, false) OR p_liveness_access_ref IS NULL THEN
      RAISE EXCEPTION 'kyc_liveness_review_evidence_required';
    END IF;
    SELECT c.id
      INTO v_liveness_challenge_id
      FROM app_private.kyc_liveness_challenges c
     WHERE c.submission_id = p_submission_id
       AND c.status = 'bound'
       AND c.purge_claimed_at IS NULL
       AND c.purged_at IS NULL;
    IF NOT FOUND THEN RAISE EXCEPTION 'kyc_liveness_review_evidence_required'; END IF;

    IF NOT EXISTS (
      SELECT 1 FROM public.audit_logs a
       WHERE a.id = p_liveness_access_ref
         AND a.actor_id = p_expected_actor_id
         AND a.action = 'kyc.liveness_video_viewed'
         AND a.entity_type = 'kyc_submission'
         AND a.entity_id = p_submission_id
         AND a.after_data ->> 'evidence_revision' = p_evidence_revision
         AND a.after_data ->> 'challenge_id' = v_liveness_challenge_id::text
    ) THEN
      RAISE EXCEPTION 'kyc_liveness_review_evidence_required';
    END IF;
  END IF;

  -- stage_kyc_identity_confirmation_v2 runs under service_role where auth.uid() is NULL,
  -- so global super_admin eligibility must be verified against p_expected_actor_id.
  IF p_purpose = 'primary'
     AND v_case.assigned_to IS DISTINCT FROM p_expected_actor_id
     AND NOT EXISTS (
       SELECT 1
       FROM public.users u
       JOIN public.user_roles ur ON ur.user_id = u.id
       JOIN public.roles r ON r.id = ur.role_id
       WHERE u.id = p_expected_actor_id
         AND u.status = 'active'
         AND r.name = 'super_admin'
         AND ur.vendor_id IS NULL
         AND ur.outlet_id IS NULL
     ) THEN
    RAISE EXCEPTION 'kyc_not_assigned';
  END IF;
  IF p_purpose = 'independent_second' AND NOT EXISTS (
    SELECT 1 FROM app_private.kyc_review_countersign_authorizations a
     WHERE a.submission_id = p_submission_id AND a.review_version = p_review_version AND a.evidence_revision = p_evidence_revision
       AND a.primary_actor_id = v_case.assigned_to AND a.secondary_actor_id = p_expected_actor_id AND a.expires_at > clock_timestamp()
  ) THEN
    RAISE EXCEPTION 'kyc_countersign_not_authorized';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM auth.sessions s WHERE s.id = p_expected_session_id AND s.user_id = p_expected_actor_id AND (s.not_after IS NULL OR s.not_after > clock_timestamp())
  ) OR NOT public.has_staff_permission(p_expected_actor_id, 'admin.kyc.review') THEN
    RAISE EXCEPTION 'reviewer_session_unavailable';
  END IF;
  IF p_source = 'manual' AND (
    p_reason_code IS NULL OR p_reason_code NOT IN (
      'ocr_number_mismatch', 'ocr_name_mismatch', 'ocr_unavailable', 'ocr_unreadable',
      'ocr_source_unavailable', 'ocr_viz_incomplete', 'ocr_transcription_error',
      'legacy_resolution', 'identity_replacement'
    )
  ) THEN
    RAISE EXCEPTION 'kyc_manual_reason_required';
  END IF;

  INSERT INTO app_private.kyc_review_confirmations(
    expected_actor_id, expected_session_id, submission_id, review_version, evidence_revision,
    actual_document_type, issuer_country, identifier_kind, confirmed_holder_name, confirmed_number_hmac,
    hash_version, source, observation_id, document_access_refs, reason_code, reason_detail, risk_level,
    purpose, expires_at, liveness_access_ref, liveness_challenge_id, liveness_verified
  )
  VALUES (
    p_expected_actor_id, p_expected_session_id, p_submission_id, p_review_version, p_evidence_revision,
    p_actual_document_type, upper(p_issuer_country), p_identifier_kind, btrim(p_confirmed_holder_name), p_confirmed_number_hmac,
    'hmac_sha256_v1', p_source, p_observation_id, coalesce(p_document_access_refs, '{}'), p_reason_code,
    nullif(btrim(p_reason_detail), ''), p_risk_level, p_purpose, clock_timestamp() + make_interval(secs => p_ttl_seconds),
    CASE WHEN v_case.liveness_required THEN p_liveness_access_ref ELSE NULL END,
    v_liveness_challenge_id,
    CASE WHEN v_case.liveness_required THEN true ELSE false END
  )
  ON CONFLICT (submission_id, review_version, evidence_revision, purpose, expected_actor_id) WHERE purpose <> 'resolution'
  DO UPDATE SET
    expected_session_id = EXCLUDED.expected_session_id,
    actor_id = NULL,
    session_id = NULL,
    attested_aal = NULL,
    attested_at = NULL,
    consumed_at = NULL,
    consumed_xid = NULL,
    invalidated_at = NULL,
    actual_document_type = EXCLUDED.actual_document_type,
    issuer_country = EXCLUDED.issuer_country,
    identifier_kind = EXCLUDED.identifier_kind,
    confirmed_holder_name = EXCLUDED.confirmed_holder_name,
    confirmed_number_hmac = EXCLUDED.confirmed_number_hmac,
    source = EXCLUDED.source,
    observation_id = EXCLUDED.observation_id,
    document_access_refs = EXCLUDED.document_access_refs,
    reason_code = EXCLUDED.reason_code,
    reason_detail = EXCLUDED.reason_detail,
    risk_level = EXCLUDED.risk_level,
    expires_at = EXCLUDED.expires_at,
    liveness_access_ref = EXCLUDED.liveness_access_ref,
    liveness_challenge_id = EXCLUDED.liveness_challenge_id,
    liveness_verified = EXCLUDED.liveness_verified
  RETURNING id INTO v_id;

  RETURN v_id;
END;
$function$;

WITH legacy_owner_counts AS (
  SELECT
    s.ic_hash_version,
    s.ic_hash,
    count(DISTINCT s.user_id) AS distinct_owners
  FROM public.kyc_submissions s
  WHERE s.status = 'approved'
    AND s.document_type IN ('national_id', 'driving_license')
    AND s.ic_hash_version = 'hmac_sha256_v1'
    AND s.ic_hash ~ '^[0-9a-f]{64}$'
  GROUP BY s.ic_hash_version, s.ic_hash
),
legacy_candidates AS (
  SELECT
    s.id,
    s.user_id,
    s.ic_hash_version,
    s.ic_hash,
    loc.distinct_owners,
    row_number() OVER (
      PARTITION BY s.ic_hash_version, s.ic_hash
      ORDER BY s.created_at DESC, s.id DESC
    ) AS rn
  FROM public.kyc_submissions s
  JOIN legacy_owner_counts loc
    ON loc.ic_hash_version = s.ic_hash_version
   AND loc.ic_hash = s.ic_hash
  WHERE s.status = 'approved'
    AND s.document_type IN ('national_id', 'driving_license')
    AND s.ic_hash_version = 'hmac_sha256_v1'
    AND s.ic_hash ~ '^[0-9a-f]{64}$'
)
INSERT INTO app_private.kyc_identity_bindings (
  identity_scope,
  hash_version,
  document_number_hmac,
  owner_user_id,
  current_verified_submission_id,
  state
)
SELECT
  'MY_IC',
  lc.ic_hash_version,
  lc.ic_hash,
  lc.user_id,
  lc.id,
  CASE WHEN lc.distinct_owners > 1 THEN 'legacy_conflict' ELSE 'legacy_reserved' END
FROM legacy_candidates lc
WHERE lc.rn = 1
ON CONFLICT (identity_scope, hash_version, document_number_hmac) DO NOTHING;

INSERT INTO app_private.kyc_identity_control (
  singleton,
  status,
  confirmation_ttl_seconds,
  coverage_epoch,
  updated_at
)
VALUES (true, 'ready', 600, 1, clock_timestamp())
ON CONFLICT (singleton) DO UPDATE SET
  status = 'ready',
  confirmation_ttl_seconds = COALESCE(app_private.kyc_identity_control.confirmation_ttl_seconds, 600),
  coverage_epoch = GREATEST(app_private.kyc_identity_control.coverage_epoch, 1),
  updated_at = clock_timestamp();
