-- A change to an approved listing that needs review waits in one saved copy.
-- The live listing stays on sale unchanged until an administrator approves it.
SET lock_timeout = '5s';

CREATE TABLE public.product_versions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  product_id uuid NOT NULL REFERENCES public.products(id) ON DELETE CASCADE,
  vendor_id uuid NOT NULL REFERENCES public.vendors(id) ON DELETE CASCADE,
  submitted_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  -- Only the changed columns of the listing, plus "gallery": the photos to add.
  proposed jsonb NOT NULL CHECK (jsonb_typeof(proposed) = 'object' AND proposed <> '{}'::jsonb),
  status text NOT NULL DEFAULT 'pending_review'
    CHECK (status IN ('pending_review', 'approved', 'change_requested', 'rejected', 'withdrawn')),
  review_note text,
  reviewed_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  reviewed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
-- A returned update is edited and sent again in the same row, so it counts as the open one.
CREATE UNIQUE INDEX product_versions_one_open ON public.product_versions (product_id)
  WHERE status IN ('pending_review', 'change_requested');
CREATE INDEX product_versions_product_created_idx ON public.product_versions (product_id, created_at DESC);
CREATE INDEX product_versions_vendor_open_idx ON public.product_versions (vendor_id)
  WHERE status IN ('pending_review', 'change_requested');
ALTER TABLE public.product_versions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.product_versions FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON public.product_versions TO service_role;
CREATE TRIGGER product_versions_updated_at BEFORE UPDATE ON public.product_versions
  FOR EACH ROW EXECUTE FUNCTION app_private.set_catalogue_item_updated_at();

-- Moving an approved listing back to draft replaces its content, so an update made for the old content ends.
CREATE FUNCTION app_private.close_product_version_of_unapproved_listing()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  UPDATE public.product_versions SET status = 'withdrawn'
   WHERE product_id = NEW.id AND status IN ('pending_review', 'change_requested');
  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION app_private.close_product_version_of_unapproved_listing() FROM PUBLIC, anon, authenticated, service_role;
CREATE TRIGGER products_close_open_version AFTER UPDATE OF review_status ON public.products
  FOR EACH ROW WHEN (OLD.review_status = 'approved' AND NEW.review_status <> 'approved')
  EXECUTE FUNCTION app_private.close_product_version_of_unapproved_listing();

-- Locks a listing for an update by this person and checks again that they may still change it: the owner,
-- or a manager of every outlet that sells it. Outlets come before the listing, as in removing a manager.
CREATE FUNCTION app_private.lock_listing_for_update(p_product_id uuid, p_vendor_id uuid, p_actor uuid)
RETURNS public.products LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_is_owner boolean;
  v_outlets uuid[];
  v_sold_at uuid[];
  v_listing public.products%ROWTYPE;
BEGIN
  SELECT v.owner_id IS NOT DISTINCT FROM p_actor INTO v_is_owner FROM public.vendors v
   WHERE v.id = p_vendor_id AND v.status = 'approved' AND v.kind = 'shop' FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'listing_forbidden'; END IF;
  IF NOT v_is_owner THEN
    PERFORM 1 FROM public.outlets o
     WHERE o.vendor_id = p_vendor_id AND o.id IN (SELECT m.outlet_id FROM public.outlet_managers m WHERE m.user_id = p_actor)
     ORDER BY o.id FOR KEY SHARE;
    v_outlets := ARRAY(SELECT m.outlet_id FROM public.outlet_managers m JOIN public.outlets o ON o.id = m.outlet_id
      WHERE m.user_id = p_actor AND o.vendor_id = p_vendor_id ORDER BY m.outlet_id FOR SHARE OF m);
  END IF;

  SELECT * INTO v_listing FROM public.products p WHERE p.id = p_product_id AND p.vendor_id = p_vendor_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'listing_not_found'; END IF;
  IF NOT v_is_owner THEN
    v_sold_at := CASE WHEN v_listing.outlet_id IS NOT NULL THEN ARRAY[v_listing.outlet_id]
      ELSE ARRAY(SELECT offer.outlet_id FROM public.outlet_offers offer WHERE offer.product_id = p_product_id AND offer.status <> 'inactive') END;
    IF cardinality(v_sold_at) = 0 OR NOT v_sold_at <@ v_outlets THEN RAISE EXCEPTION 'listing_forbidden'; END IF;
  END IF;
  RETURN v_listing;
END;
$$;
REVOKE ALL ON FUNCTION app_private.lock_listing_for_update(uuid, uuid, uuid) FROM PUBLIC, anon, authenticated, service_role;

-- Saves the update against exactly the listing and the saved copy the server worked it out from.
CREATE FUNCTION public.save_product_version(
  p_product_id uuid, p_vendor_id uuid, p_submitted_by uuid, p_proposed jsonb,
  p_expected_product_updated_at timestamptz, p_expected_version_updated_at timestamptz DEFAULT NULL
)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_listing public.products%ROWTYPE;
  v_open public.product_versions%ROWTYPE;
  v_saved public.product_versions%ROWTYPE;
BEGIN
  v_listing := app_private.lock_listing_for_update(p_product_id, p_vendor_id, p_submitted_by);
  IF v_listing.review_status <> 'approved' OR v_listing.updated_at IS DISTINCT FROM p_expected_product_updated_at THEN
    RAISE EXCEPTION 'listing_changed';
  END IF;
  SELECT * INTO v_open FROM public.product_versions version
   WHERE version.product_id = p_product_id AND version.status IN ('pending_review', 'change_requested') FOR UPDATE;
  IF v_open.updated_at IS DISTINCT FROM p_expected_version_updated_at THEN RAISE EXCEPTION 'listing_changed'; END IF;

  IF v_open.id IS NULL THEN
    INSERT INTO public.product_versions (product_id, vendor_id, submitted_by, proposed)
    VALUES (p_product_id, p_vendor_id, p_submitted_by, p_proposed) RETURNING * INTO v_saved;
  ELSE
    UPDATE public.product_versions version
       SET proposed = p_proposed, submitted_by = p_submitted_by, status = 'pending_review',
           review_note = NULL, reviewed_by = NULL, reviewed_at = NULL
     WHERE version.id = v_open.id RETURNING * INTO v_saved;
  END IF;
  -- A new version for the listing too, so a form that turns it into a draft at the same moment is refused
  -- instead of ending an update it never saw.
  UPDATE public.products p SET updated_at = clock_timestamp() WHERE p.id = p_product_id RETURNING p.updated_at INTO v_listing.updated_at;
  RETURN jsonb_build_object('id', v_saved.id, 'status', v_saved.status, 'updated_at', v_saved.updated_at, 'product_updated_at', v_listing.updated_at);
END;
$$;
REVOKE ALL ON FUNCTION public.save_product_version(uuid, uuid, uuid, jsonb, timestamptz, timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.save_product_version(uuid, uuid, uuid, jsonb, timestamptz, timestamptz) TO service_role;

-- Ends the open update. The live listing is not touched.
CREATE FUNCTION public.withdraw_product_version(p_product_id uuid, p_vendor_id uuid, p_actor uuid, p_expected_version_updated_at timestamptz)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  PERFORM app_private.lock_listing_for_update(p_product_id, p_vendor_id, p_actor);
  UPDATE public.product_versions SET status = 'withdrawn'
   WHERE product_id = p_product_id AND status IN ('pending_review', 'change_requested') AND updated_at = p_expected_version_updated_at;
  IF NOT FOUND THEN RAISE EXCEPTION 'listing_changed'; END IF;
END;
$$;
REVOKE ALL ON FUNCTION public.withdraw_product_version(uuid, uuid, uuid, timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.withdraw_product_version(uuid, uuid, uuid, timestamptz) TO service_role;

-- Copies the proposed fields to the live listing. Price, stock, slots and status are never part of an update,
-- so what the shop changed meanwhile stays. The caller holds the row locks and has checked the version.
CREATE FUNCTION app_private.apply_product_version(p_version_id uuid, p_reviewer uuid, p_reviewed_at timestamptz)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_version public.product_versions%ROWTYPE;
  v_proposed jsonb;
BEGIN
  SELECT * INTO STRICT v_version FROM public.product_versions WHERE id = p_version_id;
  v_proposed := v_version.proposed;
  IF v_proposed->>'category_id' IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.categories c WHERE c.id = (v_proposed->>'category_id')::uuid
  ) THEN
    RAISE EXCEPTION 'proposed_category_missing';
  END IF;

  UPDATE public.products p
     SET
         name = CASE WHEN v_proposed ? 'name' THEN v_proposed->>'name' ELSE p.name END,
         description = CASE WHEN v_proposed ? 'description' THEN v_proposed->>'description' ELSE p.description END,
         product_type = CASE WHEN v_proposed ? 'product_type' THEN v_proposed->>'product_type' ELSE p.product_type END,
         requires_booking = CASE WHEN v_proposed ? 'requires_booking' THEN (v_proposed->>'requires_booking')::boolean ELSE p.requires_booking END,
         ticket_entry_policy = CASE WHEN v_proposed ? 'ticket_entry_policy' THEN v_proposed->>'ticket_entry_policy' ELSE p.ticket_entry_policy END,
         ticket_entry_limit = CASE WHEN v_proposed ? 'ticket_entry_limit' THEN (v_proposed->>'ticket_entry_limit')::integer ELSE p.ticket_entry_limit END,
         ticket_validity_days = CASE WHEN v_proposed ? 'ticket_validity_days' THEN (v_proposed->>'ticket_validity_days')::integer ELSE p.ticket_validity_days END,
         category_id = CASE WHEN v_proposed ? 'category_id' THEN (v_proposed->>'category_id')::uuid ELSE p.category_id END,
         cover_url = CASE WHEN v_proposed ? 'cover_url' THEN v_proposed->>'cover_url' ELSE p.cover_url END,
         default_capacity = CASE WHEN v_proposed ? 'default_capacity' THEN (v_proposed->>'default_capacity')::integer ELSE p.default_capacity END,
         digital_asset_url = CASE WHEN v_proposed ? 'digital_asset_url' THEN v_proposed->>'digital_asset_url' ELSE p.digital_asset_url END,
         digital_asset_name = CASE WHEN v_proposed ? 'digital_asset_name' THEN v_proposed->>'digital_asset_name' ELSE p.digital_asset_name END,
         digital_asset_type = CASE WHEN v_proposed ? 'digital_asset_type' THEN v_proposed->>'digital_asset_type' ELSE p.digital_asset_type END,
         digital_asset_size = CASE WHEN v_proposed ? 'digital_asset_size' THEN (v_proposed->>'digital_asset_size')::integer ELSE p.digital_asset_size END,
         type_slugs = CASE WHEN v_proposed ? 'type_slugs'
           THEN ARRAY(SELECT jsonb_array_elements_text(v_proposed->'type_slugs')) ELSE p.type_slugs END,
         -- "featured" is the shop's own switch, kept as it is now.
         tags = CASE WHEN v_proposed ? 'tags' THEN
           ARRAY(SELECT tag FROM jsonb_array_elements_text(v_proposed->'tags') AS tag WHERE tag <> 'featured')
             || CASE WHEN 'featured' = ANY (p.tags) THEN ARRAY['featured'] ELSE '{}'::text[] END
           ELSE p.tags END,
         reviewed_by = p_reviewer, reviewed_at = p_reviewed_at, review_note = NULL
   WHERE p.id = v_version.product_id;

  INSERT INTO public.media_assets (vendor_id, outlet_id, product_id, url, alt_text, media_type, sort_order)
  SELECT p.vendor_id, p.outlet_id, p.id, photo.item->>'url', left(coalesce(nullif(btrim(photo.item->>'alt'), ''), p.name), 255), 'image',
         (SELECT count(*) FROM public.media_assets existing WHERE existing.product_id = p.id) + photo.position - 1
    FROM public.products p, jsonb_array_elements(coalesce(v_proposed->'gallery', '[]'::jsonb)) WITH ORDINALITY AS photo(item, position)
   WHERE p.id = v_version.product_id
     AND NOT EXISTS (SELECT 1 FROM public.media_assets live WHERE live.product_id = p.id AND live.url = photo.item->>'url');
END;
$$;
REVOKE ALL ON FUNCTION app_private.apply_product_version(uuid, uuid, timestamptz) FROM PUBLIC, anon, authenticated, service_role;

ALTER TABLE public.content_reviews
  DROP CONSTRAINT content_reviews_entity_type_check,
  ADD CONSTRAINT content_reviews_entity_type_check CHECK (entity_type IN ('outlet', 'product', 'voucher', 'hotel_profile', 'product_version'));

CREATE OR REPLACE FUNCTION app_private.require_content_review_target()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
BEGIN
  PERFORM 1 FROM (
    SELECT o.vendor_id FROM public.outlets o WHERE NEW.entity_type = 'outlet' AND o.id = NEW.entity_id
    UNION ALL SELECT p.vendor_id FROM public.products p WHERE NEW.entity_type = 'product' AND p.id = NEW.entity_id
    UNION ALL SELECT v.vendor_id FROM public.vouchers v WHERE NEW.entity_type = 'voucher' AND v.id = NEW.entity_id
    UNION ALL SELECT h.vendor_id FROM public.hotel_profile_submissions h WHERE NEW.entity_type = 'hotel_profile' AND h.id = NEW.entity_id
    UNION ALL SELECT version.vendor_id FROM public.product_versions version WHERE NEW.entity_type = 'product_version' AND version.id = NEW.entity_id
  ) target WHERE target.vendor_id = NEW.vendor_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'content_review_target_missing'; END IF;
  RETURN NEW;
END;
$function$;
REVOKE ALL ON FUNCTION app_private.require_content_review_target() FROM PUBLIC, anon, authenticated, service_role;

-- Same signature: one more entity type, decided against the update and the live listing together.
CREATE OR REPLACE FUNCTION app_private.review_catalogue_item(p_entity_type text, p_entity_id uuid, p_expected_updated_at timestamp with time zone, p_action text, p_note text, p_reason_category text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'app_private', 'pg_temp'
AS $function$
DECLARE
  v_actor_id uuid := auth.uid();
  v_table text;
  v_before jsonb;
  v_listing jsonb;
  v_vendor_id uuid;
  v_review_status text;
  v_entity_status text;
  v_review_id uuid;
  v_reviewed_at timestamptz := clock_timestamp();
  -- A caller that sends no category is still counted, under 'other'.
  v_reason_category text := CASE WHEN p_action <> 'approve' THEN coalesce(p_reason_category, 'other') END;
BEGIN
  IF v_actor_id IS NULL THEN RAISE EXCEPTION 'authentication_required'; END IF;
  IF public.has_staff_permission(v_actor_id, 'admin.catalogue.review') IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'catalogue_review_permission_required';
  END IF;
  IF p_entity_type IS NULL OR p_entity_type NOT IN ('outlet', 'product', 'voucher', 'hotel_profile', 'product_version') THEN
    RAISE EXCEPTION 'invalid_entity_type';
  END IF;
  IF p_action IS NULL OR p_action NOT IN ('approve', 'change_requested', 'reject') THEN
    RAISE EXCEPTION 'invalid_action';
  END IF;
  IF p_action <> 'approve' AND char_length(btrim(coalesce(p_note, ''))) < 10 THEN
    RAISE EXCEPTION 'review_reason_required';
  END IF;
  IF char_length(coalesce(p_note, '')) > 500 THEN RAISE EXCEPTION 'review_reason_too_long'; END IF;
  IF p_reason_category IS NOT NULL AND p_reason_category NOT IN ('incomplete_information', 'inaccurate_information', 'inappropriate_content', 'duplicate_listing', 'image_problem', 'other') THEN
    RAISE EXCEPTION 'invalid_reason_category';
  END IF;
  IF p_expected_updated_at IS NULL THEN RAISE EXCEPTION 'expected_version_required'; END IF;

  v_table := CASE p_entity_type
    WHEN 'outlet' THEN 'outlets'
    WHEN 'product' THEN 'products'
    WHEN 'voucher' THEN 'vouchers'
    WHEN 'product_version' THEN 'product_versions'
    ELSE 'hotel_profile_submissions'
  END;

  -- The listing is locked before its update, in the same order as a vendor saving one.
  IF p_entity_type = 'product_version' THEN
    SELECT to_jsonb(p) INTO v_listing FROM public.products p
     WHERE p.id = (SELECT version.product_id FROM public.product_versions version WHERE version.id = p_entity_id)
       FOR UPDATE;
  END IF;
  EXECUTE format('SELECT to_jsonb(item) FROM public.%I item WHERE item.id = $1 FOR UPDATE', v_table)
    INTO v_before USING p_entity_id;
  IF v_before IS NULL THEN RAISE EXCEPTION 'catalogue_item_not_found'; END IF;
  -- Nobody reviews a vendor they own or manage.
  IF EXISTS (
    SELECT 1
      FROM public.vendors dealer
     WHERE dealer.id = (v_before->>'vendor_id')::uuid
       AND (dealer.owner_id = v_actor_id OR EXISTS (
         SELECT 1
           FROM public.outlet_managers dealer_manager
           JOIN public.outlets dealer_outlet ON dealer_outlet.id = dealer_manager.outlet_id
          WHERE dealer_outlet.vendor_id = dealer.id
            AND dealer_manager.user_id = v_actor_id
       ))
  ) THEN
    RAISE EXCEPTION 'self_dealing';
  END IF;
  -- The reviewer compared the update with the live listing, so a change to either one counts.
  -- greatest() ignores the NULL of every other type.
  IF greatest((v_before->>'updated_at')::timestamptz, (v_listing->>'updated_at')::timestamptz) IS DISTINCT FROM p_expected_updated_at THEN
    RAISE EXCEPTION 'catalogue_item_changed';
  END IF;

  IF p_entity_type = 'hotel_profile' THEN
    IF v_before->>'status' <> 'pending_review' THEN RAISE EXCEPTION 'catalogue_item_not_pending'; END IF;
    v_vendor_id := (v_before->>'vendor_id')::uuid;
    v_review_status := CASE p_action WHEN 'approve' THEN 'approved' WHEN 'reject' THEN 'rejected' ELSE 'change_requested' END;
    v_entity_status := CASE WHEN p_action = 'approve' THEN 'approved' ELSE 'rejected' END;
    IF p_action = 'approve' THEN
      PERFORM app_private.apply_hotel_profile_submission(p_entity_id, v_actor_id, p_expected_updated_at);
    ELSE
      UPDATE public.hotel_profile_submissions
         SET status = v_entity_status, review_note = nullif(btrim(p_note), ''), reviewed_by = v_actor_id,
             reviewed_at = v_reviewed_at, updated_at = v_reviewed_at
       WHERE id = p_entity_id;
    END IF;
  ELSIF p_entity_type = 'product_version' THEN
    IF v_before->>'status' <> 'pending_review' OR v_listing->>'review_status' <> 'approved' OR v_listing->>'status' = 'archived' THEN
      RAISE EXCEPTION 'catalogue_item_not_pending';
    END IF;
    v_vendor_id := (v_before->>'vendor_id')::uuid;
    v_review_status := CASE p_action WHEN 'approve' THEN 'approved' WHEN 'reject' THEN 'rejected' ELSE 'change_requested' END;
    IF p_action = 'approve' THEN
      PERFORM app_private.apply_product_version(p_entity_id, v_actor_id, v_reviewed_at);
    END IF;
    UPDATE public.product_versions
       SET status = v_review_status, review_note = nullif(btrim(p_note), ''), reviewed_by = v_actor_id, reviewed_at = v_reviewed_at
     WHERE id = p_entity_id;
  ELSE
    IF v_before->>'review_status' <> 'pending_review'
      AND NOT (p_entity_type = 'voucher' AND v_before->>'review_status' = 'approved' AND p_action IN ('reject', 'change_requested'))
    THEN
      RAISE EXCEPTION 'catalogue_item_not_pending';
    END IF;
    IF p_entity_type = 'voucher' AND v_before->>'review_status' = 'pending_review'
      AND v_before->>'vendor_review_status' <> 'approved'
    THEN
      RAISE EXCEPTION 'voucher_vendor_owner_approval_required';
    END IF;
    v_vendor_id := (v_before->>'vendor_id')::uuid;
    v_review_status := CASE p_action WHEN 'approve' THEN 'approved' WHEN 'reject' THEN 'rejected' ELSE 'change_requested' END;

    IF p_entity_type = 'voucher' THEN
      UPDATE public.vouchers
         SET review_status = v_review_status, review_note = nullif(btrim(p_note), ''), reviewed_by = v_actor_id,
             reviewed_at = v_reviewed_at, is_active = (p_action = 'approve')
       WHERE id = p_entity_id;
    ELSIF p_entity_type = 'product' THEN
      UPDATE public.products
         SET review_status = v_review_status, review_note = nullif(btrim(p_note), ''), reviewed_by = v_actor_id,
             reviewed_at = v_reviewed_at, status = CASE WHEN p_action = 'approve' THEN 'active' ELSE 'inactive' END
       WHERE id = p_entity_id;
    ELSE
      UPDATE public.outlets
         SET review_status = v_review_status, review_note = nullif(btrim(p_note), ''), reviewed_by = v_actor_id,
             reviewed_at = v_reviewed_at, status = CASE WHEN p_action = 'approve' THEN 'active' ELSE 'inactive' END
       WHERE id = p_entity_id;
    END IF;
  END IF;

  INSERT INTO public.content_reviews(entity_type, entity_id, vendor_id, reviewer_id, action, note, reason_category)
  VALUES (p_entity_type, p_entity_id, v_vendor_id, v_actor_id, v_review_status, nullif(btrim(p_note), ''), v_reason_category)
  RETURNING id INTO v_review_id;

  INSERT INTO public.audit_logs(actor_id, action, entity_type, entity_id, before_data, after_data, note)
  VALUES (
    v_actor_id,
    'content.' || p_action,
    p_entity_type,
    p_entity_id,
    jsonb_build_object('review_status', coalesce(v_before->>'review_status', v_before->>'status'))
      -- Approval overwrites the live values, so this is where they can still be read.
      || CASE WHEN p_entity_type = 'product_version' THEN jsonb_build_object('product_id', v_listing->>'id') || coalesce((
           SELECT jsonb_object_agg(field.key, v_listing->field.key) FROM jsonb_object_keys(v_before->'proposed') AS field(key) WHERE v_listing ? field.key
         ), '{}'::jsonb) ELSE '{}'::jsonb END,
    jsonb_strip_nulls(jsonb_build_object('review_status', v_review_status, 'reviewed_at', v_reviewed_at, 'reason_category', v_reason_category))
      || CASE WHEN p_entity_type = 'product_version' THEN v_before->'proposed' ELSE '{}'::jsonb END,
    nullif(btrim(p_note), '')
  );

  RETURN jsonb_build_object(
    'reviewId', v_review_id,
    'entityId', p_entity_id,
    'entityType', p_entity_type,
    'status', v_review_status,
    'reviewedBy', v_actor_id,
    'reviewedAt', v_reviewed_at,
    'vendorId', v_vendor_id
  ) || CASE WHEN p_entity_type = 'product_version' THEN jsonb_build_object('productId', v_listing->>'id') ELSE '{}'::jsonb END;
END;
$function$;
REVOKE ALL ON FUNCTION app_private.review_catalogue_item(text, uuid, timestamptz, text, text, text) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION app_private.review_catalogue_item(text, uuid, timestamptz, text, text, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.list_catalogue_review_queue(p_page integer, p_page_size integer, p_entity_type text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_offset integer;
  v_result jsonb;
BEGIN
  IF p_page IS NULL OR p_page_size IS NULL OR p_page < 1 OR p_page > 100000 OR p_page_size NOT IN (10, 25, 50) THEN
    RAISE EXCEPTION 'invalid_pagination';
  END IF;
  IF p_entity_type IS NOT NULL AND p_entity_type NOT IN ('outlet', 'product', 'voucher', 'hotel_profile', 'product_version') THEN
    RAISE EXCEPTION 'invalid_entity_type';
  END IF;
  v_offset := (p_page - 1) * p_page_size;

  WITH queue_keys AS MATERIALIZED (
    SELECT o.id, o.updated_at AS waiting_since, 'outlet'::text AS entity_type
    FROM public.outlets o WHERE o.review_status = 'pending_review'
    UNION ALL
    SELECT p.id, p.updated_at, 'product'::text
    FROM public.products p WHERE p.review_status = 'pending_review'
    UNION ALL
    SELECT voucher.id, voucher.updated_at, 'voucher'::text
    FROM public.vouchers voucher
    WHERE voucher.review_status = 'pending_review' AND voucher.vendor_review_status = 'approved'
    UNION ALL
    SELECT submission.id, submission.updated_at, 'hotel_profile'::text
    FROM public.hotel_profile_submissions submission WHERE submission.status = 'pending_review'
    UNION ALL
    SELECT version.id, version.updated_at, 'product_version'::text
    FROM public.product_versions version
    JOIN public.products p ON p.id = version.product_id
    WHERE version.status = 'pending_review' AND p.status <> 'archived'
  ), page_keys AS MATERIALIZED (
    SELECT id, waiting_since, entity_type
    FROM queue_keys
    WHERE p_entity_type IS NULL OR entity_type = p_entity_type
    ORDER BY waiting_since ASC, id ASC, entity_type ASC
    OFFSET v_offset
    LIMIT p_page_size
  ), page_items AS (
    SELECT jsonb_build_object(
        'id', o.id, 'display_id', o.display_id, 'name', o.name, 'city', o.city, 'state', o.state,
        'review_status', o.review_status, 'review_note', o.review_note, 'created_at', o.created_at,
        'updated_at', o.updated_at, 'vendor_id', o.vendor_id,
        'vendors', CASE WHEN v.id IS NULL THEN NULL ELSE jsonb_build_object('name', v.name) END,
        'entityType', 'outlet', 'entityLabel', o.name, 'context', concat_ws(', ', o.city, o.state)
      ) AS item, o.id, o.updated_at AS waiting_since, 'outlet'::text AS entity_type
    FROM page_keys key
    JOIN public.outlets o ON key.id = o.id AND key.entity_type = 'outlet'
    LEFT JOIN public.vendors v ON v.id = o.vendor_id
    UNION ALL
    SELECT jsonb_build_object(
        'id', p.id, 'display_id', p.display_id, 'name', p.name, 'product_type', p.product_type,
        'base_price', p.base_price, 'review_status', p.review_status, 'review_note', p.review_note,
        'created_at', p.created_at, 'updated_at', p.updated_at, 'vendor_id', p.vendor_id,
        'vendors', CASE WHEN v.id IS NULL THEN NULL ELSE jsonb_build_object('name', v.name) END,
        'outlets', CASE WHEN o.id IS NULL THEN NULL ELSE jsonb_build_object('name', o.name, 'city', o.city) END,
        'entityType', 'product', 'entityLabel', p.name,
        'context', coalesce(o.city, o.name, p.product_type)
      ), p.id, p.updated_at, 'product'::text
    FROM page_keys key
    JOIN public.products p ON key.id = p.id AND key.entity_type = 'product'
    LEFT JOIN public.vendors v ON v.id = p.vendor_id
    LEFT JOIN public.outlets o ON o.id = p.outlet_id
    UNION ALL
    SELECT jsonb_build_object(
        'id', voucher.id, 'code', voucher.code, 'name', voucher.name,
        'discount_value', voucher.discount_value, 'voucher_type', voucher.voucher_type,
        'review_status', voucher.review_status, 'review_note', voucher.review_note,
        'vendor_review_status', voucher.vendor_review_status, 'created_at', voucher.created_at,
        'updated_at', voucher.updated_at, 'vendor_id', voucher.vendor_id,
        'vendors', CASE WHEN v.id IS NULL THEN NULL ELSE jsonb_build_object('name', v.name) END,
        'outlets', CASE WHEN o.id IS NULL THEN NULL ELSE jsonb_build_object('name', o.name, 'city', o.city) END,
        'entityType', 'voucher', 'entityLabel', voucher.code || ' · ' || voucher.name,
        'context', coalesce(o.city, 'All outlets')
      ), voucher.id, voucher.updated_at, 'voucher'::text
    FROM page_keys key
    JOIN public.vouchers voucher ON key.id = voucher.id AND key.entity_type = 'voucher'
    LEFT JOIN public.vendors v ON v.id = voucher.vendor_id
    LEFT JOIN public.outlets o ON o.id = voucher.outlet_id
    UNION ALL
    SELECT jsonb_build_object(
        'id', submission.id, 'created_at', submission.created_at, 'updated_at', submission.updated_at,
        'vendor_id', submission.vendor_id, 'outlet_id', submission.outlet_id,
        'payload', submission.payload, 'review_status', 'pending_review',
        'vendors', CASE WHEN v.id IS NULL THEN NULL ELSE jsonb_build_object('name', v.name) END,
        'outlets', CASE WHEN o.id IS NULL THEN NULL ELSE jsonb_build_object(
          'name', o.name, 'city', o.city, 'state', o.state, 'address', o.address, 'phone', o.phone,
          'hotel_about', o.hotel_about, 'amenity_codes', o.amenity_codes,
          'check_in_time', o.check_in_time, 'check_out_time', o.check_out_time, 'stay_policies', o.stay_policies
        ) END,
        'entityType', 'hotel_profile', 'entityLabel', coalesce(o.name, 'Hotel'),
        'context', concat_ws(', ', o.city, o.state), 'live', CASE WHEN o.id IS NULL THEN NULL ELSE jsonb_build_object(
          'name', o.name, 'city', o.city, 'state', o.state, 'address', o.address, 'phone', o.phone,
          'hotel_about', o.hotel_about, 'amenity_codes', o.amenity_codes,
          'check_in_time', o.check_in_time, 'check_out_time', o.check_out_time, 'stay_policies', o.stay_policies
        ) END,
        'proposed', submission.payload
      ), submission.id, submission.updated_at, 'hotel_profile'::text
    FROM page_keys key
    JOIN public.hotel_profile_submissions submission ON key.id = submission.id AND key.entity_type = 'hotel_profile'
    LEFT JOIN public.vendors v ON v.id = submission.vendor_id
    LEFT JOIN public.outlets o ON o.id = submission.outlet_id
    UNION ALL
    SELECT jsonb_build_object(
        'id', version.id, 'display_id', p.display_id, 'name', p.name, 'product_id', p.id, 'created_at', version.created_at,
        -- The later of the two times is the version token: it moves when the update or the live listing changes.
        'updated_at', greatest(version.updated_at, p.updated_at), 'submitted_at', version.updated_at,
        'review_status', version.status, 'vendor_id', version.vendor_id,
        'vendors', CASE WHEN v.id IS NULL THEN NULL ELSE jsonb_build_object('name', v.name) END,
        'outlets', CASE WHEN o.id IS NULL THEN NULL ELSE jsonb_build_object('name', o.name, 'city', o.city) END,
        'entityType', 'product_version', 'entityLabel', p.name,
        'context', coalesce(o.city, o.name, p.product_type)
      ), version.id, version.updated_at, 'product_version'::text
    FROM page_keys key
    JOIN public.product_versions version ON key.id = version.id AND key.entity_type = 'product_version'
    JOIN public.products p ON p.id = version.product_id
    LEFT JOIN public.vendors v ON v.id = version.vendor_id
    LEFT JOIN public.outlets o ON o.id = p.outlet_id
  )
  SELECT jsonb_build_object(
    'items', coalesce((SELECT jsonb_agg(item ORDER BY waiting_since ASC, id ASC, entity_type ASC) FROM page_items), '[]'::jsonb),
    'total', (SELECT count(*) FROM queue_keys WHERE p_entity_type IS NULL OR entity_type = p_entity_type),
    'totalPages', ceil(((SELECT count(*) FROM queue_keys WHERE p_entity_type IS NULL OR entity_type = p_entity_type)::numeric) / p_page_size)::integer,
    'page', p_page,
    'pageSize', p_page_size,
    'counts', jsonb_build_object(
      'all', (SELECT count(*) FROM queue_keys),
      'outlet', (SELECT count(*) FROM queue_keys WHERE entity_type = 'outlet'),
      'product', (SELECT count(*) FROM queue_keys WHERE entity_type = 'product'),
      'voucher', (SELECT count(*) FROM queue_keys WHERE entity_type = 'voucher'),
      'hotel_profile', (SELECT count(*) FROM queue_keys WHERE entity_type = 'hotel_profile'),
      'product_version', (SELECT count(*) FROM queue_keys WHERE entity_type = 'product_version')
    )
  ) INTO v_result;

  RETURN v_result;
END;
$function$;
REVOKE ALL ON FUNCTION public.list_catalogue_review_queue(integer, integer, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.list_catalogue_review_queue(integer, integer, text) TO service_role;

CREATE OR REPLACE FUNCTION app_private.queue_catalogue_review_notices()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  recipient public.users%ROWTYPE;
  vendor public.vendors%ROWTYPE;
  action_name text;
  notice_body text;
  notice_title text;
  notice_link text;
  notice_key text;
  item_name text;
BEGIN
  IF NEW.action IS NULL OR NEW.action NOT IN ('approved', 'rejected', 'change_requested') THEN
    RETURN NEW;
  END IF;

  SELECT * INTO vendor FROM public.vendors WHERE id = NEW.vendor_id AND status = 'approved';
  IF NOT FOUND OR vendor.owner_id IS NULL THEN RETURN NEW; END IF;
  SELECT * INTO recipient FROM public.users WHERE id = vendor.owner_id;
  IF NOT FOUND THEN RETURN NEW; END IF;

  action_name := CASE NEW.action
    WHEN 'approved' THEN 'approve'
    WHEN 'rejected' THEN 'reject'
    WHEN 'change_requested' THEN 'change_requested'
  END;
  notice_title := CASE WHEN NEW.entity_type = 'product_version' THEN 'Listing update ' ELSE 'Listing ' END || CASE NEW.action
    WHEN 'approved' THEN 'approved'
    WHEN 'rejected' THEN 'rejected'
    ELSE 'changes requested'
  END;
  item_name := CASE NEW.entity_type
    WHEN 'product' THEN (SELECT p.name FROM public.products p WHERE p.id = NEW.entity_id)
    WHEN 'outlet' THEN (SELECT o.name FROM public.outlets o WHERE o.id = NEW.entity_id)
    WHEN 'voucher' THEN (SELECT v.code FROM public.vouchers v WHERE v.id = NEW.entity_id)
    WHEN 'hotel_profile' THEN (SELECT o.name FROM public.hotel_profile_submissions h JOIN public.outlets o ON o.id = h.outlet_id WHERE h.id = NEW.entity_id)
    WHEN 'product_version' THEN (SELECT p.name FROM public.product_versions version JOIN public.products p ON p.id = version.product_id WHERE version.id = NEW.entity_id)
  END;
  notice_body := 'Your ' || CASE WHEN NEW.entity_type = 'product_version' THEN 'listing update' ELSE replace(NEW.entity_type, '_', ' ') END || ' review' || coalesce(' for "' || item_name || '"', '') || ' was ' || CASE NEW.action
    WHEN 'approved' THEN 'approved'
    WHEN 'rejected' THEN 'rejected'
    ELSE 'returned for changes'
  END || CASE NEW.reason_category
    WHEN 'incomplete_information' THEN ' (incomplete information)'
    WHEN 'inaccurate_information' THEN ' (inaccurate information)'
    WHEN 'inappropriate_content' THEN ' (inappropriate content)'
    WHEN 'duplicate_listing' THEN ' (duplicate listing)'
    WHEN 'image_problem' THEN ' (image problem)'
    ELSE '' END || CASE WHEN nullif(btrim(NEW.note), '') IS NULL
    THEN '.' ELSE ': ' || btrim(NEW.note) END;
  notice_link := CASE WHEN NEW.entity_type IN ('outlet', 'hotel_profile')
    THEN '/vendor/outlets' WHEN NEW.entity_type = 'voucher' THEN '/vendor/vouchers' ELSE '/vendor/products' END;
  notice_key := 'listing:review:' || NEW.id || ':' || recipient.id;

  INSERT INTO public.notifications(user_id, vendor_id, outlet_id, audience_role, type, title, body, link, category, metadata, event_key)
  VALUES(recipient.id, NEW.vendor_id, NULL, 'vendor_owner', 'vendor_listing_' || action_name,
    notice_title, notice_body, notice_link, 'vendor_products',
    jsonb_build_object('entityType', NEW.entity_type, 'status', NEW.action, 'reviewId', NEW.id, 'entityName', item_name, 'note', nullif(btrim(NEW.note), ''), 'reasonCategory', NEW.reason_category), notice_key)
  ON CONFLICT(event_key) WHERE event_key IS NOT NULL DO NOTHING;

  IF nullif(btrim(recipient.email), '') IS NOT NULL THEN
    INSERT INTO public.email_outbox(event_key, user_id, to_email, event_type, payload, status, next_attempt_at)
    VALUES(notice_key, recipient.id, btrim(recipient.email), 'vendor_listing_review',
      jsonb_build_object('locale', coalesce(recipient.preferred_locale, 'en'), 'recipientName', recipient.full_name,
        'vendorName', vendor.name, 'reason', notice_body, 'reference', NEW.entity_id, 'actionPath', notice_link, 'accountStatus', 'review_' || NEW.action, 'occurredAt', NEW.created_at),
      'pending', now())
    ON CONFLICT(event_key) DO NOTHING;
  END IF;
  RETURN NEW;
END;
$function$;
REVOKE ALL ON FUNCTION app_private.queue_catalogue_review_notices() FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION app_private.vendor_media_object_is_referenced(p_bucket text, p_storage_path text, p_vendor_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  WITH needle AS (SELECT '/' || p_bucket || '/' || p_storage_path AS value),
  vendor_outlets AS (SELECT o.id FROM public.outlets o WHERE o.vendor_id = p_vendor_id),
  vendor_products AS (SELECT p.id FROM public.products p WHERE p.vendor_id = p_vendor_id)
  SELECT
    EXISTS (SELECT 1 FROM public.vendors v, needle n WHERE v.id = p_vendor_id
      AND (strpos(coalesce(v.logo_url, ''), n.value) > 0 OR strpos(coalesce(v.cover_url, ''), n.value) > 0))
    OR EXISTS (SELECT 1 FROM public.products p, needle n WHERE p.vendor_id = p_vendor_id
      AND strpos(coalesce(p.cover_url, ''), n.value) > 0)
    OR EXISTS (SELECT 1 FROM public.media_assets m, needle n
      WHERE (m.vendor_id = p_vendor_id OR m.outlet_id IN (SELECT id FROM vendor_outlets) OR m.product_id IN (SELECT id FROM vendor_products))
        AND strpos(m.url, n.value) > 0)
    OR EXISTS (SELECT 1 FROM public.outlet_pages op, needle n WHERE op.outlet_id IN (SELECT id FROM vendor_outlets)
      AND (strpos(coalesce(op.hero_url, ''), n.value) > 0
        OR strpos(coalesce(op.draft_document::text, ''), n.value) > 0
        OR strpos(coalesce(op.published_document::text, ''), n.value) > 0))
    OR EXISTS (SELECT 1 FROM public.hotel_profile_submissions h, needle n WHERE h.vendor_id = p_vendor_id
      AND h.status = 'pending_review' AND strpos(h.payload::text, n.value) > 0)
    -- Photos of a rejected or withdrawn update are not kept.
    OR EXISTS (SELECT 1 FROM public.product_versions pv, needle n WHERE pv.vendor_id = p_vendor_id
      AND pv.status IN ('pending_review', 'change_requested') AND strpos(pv.proposed::text, n.value) > 0)
    OR EXISTS (SELECT 1 FROM public.vendor_event_promotions e, needle n WHERE e.vendor_id = p_vendor_id
      AND strpos(coalesce(e.poster_url, ''), n.value) > 0)
    OR EXISTS (SELECT 1 FROM public.promotion_campaign_vendors r, needle n WHERE r.vendor_id = p_vendor_id
      AND strpos(coalesce(r.stall_poster_url, ''), n.value) > 0)
    OR EXISTS (SELECT 1 FROM public.promotion_campaign_vendor_products rp
      JOIN public.promotion_campaign_vendors r ON r.id = rp.registration_id, needle n
      WHERE r.vendor_id = p_vendor_id AND strpos(coalesce(rp.image_url, ''), n.value) > 0);
$function$;
REVOKE ALL ON FUNCTION app_private.vendor_media_object_is_referenced(text, text, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION app_private.vendor_media_object_is_referenced(text, text, uuid) TO service_role;

NOTIFY pgrst, 'reload schema';
