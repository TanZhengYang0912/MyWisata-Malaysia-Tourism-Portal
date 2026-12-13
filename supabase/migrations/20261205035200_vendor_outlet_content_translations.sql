-- Extend public content translations to cover approved vendor names/descriptions
-- and active/approved outlet names, preserving hash deduplication and cache invalidation.

ALTER TABLE public.public_content_translations
  DROP CONSTRAINT IF EXISTS public_content_translations_entity_type_check;
ALTER TABLE public.public_content_translations
  ADD CONSTRAINT public_content_translations_entity_type_check
    CHECK (entity_type IN (
      'product', 'place', 'place_informational_activity', 'review',
      'promotion_campaign', 'vendor_event_promotion', 'vendor', 'outlet'
    ));

ALTER TABLE public.content_translation_jobs
  DROP CONSTRAINT IF EXISTS content_translation_jobs_entity_type_check;
ALTER TABLE public.content_translation_jobs
  ADD CONSTRAINT content_translation_jobs_entity_type_check
    CHECK (entity_type IN (
      'product', 'place', 'place_informational_activity', 'review',
      'promotion_campaign', 'vendor_event_promotion', 'vendor', 'outlet'
    ));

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
  IF p_entity_type NOT IN (
       'product', 'place', 'place_informational_activity', 'review',
       'promotion_campaign', 'vendor_event_promotion', 'vendor', 'outlet'
     )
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
    WHEN 'vendor' THEN p_field IN ('name', 'description')
    WHEN 'outlet' THEN p_field IN ('name')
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

  INSERT INTO public.content_translation_jobs(entity_type, entity_key, field, locale, source_hash, priority)
  VALUES (p_entity_type, p_entity_key, p_field, p_locale, p_source_hash, v_priority)
  ON CONFLICT (entity_type, entity_key, field, locale, source_hash) DO NOTHING;
  RETURN FOUND;
END;
$$;

CREATE OR REPLACE FUNCTION app_private.invalidate_vendor_outlet_public_translations()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_entity_type TEXT;
  v_entity_key TEXT;
  v_is_public BOOLEAN := FALSE;
  v_fields TEXT[] := ARRAY[]::TEXT[];
  v_field TEXT;
  v_source TEXT;
  v_changed BOOLEAN := FALSE;
BEGIN
  IF TG_TABLE_NAME = 'vendors' THEN
    v_entity_type := 'vendor';
    v_entity_key := CASE WHEN TG_OP = 'DELETE' THEN OLD.id::TEXT ELSE NEW.id::TEXT END;
    v_is_public := TG_OP <> 'DELETE' AND NEW.status = 'approved';
    v_fields := ARRAY['name', 'description'];
  ELSIF TG_TABLE_NAME = 'outlets' THEN
    v_entity_type := 'outlet';
    v_entity_key := CASE WHEN TG_OP = 'DELETE' THEN OLD.id::TEXT ELSE NEW.id::TEXT END;
    v_is_public := TG_OP <> 'DELETE' AND NEW.status = 'active' AND NEW.review_status = 'approved';
    v_fields := ARRAY['name'];
  ELSE
    IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
    RETURN NEW;
  END IF;

  IF TG_OP = 'DELETE' OR NOT v_is_public THEN
    DELETE FROM public.public_content_translations WHERE entity_type = v_entity_type AND entity_key = v_entity_key;
    UPDATE public.content_translation_jobs
       SET status = 'superseded', lease_token = NULL, lease_expires_at = NULL, updated_at = now()
     WHERE entity_type = v_entity_type AND entity_key = v_entity_key AND status IN ('queued', 'processing');
    IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
    RETURN NEW;
  END IF;

  FOREACH v_field IN ARRAY v_fields LOOP
    v_source := to_jsonb(NEW)->>v_field;
    v_changed := TG_OP = 'INSERT'
      OR (to_jsonb(OLD)->>v_field) IS DISTINCT FROM v_source
      OR (TG_TABLE_NAME = 'vendors' AND (to_jsonb(OLD)->>'status') IS DISTINCT FROM (to_jsonb(NEW)->>'status'))
      OR (TG_TABLE_NAME = 'outlets' AND (
        (to_jsonb(OLD)->>'status') IS DISTINCT FROM (to_jsonb(NEW)->>'status')
        OR (to_jsonb(OLD)->>'review_status') IS DISTINCT FROM (to_jsonb(NEW)->>'review_status')
      ));
    IF v_changed THEN
      DELETE FROM public.public_content_translations
       WHERE entity_type = v_entity_type AND entity_key = v_entity_key AND field = v_field;
      UPDATE public.content_translation_jobs
         SET status = 'superseded', lease_token = NULL, lease_expires_at = NULL, updated_at = now()
       WHERE entity_type = v_entity_type AND entity_key = v_entity_key AND field = v_field
         AND status IN ('queued', 'processing');
    END IF;
  END LOOP;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS vendors_public_translation_sync ON public.vendors;
CREATE TRIGGER vendors_public_translation_sync
  AFTER INSERT OR UPDATE OF name, description, status OR DELETE ON public.vendors
  FOR EACH ROW EXECUTE FUNCTION app_private.invalidate_vendor_outlet_public_translations();

DROP TRIGGER IF EXISTS outlets_public_translation_sync ON public.outlets;
CREATE TRIGGER outlets_public_translation_sync
  AFTER INSERT OR UPDATE OF name, status, review_status OR DELETE ON public.outlets
  FOR EACH ROW EXECUTE FUNCTION app_private.invalidate_vendor_outlet_public_translations();

REVOKE ALL ON FUNCTION app_private.invalidate_vendor_outlet_public_translations() FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION app_private.queue_public_content_translation(TEXT, TEXT, TEXT, TEXT, TEXT, INTEGER, SMALLINT) FROM PUBLIC;
