-- Review decisions keep a reason category, both review queues run oldest first,
-- and a review record must point at a record that exists.
SET lock_timeout = '5s';

ALTER TABLE public.content_reviews
  ADD COLUMN reason_category text,
  ADD CONSTRAINT content_reviews_reason_category_check CHECK (reason_category IN ('incomplete_information', 'inaccurate_information', 'inappropriate_content', 'duplicate_listing', 'image_problem', 'other'));
ALTER TABLE public.vendor_onboarding_profiles
  ADD COLUMN review_reason_category text,
  ADD CONSTRAINT vendor_onboarding_review_reason_category_check CHECK (review_reason_category IN ('incomplete_information', 'inaccurate_information', 'inappropriate_content', 'duplicate_listing', 'image_problem', 'other'));

-- entity_id points at one of four tables, so a foreign key cannot guard it.
CREATE FUNCTION app_private.require_content_review_target()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  PERFORM 1 FROM (
    SELECT o.vendor_id FROM public.outlets o WHERE NEW.entity_type = 'outlet' AND o.id = NEW.entity_id
    UNION ALL SELECT p.vendor_id FROM public.products p WHERE NEW.entity_type = 'product' AND p.id = NEW.entity_id
    UNION ALL SELECT v.vendor_id FROM public.vouchers v WHERE NEW.entity_type = 'voucher' AND v.id = NEW.entity_id
    UNION ALL SELECT h.vendor_id FROM public.hotel_profile_submissions h WHERE NEW.entity_type = 'hotel_profile' AND h.id = NEW.entity_id
  ) target WHERE target.vendor_id = NEW.vendor_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'content_review_target_missing'; END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION app_private.require_content_review_target() FROM PUBLIC, anon, authenticated, service_role;
CREATE TRIGGER content_reviews_require_target BEFORE INSERT OR UPDATE OF entity_type, entity_id, vendor_id
  ON public.content_reviews FOR EACH ROW EXECUTE FUNCTION app_private.require_content_review_target();

-- Only the review functions write this table.
DROP POLICY IF EXISTS content_reviews_admin_insert ON public.content_reviews;
REVOKE INSERT, UPDATE, DELETE ON public.content_reviews FROM anon, authenticated;

-- The category is a new last argument with a default, so callers that do not send it keep working.
DROP FUNCTION public.review_catalogue_item(text, uuid, timestamptz, text, text);
DROP FUNCTION app_private.review_catalogue_item(text, uuid, timestamptz, text, text);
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
  IF p_entity_type IS NULL OR p_entity_type NOT IN ('outlet', 'product', 'voucher', 'hotel_profile') THEN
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
    ELSE 'hotel_profile_submissions'
  END;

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
  IF (v_before->>'updated_at')::timestamptz IS DISTINCT FROM p_expected_updated_at THEN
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
    jsonb_build_object('review_status', coalesce(v_before->>'review_status', v_before->>'status')),
    jsonb_strip_nulls(jsonb_build_object('review_status', v_review_status, 'reviewed_at', v_reviewed_at, 'reason_category', v_reason_category)),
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
  );
END;
$function$;
REVOKE ALL ON FUNCTION app_private.review_catalogue_item(text, uuid, timestamptz, text, text, text) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION app_private.review_catalogue_item(text, uuid, timestamptz, text, text, text) TO authenticated;
CREATE FUNCTION public.review_catalogue_item(p_entity_type text, p_entity_id uuid, p_expected_updated_at timestamptz, p_action text, p_note text, p_reason_category text DEFAULT NULL)
RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path TO 'public', 'pg_temp' AS $$
  SELECT app_private.review_catalogue_item(p_entity_type, p_entity_id, p_expected_updated_at, p_action, p_note, p_reason_category);
$$;
REVOKE ALL ON FUNCTION public.review_catalogue_item(text, uuid, timestamptz, text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.review_catalogue_item(text, uuid, timestamptz, text, text, text) TO authenticated, service_role;

DROP FUNCTION public.staff_review_vendor(uuid, text, text, boolean);
DROP FUNCTION app_private.staff_review_vendor(uuid, text, text, boolean);
CREATE OR REPLACE FUNCTION app_private.staff_review_vendor(p_vendor_id uuid, p_action text, p_reason text, p_override_missing_documents boolean DEFAULT false, p_reason_category text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_actor_id UUID := auth.uid();
  v_vendor public.vendors%ROWTYPE;
  v_approval JSONB;
  -- A caller that sends no category is still counted, under 'other'.
  v_reason_category TEXT := CASE WHEN p_action <> 'approve' THEN COALESCE(p_reason_category, 'other') END;
BEGIN
  IF v_actor_id IS NULL OR NOT public.has_staff_permission(v_actor_id, 'admin.vendor.manage') THEN
    RAISE EXCEPTION 'vendor_permission_required';
  END IF;
  IF p_action IS NULL OR p_action NOT IN ('approve', 'reject', 'request_information') THEN
    RAISE EXCEPTION 'vendor_review_action_invalid';
  END IF;
  IF p_reason_category IS NOT NULL AND p_reason_category NOT IN ('incomplete_information', 'inaccurate_information', 'inappropriate_content', 'duplicate_listing', 'image_problem', 'other') THEN
    RAISE EXCEPTION 'invalid_reason_category';
  END IF;
  -- Callers that do not know the categories yet keep their own minimum of 5 characters.
  IF p_action <> 'approve' AND char_length(BTRIM(COALESCE(p_reason, ''))) < (CASE WHEN p_reason_category IS NULL THEN 5 ELSE 10 END) THEN
    RAISE EXCEPTION 'review_reason_required';
  END IF;

  SELECT *
    INTO v_vendor
    FROM public.vendors
   WHERE id = p_vendor_id
   FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'vendor_not_found';
  END IF;
  -- Nobody reviews a vendor they own or manage.
  IF EXISTS (
    SELECT 1
      FROM public.vendors dealer
     WHERE dealer.id = p_vendor_id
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
  IF v_vendor.status NOT IN ('pending', 'rejected') THEN
    RAISE EXCEPTION 'vendor_invalid_state';
  END IF;

  IF p_action = 'approve' THEN
    v_approval := public.admin_approve_claimed_vendor(
      p_vendor_id,
      COALESCE(p_override_missing_documents, FALSE),
      p_reason
    );
    INSERT INTO public.audit_logs (
      actor_id, action, entity_type, entity_id, before_data, after_data, note
    ) VALUES (
      v_actor_id,
      'vendor.approved',
      'vendor',
      p_vendor_id,
      jsonb_build_object('status', v_vendor.status),
      jsonb_build_object(
        'status', 'approved',
        'converted', COALESCE((v_approval->>'converted')::BOOLEAN, FALSE),
        'recommendation_id', v_approval->>'recommendation_id',
        'conversion_id', v_approval->>'conversion_id',
        'approved_outlet_id', v_approval->>'approved_outlet_id',
        'document_exception_recorded', COALESCE((v_approval->>'document_exception_recorded')::BOOLEAN, FALSE),
        'override_missing_documents', COALESCE(p_override_missing_documents, FALSE)
      ),
      NULLIF(LEFT(BTRIM(COALESCE(p_reason, '')), 500), '')
    );
    RETURN v_approval;
  END IF;

  IF p_action = 'request_information' THEN
    INSERT INTO public.vendor_onboarding_profiles (
      vendor_id, status, review_note, review_reason_category, reviewed_by, reviewed_at, updated_at
    ) VALUES (
      p_vendor_id, 'needs_information', NULLIF(BTRIM(p_reason), ''), v_reason_category, v_actor_id, NOW(), NOW()
    )
    ON CONFLICT (vendor_id) DO UPDATE SET
      status = EXCLUDED.status,
      review_note = EXCLUDED.review_note,
      review_reason_category = EXCLUDED.review_reason_category,
      reviewed_by = EXCLUDED.reviewed_by,
      reviewed_at = EXCLUDED.reviewed_at,
      updated_at = EXCLUDED.updated_at;

    INSERT INTO public.audit_logs (
      actor_id, action, entity_type, entity_id, before_data, after_data, note
    ) VALUES (
      v_actor_id,
      'vendor.information_requested',
      'vendor',
      p_vendor_id,
      jsonb_build_object('vendor_status', v_vendor.status),
      jsonb_build_object('onboarding_status', 'needs_information', 'reason_category', v_reason_category),
      NULLIF(LEFT(BTRIM(COALESCE(p_reason, '')), 500), '')
    );

    RETURN jsonb_build_object(
      'vendor_id', p_vendor_id,
      'status', v_vendor.status,
      'onboarding_status', 'needs_information'
    );
  END IF;

  UPDATE public.vendors
     SET status = 'rejected',
         rejection_reason = NULLIF(BTRIM(p_reason), '')
   WHERE id = p_vendor_id;

  INSERT INTO public.vendor_onboarding_profiles (
    vendor_id, status, review_note, review_reason_category, reviewed_by, reviewed_at, updated_at
  ) VALUES (
    p_vendor_id, 'rejected', NULLIF(BTRIM(p_reason), ''), v_reason_category, v_actor_id, NOW(), NOW()
  )
  ON CONFLICT (vendor_id) DO UPDATE SET
    status = EXCLUDED.status,
    review_note = EXCLUDED.review_note,
      review_reason_category = EXCLUDED.review_reason_category,
    reviewed_by = EXCLUDED.reviewed_by,
    reviewed_at = EXCLUDED.reviewed_at,
    updated_at = EXCLUDED.updated_at;

  INSERT INTO public.audit_logs (
    actor_id, action, entity_type, entity_id, before_data, after_data, note
  ) VALUES (
    v_actor_id,
    'vendor.rejected',
    'vendor',
    p_vendor_id,
    jsonb_build_object('status', v_vendor.status),
    jsonb_build_object('status', 'rejected', 'reason_category', v_reason_category),
    NULLIF(LEFT(BTRIM(COALESCE(p_reason, '')), 500), '')
  );

  RETURN jsonb_build_object(
    'vendor_id', p_vendor_id,
    'status', 'rejected',
    'converted', FALSE,
    'recommendation_id', NULL,
    'conversion_id', NULL
  );
END;
$function$;
REVOKE ALL ON FUNCTION app_private.staff_review_vendor(uuid, text, text, boolean, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION app_private.staff_review_vendor(uuid, text, text, boolean, text) TO authenticated, service_role;
CREATE FUNCTION public.staff_review_vendor(p_vendor_id uuid, p_action text, p_reason text, p_override_missing_documents boolean DEFAULT false, p_reason_category text DEFAULT NULL)
RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path TO 'public', 'pg_temp' AS $$
  SELECT app_private.staff_review_vendor(p_vendor_id, p_action, p_reason, p_override_missing_documents, p_reason_category);
$$;
REVOKE ALL ON FUNCTION public.staff_review_vendor(uuid, text, text, boolean, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.staff_review_vendor(uuid, text, text, boolean, text) TO authenticated, service_role;

-- Same signatures below; only the order and the returned fields change.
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
  IF p_entity_type IS NOT NULL AND p_entity_type NOT IN ('outlet', 'product', 'voucher', 'hotel_profile') THEN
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
      'hotel_profile', (SELECT count(*) FROM queue_keys WHERE entity_type = 'hotel_profile')
    )
  ) INTO v_result;

  RETURN v_result;
END;
$function$;
REVOKE ALL ON FUNCTION public.list_catalogue_review_queue(integer, integer, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.list_catalogue_review_queue(integer, integer, text) TO service_role;

CREATE OR REPLACE FUNCTION public.list_admin_vendors(p_page integer DEFAULT 1, p_page_size integer DEFAULT 10, p_filter text DEFAULT 'all'::text, p_state text DEFAULT 'all'::text, p_kyc text DEFAULT 'all'::text, p_search text DEFAULT ''::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_page integer := greatest(1, coalesce(p_page, 1));
  v_page_size integer := least(100, greatest(1, coalesce(p_page_size, 10)));
  v_offset integer := (greatest(1, coalesce(p_page, 1)) - 1) * least(100, greatest(1, coalesce(p_page_size, 10)));
  v_filter text := coalesce(nullif(btrim(p_filter), ''), 'all');
  v_state text := coalesce(nullif(btrim(p_state), ''), 'all');
  v_kyc text := coalesce(nullif(btrim(p_kyc), ''), 'all');
  v_search text := coalesce(btrim(p_search), '');
  v_like text := '%' || replace(replace(replace(coalesce(btrim(p_search), ''), E'\\', E'\\\\'), '%', E'\\%'), '_', E'\\_') || '%';
  v_vendors jsonb;
  v_total bigint;
  v_counts jsonb;
BEGIN
  IF coalesce(auth.role(), '') <> 'service_role' THEN
    RAISE EXCEPTION 'service_role_required';
  END IF;

  WITH filtered AS (
    SELECT v.id, v.name, v.slug, v.status, v.kind, v.created_at, v.description,
      v.business_type, v.business_types, v.logo_url, v.cover_url, v.approved_at,
      v.approval_email_sent_at, v.rejection_reason, v.owner_id,
      u.full_name AS owner_full_name, u.email AS owner_email, u.kyc_status AS owner_kyc_status,
      -- While the owner still has to send information, nobody is waiting for staff.
      CASE WHEN v.status = 'pending' AND profile.status IS DISTINCT FROM 'needs_information'
        THEN greatest(v.updated_at, profile.updated_at) END AS waiting_since
    FROM public.vendors v
    LEFT JOIN public.vendor_onboarding_profiles profile ON profile.vendor_id = v.id
    LEFT JOIN public.users u ON u.id = v.owner_id
    WHERE (
      v_filter = 'all'
      OR (v_filter = 'approved' AND v.status = 'approved' AND v.approval_email_sent_at IS NULL)
      OR (v_filter = 'welcomed' AND v.status = 'approved' AND v.approval_email_sent_at IS NOT NULL)
      OR (v_filter NOT IN ('all', 'approved', 'welcomed') AND v.status = v_filter)
    )
    AND (v_kyc = 'all' OR u.kyc_status = v_kyc)
    AND (v_state = 'all' OR EXISTS (SELECT 1 FROM public.outlets o WHERE o.vendor_id = v.id AND o.state = v_state))
    AND (
      v_search = ''
      OR v.name ILIKE v_like ESCAPE E'\\'
      OR v.slug ILIKE v_like ESCAPE E'\\'
      OR (v_search ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' AND v.id = v_search::uuid)
      OR u.full_name ILIKE v_like ESCAPE E'\\'
      OR u.email ILIKE v_like ESCAPE E'\\'
    )
  ),
  paged AS (
    SELECT * FROM filtered
    ORDER BY CASE WHEN v_filter = 'pending' THEN waiting_since END ASC NULLS LAST, created_at DESC, id DESC
    LIMIT v_page_size OFFSET v_offset
  )
  SELECT
    (SELECT count(*) FROM filtered),
    coalesce((
      SELECT jsonb_agg(
        jsonb_build_object(
          'id', p.id,
          'name', p.name,
          'slug', p.slug,
          'status', p.status,
          'kind', p.kind,
          'created_at', p.created_at,
          'waiting_since', p.waiting_since,
          'description', p.description,
          'business_type', p.business_type,
          'business_types', p.business_types,
          'logo_url', p.logo_url,
          'cover_url', p.cover_url,
          'approved_at', p.approved_at,
          'approval_email_sent_at', p.approval_email_sent_at,
          'rejection_reason', p.rejection_reason,
          'users', CASE WHEN p.owner_id IS NULL THEN NULL ELSE jsonb_build_object('full_name', p.owner_full_name, 'email', p.owner_email, 'kyc_status', p.owner_kyc_status) END,
          'outlets', jsonb_build_array(jsonb_build_object('count', (SELECT count(*) FROM public.outlets o WHERE o.vendor_id = p.id))),
          'products', jsonb_build_array(jsonb_build_object('count', (SELECT count(*) FROM public.products pr WHERE pr.vendor_id = p.id))),
          'vendor_documents', jsonb_build_array(jsonb_build_object('count', (SELECT count(*) FROM public.vendor_documents vd WHERE vd.vendor_id = p.id))),
          'vendor_onboarding_profiles', (
            SELECT coalesce(jsonb_agg(jsonb_build_object(
              'legal_business_name', vop.legal_business_name,
              'registration_number', vop.registration_number,
              'contact_name', vop.contact_name,
              'contact_email', vop.contact_email,
              'contact_phone', vop.contact_phone,
              'business_address', vop.business_address,
              'status', vop.status,
              'review_note', vop.review_note,
              'review_reason_category', vop.review_reason_category
            )), '[]'::jsonb)
            FROM public.vendor_onboarding_profiles vop WHERE vop.vendor_id = p.id
          )
        )
        ORDER BY CASE WHEN v_filter = 'pending' THEN p.waiting_since END ASC NULLS LAST, p.created_at DESC, p.id DESC
      )
      FROM paged p
    ), '[]'::jsonb)
  INTO v_total, v_vendors;

  SELECT jsonb_build_object(
    'all', count(*),
    'pending', count(*) FILTER (WHERE status = 'pending'),
    'approved', count(*) FILTER (WHERE status = 'approved' AND approval_email_sent_at IS NULL),
    'welcomed', count(*) FILTER (WHERE status = 'approved' AND approval_email_sent_at IS NOT NULL),
    'rejected', count(*) FILTER (WHERE status = 'rejected'),
    'suspended', count(*) FILTER (WHERE status = 'suspended')
  ) INTO v_counts
  FROM public.vendors;

  RETURN jsonb_build_object(
    'vendors', v_vendors,
    'total', v_total,
    'page', v_page,
    'pageSize', v_page_size,
    'counts', v_counts
  );
END;
$function$;
REVOKE ALL ON FUNCTION public.list_admin_vendors(integer, integer, text, text, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.list_admin_vendors(integer, integer, text, text, text, text) TO service_role;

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
  notice_title := 'Listing ' || CASE NEW.action
    WHEN 'approved' THEN 'approved'
    WHEN 'rejected' THEN 'rejected'
    ELSE 'changes requested'
  END;
  item_name := CASE NEW.entity_type
    WHEN 'product' THEN (SELECT p.name FROM public.products p WHERE p.id = NEW.entity_id)
    WHEN 'outlet' THEN (SELECT o.name FROM public.outlets o WHERE o.id = NEW.entity_id)
    WHEN 'voucher' THEN (SELECT v.code FROM public.vouchers v WHERE v.id = NEW.entity_id)
    WHEN 'hotel_profile' THEN (SELECT o.name FROM public.hotel_profile_submissions h JOIN public.outlets o ON o.id = h.outlet_id WHERE h.id = NEW.entity_id)
  END;
  notice_body := 'Your ' || replace(NEW.entity_type, '_', ' ') || ' review' || coalesce(' for "' || item_name || '"', '') || ' was ' || CASE NEW.action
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

NOTIFY pgrst, 'reload schema';
