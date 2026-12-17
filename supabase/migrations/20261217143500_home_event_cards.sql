-- Home event cards: admins pin up to four events to the Home hero's slots and
-- may override a pinned card's title, photo, stop and stall count display.
-- Empty slots auto-fill on Home with selectFeaturedPublicCampaigns (app code).
-- See docs/plans/2026-12-17-1435-admin-home-event-cards.md.

CREATE TABLE IF NOT EXISTS public.home_event_cards (
  slot        SMALLINT PRIMARY KEY CHECK (slot BETWEEN 1 AND 4),
  campaign_id UUID NOT NULL UNIQUE REFERENCES public.promotion_campaigns(id) ON DELETE CASCADE,
  title_en    TEXT CHECK (char_length(title_en) <= 120),
  title_ms    TEXT CHECK (char_length(title_ms) <= 120),
  title_zh    TEXT CHECK (char_length(title_zh) <= 120),
  image_path  TEXT CHECK (image_path ~ '^home-cards/[A-Za-z0-9._-]+$'),
  location_id UUID REFERENCES public.promotion_campaign_locations(id) ON DELETE SET NULL,
  show_stalls BOOLEAN NOT NULL DEFAULT TRUE,
  updated_by  UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE public.home_event_cards ENABLE ROW LEVEL SECURITY;

-- No policies: Home and the admin API read with the service role; writes only
-- through save_home_event_cards below.
REVOKE ALL ON TABLE public.home_event_cards FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON TABLE public.home_event_cards TO service_role;

-- Replaces the whole set (at most four rows) in one transaction. Raises
-- not_authorized, stale (another save landed since p_expected_updated_at),
-- invalid_cards or invalid_location. An identical set writes nothing.
CREATE OR REPLACE FUNCTION app_private.save_home_event_cards(p_cards jsonb, p_expected_updated_at timestamptz)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  v_current_at timestamptz;
  v_new jsonb;
  v_old jsonb;
  v_removed text[];
BEGIN
  IF NOT public.has_staff_permission(auth.uid(), 'admin.promotion_campaign.manage') THEN
    RAISE EXCEPTION 'not_authorized' USING ERRCODE = '42501';
  END IF;
  IF p_cards IS NULL OR jsonb_typeof(p_cards) <> 'array' OR jsonb_array_length(p_cards) > 4 THEN
    RAISE EXCEPTION 'invalid_cards' USING ERRCODE = '22023';
  END IF;

  LOCK TABLE public.home_event_cards IN SHARE ROW EXCLUSIVE MODE;
  SELECT max(updated_at) INTO v_current_at FROM public.home_event_cards;
  IF v_current_at IS DISTINCT FROM p_expected_updated_at THEN
    RAISE EXCEPTION 'stale' USING ERRCODE = '40001';
  END IF;

  SELECT coalesce(jsonb_agg(jsonb_build_object(
           'slot', i.slot, 'campaign_id', i.campaign_id,
           'title_en', i.title_en, 'title_ms', i.title_ms, 'title_zh', i.title_zh,
           'image_path', i.image_path, 'location_id', i.location_id, 'show_stalls', i.show_stalls
         ) ORDER BY i.slot), '[]'::jsonb)
    INTO v_new
    FROM (
      SELECT (c->>'slot')::smallint AS slot,
             (c->>'campaign_id')::uuid AS campaign_id,
             nullif(btrim(c->>'title_en'), '') AS title_en,
             nullif(btrim(c->>'title_ms'), '') AS title_ms,
             nullif(btrim(c->>'title_zh'), '') AS title_zh,
             nullif(c->>'image_path', '') AS image_path,
             (c->>'location_id')::uuid AS location_id,
             coalesce((c->>'show_stalls')::boolean, true) AS show_stalls
        FROM jsonb_array_elements(p_cards) AS c
    ) AS i;

  IF (SELECT count(DISTINCT x.slot) <> count(*) OR count(DISTINCT x.campaign_id) <> count(*)
        FROM jsonb_to_recordset(v_new) AS x(slot smallint, campaign_id uuid)) THEN
    RAISE EXCEPTION 'invalid_cards' USING ERRCODE = '22023';
  END IF;
  IF EXISTS (
    SELECT 1 FROM jsonb_to_recordset(v_new) AS x(campaign_id uuid, location_id uuid)
     WHERE x.location_id IS NOT NULL
       AND NOT EXISTS (
         SELECT 1 FROM public.promotion_campaign_locations l
          WHERE l.id = x.location_id AND l.campaign_id = x.campaign_id
       )
  ) THEN
    RAISE EXCEPTION 'invalid_location' USING ERRCODE = '22023';
  END IF;

  SELECT coalesce(jsonb_agg(jsonb_build_object(
           'slot', h.slot, 'campaign_id', h.campaign_id,
           'title_en', h.title_en, 'title_ms', h.title_ms, 'title_zh', h.title_zh,
           'image_path', h.image_path, 'location_id', h.location_id, 'show_stalls', h.show_stalls
         ) ORDER BY h.slot), '[]'::jsonb)
    INTO v_old
    FROM public.home_event_cards h;

  IF v_new = v_old THEN
    RETURN jsonb_build_object('changed', false, 'updatedAt', v_current_at, 'removedImagePaths', '[]'::jsonb);
  END IF;

  SELECT array_agg(h.image_path) INTO v_removed
    FROM public.home_event_cards h
   WHERE h.image_path IS NOT NULL
     AND h.image_path NOT IN (
       SELECT x.image_path FROM jsonb_to_recordset(v_new) AS x(image_path text) WHERE x.image_path IS NOT NULL
     );

  DELETE FROM public.home_event_cards WHERE true;
  INSERT INTO public.home_event_cards
    (slot, campaign_id, title_en, title_ms, title_zh, image_path, location_id, show_stalls, updated_by, updated_at)
  SELECT x.slot, x.campaign_id, x.title_en, x.title_ms, x.title_zh, x.image_path, x.location_id, x.show_stalls, auth.uid(), now()
    FROM jsonb_to_recordset(v_new) AS x(
      slot smallint, campaign_id uuid, title_en text, title_ms text, title_zh text,
      image_path text, location_id uuid, show_stalls boolean
    );

  RETURN jsonb_build_object(
    'changed', true,
    'updatedAt', (SELECT max(updated_at) FROM public.home_event_cards),
    'removedImagePaths', to_jsonb(coalesce(v_removed, '{}'::text[]))
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.save_home_event_cards(p_cards jsonb, p_expected_updated_at timestamptz)
RETURNS jsonb
LANGUAGE sql SECURITY INVOKER SET search_path = '' AS $$ SELECT app_private.save_home_event_cards(p_cards, p_expected_updated_at) $$;

REVOKE ALL ON FUNCTION app_private.save_home_event_cards(jsonb, timestamptz), public.save_home_event_cards(jsonb, timestamptz)
  FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION app_private.save_home_event_cards(jsonb, timestamptz), public.save_home_event_cards(jsonb, timestamptz)
  TO authenticated;
