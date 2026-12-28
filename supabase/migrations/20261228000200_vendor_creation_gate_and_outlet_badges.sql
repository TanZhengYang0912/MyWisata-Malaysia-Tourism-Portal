-- Only approved vendors add outlets and listings. Outlet badges come from an
-- admin-managed list and reach customers after a review.
SET lock_timeout = '5s';

CREATE FUNCTION app_private.require_approved_vendor_for_catalogue_insert()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_status text;
BEGIN
  SELECT status INTO v_status FROM public.vendors WHERE id = NEW.vendor_id;
  IF v_status = 'approved' THEN RETURN NEW; END IF;
  -- An application is submitted together with its first outlet.
  IF TG_TABLE_NAME = 'outlets' AND v_status = 'pending'
    AND NOT EXISTS (SELECT 1 FROM public.outlets WHERE vendor_id = NEW.vendor_id)
  THEN
    RETURN NEW;
  END IF;
  -- An unknown vendor is reported by the foreign key.
  IF v_status IS NULL THEN RETURN NEW; END IF;
  RAISE EXCEPTION 'vendor_not_approved' USING ERRCODE = 'check_violation';
END;
$$;
REVOKE ALL ON FUNCTION app_private.require_approved_vendor_for_catalogue_insert() FROM PUBLIC, anon, authenticated, service_role;
CREATE TRIGGER outlets_require_approved_vendor BEFORE INSERT ON public.outlets
  FOR EACH ROW EXECUTE FUNCTION app_private.require_approved_vendor_for_catalogue_insert();
CREATE TRIGGER products_require_approved_vendor BEFORE INSERT ON public.products
  FOR EACH ROW EXECUTE FUNCTION app_private.require_approved_vendor_for_catalogue_insert();

CREATE TABLE public.badges (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slug text NOT NULL UNIQUE CHECK (slug ~ '^[a-z0-9_]{2,40}$'),
  label_en text NOT NULL CHECK (char_length(btrim(label_en)) BETWEEN 1 AND 40),
  label_ms text NOT NULL CHECK (char_length(btrim(label_ms)) BETWEEN 1 AND 40),
  label_zh text NOT NULL CHECK (char_length(btrim(label_zh)) BETWEEN 1 AND 40),
  sort_order integer NOT NULL DEFAULT 0,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX badges_label_en_key ON public.badges (lower(btrim(label_en)));
ALTER TABLE public.badges ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.badges FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON public.badges TO service_role;
GRANT INSERT (slug, label_en, label_ms, label_zh, sort_order) ON public.badges TO service_role;
GRANT UPDATE (label_en, label_ms, label_zh, is_active) ON public.badges TO service_role;
CREATE TRIGGER badges_set_updated_at BEFORE UPDATE ON public.badges
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

INSERT INTO public.badges (slug, label_en, label_ms, label_zh, sort_order) VALUES
  ('hidden_gem', 'Hidden Gem', 'Permata Tersembunyi', '隐藏宝藏', 10),
  ('family_friendly', 'Family Friendly', 'Mesra Keluarga', '亲子友好', 20),
  ('couple_friendly', 'Couple Friendly', 'Mesra Pasangan', '情侣友好', 30);

-- 'removing' is still shown to customers: it leaves when the waiting choice is approved.
CREATE TABLE public.outlet_badges (
  outlet_id uuid NOT NULL REFERENCES public.outlets(id) ON DELETE CASCADE,
  badge_id uuid NOT NULL REFERENCES public.badges(id) ON DELETE RESTRICT,
  status text NOT NULL CHECK (status IN ('pending', 'approved', 'removing', 'rejected')),
  chosen_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  chosen_at timestamptz NOT NULL DEFAULT now(),
  decided_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  decided_at timestamptz,
  reason_category text CHECK (reason_category IN ('incomplete_information', 'inaccurate_information', 'inappropriate_content', 'duplicate_listing', 'image_problem', 'other')),
  decision_note text CHECK (char_length(decision_note) <= 500),
  PRIMARY KEY (outlet_id, badge_id),
  CHECK (status <> 'rejected' OR (reason_category IS NOT NULL AND decision_note IS NOT NULL))
);
CREATE INDEX outlet_badges_badge_id_idx ON public.outlet_badges (badge_id);
CREATE INDEX outlet_badges_chosen_by_idx ON public.outlet_badges (chosen_by) WHERE chosen_by IS NOT NULL;
CREATE INDEX outlet_badges_decided_by_idx ON public.outlet_badges (decided_by) WHERE decided_by IS NOT NULL;
CREATE INDEX outlet_badges_pending_idx ON public.outlet_badges (chosen_at, outlet_id) WHERE status = 'pending';
ALTER TABLE public.outlet_badges ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.outlet_badges FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON public.outlet_badges TO service_role;

-- Badges customers already see stay approved.
INSERT INTO public.outlet_badges (outlet_id, badge_id, status, chosen_by)
SELECT o.id, b.id, 'approved', v.owner_id
  FROM public.outlets o
  JOIN public.vendors v ON v.id = o.vendor_id
  JOIN public.badges b ON b.slug = ANY (o.badge_slugs);

CREATE FUNCTION app_private.visible_outlet_badge_slugs(p_outlet_id uuid)
RETURNS text[] LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT coalesce(array_agg(b.slug ORDER BY b.sort_order, b.slug), '{}'::text[])
    FROM public.outlet_badges ob
    JOIN public.badges b ON b.id = ob.badge_id
   WHERE ob.outlet_id = p_outlet_id AND ob.status IN ('approved', 'removing') AND b.is_active;
$$;
REVOKE ALL ON FUNCTION app_private.visible_outlet_badge_slugs(uuid) FROM PUBLIC, anon, authenticated, service_role;

-- Runs while the outlet row is locked by the write that carries the choice.
CREATE FUNCTION app_private.choose_outlet_badges(p_outlet_id uuid, p_vendor_id uuid, p_slugs text[])
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_ids uuid[];
  v_current uuid[];
  v_waits boolean;
  v_now timestamptz := clock_timestamp();
  v_owner_id uuid;
BEGIN
  IF cardinality(p_slugs) > 3 THEN
    RAISE EXCEPTION 'outlet_badge_limit' USING ERRCODE = 'check_violation';
  END IF;
  SELECT coalesce(array_agg(b.id ORDER BY b.id), '{}'::uuid[]) INTO v_ids
    FROM public.badges b WHERE b.slug = ANY (p_slugs) AND b.is_active;
  -- Fewer rows than names means a repeated, unknown or inactive badge.
  IF cardinality(v_ids) <> cardinality(p_slugs) THEN
    RAISE EXCEPTION 'outlet_badge_not_available' USING ERRCODE = 'check_violation';
  END IF;

  SELECT coalesce(array_agg(ob.badge_id ORDER BY ob.badge_id), '{}'::uuid[]) INTO v_current
    FROM public.outlet_badges ob JOIN public.badges b ON b.id = ob.badge_id
   WHERE ob.outlet_id = p_outlet_id AND ob.status IN ('approved', 'pending') AND b.is_active;
  IF v_current = v_ids THEN RETURN; END IF;

  SELECT owner_id INTO v_owner_id FROM public.vendors WHERE id = p_vendor_id;
  DELETE FROM public.outlet_badges WHERE outlet_id = p_outlet_id AND status IN ('pending', 'rejected');
  v_waits := EXISTS (
    SELECT 1 FROM unnest(v_ids) AS wanted(badge_id)
     WHERE NOT EXISTS (SELECT 1 FROM public.outlet_badges ob WHERE ob.outlet_id = p_outlet_id AND ob.badge_id = wanted.badge_id)
  );
  UPDATE public.outlet_badges SET status = 'approved'
   WHERE outlet_id = p_outlet_id AND status = 'removing' AND badge_id = ANY (v_ids);
  IF v_waits THEN
    UPDATE public.outlet_badges SET status = 'removing'
     WHERE outlet_id = p_outlet_id AND status = 'approved' AND badge_id <> ALL (v_ids);
  ELSE
    DELETE FROM public.outlet_badges WHERE outlet_id = p_outlet_id AND badge_id <> ALL (v_ids);
  END IF;
  INSERT INTO public.outlet_badges (outlet_id, badge_id, status, chosen_by, chosen_at)
  SELECT p_outlet_id, wanted.badge_id, 'pending', v_owner_id, v_now FROM unnest(v_ids) AS wanted(badge_id)
  ON CONFLICT (outlet_id, badge_id) DO NOTHING;
END;
$$;
REVOKE ALL ON FUNCTION app_private.choose_outlet_badges(uuid, uuid, text[]) FROM PUBLIC, anon, authenticated, service_role;

-- outlets.badge_slugs stays the list customers see. Writing it records a choice;
-- writing NULL only recalculates it.
CREATE FUNCTION app_private.sync_outlet_badge_slugs()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    PERFORM app_private.choose_outlet_badges(NEW.id, NEW.vendor_id, NEW.badge_slugs);
    UPDATE public.outlets SET badge_slugs = NULL WHERE id = NEW.id;
    RETURN NULL;
  END IF;
  IF NEW.badge_slugs IS NOT NULL THEN
    PERFORM app_private.choose_outlet_badges(NEW.id, NEW.vendor_id, NEW.badge_slugs);
  END IF;
  NEW.badge_slugs := app_private.visible_outlet_badge_slugs(NEW.id);
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION app_private.sync_outlet_badge_slugs() FROM PUBLIC, anon, authenticated, service_role;
CREATE TRIGGER outlets_badge_choice_insert AFTER INSERT ON public.outlets
  FOR EACH ROW WHEN (NEW.badge_slugs <> '{}'::text[]) EXECUTE FUNCTION app_private.sync_outlet_badge_slugs();
CREATE TRIGGER outlets_badge_choice_update BEFORE UPDATE OF badge_slugs ON public.outlets
  FOR EACH ROW EXECUTE FUNCTION app_private.sync_outlet_badge_slugs();

CREATE FUNCTION app_private.refresh_outlets_after_badge_toggle()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  UPDATE public.outlets o SET badge_slugs = NULL
   WHERE o.id IN (SELECT ob.outlet_id FROM public.outlet_badges ob WHERE ob.badge_id = NEW.id AND ob.status IN ('approved', 'removing'));
  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION app_private.refresh_outlets_after_badge_toggle() FROM PUBLIC, anon, authenticated, service_role;
CREATE TRIGGER badges_refresh_outlets AFTER UPDATE OF is_active ON public.badges
  FOR EACH ROW WHEN (OLD.is_active IS DISTINCT FROM NEW.is_active) EXECUTE FUNCTION app_private.refresh_outlets_after_badge_toggle();

CREATE FUNCTION public.list_outlet_badge_queue(p_page integer DEFAULT 1, p_page_size integer DEFAULT 10)
RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path = '' AS $$
  WITH waiting AS (
    -- The version covers every badge the reviewer compares, inactive ones too: switching one on or off
    -- changes what a decision applies to.
    SELECT ob.outlet_id, max(greatest(ob.chosen_at, b.updated_at)) AS version,
           max(ob.chosen_at) FILTER (WHERE ob.status = 'pending') AS chosen_at
      FROM public.outlet_badges ob JOIN public.badges b ON b.id = ob.badge_id
     WHERE ob.status IN ('approved', 'removing', 'pending')
     GROUP BY ob.outlet_id HAVING bool_or(b.is_active AND ob.status = 'pending')
  ), queue AS (
    -- An outlet that is itself under review brings its badges here once it is approved.
    SELECT o.id, o.name, v.id AS vendor_id, v.name AS vendor_name, w.version,
           greatest(w.chosen_at, o.reviewed_at) AS waiting_since
      FROM waiting w
      JOIN public.outlets o ON o.id = w.outlet_id AND o.review_status = 'approved'
      JOIN public.vendors v ON v.id = o.vendor_id AND v.status = 'approved'
  ), page AS (
    SELECT * FROM queue ORDER BY waiting_since, id
     LIMIT least(greatest(coalesce(p_page_size, 10), 1), 50)
     OFFSET (greatest(coalesce(p_page, 1), 1)::bigint - 1) * least(greatest(coalesce(p_page_size, 10), 1), 50)
  )
  SELECT jsonb_build_object(
    'total', (SELECT count(*) FROM queue),
    'items', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'outletId', page.id, 'outletName', page.name, 'vendorId', page.vendor_id, 'vendorName', page.vendor_name,
        'version', page.version, 'waitingSince', page.waiting_since,
        'current', shown.current, 'proposed', shown.proposed
      ) ORDER BY page.waiting_since, page.id)
        FROM page CROSS JOIN LATERAL (
          SELECT coalesce(jsonb_agg(badge.label ORDER BY badge.sort_order, badge.slug) FILTER (WHERE badge.status IN ('approved', 'removing')), '[]'::jsonb) AS current,
                 coalesce(jsonb_agg(badge.label ORDER BY badge.sort_order, badge.slug) FILTER (WHERE badge.status IN ('approved', 'pending')), '[]'::jsonb) AS proposed
            FROM (
              SELECT ob.status, b.sort_order, b.slug,
                     jsonb_build_object('slug', b.slug, 'label_en', b.label_en, 'label_ms', b.label_ms, 'label_zh', b.label_zh) AS label
                FROM public.outlet_badges ob JOIN public.badges b ON b.id = ob.badge_id
               WHERE ob.outlet_id = page.id AND b.is_active
            ) badge
        ) shown
    ), '[]'::jsonb)
  );
$$;
REVOKE ALL ON FUNCTION public.list_outlet_badge_queue(integer, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.list_outlet_badge_queue(integer, integer) TO service_role;

CREATE FUNCTION app_private.review_outlet_badges(p_outlet_id uuid, p_expected_version timestamptz, p_action text, p_note text, p_reason_category text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_actor_id uuid := auth.uid();
  v_outlet record;
  v_version timestamptz;
  v_pending uuid[];
  v_proposed text;
  v_visible text[];
  v_now timestamptz := clock_timestamp();
  v_status text := CASE WHEN p_action = 'approve' THEN 'approved' ELSE 'rejected' END;
  v_note text := nullif(btrim(p_note), '');
  v_reason_category text := CASE WHEN p_action <> 'approve' THEN coalesce(p_reason_category, 'other') END;
BEGIN
  IF v_actor_id IS NULL THEN RAISE EXCEPTION 'authentication_required'; END IF;
  IF public.has_staff_permission(v_actor_id, 'admin.catalogue.review') IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'catalogue_review_permission_required';
  END IF;
  IF p_action IS NULL OR p_action NOT IN ('approve', 'reject') THEN RAISE EXCEPTION 'invalid_action'; END IF;
  IF p_action = 'reject' AND char_length(coalesce(v_note, '')) < 10 THEN RAISE EXCEPTION 'review_reason_required'; END IF;
  IF char_length(coalesce(v_note, '')) > 500 THEN RAISE EXCEPTION 'review_reason_too_long'; END IF;
  IF p_reason_category IS NOT NULL AND p_reason_category NOT IN ('incomplete_information', 'inaccurate_information', 'inappropriate_content', 'duplicate_listing', 'image_problem', 'other') THEN
    RAISE EXCEPTION 'invalid_reason_category';
  END IF;
  IF p_expected_version IS NULL THEN RAISE EXCEPTION 'expected_version_required'; END IF;

  -- Same lock order as switching a badge on or off: badges first, then the outlet.
  PERFORM 1 FROM public.badges b
    WHERE b.id IN (SELECT ob.badge_id FROM public.outlet_badges ob WHERE ob.outlet_id = p_outlet_id)
    ORDER BY b.id FOR SHARE;
  SELECT o.id, o.name, o.vendor_id, o.badge_slugs, o.review_status, v.owner_id, v.status AS vendor_status INTO v_outlet
    FROM public.outlets o JOIN public.vendors v ON v.id = o.vendor_id
   WHERE o.id = p_outlet_id FOR UPDATE OF o;
  IF NOT FOUND THEN RAISE EXCEPTION 'outlet_badges_not_found'; END IF;
  IF v_outlet.owner_id = v_actor_id OR EXISTS (
    SELECT 1 FROM public.outlet_managers m JOIN public.outlets mo ON mo.id = m.outlet_id
     WHERE mo.vendor_id = v_outlet.vendor_id AND m.user_id = v_actor_id
  ) THEN
    RAISE EXCEPTION 'self_dealing';
  END IF;

  -- Same version as in list_outlet_badge_queue().
  SELECT array_agg(ob.badge_id) FILTER (WHERE b.is_active AND ob.status = 'pending'), max(greatest(ob.chosen_at, b.updated_at))
    INTO v_pending, v_version
    FROM public.outlet_badges ob JOIN public.badges b ON b.id = ob.badge_id
   WHERE ob.outlet_id = p_outlet_id AND ob.status IN ('approved', 'removing', 'pending');
  IF v_pending IS NULL OR v_outlet.review_status <> 'approved' OR v_outlet.vendor_status <> 'approved' THEN
    RAISE EXCEPTION 'outlet_badges_not_pending';
  END IF;
  IF v_version <> p_expected_version THEN RAISE EXCEPTION 'outlet_badges_changed'; END IF;
  SELECT string_agg(b.slug, ', ' ORDER BY b.sort_order, b.slug) INTO v_proposed
    FROM public.outlet_badges ob JOIN public.badges b ON b.id = ob.badge_id
   WHERE ob.outlet_id = p_outlet_id AND ob.status IN ('approved', 'pending') AND b.is_active;

  UPDATE public.outlet_badges
     SET status = v_status, decided_by = v_actor_id, decided_at = v_now, decision_note = v_note, reason_category = v_reason_category
   WHERE outlet_id = p_outlet_id AND badge_id = ANY (v_pending);
  IF p_action = 'approve' THEN
    DELETE FROM public.outlet_badges WHERE outlet_id = p_outlet_id AND status = 'removing';
  ELSE
    UPDATE public.outlet_badges SET status = 'approved' WHERE outlet_id = p_outlet_id AND status = 'removing';
  END IF;
  UPDATE public.outlets SET badge_slugs = NULL WHERE id = p_outlet_id RETURNING badge_slugs INTO v_visible;

  INSERT INTO public.audit_logs (actor_id, action, entity_type, entity_id, before_data, after_data, note)
  VALUES (v_actor_id, 'outlet_badges.' || p_action, 'outlet', p_outlet_id,
    jsonb_build_object('badges', array_to_string(v_outlet.badge_slugs, ', ')),
    jsonb_strip_nulls(jsonb_build_object('badges', array_to_string(v_visible, ', '), 'requested_badges', v_proposed, 'reason_category', v_reason_category)),
    v_note);

  RETURN jsonb_build_object('outletId', p_outlet_id, 'outletName', v_outlet.name, 'vendorId', v_outlet.vendor_id,
    'ownerId', v_outlet.owner_id, 'status', v_status, 'version', v_version, 'decidedAt', v_now);
END;
$$;
REVOKE ALL ON FUNCTION app_private.review_outlet_badges(uuid, timestamptz, text, text, text) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION app_private.review_outlet_badges(uuid, timestamptz, text, text, text) TO authenticated;
CREATE FUNCTION public.review_outlet_badges(p_outlet_id uuid, p_expected_version timestamptz, p_action text, p_note text, p_reason_category text DEFAULT NULL)
RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path = '' AS $$
  SELECT app_private.review_outlet_badges(p_outlet_id, p_expected_version, p_action, p_note, p_reason_category);
$$;
REVOKE ALL ON FUNCTION public.review_outlet_badges(uuid, timestamptz, text, text, text) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.review_outlet_badges(uuid, timestamptz, text, text, text) TO authenticated;

NOTIFY pgrst, 'reload schema';
