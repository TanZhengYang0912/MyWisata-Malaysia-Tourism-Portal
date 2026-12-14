-- Keep cached generated descriptions complete while preventing ordinary page
-- visits from reopening terminal work for the same source version.
ALTER TABLE public.public_content_translations
  DROP CONSTRAINT IF EXISTS public_content_translations_translated_text_check;
ALTER TABLE public.public_content_translations
  ADD CONSTRAINT public_content_translations_translated_text_check
    CHECK (length(btrim(translated_text)) BETWEEN 1 AND 10000);
ALTER TABLE public.public_content_translations
  ADD COLUMN IF NOT EXISTS generation_version INTEGER NOT NULL DEFAULT 1
    CHECK (generation_version BETWEEN 1 AND 2);
ALTER TABLE public.public_content_translations
  ADD COLUMN IF NOT EXISTS needs_regeneration BOOLEAN NOT NULL DEFAULT FALSE;

-- Mark only current, publicly available long product descriptions produced by
-- the old 2,000-character prompt. Keep their cache until its replacement wins.
UPDATE public.public_content_translations AS translation
   SET needs_regeneration = TRUE
  FROM public.products AS product
 WHERE translation.entity_type = 'product'
   AND translation.entity_key = product.id::TEXT
   AND translation.field = 'description'
   AND translation.generation_version < 2
   AND length(product.description) > 2000 AND length(product.description) <= 5000
   AND translation.source_hash = encode(extensions.digest(product.description, 'sha256'), 'hex')
   AND product.status = 'active' AND product.review_status = 'approved'
   AND (
     EXISTS (SELECT 1 FROM public.outlets AS outlet
              WHERE outlet.id = product.outlet_id AND outlet.status = 'active' AND outlet.review_status = 'approved')
     OR EXISTS (SELECT 1 FROM public.outlet_offers AS offer
                 JOIN public.outlets AS outlet ON outlet.id = offer.outlet_id
                WHERE offer.product_id = product.id AND offer.status = 'active'
                  AND outlet.status = 'active' AND outlet.review_status = 'approved')
   );

-- A separate keyset cursor repairs only long descriptions that may have been
-- translated from the old 2,000-character prompt prefix.
CREATE TABLE IF NOT EXISTS public.content_translation_repair_state (
  singleton BOOLEAN PRIMARY KEY DEFAULT TRUE CHECK (singleton),
  cursor_product_id TEXT NOT NULL DEFAULT '',
  completed BOOLEAN NOT NULL DEFAULT FALSE,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
INSERT INTO public.content_translation_repair_state(singleton) VALUES (TRUE) ON CONFLICT (singleton) DO NOTHING;
ALTER TABLE public.content_translation_repair_state ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.content_translation_repair_state FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.content_translation_repair_state TO service_role;

CREATE OR REPLACE FUNCTION app_private.queue_public_content_translation(
  p_entity_type TEXT,
  p_entity_key TEXT,
  p_field TEXT,
  p_locale TEXT,
  p_source_hash TEXT,
  p_max_backlog INTEGER DEFAULT 5000
)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE v_field_allowed BOOLEAN;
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
  IF (SELECT count(*) FROM public.content_translation_jobs WHERE status IN ('queued', 'processing')) >= greatest(1, least(coalesce(p_max_backlog, 5000), 20000)) THEN
    RETURN FALSE;
  END IF;
  UPDATE public.content_translation_jobs
     SET status = 'superseded', lease_token = NULL, lease_expires_at = NULL, updated_at = now()
   WHERE entity_type = p_entity_type AND entity_key = p_entity_key AND field = p_field
     AND locale = p_locale AND source_hash <> p_source_hash AND status IN ('queued', 'processing');

  -- A conflict means this exact source version was already attempted. A
  -- failed or superseded version needs an explicit repair action, not browsing.
  INSERT INTO public.content_translation_jobs(entity_type, entity_key, field, locale, source_hash)
  VALUES (p_entity_type, p_entity_key, p_field, p_locale, p_source_hash)
  ON CONFLICT (entity_type, entity_key, field, locale, source_hash) DO NOTHING;
  RETURN FOUND;
END;
$$;

CREATE OR REPLACE FUNCTION public.repair_legacy_product_description_translations(p_limit INTEGER DEFAULT 50)
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_state public.content_translation_repair_state%ROWTYPE;
  v_product RECORD;
  v_locale TEXT;
  v_limit INTEGER := greatest(1, least(coalesce(p_limit, 50), 100));
  v_processed INTEGER := 0;
  v_queue_full BOOLEAN := FALSE;
BEGIN
  PERFORM app_private.require_content_translation_service();
  SELECT * INTO v_state FROM public.content_translation_repair_state WHERE singleton = TRUE FOR UPDATE;
  IF v_state.completed THEN RETURN 0; END IF;
  FOR v_product IN
    SELECT product.id::TEXT AS id, product.description
      FROM public.products AS product
     WHERE product.id::TEXT > v_state.cursor_product_id
       AND product.status = 'active' AND product.review_status = 'approved'
       AND length(product.description) > 2000 AND length(product.description) <= 5000
       AND (
         EXISTS (SELECT 1 FROM public.outlets AS outlet
                  WHERE outlet.id = product.outlet_id AND outlet.status = 'active' AND outlet.review_status = 'approved')
         OR EXISTS (SELECT 1 FROM public.outlet_offers AS offer
                      JOIN public.outlets AS outlet ON outlet.id = offer.outlet_id
                     WHERE offer.product_id = product.id AND offer.status = 'active'
                       AND outlet.status = 'active' AND outlet.review_status = 'approved')
       )
     ORDER BY product.id::TEXT
     LIMIT v_limit
  LOOP
    IF (SELECT count(*) FROM public.content_translation_jobs WHERE status IN ('queued', 'processing')) >= 4997 THEN
      v_queue_full := TRUE;
      EXIT;
    END IF;
    DELETE FROM public.content_translation_jobs
     WHERE entity_type = 'product' AND entity_key = v_product.id AND field = 'description'
       AND source_hash = encode(extensions.digest(v_product.description, 'sha256'), 'hex')
       AND status IN ('completed', 'failed', 'superseded');
    FOREACH v_locale IN ARRAY ARRAY['en', 'zh-CN', 'ms'] LOOP
      PERFORM app_private.queue_public_content_translation(
        'product', v_product.id, 'description', v_locale,
        encode(extensions.digest(v_product.description, 'sha256'), 'hex'), 5000
      );
    END LOOP;
    v_processed := v_processed + 1;
    UPDATE public.content_translation_repair_state
       SET cursor_product_id = v_product.id, updated_at = now()
     WHERE singleton = TRUE;
  END LOOP;
  IF v_processed < v_limit AND NOT v_queue_full THEN
    UPDATE public.content_translation_repair_state SET completed = TRUE, updated_at = now() WHERE singleton = TRUE;
  END IF;
  RETURN v_processed;
END;
$$;

REVOKE ALL ON FUNCTION public.repair_legacy_product_description_translations(INTEGER) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.repair_legacy_product_description_translations(INTEGER) TO service_role;

CREATE OR REPLACE FUNCTION public.complete_content_translation_job(
  p_job_id UUID,
  p_lease_token UUID,
  p_current_source_hash TEXT,
  p_translated_text TEXT,
  p_provider TEXT,
  p_model TEXT
)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE v_job public.content_translation_jobs%ROWTYPE;
BEGIN
  PERFORM app_private.require_content_translation_service();
  IF p_translated_text IS NULL OR length(btrim(p_translated_text)) NOT BETWEEN 1 AND 10000
     OR p_translated_text ~ '<[^>]+>' OR p_current_source_hash !~ '^[a-f0-9]{64}$' THEN
    RAISE EXCEPTION 'invalid_translation_output';
  END IF;
  SELECT * INTO v_job FROM public.content_translation_jobs
   WHERE id = p_job_id AND status = 'processing' AND lease_token = p_lease_token FOR UPDATE;
  IF NOT FOUND THEN RETURN FALSE; END IF;
  IF v_job.source_hash <> p_current_source_hash THEN
    UPDATE public.content_translation_jobs
       SET status = 'superseded', lease_token = NULL, lease_expires_at = NULL, updated_at = now()
     WHERE id = p_job_id;
    RETURN FALSE;
  END IF;
  DELETE FROM public.public_content_translations
   WHERE entity_type = v_job.entity_type AND entity_key = v_job.entity_key
     AND field = v_job.field AND locale = v_job.locale AND source_hash <> v_job.source_hash;
  INSERT INTO public.public_content_translations(
    entity_type, entity_key, field, locale, source_hash, translated_text, provider, model, generation_version, needs_regeneration
  ) VALUES (
    v_job.entity_type, v_job.entity_key, v_job.field, v_job.locale,
    v_job.source_hash, btrim(p_translated_text), p_provider, p_model, 2, FALSE
  )
  ON CONFLICT (entity_type, entity_key, field, locale, source_hash)
  DO UPDATE SET translated_text = EXCLUDED.translated_text,
                provider = EXCLUDED.provider, model = EXCLUDED.model,
                generation_version = EXCLUDED.generation_version,
                needs_regeneration = EXCLUDED.needs_regeneration, updated_at = now();
  UPDATE public.content_translation_jobs
     SET status = 'completed', lease_token = NULL, lease_expires_at = NULL,
         last_error_code = NULL, completed_at = now(), updated_at = now()
   WHERE id = p_job_id;
  RETURN TRUE;
END;
$$;

NOTIFY pgrst, 'reload schema';
