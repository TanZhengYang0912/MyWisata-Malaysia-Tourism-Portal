-- Prioritize interactive/publish-prewarm content translation jobs (priority 0)
-- ahead of historical backfill work (priority 1) while preserving existing
-- source-hash deduplication and non-reopening conflict guarantees.

ALTER TABLE public.content_translation_jobs
  ADD COLUMN IF NOT EXISTS priority SMALLINT NOT NULL DEFAULT 1
    CHECK (priority IN (0, 1));

DROP INDEX IF EXISTS public.content_translation_jobs_claim_idx;
CREATE INDEX content_translation_jobs_claim_idx
  ON public.content_translation_jobs(priority, available_at, created_at)
  WHERE status IN ('queued', 'processing');

DROP FUNCTION IF EXISTS app_private.queue_public_content_translation(TEXT, TEXT, TEXT, TEXT, TEXT, INTEGER);

CREATE OR REPLACE FUNCTION app_private.queue_public_content_translation(
  p_entity_type TEXT,
  p_entity_key TEXT,
  p_field TEXT,
  p_locale TEXT,
  p_source_hash TEXT,
  p_max_backlog INTEGER DEFAULT 5000,
  p_priority SMALLINT DEFAULT 0
)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_field_allowed BOOLEAN;
  v_priority SMALLINT := CASE WHEN coalesce(p_priority, 0) = 1 THEN 1 ELSE 0 END;
  v_limit INTEGER := CASE
    WHEN coalesce(p_priority, 0) = 1 THEN least(greatest(1, coalesce(p_max_backlog, 5000)), 4000)
    ELSE greatest(1, least(coalesce(p_max_backlog, 5000), 20000))
  END;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('public_content_translation_queue'));
  IF p_entity_type NOT IN ('product', 'place', 'place_informational_activity', 'review', 'promotion_campaign', 'vendor_event_promotion')
     OR p_locale NOT IN ('en', 'zh-CN', 'ms')
     OR p_entity_key IS NULL OR length(p_entity_key) NOT BETWEEN 1 AND 120
     OR p_source_hash !~ '^[a-f0-9]{64}$' THEN
    RETURN FALSE;
  END IF;
  v_field_allowed := CASE p_entity_type
    WHEN 'product' THEN p_field IN ('name', 'description')
    WHEN 'place' THEN p_field IN ('name', 'tagline', 'intro')
    WHEN 'place_informational_activity' THEN p_field IN ('title', 'description')
    WHEN 'review' THEN p_field IN ('title', 'body')
    WHEN 'promotion_campaign' THEN p_field IN ('title', 'summary', 'description')
    WHEN 'vendor_event_promotion' THEN p_field IN ('title', 'details')
    ELSE FALSE
  END;
  IF NOT v_field_allowed THEN RETURN FALSE; END IF;
  IF EXISTS (
    SELECT 1 FROM public.public_content_translations AS cached
     WHERE cached.entity_type = p_entity_type AND cached.entity_key = p_entity_key
       AND cached.field = p_field AND cached.locale = p_locale AND cached.source_hash = p_source_hash
       AND NOT cached.needs_regeneration
  ) THEN
    RETURN FALSE;
  END IF;

  IF v_priority = 0 THEN
    UPDATE public.content_translation_jobs
       SET priority = 0, updated_at = now()
     WHERE entity_type = p_entity_type
       AND entity_key = p_entity_key
       AND field = p_field
       AND locale = p_locale
       AND source_hash = p_source_hash
       AND status = 'queued'
       AND priority > 0;
    IF FOUND THEN RETURN TRUE; END IF;
  END IF;

  IF (SELECT count(*) FROM public.content_translation_jobs WHERE status IN ('queued', 'processing')) >= v_limit THEN
    RETURN FALSE;
  END IF;
  UPDATE public.content_translation_jobs
     SET status = 'superseded', lease_token = NULL, lease_expires_at = NULL, updated_at = now()
   WHERE entity_type = p_entity_type AND entity_key = p_entity_key AND field = p_field
     AND locale = p_locale AND source_hash <> p_source_hash AND status IN ('queued', 'processing');

  -- Preserve duplicate-job suppression while allowing interactive requests to
  -- promote an existing queued backfill job to priority 0.
  INSERT INTO public.content_translation_jobs(entity_type, entity_key, field, locale, source_hash, priority)
  VALUES (p_entity_type, p_entity_key, p_field, p_locale, p_source_hash, v_priority)
  ON CONFLICT (entity_type, entity_key, field, locale, source_hash) DO NOTHING;
  RETURN FOUND;
END;
$$;

CREATE OR REPLACE FUNCTION public.enqueue_content_translation_jobs(p_jobs JSONB, p_max_backlog INTEGER DEFAULT 5000)
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_job JSONB;
  v_inserted INTEGER := 0;
BEGIN
  PERFORM app_private.require_content_translation_service();
  IF jsonb_typeof(p_jobs) <> 'array' OR jsonb_array_length(p_jobs) > 100 THEN
    RAISE EXCEPTION 'invalid_translation_jobs';
  END IF;

  FOR v_job IN SELECT value FROM jsonb_array_elements(p_jobs) AS value LOOP
    IF app_private.queue_public_content_translation(
      v_job->>'entity_type', v_job->>'entity_key', v_job->>'field',
      v_job->>'locale', v_job->>'source_hash', p_max_backlog, 0::SMALLINT
    ) THEN
      v_inserted := v_inserted + 1;
    END IF;
  END LOOP;
  RETURN v_inserted;
END;
$$;

CREATE OR REPLACE FUNCTION public.backfill_public_content_translation_jobs(p_limit INTEGER DEFAULT 50)
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_state public.content_translation_backfill_state%ROWTYPE;
  v_item RECORD;
  v_field TEXT;
  v_locale TEXT;
  v_source TEXT;
  v_limit INTEGER := greatest(1, least(coalesce(p_limit, 50), 100));
  v_processed INTEGER := 0;
  v_queue_full BOOLEAN := FALSE;
BEGIN
  PERFORM app_private.require_content_translation_service();
  SELECT * INTO v_state FROM public.content_translation_backfill_state WHERE singleton = TRUE FOR UPDATE;
  IF v_state.completed OR v_state.paused THEN RETURN 0; END IF;

  FOR v_item IN
    SELECT candidate.entity_type, candidate.entity_key, candidate.fields
      FROM (
        SELECT 'product'::TEXT AS entity_type, id::TEXT AS entity_key,
               jsonb_build_object('name', name, 'description', description) AS fields
          FROM public.products WHERE status = 'active' AND review_status = 'approved'
        UNION ALL
        SELECT 'place', id::TEXT, jsonb_build_object('name', name, 'tagline', tagline, 'intro', intro)
          FROM public.places WHERE status = 'active'
        UNION ALL
        SELECT 'place_informational_activity', id::TEXT, jsonb_build_object('title', title, 'description', description)
          FROM public.place_informational_activities WHERE status = 'active'
        UNION ALL
        SELECT 'promotion_campaign', campaign->>'id',
               jsonb_build_object('title', campaign->>'title', 'summary', campaign->>'summary', 'description', campaign->>'description')
          FROM jsonb_array_elements(public.get_public_promotion_campaigns(NULL)) AS campaign
      ) AS candidate
     WHERE (candidate.entity_type, candidate.entity_key) > (v_state.cursor_entity_type, v_state.cursor_entity_key)
     ORDER BY candidate.entity_type, candidate.entity_key
     LIMIT v_limit
  LOOP
    IF (SELECT count(*) FROM public.content_translation_jobs WHERE status IN ('queued', 'processing')) >= 5000 THEN
      v_queue_full := TRUE;
      EXIT;
    END IF;
    FOR v_field, v_source IN SELECT key, value #>> '{}' FROM jsonb_each(v_item.fields) AS entry(key, value) LOOP
      IF v_source IS NULL OR length(btrim(v_source)) = 0 OR length(v_source) > 5000 THEN CONTINUE; END IF;
      FOREACH v_locale IN ARRAY ARRAY['en', 'zh-CN', 'ms'] LOOP
        IF NOT app_private.queue_public_content_translation(
          v_item.entity_type, v_item.entity_key, v_field, v_locale,
          encode(extensions.digest(v_source, 'sha256'), 'hex'), 5000, 1::SMALLINT
        ) AND (SELECT count(*) FROM public.content_translation_jobs WHERE status IN ('queued', 'processing')) >= 5000 THEN
          v_queue_full := TRUE;
          EXIT;
        END IF;
      END LOOP;
      IF v_queue_full THEN EXIT; END IF;
    END LOOP;
    IF v_queue_full THEN EXIT; END IF;

    v_processed := v_processed + 1;
    UPDATE public.content_translation_backfill_state
       SET cursor_entity_type = v_item.entity_type, cursor_entity_key = v_item.entity_key, updated_at = now()
     WHERE singleton = TRUE;
  END LOOP;

  IF v_processed < v_limit AND NOT v_queue_full THEN
    UPDATE public.content_translation_backfill_state SET completed = TRUE, updated_at = now() WHERE singleton = TRUE;
  END IF;
  RETURN v_processed;
END;
$$;

CREATE OR REPLACE FUNCTION public.claim_content_translation_jobs(p_limit INTEGER DEFAULT 10)
RETURNS SETOF public.content_translation_jobs
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  PERFORM app_private.require_content_translation_service();
  UPDATE public.content_translation_jobs
     SET status = 'failed', lease_token = NULL, lease_expires_at = NULL,
         last_error_code = 'attempts_exhausted', updated_at = now()
   WHERE status = 'processing' AND lease_expires_at <= now() AND attempts >= 5;
  RETURN QUERY
  WITH candidates AS (
    SELECT id
      FROM public.content_translation_jobs
     WHERE attempts < 5
       AND ((status = 'queued' AND available_at <= now())
         OR (status = 'processing' AND lease_expires_at <= now()))
     ORDER BY priority ASC, available_at ASC, created_at ASC
     LIMIT greatest(1, least(coalesce(p_limit, 10), 20))
     FOR UPDATE SKIP LOCKED
  )
  UPDATE public.content_translation_jobs AS job
     SET status = 'processing', attempts = job.attempts + 1,
         lease_token = gen_random_uuid(), lease_expires_at = now() + interval '2 minutes', updated_at = now()
    FROM candidates
   WHERE job.id = candidates.id
  RETURNING job.*;
END;
$$;

REVOKE ALL ON FUNCTION app_private.queue_public_content_translation(TEXT, TEXT, TEXT, TEXT, TEXT, INTEGER, SMALLINT) FROM PUBLIC;
REVOKE ALL ON FUNCTION
  public.enqueue_content_translation_jobs(JSONB, INTEGER),
  public.backfill_public_content_translation_jobs(INTEGER),
  public.claim_content_translation_jobs(INTEGER) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION
  public.enqueue_content_translation_jobs(JSONB, INTEGER),
  public.backfill_public_content_translation_jobs(INTEGER),
  public.claim_content_translation_jobs(INTEGER) TO service_role;

NOTIFY pgrst, 'reload schema';
