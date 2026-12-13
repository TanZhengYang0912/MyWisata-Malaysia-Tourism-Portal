-- Challenge-response live video verification for KYC submissions.
-- Integrates with existing AAL2 MFA, JIT service operation tickets, mandatory
-- evidence viewing proof, dual-reviewer confirmation, immutable review events,
-- and bounded evidence purging.

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'kyc-liveness-videos',
  'kyc-liveness-videos',
  false,
  4194304,
  ARRAY['video/webm', 'video/mp4']
)
ON CONFLICT (id) DO UPDATE
SET public = false,
    file_size_limit = EXCLUDED.file_size_limit,
    allowed_mime_types = EXCLUDED.allowed_mime_types;

DROP POLICY IF EXISTS kyc_liveness_videos_server_only ON storage.objects;
CREATE POLICY kyc_liveness_videos_server_only
  ON storage.objects
  AS RESTRICTIVE
  FOR ALL
  TO anon, authenticated
  USING (bucket_id <> 'kyc-liveness-videos')
  WITH CHECK (bucket_id <> 'kyc-liveness-videos');

CREATE TABLE app_private.kyc_liveness_challenges (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  submission_id uuid REFERENCES public.kyc_submissions(id) ON DELETE SET NULL,
  challenge_version text NOT NULL DEFAULT 'v1' CHECK (challenge_version ~ '^[a-z0-9._-]{1,32}$'),
  prompt_steps jsonb NOT NULL CHECK (jsonb_typeof(prompt_steps) = 'array' AND jsonb_array_length(prompt_steps) BETWEEN 2 AND 4),
  status text NOT NULL CHECK (status IN ('issued', 'uploaded', 'bound', 'expired', 'abandoned', 'purged')),
  expires_at timestamptz NOT NULL,
  uploaded_at timestamptz,
  bound_at timestamptz,
  storage_path text,
  mime_type text CHECK (mime_type IS NULL OR mime_type IN ('video/webm', 'video/mp4')),
  byte_size integer CHECK (byte_size IS NULL OR (byte_size > 0 AND byte_size <= 8388608)),
  duration_ms integer CHECK (duration_ms IS NULL OR duration_ms BETWEEN 2000 AND 15000),
  sha256 text CHECK (sha256 IS NULL OR sha256 ~ '^[a-f0-9]{64}$'),
  purge_eligible_at timestamptz,
  purge_claimed_at timestamptz,
  purged_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CHECK (expires_at > created_at),
  CHECK (status <> 'bound' OR (submission_id IS NOT NULL AND storage_path IS NOT NULL AND sha256 IS NOT NULL AND mime_type IS NOT NULL))
);

CREATE UNIQUE INDEX kyc_liveness_one_active_unbound_per_user
  ON app_private.kyc_liveness_challenges(user_id)
  WHERE status IN ('issued', 'uploaded') AND submission_id IS NULL;

CREATE UNIQUE INDEX kyc_liveness_one_bound_per_submission
  ON app_private.kyc_liveness_challenges(submission_id)
  WHERE submission_id IS NOT NULL AND status IN ('bound', 'purged');

CREATE INDEX kyc_liveness_purge_due_idx
  ON app_private.kyc_liveness_challenges(purge_eligible_at, id)
  WHERE storage_path IS NOT NULL AND purged_at IS NULL;

ALTER TABLE app_private.kyc_liveness_challenges ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON app_private.kyc_liveness_challenges FROM PUBLIC, anon, authenticated, service_role;

ALTER TABLE public.kyc_submissions
  ADD COLUMN IF NOT EXISTS liveness_required boolean NOT NULL DEFAULT false;

ALTER TABLE app_private.kyc_review_confirmations
  ADD COLUMN IF NOT EXISTS liveness_access_ref uuid,
  ADD COLUMN IF NOT EXISTS liveness_challenge_id uuid REFERENCES app_private.kyc_liveness_challenges(id),
  ADD COLUMN IF NOT EXISTS liveness_verified boolean NOT NULL DEFAULT false;

-- Extend JIT ticket constraints to support audited liveness video viewing.
DO $tickets$
DECLARE
  v_constraint record;
BEGIN
  FOR v_constraint IN
    SELECT conname
    FROM pg_constraint
    WHERE conrelid = 'app_private.kyc_service_operation_tickets'::regclass
      AND contype = 'c'
      AND (
        pg_get_constraintdef(oid) LIKE '%document.view%'
        OR pg_get_constraintdef(oid) LIKE '%confirmation.lookup%'
      )
  LOOP
    EXECUTE format('ALTER TABLE app_private.kyc_service_operation_tickets DROP CONSTRAINT %I', v_constraint.conname);
  END LOOP;
END;
$tickets$;

ALTER TABLE app_private.kyc_service_operation_tickets
  ADD CONSTRAINT kyc_service_operation_tickets_action_check
  CHECK (action IN ('document.view', 'liveness.view', 'confirmation.stage', 'confirmation.lookup', 'resolution.confirmation.stage', 'evidence.revision')),
  ADD CONSTRAINT kyc_service_operation_tickets_shape_check
  CHECK (
    (action = 'document.view' AND side IS NOT NULL AND target_id IS NULL AND purpose IS NULL)
    OR (action = 'resolution.confirmation.stage' AND side IS NULL AND target_id IS NOT NULL AND purpose IS NOT NULL)
    OR (action = 'confirmation.stage' AND side IS NULL AND target_id IS NULL AND purpose IS NOT NULL)
    OR (action IN ('liveness.view', 'confirmation.lookup', 'evidence.revision') AND side IS NULL AND target_id IS NULL AND purpose IS NULL)
  );

-- Include bound liveness video revision in the deterministic evidence hash
-- whenever liveness_required is true; legacy rows preserve their exact hash.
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
      OR (v_doc_type <> 'passport' AND count(*) = 2 AND count(DISTINCT d.side) = 2)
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

-- Immediately schedule raw liveness video deletion on terminal review states
-- or draft abandonment so biometric footage is not retained unnecessarily.
CREATE OR REPLACE FUNCTION app_private.schedule_kyc_liveness_purge_on_terminal_status()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, app_private, pg_temp
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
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
$$;
REVOKE ALL ON FUNCTION app_private.schedule_kyc_liveness_purge_on_terminal_status() FROM PUBLIC, anon, authenticated, service_role;

DROP TRIGGER IF EXISTS kyc_liveness_purge_on_terminal_status ON public.kyc_submissions;
CREATE TRIGGER kyc_liveness_purge_on_terminal_status
  AFTER UPDATE OF status ON public.kyc_submissions
  FOR EACH ROW
  EXECUTE FUNCTION app_private.schedule_kyc_liveness_purge_on_terminal_status();

DROP TRIGGER IF EXISTS kyc_liveness_purge_on_submission_delete ON public.kyc_submissions;
CREATE TRIGGER kyc_liveness_purge_on_submission_delete
  BEFORE DELETE ON public.kyc_submissions
  FOR EACH ROW
  EXECUTE FUNCTION app_private.schedule_kyc_liveness_purge_on_terminal_status();

-- Issue or reuse an active visual liveness challenge for a customer.
CREATE OR REPLACE FUNCTION app_private.issue_kyc_liveness_challenge(
  p_user_id uuid,
  p_prompt_steps jsonb,
  p_ttl_seconds integer DEFAULT 180,
  p_force_new boolean DEFAULT false
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, app_private, pg_temp
AS $$
DECLARE
  v_existing app_private.kyc_liveness_challenges%ROWTYPE;
  v_created app_private.kyc_liveness_challenges%ROWTYPE;
BEGIN
  IF auth.role() <> 'service_role' OR p_user_id IS NULL
     OR p_prompt_steps IS NULL OR jsonb_typeof(p_prompt_steps) <> 'array'
     OR jsonb_array_length(p_prompt_steps) NOT BETWEEN 2 AND 4
     OR p_ttl_seconds IS NULL OR p_ttl_seconds NOT BETWEEN 60 AND 600 THEN
    RAISE EXCEPTION 'invalid_kyc_liveness_challenge';
  END IF;

  IF NOT EXISTS (SELECT 1 FROM public.users u WHERE u.id = p_user_id AND u.status = 'active') THEN
    RAISE EXCEPTION 'user_not_active';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended('kyc-liveness-user:' || p_user_id::text, 91427));

  -- Expire stale issued challenges and schedule abandonment purge for stale uploads.
  UPDATE app_private.kyc_liveness_challenges
     SET status = CASE WHEN storage_path IS NULL THEN 'expired' ELSE 'abandoned' END,
         purge_eligible_at = CASE WHEN storage_path IS NOT NULL THEN COALESCE(purge_eligible_at, clock_timestamp()) ELSE purge_eligible_at END,
         updated_at = clock_timestamp()
   WHERE user_id = p_user_id
     AND submission_id IS NULL
     AND status IN ('issued', 'uploaded')
     AND (expires_at <= clock_timestamp() OR p_force_new);

  IF NOT p_force_new THEN
    SELECT *
      INTO v_existing
      FROM app_private.kyc_liveness_challenges
     WHERE user_id = p_user_id
       AND submission_id IS NULL
       AND status = 'issued'
       AND expires_at > clock_timestamp()
     LIMIT 1;
    IF FOUND THEN
      RETURN jsonb_build_object(
        'challengeId', v_existing.id,
        'challengeVersion', v_existing.challenge_version,
        'promptSteps', v_existing.prompt_steps,
        'expiresAt', v_existing.expires_at,
        'reused', true
      );
    END IF;

    -- If the user has an active uploaded challenge, abandon it only when starting a fresh challenge.
    UPDATE app_private.kyc_liveness_challenges
       SET status = 'abandoned',
           purge_eligible_at = COALESCE(purge_eligible_at, clock_timestamp()),
           updated_at = clock_timestamp()
     WHERE user_id = p_user_id
       AND submission_id IS NULL
       AND status = 'uploaded';
  END IF;

  INSERT INTO app_private.kyc_liveness_challenges(user_id, prompt_steps, status, expires_at)
  VALUES (p_user_id, p_prompt_steps, 'issued', clock_timestamp() + make_interval(secs => p_ttl_seconds))
  RETURNING * INTO v_created;

  RETURN jsonb_build_object(
    'challengeId', v_created.id,
    'challengeVersion', v_created.challenge_version,
    'promptSteps', v_created.prompt_steps,
    'expiresAt', v_created.expires_at,
    'reused', false
  );
END;
$$;
REVOKE ALL ON FUNCTION app_private.issue_kyc_liveness_challenge(uuid, jsonb, integer, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION app_private.issue_kyc_liveness_challenge(uuid, jsonb, integer, boolean) TO service_role;

CREATE OR REPLACE FUNCTION public.issue_kyc_liveness_challenge(
  p_user_id uuid,
  p_prompt_steps jsonb,
  p_ttl_seconds integer DEFAULT 180,
  p_force_new boolean DEFAULT false
) RETURNS jsonb
LANGUAGE sql
SECURITY INVOKER
SET search_path = public, app_private, pg_temp
AS $$
  SELECT app_private.issue_kyc_liveness_challenge($1, $2, $3, $4);
$$;
REVOKE ALL ON FUNCTION public.issue_kyc_liveness_challenge(uuid, jsonb, integer, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.issue_kyc_liveness_challenge(uuid, jsonb, integer, boolean) TO service_role;

-- Attach a server-validated video upload to an issued challenge.
CREATE OR REPLACE FUNCTION app_private.attach_kyc_liveness_upload(
  p_user_id uuid,
  p_challenge_id uuid,
  p_storage_path text,
  p_mime_type text,
  p_byte_size integer,
  p_duration_ms integer,
  p_sha256 text
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, app_private, pg_temp
AS $$
DECLARE
  v_row app_private.kyc_liveness_challenges%ROWTYPE;
BEGIN
  IF auth.role() <> 'service_role' OR p_user_id IS NULL OR p_challenge_id IS NULL
     OR p_storage_path IS NULL
     OR p_storage_path !~ ('^' || p_user_id::text || '/challenges/' || p_challenge_id::text || '/[0-9a-f-]{36}\.(webm|mp4)$')
     OR p_mime_type NOT IN ('video/webm', 'video/mp4')
     OR p_byte_size IS NULL OR p_byte_size <= 0 OR p_byte_size > 8388608
     OR p_duration_ms IS NULL OR p_duration_ms NOT BETWEEN 2000 AND 15000
     OR p_sha256 IS NULL OR p_sha256 !~ '^[a-f0-9]{64}$' THEN
    RAISE EXCEPTION 'invalid_kyc_liveness_upload';
  END IF;

  SELECT *
    INTO v_row
    FROM app_private.kyc_liveness_challenges
   WHERE id = p_challenge_id
     AND user_id = p_user_id
     AND submission_id IS NULL
   FOR UPDATE;

  IF NOT FOUND THEN RAISE EXCEPTION 'kyc_liveness_challenge_not_found'; END IF;

  -- Idempotent replay of the exact same video bytes on an already-uploaded challenge.
  IF v_row.status = 'uploaded' AND v_row.sha256 = p_sha256 THEN
    RETURN jsonb_build_object(
      'challengeId', v_row.id,
      'status', v_row.status,
      'mimeType', v_row.mime_type,
      'byteSize', v_row.byte_size,
      'durationMs', v_row.duration_ms,
      'replayed', true,
      'storagePathToDiscard', CASE WHEN v_row.storage_path IS DISTINCT FROM p_storage_path THEN p_storage_path ELSE NULL END
    );
  END IF;

  IF v_row.status <> 'issued' THEN RAISE EXCEPTION 'kyc_liveness_challenge_already_used'; END IF;
  IF v_row.expires_at <= clock_timestamp() THEN
    UPDATE app_private.kyc_liveness_challenges
       SET status = 'expired', updated_at = clock_timestamp()
     WHERE id = v_row.id;
    RAISE EXCEPTION 'kyc_liveness_challenge_expired';
  END IF;

  UPDATE app_private.kyc_liveness_challenges
     SET status = 'uploaded',
         uploaded_at = clock_timestamp(),
         storage_path = p_storage_path,
         mime_type = p_mime_type,
         byte_size = p_byte_size,
         duration_ms = p_duration_ms,
         sha256 = p_sha256,
         purge_eligible_at = clock_timestamp() + interval '2 hours',
         updated_at = clock_timestamp()
   WHERE id = v_row.id;

  RETURN jsonb_build_object(
    'challengeId', v_row.id,
    'status', 'uploaded',
    'mimeType', p_mime_type,
    'byteSize', p_byte_size,
    'durationMs', p_duration_ms,
    'replayed', false
  );
END;
$$;
REVOKE ALL ON FUNCTION app_private.attach_kyc_liveness_upload(uuid, uuid, text, text, integer, integer, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION app_private.attach_kyc_liveness_upload(uuid, uuid, text, text, integer, integer, text) TO service_role;

CREATE OR REPLACE FUNCTION public.attach_kyc_liveness_upload(
  p_user_id uuid,
  p_challenge_id uuid,
  p_storage_path text,
  p_mime_type text,
  p_byte_size integer,
  p_duration_ms integer,
  p_sha256 text
) RETURNS jsonb
LANGUAGE sql
SECURITY INVOKER
SET search_path = public, app_private, pg_temp
AS $$
  SELECT app_private.attach_kyc_liveness_upload($1, $2, $3, $4, $5, $6, $7);
$$;
REVOKE ALL ON FUNCTION public.attach_kyc_liveness_upload(uuid, uuid, text, text, integer, integer, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.attach_kyc_liveness_upload(uuid, uuid, text, text, integer, integer, text) TO service_role;

-- Bind a verified uploaded liveness video atomically to a draft KYC submission.
CREATE OR REPLACE FUNCTION app_private.bind_kyc_liveness_challenge_to_submission(
  p_submission_id uuid,
  p_challenge_id uuid,
  p_owner_user_id uuid
) RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, app_private, pg_temp
AS $$
DECLARE
  v_submission public.kyc_submissions%ROWTYPE;
  v_challenge app_private.kyc_liveness_challenges%ROWTYPE;
BEGIN
  IF auth.role() <> 'service_role' OR p_submission_id IS NULL OR p_challenge_id IS NULL OR p_owner_user_id IS NULL THEN
    RAISE EXCEPTION 'service_role_required';
  END IF;

  SELECT *
    INTO v_submission
    FROM public.kyc_submissions
   WHERE id = p_submission_id
     AND user_id = p_owner_user_id
     AND status = 'draft'
   FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'draft_not_found'; END IF;

  SELECT *
    INTO v_challenge
    FROM app_private.kyc_liveness_challenges
   WHERE id = p_challenge_id
     AND user_id = p_owner_user_id
   FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'kyc_liveness_challenge_not_found'; END IF;

  IF v_challenge.status = 'bound' AND v_challenge.submission_id = p_submission_id THEN
    UPDATE public.kyc_submissions SET liveness_required = true WHERE id = p_submission_id;
    RETURN true;
  END IF;

  IF v_challenge.status <> 'uploaded' OR v_challenge.submission_id IS NOT NULL
     OR v_challenge.storage_path IS NULL OR v_challenge.sha256 IS NULL
     OR v_challenge.purged_at IS NOT NULL OR v_challenge.purge_claimed_at IS NOT NULL THEN
    RAISE EXCEPTION 'kyc_liveness_not_ready';
  END IF;

  IF v_challenge.uploaded_at IS NULL OR v_challenge.uploaded_at < clock_timestamp() - interval '30 minutes' THEN
    RAISE EXCEPTION 'kyc_liveness_upload_expired';
  END IF;

  UPDATE app_private.kyc_liveness_challenges
     SET submission_id = p_submission_id,
         status = 'bound',
         bound_at = clock_timestamp(),
         purge_eligible_at = NULL,
         updated_at = clock_timestamp()
   WHERE id = p_challenge_id;

  UPDATE public.kyc_submissions
     SET liveness_required = true
   WHERE id = p_submission_id;

  RETURN true;
END;
$$;
REVOKE ALL ON FUNCTION app_private.bind_kyc_liveness_challenge_to_submission(uuid, uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION app_private.bind_kyc_liveness_challenge_to_submission(uuid, uuid, uuid) TO service_role;

CREATE OR REPLACE FUNCTION public.bind_kyc_liveness_challenge_to_submission(
  p_submission_id uuid,
  p_challenge_id uuid,
  p_owner_user_id uuid
) RETURNS boolean
LANGUAGE sql
SECURITY INVOKER
SET search_path = public, app_private, pg_temp
AS $$
  SELECT app_private.bind_kyc_liveness_challenge_to_submission($1, $2, $3);
$$;
REVOKE ALL ON FUNCTION public.bind_kyc_liveness_challenge_to_submission(uuid, uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.bind_kyc_liveness_challenge_to_submission(uuid, uuid, uuid) TO service_role;

-- Safe non-sensitive metadata projection for admin submission detail page.
CREATE OR REPLACE FUNCTION app_private.get_kyc_submission_liveness_summary(p_submission_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, app_private, pg_temp
AS $$
DECLARE
  v_required boolean;
  v_row app_private.kyc_liveness_challenges%ROWTYPE;
BEGIN
  IF auth.role() <> 'service_role' OR p_submission_id IS NULL THEN
    RAISE EXCEPTION 'service_role_required';
  END IF;

  SELECT liveness_required INTO v_required FROM public.kyc_submissions WHERE id = p_submission_id;
  IF NOT FOUND THEN RETURN NULL; END IF;

  SELECT *
    INTO v_row
    FROM app_private.kyc_liveness_challenges
   WHERE submission_id = p_submission_id
   ORDER BY created_at DESC
   LIMIT 1;

  IF NOT FOUND THEN
    RETURN jsonb_build_object(
      'required', v_required,
      'status', CASE WHEN v_required THEN 'missing' ELSE 'not_required' END,
      'challengeVersion', NULL,
      'promptSteps', '[]'::jsonb,
      'recordedAt', NULL,
      'mimeType', NULL,
      'byteSize', NULL,
      'durationMs', NULL,
      'videoAvailable', false,
      'purgedAt', NULL
    );
  END IF;

  RETURN jsonb_build_object(
    'required', v_required,
    'status', v_row.status,
    'challengeVersion', v_row.challenge_version,
    'promptSteps', v_row.prompt_steps,
    'recordedAt', v_row.uploaded_at,
    'mimeType', v_row.mime_type,
    'byteSize', v_row.byte_size,
    'durationMs', v_row.duration_ms,
    'videoAvailable', (v_row.status = 'bound' AND v_row.storage_path IS NOT NULL AND v_row.purge_claimed_at IS NULL AND v_row.purged_at IS NULL),
    'purgedAt', v_row.purged_at
  );
END;
$$;
REVOKE ALL ON FUNCTION app_private.get_kyc_submission_liveness_summary(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION app_private.get_kyc_submission_liveness_summary(uuid) TO service_role;

CREATE OR REPLACE FUNCTION public.get_kyc_submission_liveness_summary(p_submission_id uuid)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public, app_private, pg_temp
AS $$
  SELECT app_private.get_kyc_submission_liveness_summary($1);
$$;
REVOKE ALL ON FUNCTION public.get_kyc_submission_liveness_summary(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_kyc_submission_liveness_summary(uuid) TO service_role;

-- Extend JIT ticket issuance & consumption to support 'liveness.view' under
-- the exact same super_admin / assigned reviewer / authorized countersigner rules.
CREATE OR REPLACE FUNCTION app_private.issue_kyc_service_operation_ticket(
  p_submission_id uuid, p_action text, p_expected_version bigint DEFAULT NULL,
  p_side text DEFAULT NULL, p_target_id uuid DEFAULT NULL, p_purpose text DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, app_private, auth, pg_temp
AS $$
DECLARE
  v_actor uuid := auth.uid();
  v_session uuid := NULLIF(auth.jwt() ->> 'session_id', '')::uuid;
  v_case public.kyc_submissions%ROWTYPE;
  v_revision text;
  v_ticket uuid;
BEGIN
  IF auth.role() <> 'authenticated' OR v_actor IS NULL OR auth.jwt() ->> 'aal' <> 'aal2'
     OR NOT app_private.has_live_kyc_reviewer_session(v_actor, v_session) THEN
    RAISE EXCEPTION 'kyc_permission_required';
  END IF;
  IF p_action NOT IN ('document.view', 'liveness.view', 'confirmation.stage', 'confirmation.lookup', 'resolution.confirmation.stage', 'evidence.revision')
     OR (p_action = 'document.view' AND p_side NOT IN ('front', 'back'))
     OR (p_action = 'resolution.confirmation.stage' AND p_target_id IS NULL)
     OR (p_action <> 'document.view' AND p_side IS NOT NULL)
     OR (p_action IN ('confirmation.stage', 'resolution.confirmation.stage')
       AND (p_purpose IS NULL OR p_purpose NOT IN ('primary', 'independent_second')))
     OR (p_action NOT IN ('confirmation.stage', 'resolution.confirmation.stage') AND p_purpose IS NOT NULL) THEN
    RAISE EXCEPTION 'invalid_kyc_operation_ticket';
  END IF;
  SELECT * INTO v_case FROM public.kyc_submissions WHERE id = p_submission_id AND status = 'pending';
  IF NOT FOUND OR (p_expected_version IS NOT NULL AND p_action <> 'resolution.confirmation.stage'
      AND v_case.review_version <> p_expected_version) THEN
    RAISE EXCEPTION 'kyc_case_changed';
  END IF;
  v_revision := app_private.kyc_evidence_revision(p_submission_id);
  IF v_revision IS NULL THEN RAISE EXCEPTION 'kyc_evidence_unavailable'; END IF;
  IF p_action = 'confirmation.stage' AND p_purpose = 'independent_second' THEN
    IF v_case.user_id = v_actor OR NOT EXISTS (
      SELECT 1 FROM app_private.kyc_review_countersign_authorizations a
       WHERE a.submission_id = p_submission_id AND a.review_version = v_case.review_version
         AND a.evidence_revision = v_revision AND a.primary_actor_id = v_case.assigned_to
         AND a.secondary_actor_id = v_actor AND a.expires_at > statement_timestamp()
    ) THEN
      RAISE EXCEPTION 'kyc_countersign_not_authorized';
    END IF;
  ELSIF p_action = 'resolution.confirmation.stage' THEN
    IF NOT app_private.has_kyc_identity_resolution_permission(v_actor, v_session)
       OR NOT EXISTS (
         SELECT 1 FROM app_private.kyc_identity_resolutions resolution_row
          WHERE resolution_row.id = p_target_id AND resolution_row.related_case_id = p_submission_id
            AND resolution_row.version = p_expected_version AND resolution_row.status = 'second_review'
            AND (resolution_row.proposal ->> 'case_version')::bigint = v_case.review_version
            AND ((p_purpose = 'primary' AND resolution_row.primary_actor_id = v_actor AND v_case.assigned_to = v_actor)
              OR (p_purpose = 'independent_second' AND resolution_row.secondary_actor_id = v_actor))
       ) THEN
      RAISE EXCEPTION 'kyc_identity_resolution_permission_required';
    END IF;
  ELSIF v_case.assigned_to IS DISTINCT FROM v_actor AND NOT EXISTS (
    SELECT 1 FROM public.user_roles ur JOIN public.roles r ON r.id = ur.role_id
     WHERE ur.user_id = v_actor AND ur.vendor_id IS NULL AND ur.outlet_id IS NULL AND r.name = 'super_admin'
    UNION ALL
    SELECT 1 FROM app_private.kyc_review_countersign_authorizations a
     WHERE p_action IN ('document.view', 'liveness.view') AND a.submission_id = p_submission_id
       AND a.review_version = v_case.review_version AND a.evidence_revision = v_revision
       AND a.secondary_actor_id = v_actor AND a.expires_at > statement_timestamp()
  ) THEN
    RAISE EXCEPTION 'kyc_not_assigned';
  END IF;
  INSERT INTO app_private.kyc_service_operation_tickets(
    actor_id, session_id, submission_id, action, review_version, evidence_revision, side, target_id, purpose, expires_at
  )
  VALUES (
    v_actor, v_session, p_submission_id, p_action, v_case.review_version, v_revision, p_side, p_target_id, p_purpose,
    statement_timestamp() + interval '60 seconds'
  ) RETURNING id INTO v_ticket;
  RETURN jsonb_build_object('ticketId', v_ticket, 'reviewVersion', v_case.review_version, 'evidenceRevision', v_revision);
END;
$$;

CREATE OR REPLACE FUNCTION app_private.consume_kyc_service_operation_ticket(
  p_ticket_id uuid, p_submission_id uuid, p_action text, p_review_version bigint,
  p_evidence_revision text, p_side text DEFAULT NULL, p_target_id uuid DEFAULT NULL, p_purpose text DEFAULT NULL
) RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, app_private, auth, pg_temp
AS $$
DECLARE
  v_ticket app_private.kyc_service_operation_tickets%ROWTYPE;
  v_case public.kyc_submissions%ROWTYPE;
BEGIN
  IF auth.role() <> 'service_role' OR p_ticket_id IS NULL THEN RAISE EXCEPTION 'service_role_required'; END IF;
  SELECT * INTO v_ticket FROM app_private.kyc_service_operation_tickets WHERE id = p_ticket_id FOR UPDATE;
  IF NOT FOUND OR v_ticket.consumed_at IS NOT NULL OR v_ticket.expires_at <= statement_timestamp()
     OR v_ticket.submission_id IS DISTINCT FROM p_submission_id OR v_ticket.action IS DISTINCT FROM p_action
     OR v_ticket.review_version IS DISTINCT FROM p_review_version OR v_ticket.evidence_revision IS DISTINCT FROM p_evidence_revision
     OR v_ticket.side IS DISTINCT FROM p_side OR v_ticket.target_id IS DISTINCT FROM p_target_id
     OR v_ticket.purpose IS DISTINCT FROM p_purpose
     OR NOT app_private.is_live_kyc_session(v_ticket.actor_id, v_ticket.session_id) THEN
    RAISE EXCEPTION 'kyc_operation_ticket_invalid';
  END IF;
  UPDATE app_private.kyc_service_operation_tickets
     SET consumed_at = statement_timestamp(), consumed_xid = txid_current()
   WHERE id = v_ticket.id;
  IF NOT app_private.kyc_user_has_review_permission(v_ticket.actor_id)
     OR app_private.kyc_evidence_revision(p_submission_id) IS DISTINCT FROM v_ticket.evidence_revision THEN
    RAISE EXCEPTION 'kyc_operation_ticket_invalid';
  END IF;
  SELECT * INTO v_case FROM public.kyc_submissions WHERE id = p_submission_id AND status = 'pending'
     AND review_version = v_ticket.review_version FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'kyc_operation_ticket_invalid'; END IF;
  IF v_ticket.action = 'confirmation.stage' AND v_ticket.purpose = 'independent_second' THEN
    IF v_case.user_id = v_ticket.actor_id OR NOT EXISTS (
      SELECT 1 FROM app_private.kyc_review_countersign_authorizations a
       WHERE a.submission_id = p_submission_id AND a.review_version = v_case.review_version
         AND a.evidence_revision = v_ticket.evidence_revision AND a.primary_actor_id = v_case.assigned_to
         AND a.secondary_actor_id = v_ticket.actor_id AND a.expires_at > statement_timestamp()
    ) THEN
      RAISE EXCEPTION 'kyc_operation_ticket_invalid';
    END IF;
  ELSIF v_ticket.action = 'resolution.confirmation.stage' THEN
    IF NOT EXISTS (
      SELECT 1 FROM app_private.kyc_identity_resolutions resolution_row
       WHERE resolution_row.id = v_ticket.target_id AND resolution_row.related_case_id = p_submission_id
         AND resolution_row.status = 'second_review'
         AND (resolution_row.proposal ->> 'case_version')::bigint = v_case.review_version
         AND ((v_ticket.purpose = 'primary' AND resolution_row.primary_actor_id = v_ticket.actor_id AND v_case.assigned_to = v_ticket.actor_id)
           OR (v_ticket.purpose = 'independent_second' AND resolution_row.secondary_actor_id = v_ticket.actor_id))
    ) THEN
      RAISE EXCEPTION 'kyc_operation_ticket_invalid';
    END IF;
  ELSIF v_case.assigned_to IS DISTINCT FROM v_ticket.actor_id AND NOT EXISTS (
    SELECT 1 FROM public.user_roles ur JOIN public.roles r ON r.id = ur.role_id
     WHERE ur.user_id = v_ticket.actor_id AND ur.vendor_id IS NULL AND ur.outlet_id IS NULL AND r.name = 'super_admin'
    UNION ALL
    SELECT 1 FROM app_private.kyc_review_countersign_authorizations a
     WHERE v_ticket.action IN ('document.view', 'liveness.view') AND a.submission_id = p_submission_id
       AND a.review_version = v_case.review_version AND a.evidence_revision = v_ticket.evidence_revision
       AND a.secondary_actor_id = v_ticket.actor_id AND a.expires_at > statement_timestamp()
  ) THEN
    RAISE EXCEPTION 'kyc_operation_ticket_invalid';
  END IF;
  RETURN v_ticket.actor_id;
END;
$$;

-- Audited server-side liveness video view RPC.
CREATE OR REPLACE FUNCTION public.get_kyc_liveness_video_view_v1(
  p_submission_id uuid,
  p_ticket_id uuid,
  p_review_version bigint,
  p_evidence_revision text
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, app_private, pg_temp
AS $$
DECLARE
  v_actor uuid;
  v_row app_private.kyc_liveness_challenges%ROWTYPE;
  v_audit_id uuid;
BEGIN
  v_actor := app_private.consume_kyc_service_operation_ticket(
    p_ticket_id, p_submission_id, 'liveness.view', p_review_version, p_evidence_revision, NULL, NULL, NULL
  );

  SELECT *
    INTO v_row
    FROM app_private.kyc_liveness_challenges
   WHERE submission_id = p_submission_id
     AND status = 'bound'
     AND storage_path IS NOT NULL
     AND purge_claimed_at IS NULL
     AND purged_at IS NULL;
  IF NOT FOUND THEN RAISE EXCEPTION 'liveness_video_not_found'; END IF;

  INSERT INTO public.audit_logs(actor_id, action, entity_type, entity_id, after_data)
  VALUES (
    v_actor,
    'kyc.liveness_video_viewed',
    'kyc_submission',
    p_submission_id,
    jsonb_build_object(
      'submission_id', p_submission_id,
      'challenge_id', v_row.id,
      'evidence_revision', p_evidence_revision
    )
  ) RETURNING id INTO v_audit_id;

  PERFORM app_private.check_kyc_document_access(v_actor);

  RETURN jsonb_build_object(
    'storage_path', v_row.storage_path,
    'mime_type', v_row.mime_type,
    'byte_size', v_row.byte_size,
    'challenge_id', v_row.id,
    'access_id', v_audit_id
  );
END;
$$;
REVOKE ALL ON FUNCTION public.get_kyc_liveness_video_view_v1(uuid, uuid, bigint, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_kyc_liveness_video_view_v1(uuid, uuid, bigint, text) TO service_role;

-- Enforce mandatory liveness video view + verification on confirmation staging.
CREATE OR REPLACE FUNCTION app_private.stage_kyc_identity_confirmation_v2(
  p_expected_actor_id uuid, p_expected_session_id uuid, p_submission_id uuid, p_review_version bigint, p_evidence_revision text,
  p_actual_document_type text, p_issuer_country text, p_identifier_kind text, p_confirmed_holder_name text, p_confirmed_number_hmac text,
  p_source text, p_observation_id uuid, p_document_access_refs uuid[], p_reason_code text, p_reason_detail text, p_risk_level text,
  p_purpose text, p_ttl_seconds integer, p_liveness_access_ref uuid DEFAULT NULL, p_liveness_verified boolean DEFAULT false
) RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, app_private, pg_temp
AS $$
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

  IF p_purpose = 'primary' AND v_case.assigned_to IS DISTINCT FROM p_expected_actor_id AND NOT app_private.is_kyc_review_super_admin() THEN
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
$$;
REVOKE ALL ON FUNCTION app_private.stage_kyc_identity_confirmation_v2(uuid, uuid, uuid, bigint, text, text, text, text, text, text, text, uuid, uuid[], text, text, text, text, integer, uuid, boolean) FROM PUBLIC, anon, authenticated, service_role;

-- Legacy 18-arg helper fails closed for liveness_required cases by forwarding NULL/false.
CREATE OR REPLACE FUNCTION app_private.stage_kyc_identity_confirmation(
  p_expected_actor_id uuid, p_expected_session_id uuid, p_submission_id uuid, p_review_version bigint, p_evidence_revision text,
  p_actual_document_type text, p_issuer_country text, p_identifier_kind text, p_confirmed_holder_name text, p_confirmed_number_hmac text,
  p_source text, p_observation_id uuid, p_document_access_refs uuid[], p_reason_code text, p_reason_detail text, p_risk_level text,
  p_purpose text, p_ttl_seconds integer
) RETURNS uuid
LANGUAGE sql
SECURITY DEFINER
SET search_path = public, app_private, pg_temp
AS $$
  SELECT app_private.stage_kyc_identity_confirmation_v2(
    $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, NULL, false
  );
$$;
REVOKE ALL ON FUNCTION app_private.stage_kyc_identity_confirmation(uuid, uuid, uuid, bigint, text, text, text, text, text, text, text, uuid, uuid[], text, text, text, text, integer) FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.stage_kyc_identity_confirmation_with_ticket_v2(
  p_ticket_id uuid, p_expected_actor_id uuid, p_expected_session_id uuid, p_submission_id uuid,
  p_review_version bigint, p_evidence_revision text, p_actual_document_type text, p_issuer_country text,
  p_identifier_kind text, p_confirmed_holder_name text, p_confirmed_number_hmac text, p_source text,
  p_observation_id uuid, p_document_access_refs uuid[], p_reason_code text, p_reason_detail text,
  p_risk_level text, p_purpose text, p_ttl_seconds integer,
  p_liveness_access_ref uuid DEFAULT NULL, p_liveness_verified boolean DEFAULT false
) RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, app_private, auth, pg_temp
AS $$
DECLARE
  v_actor uuid;
BEGIN
  v_actor := app_private.consume_kyc_service_operation_ticket(
    p_ticket_id, p_submission_id, 'confirmation.stage', p_review_version, p_evidence_revision, NULL, NULL, p_purpose
  );
  IF v_actor IS DISTINCT FROM p_expected_actor_id OR p_expected_session_id IS DISTINCT FROM (
      SELECT session_id FROM app_private.kyc_service_operation_tickets WHERE id = p_ticket_id
  ) THEN
    RAISE EXCEPTION 'kyc_operation_ticket_invalid';
  END IF;
  RETURN app_private.stage_kyc_identity_confirmation_v2(
    p_expected_actor_id, p_expected_session_id, p_submission_id, p_review_version, p_evidence_revision,
    p_actual_document_type, p_issuer_country, p_identifier_kind, p_confirmed_holder_name, p_confirmed_number_hmac,
    p_source, p_observation_id, p_document_access_refs, p_reason_code, p_reason_detail, p_risk_level,
    p_purpose, p_ttl_seconds, p_liveness_access_ref, p_liveness_verified
  );
END;
$$;
REVOKE ALL ON FUNCTION public.stage_kyc_identity_confirmation_with_ticket_v2(uuid, uuid, uuid, uuid, bigint, text, text, text, text, text, text, text, uuid, uuid[], text, text, text, text, integer, uuid, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.stage_kyc_identity_confirmation_with_ticket_v2(uuid, uuid, uuid, uuid, bigint, text, text, text, text, text, text, text, uuid, uuid[], text, text, text, text, integer, uuid, boolean) TO service_role;

CREATE OR REPLACE FUNCTION public.stage_kyc_manual_passport_confirmation_with_ticket_v2(
  p_ticket_id uuid, p_expected_actor_id uuid, p_expected_session_id uuid, p_submission_id uuid, p_review_version bigint, p_evidence_revision text,
  p_actual_document_type text, p_issuer_country text, p_identifier_kind text, p_confirmed_holder_name text, p_confirmed_number_hmac text,
  p_source text, p_observation_id uuid, p_document_access_refs uuid[], p_reason_code text, p_reason_detail text, p_risk_level text, p_purpose text, p_ttl_seconds integer,
  p_passport_nationality text, p_passport_expiry_date date,
  p_liveness_access_ref uuid DEFAULT NULL, p_liveness_verified boolean DEFAULT false
) RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, app_private, pg_temp
AS $$
DECLARE
  v_id uuid;
BEGIN
  IF auth.role() <> 'service_role' OR p_actual_document_type <> 'passport' OR p_issuer_country <> 'CN' OR p_identifier_kind <> 'passport'
     OR p_source <> 'manual' OR p_observation_id IS NOT NULL OR p_passport_nationality <> 'CN' OR p_passport_expiry_date <= current_date
     OR p_reason_code NOT IN ('ocr_unavailable', 'ocr_source_unavailable', 'ocr_unreadable', 'ocr_viz_incomplete', 'ocr_transcription_error')
     OR (p_reason_code = 'ocr_transcription_error' AND nullif(btrim(p_reason_detail), '') IS NULL) THEN
    RAISE EXCEPTION 'invalid_manual_passport_confirmation';
  END IF;
  v_id := public.stage_kyc_identity_confirmation_with_ticket_v2(
    p_ticket_id, p_expected_actor_id, p_expected_session_id, p_submission_id,
    p_review_version, p_evidence_revision, p_actual_document_type, p_issuer_country, p_identifier_kind, p_confirmed_holder_name,
    p_confirmed_number_hmac, p_source, p_observation_id, p_document_access_refs, p_reason_code, p_reason_detail, p_risk_level, p_purpose, p_ttl_seconds,
    p_liveness_access_ref, p_liveness_verified
  );
  UPDATE app_private.kyc_review_confirmations
     SET passport_verification_method = 'manual_td3_v1',
         passport_nationality = p_passport_nationality,
         passport_expiry_date = p_passport_expiry_date,
         passport_mrz_status = 'valid',
         passport_visual_comparison_status = 'consistent'
   WHERE id = v_id AND submission_id = p_submission_id AND review_version = p_review_version AND evidence_revision = p_evidence_revision
     AND expected_actor_id = p_expected_actor_id AND purpose = p_purpose;
  IF NOT FOUND THEN RAISE EXCEPTION 'manual_passport_confirmation_unavailable'; END IF;
  RETURN v_id;
END;
$$;
REVOKE ALL ON FUNCTION public.stage_kyc_manual_passport_confirmation_with_ticket_v2(uuid, uuid, uuid, uuid, bigint, text, text, text, text, text, text, text, uuid, uuid[], text, text, text, text, integer, text, date, uuid, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.stage_kyc_manual_passport_confirmation_with_ticket_v2(uuid, uuid, uuid, uuid, bigint, text, text, text, text, text, text, text, uuid, uuid[], text, text, text, text, integer, text, date, uuid, boolean) TO service_role;

-- Enforce verified liveness on both primary & independent second confirmation inside review_kyc_case_v2.
CREATE OR REPLACE FUNCTION app_private.review_kyc_case_v2(
  p_submission_id uuid, p_user_id uuid, p_expected_version bigint, p_action text,
  p_reason_code text, p_reason_detail text, p_operation_id uuid,
  p_primary_confirmation_id uuid, p_secondary_confirmation_id uuid
) RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, app_private, auth, pg_temp
AS $$
DECLARE
  v_case public.kyc_submissions%ROWTYPE;
  v_primary app_private.kyc_review_confirmations%ROWTYPE;
  v_secondary app_private.kyc_review_confirmations%ROWTYPE;
  v_gate app_private.kyc_identity_control%ROWTYPE;
  v_operation app_private.kyc_operations%ROWTYPE;
  v_fingerprint text;
  v_high_risk boolean;
BEGIN
  IF auth.role() <> 'authenticated' OR auth.uid() IS NULL
     OR NOT app_private.has_live_kyc_reviewer_session(auth.uid(), NULLIF(auth.jwt() ->> 'session_id', '')::uuid) THEN
    RAISE EXCEPTION 'reviewer_session_unavailable';
  END IF;
  IF p_action NOT IN ('approve', 'reject', 'request_info') OR p_operation_id IS NULL THEN RAISE EXCEPTION 'invalid_action'; END IF;
  SELECT * INTO v_gate FROM app_private.kyc_identity_control WHERE singleton FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'kyc_identity_gate_closed'; END IF;
  v_fingerprint := encode(extensions.digest(convert_to(concat_ws(':', p_submission_id, p_user_id, p_expected_version,
    p_action, p_reason_code, p_reason_detail, p_primary_confirmation_id, p_secondary_confirmation_id), 'UTF8'), 'sha256'), 'hex');
  SELECT * INTO v_operation FROM app_private.kyc_operations WHERE id = p_operation_id;
  IF FOUND THEN
    IF v_operation.owner_user_id <> auth.uid() OR v_operation.request_fingerprint <> v_fingerprint THEN
      RAISE EXCEPTION 'operation_key_conflict';
    END IF;
    IF v_operation.state = 'succeeded' THEN RETURN; END IF;
  END IF;
  PERFORM 1 FROM public.users WHERE id = p_user_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'user_not_found'; END IF;
  SELECT * INTO v_case FROM public.kyc_submissions WHERE id = p_submission_id AND user_id = p_user_id FOR UPDATE;
  IF NOT FOUND OR v_case.status <> 'pending' OR v_case.review_version <> p_expected_version OR v_case.user_id = auth.uid() THEN
    RAISE EXCEPTION 'kyc_assignment_changed';
  END IF;
  IF NOT app_private.is_kyc_review_super_admin() AND v_case.assigned_to IS DISTINCT FROM auth.uid() THEN
    RAISE EXCEPTION 'kyc_not_assigned';
  END IF;
  INSERT INTO app_private.kyc_operations(id, owner_user_id, kind, request_fingerprint, submission_id, expected_version, state)
  VALUES (p_operation_id, auth.uid(), 'review', v_fingerprint, p_submission_id, p_expected_version, 'processing')
  ON CONFLICT (id) DO NOTHING;
  SELECT * INTO v_operation FROM app_private.kyc_operations WHERE id = p_operation_id FOR UPDATE;
  IF v_operation.owner_user_id <> auth.uid() OR v_operation.request_fingerprint <> v_fingerprint THEN
    RAISE EXCEPTION 'operation_key_conflict';
  END IF;
  IF v_operation.state = 'succeeded' THEN RETURN; END IF;
  IF v_operation.state <> 'processing' THEN RAISE EXCEPTION 'operation_unavailable'; END IF;
  IF p_action <> 'approve' THEN
    IF p_primary_confirmation_id IS NOT NULL OR p_secondary_confirmation_id IS NOT NULL THEN RAISE EXCEPTION 'confirmation_not_allowed'; END IF;
    PERFORM app_private.review_kyc_case(p_submission_id, p_user_id, p_expected_version, p_action, p_reason_code, p_reason_detail);
    UPDATE app_private.kyc_operations SET state = 'succeeded', updated_at = clock_timestamp() WHERE id = p_operation_id;
    RETURN;
  END IF;
  IF v_gate.status <> 'ready' THEN RAISE EXCEPTION 'kyc_identity_gate_closed'; END IF;
  IF p_primary_confirmation_id IS NULL THEN RAISE EXCEPTION 'kyc_confirmation_required'; END IF;
  SELECT * INTO v_primary FROM app_private.kyc_review_confirmations WHERE id = p_primary_confirmation_id;
  IF NOT FOUND OR v_primary.submission_id <> p_submission_id OR v_primary.review_version <> p_expected_version
     OR v_primary.purpose <> 'primary' OR v_primary.attested_at IS NULL OR v_primary.actor_id <> auth.uid()
     OR v_primary.expires_at <= clock_timestamp() OR v_primary.consumed_at IS NOT NULL OR v_primary.invalidated_at IS NOT NULL
     OR NOT app_private.has_live_kyc_reviewer_session(v_primary.actor_id, v_primary.session_id)
     OR app_private.kyc_evidence_revision(p_submission_id) IS DISTINCT FROM v_primary.evidence_revision
     OR v_primary.confirmed_number_hmac <> v_case.ic_hash
     OR lower(regexp_replace(btrim(v_primary.confirmed_holder_name), '\s+', ' ', 'g'))
       <> lower(regexp_replace(btrim(v_case.legal_name_snapshot), '\s+', ' ', 'g'))
     OR v_primary.actual_document_type <> v_case.document_type THEN
    RAISE EXCEPTION 'kyc_confirmation_invalid';
  END IF;
  IF v_case.liveness_required AND (NOT v_primary.liveness_verified OR v_primary.liveness_challenge_id IS NULL) THEN
    RAISE EXCEPTION 'kyc_liveness_not_verified';
  END IF;
  IF (v_primary.identifier_kind = 'my_ic' AND NOT (v_primary.issuer_country = 'MY'
       AND v_primary.actual_document_type IN ('national_id', 'driving_license')))
     OR (v_primary.identifier_kind = 'passport' AND v_primary.actual_document_type <> 'passport') THEN
    RAISE EXCEPTION 'kyc_actual_document_type_mismatch';
  END IF;
  IF v_primary.identifier_kind = 'my_ic' THEN
    PERFORM pg_advisory_xact_lock(hashtextextended('kyc-identity:' || v_primary.confirmed_number_hmac, 0));
  END IF;
  SELECT * INTO v_primary FROM app_private.kyc_review_confirmations WHERE id = p_primary_confirmation_id FOR UPDATE;
  IF NOT FOUND OR v_primary.submission_id <> p_submission_id OR v_primary.review_version <> p_expected_version
     OR v_primary.attested_at IS NULL OR v_primary.actor_id <> auth.uid()
     OR v_primary.expires_at <= clock_timestamp() OR v_primary.consumed_at IS NOT NULL OR v_primary.invalidated_at IS NOT NULL
     OR NOT app_private.has_live_kyc_reviewer_session(v_primary.actor_id, v_primary.session_id)
     OR app_private.kyc_evidence_revision(p_submission_id) IS DISTINCT FROM v_primary.evidence_revision THEN
    RAISE EXCEPTION 'kyc_confirmation_invalid';
  END IF;
  IF v_primary.source = 'ocr' AND NOT EXISTS (
    SELECT 1 FROM app_private.kyc_ocr_observations o
    WHERE o.id = v_primary.observation_id AND o.context_kind = 'submission'
      AND o.context_id = p_submission_id AND o.evidence_revision = v_primary.evidence_revision
      AND o.document_number_hmac = v_primary.confirmed_number_hmac
      AND o.holder_name IS NOT DISTINCT FROM v_primary.confirmed_holder_name
      AND o.actual_document_type IS NOT DISTINCT FROM v_primary.actual_document_type
      AND o.issuer_country IS NOT DISTINCT FROM v_primary.issuer_country
  ) THEN
    RAISE EXCEPTION 'kyc_ocr_observation_unavailable';
  END IF;
  SELECT EXISTS (
    SELECT 1 FROM public.kyc_ocr_results o WHERE o.submission_id = p_submission_id
      AND (o.status <> 'matched' OR o.document_number_hmac IS DISTINCT FROM v_case.ic_hash
        OR lower(regexp_replace(btrim(coalesce(o.holder_name, '')), '\s+', ' ', 'g'))
          <> lower(regexp_replace(btrim(coalesce(v_case.legal_name_snapshot, '')), '\s+', ' ', 'g')))
  ) OR v_primary.source = 'manual' OR v_primary.reason_code IN ('legacy_resolution', 'identity_replacement')
  INTO v_high_risk;
  IF coalesce(v_high_risk, true) THEN
    IF p_secondary_confirmation_id IS NULL OR p_secondary_confirmation_id IS NOT DISTINCT FROM p_primary_confirmation_id THEN
      RAISE EXCEPTION 'kyc_second_confirmation_required';
    END IF;
    SELECT * INTO v_secondary FROM app_private.kyc_review_confirmations WHERE id = p_secondary_confirmation_id FOR UPDATE;
    IF NOT FOUND OR v_secondary.purpose <> 'independent_second'
       OR v_secondary.submission_id <> p_submission_id OR v_secondary.review_version <> p_expected_version
       OR v_secondary.evidence_revision <> v_primary.evidence_revision OR v_secondary.actor_id IS NULL
       OR v_secondary.actor_id = v_primary.actor_id OR v_secondary.expected_actor_id <> v_secondary.actor_id
       OR v_secondary.attested_at IS NULL OR v_secondary.attested_aal <> 'aal2' OR v_secondary.expires_at <= clock_timestamp()
       OR v_secondary.consumed_at IS NOT NULL OR v_secondary.invalidated_at IS NOT NULL
       OR v_secondary.actual_document_type <> v_primary.actual_document_type
       OR v_secondary.issuer_country <> v_primary.issuer_country
       OR v_secondary.identifier_kind <> v_primary.identifier_kind
       OR v_secondary.confirmed_holder_name <> v_primary.confirmed_holder_name
       OR v_secondary.confirmed_number_hmac <> v_primary.confirmed_number_hmac
       OR (v_case.liveness_required AND (NOT v_secondary.liveness_verified OR v_secondary.liveness_challenge_id IS DISTINCT FROM v_primary.liveness_challenge_id))
       OR NOT EXISTS (SELECT 1 FROM app_private.kyc_review_countersign_authorizations a
         WHERE a.submission_id = p_submission_id AND a.review_version = p_expected_version
           AND a.evidence_revision = v_primary.evidence_revision AND a.primary_actor_id = v_primary.actor_id
           AND a.secondary_actor_id = v_secondary.actor_id AND a.expires_at > clock_timestamp())
       OR NOT app_private.is_live_kyc_session(v_secondary.actor_id, v_secondary.session_id)
       OR NOT app_private.kyc_session_has_review_permission(v_secondary.actor_id, v_secondary.session_id) THEN
      RAISE EXCEPTION 'kyc_second_confirmation_invalid';
    END IF;
    UPDATE app_private.kyc_review_confirmations SET consumed_at = clock_timestamp(), consumed_xid = txid_current()
     WHERE id = v_secondary.id;
  ELSIF p_secondary_confirmation_id IS NOT NULL THEN
    RAISE EXCEPTION 'kyc_second_confirmation_not_expected';
  END IF;
  IF v_primary.identifier_kind = 'my_ic' THEN
    INSERT INTO app_private.kyc_identity_bindings(identity_scope, hash_version, document_number_hmac,
      owner_user_id, current_verified_submission_id, state)
    VALUES ('MY_IC', v_primary.hash_version, v_primary.confirmed_number_hmac, p_user_id, p_submission_id, 'active')
    ON CONFLICT (identity_scope, hash_version, document_number_hmac) DO UPDATE SET
      state = 'active',
      current_verified_submission_id = EXCLUDED.current_verified_submission_id,
      version = app_private.kyc_identity_bindings.version + 1,
      updated_at = clock_timestamp()
      WHERE app_private.kyc_identity_bindings.owner_user_id = EXCLUDED.owner_user_id
        AND app_private.kyc_identity_bindings.state = 'legacy_reserved';
    IF NOT EXISTS (SELECT 1 FROM app_private.kyc_identity_bindings b
      WHERE b.identity_scope = 'MY_IC' AND b.hash_version = v_primary.hash_version
        AND b.document_number_hmac = v_primary.confirmed_number_hmac AND b.owner_user_id = p_user_id AND b.state = 'active') THEN
      RAISE EXCEPTION 'kyc_identity_conflict';
    END IF;
    UPDATE app_private.kyc_identity_bindings
       SET current_verified_submission_id = p_submission_id, version = version + 1, updated_at = clock_timestamp()
     WHERE identity_scope = 'MY_IC' AND hash_version = v_primary.hash_version
       AND document_number_hmac = v_primary.confirmed_number_hmac AND owner_user_id = p_user_id AND state = 'active';
  END IF;
  UPDATE app_private.kyc_review_confirmations SET consumed_at = clock_timestamp(), consumed_xid = txid_current()
   WHERE id = v_primary.id;
  UPDATE public.users SET verified_kyc_submission_id = p_submission_id WHERE id = p_user_id;
  PERFORM app_private.admin_review_kyc(p_submission_id, p_user_id, 'approve', NULL, NULL);
  INSERT INTO app_private.kyc_identity_events(identity_scope, hash_version, document_number_hmac,
    submission_id, primary_confirmation_id, secondary_confirmation_id, new_owner_user_id,
    new_state, actor_ids, reason_code)
  VALUES (CASE WHEN v_primary.identifier_kind = 'my_ic' THEN 'MY_IC' ELSE 'PASSPORT' END,
    v_primary.hash_version, v_primary.confirmed_number_hmac, p_submission_id,
    p_primary_confirmation_id, p_secondary_confirmation_id, p_user_id, 'approved',
    ARRAY[auth.uid()] || CASE WHEN v_secondary.id IS NULL THEN '{}'::uuid[] ELSE ARRAY[v_secondary.actor_id] END,
    coalesce(v_primary.reason_code, 'approval'));
  UPDATE app_private.kyc_operations SET state = 'succeeded', updated_at = clock_timestamp() WHERE id = p_operation_id;
END;
$$;

-- Extend admin_review_kyc reason codes with liveness-specific structured reasons.
CREATE OR REPLACE FUNCTION app_private.admin_review_kyc(
  p_submission_id uuid, p_user_id uuid, p_action text, p_reason_code text DEFAULT NULL::text, p_reason_detail text DEFAULT NULL::text
) RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
DECLARE
  v_submission public.kyc_submissions%ROWTYPE;
  v_actor_role TEXT;
  v_status TEXT;
  v_customer_message TEXT;
  v_reviewed_at TIMESTAMPTZ := NOW();
BEGIN
  PERFORM app_private.require_kyc_aal2();
  IF auth.uid() IS NULL OR NOT public.has_staff_permission(auth.uid(), 'admin.kyc.review') THEN
    RAISE EXCEPTION 'kyc_permission_required';
  END IF;
  IF p_action IS NULL OR p_action NOT IN ('approve', 'reject', 'request_info') THEN
    RAISE EXCEPTION 'invalid_action';
  END IF;
  IF auth.uid() = p_user_id THEN
    RAISE EXCEPTION 'self_dealing';
  END IF;
  IF p_action = 'approve' AND (p_reason_code IS NOT NULL OR p_reason_detail IS NOT NULL) THEN
    RAISE EXCEPTION 'reason_not_allowed';
  END IF;
  IF p_action <> 'approve' AND (
    p_reason_code IS NULL
    OR p_reason_code NOT IN (
      'document_unreadable',
      'document_incomplete',
      'document_mismatch',
      'document_expired',
      'document_suspected_tampering',
      'liveness_challenge_failed',
      'liveness_face_mismatch',
      'liveness_video_unusable',
      'other'
    )
  ) THEN
    RAISE EXCEPTION 'invalid_reason_code';
  END IF;
  IF p_action = 'request_info' AND p_reason_code IN ('document_suspected_tampering', 'liveness_face_mismatch') THEN
    RAISE EXCEPTION 'reason_code_not_allowed';
  END IF;
  IF p_reason_code <> 'other' AND p_reason_detail IS NOT NULL THEN
    RAISE EXCEPTION 'reason_detail_not_allowed';
  END IF;
  IF p_reason_code = 'other'
     AND char_length(BTRIM(COALESCE(p_reason_detail, ''))) < 10 THEN
    RAISE EXCEPTION 'reason_detail_too_short';
  END IF;

  SELECT *
    INTO v_submission
    FROM public.kyc_submissions
   WHERE id = p_submission_id
     AND user_id = p_user_id
     AND status = 'pending'
   FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'kyc_not_active_or_not_found';
  END IF;
  IF NOT app_private.is_kyc_review_super_admin()
     AND v_submission.assigned_to IS DISTINCT FROM auth.uid() THEN
    RAISE EXCEPTION 'kyc_not_assigned';
  END IF;

  SELECT role_row.name
    INTO v_actor_role
    FROM public.user_roles AS assignment
    JOIN public.roles AS role_row ON role_row.id = assignment.role_id
   WHERE assignment.user_id = auth.uid()
     AND assignment.vendor_id IS NULL
     AND assignment.outlet_id IS NULL
     AND role_row.name IN ('admin', 'approver', 'staff', 'super_admin')
   ORDER BY CASE role_row.name
     WHEN 'super_admin' THEN 0
     WHEN 'admin' THEN 1
     ELSE 2
   END
   LIMIT 1;
  IF v_actor_role IS NULL THEN
    RAISE EXCEPTION 'kyc_permission_required';
  END IF;

  v_status := CASE p_action
    WHEN 'approve' THEN 'approved'
    WHEN 'reject' THEN 'rejected'
    ELSE 'info_requested'
  END;
  v_customer_message := CASE p_action
    WHEN 'approve' THEN 'Your identity verification is complete.'
    WHEN 'reject' THEN 'Your KYC submission was rejected. Review the reason and submit new evidence if needed.'
    ELSE 'Additional KYC information is required. Review the request and submit new evidence.'
  END;

  UPDATE public.kyc_submissions
     SET status = v_status,
         reviewed_at = v_reviewed_at,
         reviewer_id = auth.uid(),
         evidence_retention_started_at = CASE
           WHEN p_action = 'reject' THEN v_reviewed_at
           ELSE evidence_retention_started_at
         END,
         review_reason_code = CASE WHEN p_action = 'approve' THEN NULL ELSE p_reason_code END,
         review_reason_detail = CASE
           WHEN p_action = 'approve' THEN NULL
           ELSE NULLIF(BTRIM(p_reason_detail), '')
         END
   WHERE id = p_submission_id;

  PERFORM set_config('app.allow_verification_write', 'on', TRUE);
  UPDATE public.users
     SET kyc_status = CASE
           WHEN p_action = 'approve' THEN 'approved'
           WHEN p_action = 'reject' THEN 'rejected'
           ELSE 'pending'
         END,
         updated_at = NOW()
   WHERE id = p_user_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'user_not_found';
  END IF;
  PERFORM public.recompute_compatibility_tier(p_user_id);

  INSERT INTO public.kyc_review_events(
    submission_id, user_id, from_status, to_status, action, actor_id, actor_role,
    reason_category, internal_note, customer_message, created_at
  ) VALUES (
    p_submission_id, p_user_id, v_submission.status, v_status, p_action, auth.uid(), v_actor_role,
    CASE WHEN p_action = 'approve' THEN NULL ELSE p_reason_code END,
    CASE WHEN p_action = 'approve' THEN NULL ELSE NULLIF(BTRIM(p_reason_detail), '') END,
    v_customer_message, v_reviewed_at
  );

  INSERT INTO public.audit_logs(actor_id, action, entity_type, entity_id, after_data, note)
  VALUES (
    auth.uid(),
    'kyc.' || p_action,
    'kyc_submission',
    p_submission_id,
    jsonb_build_object(
      'submission_id', p_submission_id,
      'reason_code', CASE WHEN p_action = 'approve' THEN NULL ELSE p_reason_code END
    ),
    CASE WHEN p_reason_code = 'other' THEN NULLIF(BTRIM(p_reason_detail), '') ELSE NULL END
  );

  INSERT INTO public.notifications(user_id, type, title, body, link)
  VALUES (
    p_user_id,
    'kyc_' || p_action,
    CASE p_action
      WHEN 'approve' THEN 'KYC verification approved'
      WHEN 'reject' THEN 'KYC submission rejected'
      ELSE 'Additional KYC information needed'
    END,
    v_customer_message,
    '/customer/kyc'
  );
END;
$function$;

-- Bounded, retryable, lease-protected purge for expired/post-decision liveness videos.
CREATE OR REPLACE FUNCTION public.purge_expired_kyc_liveness_videos(p_limit integer DEFAULT 50)
RETURNS TABLE(challenge_id uuid, submission_id uuid, storage_path text)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, app_private, pg_temp
AS $$
DECLARE
  v_limit integer := LEAST(GREATEST(COALESCE(p_limit, 50), 1), 100);
BEGIN
  IF auth.role() <> 'service_role' THEN RAISE EXCEPTION 'service_role_required'; END IF;

  RETURN QUERY
  WITH eligible AS (
    SELECT c.id, c.submission_id, c.storage_path
      FROM app_private.kyc_liveness_challenges c
      LEFT JOIN public.kyc_submissions s ON s.id = c.submission_id
     WHERE c.storage_path IS NOT NULL
       AND c.purged_at IS NULL
       AND c.purge_eligible_at IS NOT NULL
       AND c.purge_eligible_at <= clock_timestamp()
       AND (s.id IS NULL OR s.status NOT IN ('draft', 'pending', 'info_requested'))
       AND (c.purge_claimed_at IS NULL OR c.purge_claimed_at < clock_timestamp() - interval '1 hour')
     ORDER BY c.purge_eligible_at ASC, c.id ASC
     LIMIT v_limit
     FOR UPDATE OF c SKIP LOCKED
  ), claimed AS (
    UPDATE app_private.kyc_liveness_challenges c
       SET purge_claimed_at = clock_timestamp(),
           updated_at = clock_timestamp()
      FROM eligible e
     WHERE c.id = e.id
     RETURNING c.id, c.submission_id, c.storage_path
  )
  SELECT claimed.id AS challenge_id, claimed.submission_id, claimed.storage_path
    FROM claimed
   ORDER BY claimed.id;
END;
$$;
REVOKE ALL ON FUNCTION public.purge_expired_kyc_liveness_videos(integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.purge_expired_kyc_liveness_videos(integer) TO service_role;

CREATE OR REPLACE FUNCTION public.confirm_purged_kyc_liveness_video(p_challenge_id uuid)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, app_private, pg_temp
AS $$
DECLARE
  v_submission_id uuid;
BEGIN
  IF auth.role() <> 'service_role' OR p_challenge_id IS NULL THEN RAISE EXCEPTION 'service_role_required'; END IF;

  UPDATE app_private.kyc_liveness_challenges
     SET status = 'purged',
         storage_path = NULL,
         purged_at = clock_timestamp(),
         purge_claimed_at = NULL,
         updated_at = clock_timestamp()
   WHERE id = p_challenge_id
     AND purged_at IS NULL
  RETURNING submission_id INTO v_submission_id;

  IF FOUND THEN
    INSERT INTO public.audit_logs(action, entity_type, entity_id, after_data)
    VALUES (
      'kyc.liveness_video_purged',
      'kyc_submission',
      COALESCE(v_submission_id, p_challenge_id),
      jsonb_build_object('challenge_id', p_challenge_id, 'submission_id', v_submission_id)
    );
    RETURN true;
  END IF;

  RETURN false;
END;
$$;
REVOKE ALL ON FUNCTION public.confirm_purged_kyc_liveness_video(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.confirm_purged_kyc_liveness_video(uuid) TO service_role;

NOTIFY pgrst, 'reload schema';
