-- Photos added to a shop application now belong to the shop's first outlet, so they
-- show on the outlet page. Only outlet_id in the media_assets insert changes.
CREATE OR REPLACE FUNCTION app_private.register_vendor_with_outlet(p_name text, p_slug text DEFAULT NULL::text, p_description text DEFAULT NULL::text, p_business_type text DEFAULT NULL::text, p_legal_business_name text DEFAULT NULL::text, p_registration_number text DEFAULT NULL::text, p_contact_name text DEFAULT NULL::text, p_contact_email text DEFAULT NULL::text, p_contact_phone text DEFAULT NULL::text, p_business_address text DEFAULT NULL::text, p_logo_url text DEFAULT NULL::text, p_cover_url text DEFAULT NULL::text, p_gallery jsonb DEFAULT '[]'::jsonb, p_business_types text[] DEFAULT NULL::text[])
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_user                  UUID := auth.uid();
  v_user_email            TEXT;
  v_base_slug             TEXT;
  v_slug                  TEXT;
  v_suffix                INT := 1;
  v_vendor_id             UUID;
  v_outlet_id             UUID;
  v_outlet_slug           TEXT;
  v_item                  JSONB;
  v_image_url             TEXT;
  v_storage_path          TEXT;
  v_business_types        TEXT[] := '{}'::TEXT[];
  v_primary_business_type TEXT;
  v_allowed_types         CONSTANT TEXT[] := ARRAY[
    'restaurant',
    'tour_operator',
    'accommodation',
    'retail',
    'wellness',
    'adventure',
    'other'
  ];
BEGIN
  IF v_user IS NULL THEN
    RAISE EXCEPTION 'unauthorized' USING ERRCODE = '28000';
  END IF;

  IF p_business_types IS NOT NULL AND cardinality(p_business_types) > 0 THEN
    SELECT COALESCE(array_agg(dedup.val ORDER BY dedup.first_pos), '{}'::TEXT[])
      INTO v_business_types
      FROM (
        SELECT BTRIM(raw.val) AS val, MIN(raw.ord) AS first_pos
          FROM unnest(p_business_types) WITH ORDINALITY AS raw(val, ord)
         WHERE raw.val IS NOT NULL AND BTRIM(raw.val) <> ''
         GROUP BY BTRIM(raw.val)
      ) AS dedup;
  ELSIF NULLIF(BTRIM(COALESCE(p_business_type, '')), '') IS NOT NULL THEN
    v_business_types := ARRAY[BTRIM(p_business_type)];
  END IF;

  IF NOT (v_business_types <@ v_allowed_types) OR cardinality(v_business_types) > 3 THEN
    RAISE EXCEPTION 'invalid_business_type' USING ERRCODE = '22023';
  END IF;

  v_primary_business_type := COALESCE(v_business_types[1], NULLIF(BTRIM(COALESCE(p_business_type, '')), ''));

  IF jsonb_typeof(p_gallery) IS DISTINCT FROM 'array'
     OR jsonb_array_length(p_gallery) NOT IN (0, 3) THEN
    RAISE EXCEPTION 'invalid_gallery_count' USING ERRCODE = '22023';
  END IF;

  FOR v_item IN SELECT value FROM jsonb_array_elements(p_gallery) AS item(value) LOOP
    IF jsonb_typeof(v_item) IS DISTINCT FROM 'string' THEN
      RAISE EXCEPTION 'invalid_gallery_url' USING ERRCODE = '22023';
    END IF;

    v_image_url := v_item #>> '{}';
    IF v_image_url !~ '^https?://[^/]+/storage/v1/object/public/vendor-products/' THEN
      RAISE EXCEPTION 'invalid_gallery_url' USING ERRCODE = '22023';
    END IF;
    v_storage_path := split_part(v_image_url, '/storage/v1/object/public/vendor-products/', 2);
    IF v_storage_path !~ ('^' || v_user::TEXT || '/registrations/[0-9a-f-]+-gallery-[0-2][.](jpg|png|webp)$') THEN
      RAISE EXCEPTION 'invalid_gallery_url' USING ERRCODE = '22023';
    END IF;
  END LOOP;

  PERFORM pg_advisory_xact_lock(hashtext('register_vendor'), hashtext(v_user::TEXT));

  IF EXISTS (
    SELECT 1 FROM public.vendors
     WHERE owner_id = v_user AND status IN ('pending', 'approved')
  ) THEN
    RAISE EXCEPTION 'vendor_exists' USING ERRCODE = '23505';
  END IF;

  v_base_slug := COALESCE(
    NULLIF(trim(p_slug), ''),
    NULLIF(trim(BOTH '-' FROM regexp_replace(lower(p_name), '[^a-z0-9]+', '-', 'g')), '')
  );
  IF v_base_slug IS NULL THEN
    RAISE EXCEPTION 'invalid_name' USING ERRCODE = '22023';
  END IF;

  v_slug := v_base_slug;
  WHILE EXISTS (SELECT 1 FROM public.vendors WHERE slug = v_slug) LOOP
    v_suffix := v_suffix + 1;
    v_slug := v_base_slug || '-' || v_suffix;
  END LOOP;

  INSERT INTO public.vendors (
    owner_id, name, slug, description, business_type, business_types, logo_url, cover_url, status
  )
  VALUES (
    v_user, p_name, v_slug,
    NULLIF(p_description, ''), v_primary_business_type, v_business_types,
    NULLIF(p_logo_url, ''), NULLIF(p_cover_url, ''),
    'pending'
  )
  RETURNING id INTO v_vendor_id;

  SELECT email INTO v_user_email FROM public.users WHERE id = v_user;

  INSERT INTO public.vendor_onboarding_profiles (
    vendor_id, legal_business_name, registration_number,
    contact_name, contact_email, contact_phone, business_address, status
  )
  VALUES (
    v_vendor_id,
    COALESCE(NULLIF(p_legal_business_name, ''), p_name),
    NULLIF(p_registration_number, ''),
    NULLIF(p_contact_name, ''),
    COALESCE(NULLIF(p_contact_email, ''), v_user_email),
    NULLIF(p_contact_phone, ''),
    NULLIF(p_business_address, ''),
    'submitted'
  );

  v_outlet_slug := v_slug || '-main';
  v_suffix := 1;
  WHILE EXISTS (SELECT 1 FROM public.outlets WHERE slug = v_outlet_slug) LOOP
    v_suffix := v_suffix + 1;
    v_outlet_slug := v_slug || '-main-' || v_suffix;
  END LOOP;

  INSERT INTO public.outlets (vendor_id, name, slug, address, phone, status, review_status)
  VALUES (
    v_vendor_id, p_name, v_outlet_slug,
    NULLIF(p_business_address, ''), NULLIF(p_contact_phone, ''),
    'inactive', 'pending_review'
  )
  RETURNING id INTO v_outlet_id;

  UPDATE public.vendors
     SET default_outlet_id = v_outlet_id
   WHERE id = v_vendor_id;

  INSERT INTO public.media_assets (vendor_id, outlet_id, product_id, url, alt_text, media_type, sort_order)
  SELECT
    v_vendor_id,
    v_outlet_id,
    NULL,
    item.value #>> '{}',
    p_name || ' gallery image ' || item.ordinality,
    'image',
    (item.ordinality - 1)::INT
  FROM jsonb_array_elements(p_gallery) WITH ORDINALITY AS item(value, ordinality);

  RETURN jsonb_build_object('vendor_id', v_vendor_id, 'slug', v_slug, 'outlet_id', v_outlet_id);
END;
$function$;

REVOKE ALL ON FUNCTION app_private.register_vendor_with_outlet(text, text, text, text, text, text, text, text, text, text, text, text, jsonb, text[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION app_private.register_vendor_with_outlet(text, text, text, text, text, text, text, text, text, text, text, text, jsonb, text[]) TO authenticated, service_role;
