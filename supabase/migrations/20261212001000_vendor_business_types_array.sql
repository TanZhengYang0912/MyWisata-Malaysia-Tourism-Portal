-- Phase 3A (Task 3.1): Support multi-select vendor business categories (vendors.business_types)
-- while keeping legacy vendors.business_type synced to business_types[1], mapping recommendation
-- claim slugs consistently, persisting vendors.default_outlet_id at registration/claim time,
-- and preserving legacy RPC callers.

ALTER TABLE public.vendors
  ADD COLUMN IF NOT EXISTS business_types TEXT[] NOT NULL DEFAULT '{}'::TEXT[],
  ADD COLUMN IF NOT EXISTS default_outlet_id UUID REFERENCES public.outlets(id) ON DELETE SET NULL;

-- Preserve restricted column-level public read privileges established in 20260930240000_restrict_vendor_columns.sql.
GRANT SELECT (business_types) ON public.vendors TO anon, authenticated;

-- Backfill existing rows safely, normalizing legacy profile-ui labels and recommendation claim
-- category slugs (e.g. food, activity, shopping) into canonical VENDOR_BUSINESS_TYPES, and
-- preserving unknown legacy values while assigning the fallback category in the new array.
UPDATE public.vendors
   SET business_type = CASE lower(BTRIM(business_type))
         WHEN 'restaurant' THEN 'restaurant'
         WHEN 'food' THEN 'restaurant'
         WHEN 'food_and_tourism' THEN 'restaurant'
         WHEN 'tour_operator' THEN 'tour_operator'
         WHEN 'activity' THEN 'tour_operator'
         WHEN 'tours_and_activities' THEN 'tour_operator'
         WHEN 'nature' THEN 'tour_operator'
         WHEN 'cultural' THEN 'tour_operator'
         WHEN 'nightlife' THEN 'tour_operator'
         WHEN 'family' THEN 'tour_operator'
         WHEN 'accommodation' THEN 'accommodation'
         WHEN 'stay' THEN 'accommodation'
         WHEN 'retail' THEN 'retail'
         WHEN 'shopping' THEN 'retail'
         WHEN 'arts_and_crafts' THEN 'retail'
         WHEN 'wellness' THEN 'wellness'
         WHEN 'adventure' THEN 'adventure'
         WHEN 'other' THEN 'other'
         ELSE business_type
       END,
       business_types = ARRAY[
         CASE lower(BTRIM(business_type))
           WHEN 'restaurant' THEN 'restaurant'
           WHEN 'food' THEN 'restaurant'
           WHEN 'food_and_tourism' THEN 'restaurant'
           WHEN 'tour_operator' THEN 'tour_operator'
           WHEN 'activity' THEN 'tour_operator'
           WHEN 'tours_and_activities' THEN 'tour_operator'
           WHEN 'nature' THEN 'tour_operator'
           WHEN 'cultural' THEN 'tour_operator'
           WHEN 'nightlife' THEN 'tour_operator'
           WHEN 'family' THEN 'tour_operator'
           WHEN 'accommodation' THEN 'accommodation'
           WHEN 'stay' THEN 'accommodation'
           WHEN 'retail' THEN 'retail'
           WHEN 'shopping' THEN 'retail'
           WHEN 'arts_and_crafts' THEN 'retail'
           WHEN 'wellness' THEN 'wellness'
           WHEN 'adventure' THEN 'adventure'
           WHEN 'other' THEN 'other'
           ELSE 'other'
         END
       ]
 WHERE business_type IS NOT NULL
   AND BTRIM(business_type) <> ''
   AND cardinality(business_types) = 0;

-- Backfill default_outlet_id only for unambiguous auto-created initial outlets created alongside
-- the vendor record, so separately created later branches can never be misidentified.
WITH initial_outlets AS (
  SELECT o.vendor_id, (array_agg(o.id))[1] AS outlet_id
    FROM public.outlets o
    JOIN public.vendors v ON v.id = o.vendor_id
   WHERE v.kind <> 'event'
     AND v.default_outlet_id IS NULL
     AND o.created_at BETWEEN v.created_at - INTERVAL '5 seconds'
                          AND v.created_at + INTERVAL '5 seconds'
   GROUP BY o.vendor_id
  HAVING count(*) = 1
)
UPDATE public.vendors v
   SET default_outlet_id = initial_outlets.outlet_id
  FROM initial_outlets
 WHERE v.id = initial_outlets.vendor_id
   AND v.default_outlet_id IS NULL;

ALTER TABLE public.vendors
  DROP CONSTRAINT IF EXISTS vendors_business_types_valid;

ALTER TABLE public.vendors
  ADD CONSTRAINT vendors_business_types_valid
  CHECK (
    business_types <@ ARRAY[
      'restaurant',
      'tour_operator',
      'accommodation',
      'retail',
      'wellness',
      'adventure',
      'other'
    ]::TEXT[]
    AND cardinality(business_types) <= 3
  );

CREATE INDEX IF NOT EXISTS idx_vendors_business_types
  ON public.vendors USING GIN (business_types);

CREATE INDEX IF NOT EXISTS idx_vendors_default_outlet_id
  ON public.vendors (default_outlet_id)
  WHERE default_outlet_id IS NOT NULL;

-- Drop exact 13-arg signatures before adding the optional 14th parameter so PostgREST has no overload ambiguity.
DROP FUNCTION IF EXISTS public.register_vendor_with_outlet(
  TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, JSONB
);
DROP FUNCTION IF EXISTS app_private.register_vendor_with_outlet(
  TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, JSONB
);

CREATE OR REPLACE FUNCTION app_private.register_vendor_with_outlet(
  p_name                  TEXT,
  p_slug                  TEXT DEFAULT NULL,
  p_description           TEXT DEFAULT NULL,
  p_business_type         TEXT DEFAULT NULL,
  p_legal_business_name   TEXT DEFAULT NULL,
  p_registration_number   TEXT DEFAULT NULL,
  p_contact_name          TEXT DEFAULT NULL,
  p_contact_email         TEXT DEFAULT NULL,
  p_contact_phone         TEXT DEFAULT NULL,
  p_business_address      TEXT DEFAULT NULL,
  p_logo_url              TEXT DEFAULT NULL,
  p_cover_url             TEXT DEFAULT NULL,
  p_gallery               JSONB DEFAULT '[]'::JSONB,
  p_business_types        TEXT[] DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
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
    NULL,
    NULL,
    item.value #>> '{}',
    p_name || ' gallery image ' || item.ordinality,
    'image',
    (item.ordinality - 1)::INT
  FROM jsonb_array_elements(p_gallery) WITH ORDINALITY AS item(value, ordinality);

  RETURN jsonb_build_object('vendor_id', v_vendor_id, 'slug', v_slug, 'outlet_id', v_outlet_id);
END;
$$;

REVOKE ALL ON FUNCTION app_private.register_vendor_with_outlet(
  TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, JSONB, TEXT[]
) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION app_private.register_vendor_with_outlet(
  TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, JSONB, TEXT[]
) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.register_vendor_with_outlet(
  p_name                  TEXT,
  p_slug                  TEXT DEFAULT NULL,
  p_description           TEXT DEFAULT NULL,
  p_business_type         TEXT DEFAULT NULL,
  p_legal_business_name   TEXT DEFAULT NULL,
  p_registration_number   TEXT DEFAULT NULL,
  p_contact_name          TEXT DEFAULT NULL,
  p_contact_email         TEXT DEFAULT NULL,
  p_contact_phone         TEXT DEFAULT NULL,
  p_business_address      TEXT DEFAULT NULL,
  p_logo_url              TEXT DEFAULT NULL,
  p_cover_url             TEXT DEFAULT NULL,
  p_gallery               JSONB DEFAULT '[]'::JSONB,
  p_business_types        TEXT[] DEFAULT NULL
)
RETURNS JSONB
LANGUAGE sql
VOLATILE
SECURITY INVOKER
SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT app_private.register_vendor_with_outlet(
    p_name,
    p_slug,
    p_description,
    p_business_type,
    p_legal_business_name,
    p_registration_number,
    p_contact_name,
    p_contact_email,
    p_contact_phone,
    p_business_address,
    p_logo_url,
    p_cover_url,
    p_gallery,
    p_business_types
  );
$function$;

REVOKE ALL ON FUNCTION public.register_vendor_with_outlet(
  TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, JSONB, TEXT[]
) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.register_vendor_with_outlet(
  TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, JSONB, TEXT[]
) TO authenticated, service_role;

-- Update recommendation claim RPC so fresh claims map category slugs into canonical
-- vendor business types, populate both business_type and business_types, and persist default_outlet_id.
CREATE OR REPLACE FUNCTION app_private.claim_vendor_recommendation(
  p_token_hash TEXT,
  p_business_name TEXT,
  p_legal_business_name TEXT,
  p_description TEXT,
  p_category_id UUID,
  p_outlet_name TEXT,
  p_contact_email TEXT,
  p_contact_phone TEXT,
  p_business_address TEXT,
  p_latitude DOUBLE PRECISION,
  p_longitude DOUBLE PRECISION
) RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_user_id UUID := auth.uid();
  v_user public.users%ROWTYPE;
  v_invite public.vendor_recommendation_invites%ROWTYPE;
  v_recommendation public.vendor_recommendations%ROWTYPE;
  v_category_slug TEXT;
  v_business_type TEXT;
  v_vendor_base_slug TEXT;
  v_vendor_slug TEXT;
  v_outlet_base_slug TEXT;
  v_outlet_slug TEXT;
  v_slug_suffix INTEGER := 1;
  v_vendor_id UUID;
  v_outlet_id UUID;
  v_claim_id UUID;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'not_authenticated';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext('claim_vendor_recommendation'), hashtext(v_user_id::TEXT));

  SELECT u.*
    INTO v_user
    FROM public.users u
   WHERE u.id = v_user_id
   FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'not_authenticated';
  END IF;
  IF v_user.phone_verified_at IS NULL THEN
    RAISE EXCEPTION 'phone_verification_required';
  END IF;

  SELECT i.*
    INTO v_invite
    FROM public.vendor_recommendation_invites i
   WHERE i.token_hash = p_token_hash
   FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'invite_not_found';
  END IF;
  IF v_invite.status = 'cancelled' THEN
    RAISE EXCEPTION 'invite_cancelled';
  END IF;
  IF v_invite.status = 'expired' OR v_invite.expires_at <= NOW() THEN
    RAISE EXCEPTION 'invite_expired';
  END IF;
  IF v_invite.status <> 'invited' THEN
    RAISE EXCEPTION 'invite_already_claimed';
  END IF;

  IF NULLIF(lower(BTRIM(v_user.email)), '') IS NULL
     OR NULLIF(lower(BTRIM(v_invite.email)), '') IS NULL
     OR NULLIF(lower(BTRIM(p_contact_email)), '') IS NULL
     OR lower(BTRIM(v_user.email)) <> lower(BTRIM(v_invite.email))
     OR lower(BTRIM(v_user.email)) <> lower(BTRIM(p_contact_email)) THEN
    RAISE EXCEPTION 'email_mismatch';
  END IF;

  IF EXISTS (
    SELECT 1
      FROM public.vendors v
     WHERE v.owner_id = v_user_id
       AND v.status IN ('pending', 'approved')
  ) THEN
    RAISE EXCEPTION 'owner_already_has_vendor';
  END IF;

  SELECT r.*
    INTO v_recommendation
    FROM public.vendor_recommendations r
   WHERE r.id = v_invite.recommendation_id
   FOR UPDATE;
  IF NOT FOUND OR v_recommendation.status NOT IN ('approved', 'invited') THEN
    RAISE EXCEPTION 'recommendation_not_claimable';
  END IF;

  IF EXISTS (
    SELECT 1
      FROM public.vendor_recommendation_claims claim
     WHERE claim.claimed_by = v_user_id
        OR claim.recommendation_id = v_invite.recommendation_id
  ) THEN
    RAISE EXCEPTION 'invite_already_claimed';
  END IF;

  SELECT c.slug
    INTO v_category_slug
    FROM public.categories c
   WHERE c.id = p_category_id
     AND c.is_active = TRUE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'category_not_active';
  END IF;

  v_business_type := CASE lower(BTRIM(COALESCE(v_category_slug, '')))
    WHEN 'restaurant' THEN 'restaurant'
    WHEN 'food' THEN 'restaurant'
    WHEN 'food_and_tourism' THEN 'restaurant'
    WHEN 'tour_operator' THEN 'tour_operator'
    WHEN 'activity' THEN 'tour_operator'
    WHEN 'tours_and_activities' THEN 'tour_operator'
    WHEN 'nature' THEN 'tour_operator'
    WHEN 'cultural' THEN 'tour_operator'
    WHEN 'nightlife' THEN 'tour_operator'
    WHEN 'family' THEN 'tour_operator'
    WHEN 'accommodation' THEN 'accommodation'
    WHEN 'stay' THEN 'accommodation'
    WHEN 'retail' THEN 'retail'
    WHEN 'shopping' THEN 'retail'
    WHEN 'arts_and_crafts' THEN 'retail'
    WHEN 'wellness' THEN 'wellness'
    WHEN 'adventure' THEN 'adventure'
    ELSE 'other'
  END;

  v_vendor_base_slug := LEFT(
    COALESCE(
      NULLIF(trim(BOTH '-' FROM regexp_replace(lower(p_business_name), '[^a-z0-9]+', '-', 'g')), ''),
      'vendor'
    ),
    100
  );
  v_slug_suffix := 1;
  LOOP
    v_vendor_slug := CASE
      WHEN v_slug_suffix = 1 THEN v_vendor_base_slug
      ELSE LEFT(v_vendor_base_slug, 100 - char_length(v_slug_suffix::TEXT) - 1)
        || '-' || v_slug_suffix
    END;
    BEGIN
      INSERT INTO public.vendors (
        owner_id, name, slug, description, business_type, business_types, status
      ) VALUES (
        v_user_id,
        BTRIM(p_business_name),
        v_vendor_slug,
        BTRIM(p_description),
        v_business_type,
        ARRAY[v_business_type],
        'pending'
      )
      RETURNING id INTO v_vendor_id;
      EXIT;
    EXCEPTION
      WHEN unique_violation THEN
        IF EXISTS (SELECT 1 FROM public.vendors v WHERE v.slug = v_vendor_slug) THEN
          v_slug_suffix := v_slug_suffix + 1;
        ELSE
          RAISE;
        END IF;
    END;
  END LOOP;

  INSERT INTO public.vendor_onboarding_profiles (
    vendor_id, legal_business_name, contact_email, contact_phone,
    business_address, status
  ) VALUES (
    v_vendor_id,
    BTRIM(p_legal_business_name),
    lower(BTRIM(p_contact_email)),
    NULLIF(BTRIM(p_contact_phone), ''),
    BTRIM(p_business_address),
    'submitted'
  );

  v_outlet_base_slug := LEFT(
    COALESCE(
      NULLIF(trim(BOTH '-' FROM regexp_replace(lower(p_outlet_name), '[^a-z0-9]+', '-', 'g')), ''),
      v_vendor_slug || '-main'
    ),
    100
  );
  v_slug_suffix := 1;
  LOOP
    v_outlet_slug := CASE
      WHEN v_slug_suffix = 1 THEN v_outlet_base_slug
      ELSE LEFT(v_outlet_base_slug, 100 - char_length(v_slug_suffix::TEXT) - 1)
        || '-' || v_slug_suffix
    END;
    BEGIN
      INSERT INTO public.outlets (
        vendor_id, name, slug, address, phone, email, lat, lng, status, review_status
      ) VALUES (
        v_vendor_id,
        BTRIM(p_outlet_name),
        v_outlet_slug,
        BTRIM(p_business_address),
        NULLIF(BTRIM(p_contact_phone), ''),
        lower(BTRIM(p_contact_email)),
        p_latitude,
        p_longitude,
        'inactive',
        'pending_review'
      )
      RETURNING id INTO v_outlet_id;
      EXIT;
    EXCEPTION
      WHEN unique_violation THEN
        IF EXISTS (SELECT 1 FROM public.outlets o WHERE o.slug = v_outlet_slug) THEN
          v_slug_suffix := v_slug_suffix + 1;
        ELSE
          RAISE;
        END IF;
    END;
  END LOOP;

  UPDATE public.vendors
     SET default_outlet_id = v_outlet_id
   WHERE id = v_vendor_id;

  INSERT INTO public.vendor_recommendation_claims (
    recommendation_id, vendor_id, claimed_by
  ) VALUES (
    v_recommendation.id, v_vendor_id, v_user_id
  )
  RETURNING id INTO v_claim_id;

  UPDATE public.vendor_recommendation_invites
     SET status = 'claimed',
         claimed_vendor_id = v_vendor_id,
         claimed_at = NOW()
   WHERE id = v_invite.id;

  UPDATE public.vendor_recommendations
     SET status = 'onboarding'
   WHERE id = v_recommendation.id;

  RETURN jsonb_build_object(
    'vendor_id', v_vendor_id,
    'onboarding_profile_vendor_id', v_vendor_id,
    'outlet_id', v_outlet_id,
    'claim_id', v_claim_id,
    'recommendation_id', v_recommendation.id,
    'status', 'onboarding'
  );
END;
$$;

REVOKE ALL ON FUNCTION app_private.claim_vendor_recommendation(
  TEXT, TEXT, TEXT, TEXT, UUID, TEXT, TEXT, TEXT, TEXT, DOUBLE PRECISION, DOUBLE PRECISION
) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION app_private.claim_vendor_recommendation(
  TEXT, TEXT, TEXT, TEXT, UUID, TEXT, TEXT, TEXT, TEXT, DOUBLE PRECISION, DOUBLE PRECISION
) TO authenticated, service_role;

-- Extend event vendor self-registration with optional p_business_types so multi-category
-- selections are never silently dropped while keeping 13-arg callers compatible.
DROP FUNCTION IF EXISTS public.register_event_vendor_application(
  TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, JSONB
);
DROP FUNCTION IF EXISTS app_private.register_event_vendor_application(
  TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, JSONB
);

CREATE OR REPLACE FUNCTION app_private.register_event_vendor_application(
  p_name                  TEXT,
  p_slug                  TEXT DEFAULT NULL,
  p_description           TEXT DEFAULT NULL,
  p_business_type         TEXT DEFAULT NULL,
  p_legal_business_name   TEXT DEFAULT NULL,
  p_registration_number   TEXT DEFAULT NULL,
  p_contact_name          TEXT DEFAULT NULL,
  p_contact_email         TEXT DEFAULT NULL,
  p_contact_phone         TEXT DEFAULT NULL,
  p_business_address      TEXT DEFAULT NULL,
  p_logo_url              TEXT DEFAULT NULL,
  p_cover_url             TEXT DEFAULT NULL,
  p_gallery               JSONB DEFAULT '[]'::JSONB,
  p_business_types        TEXT[] DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_user                  UUID := auth.uid();
  v_user_email            TEXT;
  v_phone_verified_at     TIMESTAMPTZ;
  v_name                  TEXT := btrim(COALESCE(p_name, ''));
  v_base_slug             TEXT;
  v_slug                  TEXT;
  v_suffix                INTEGER := 1;
  v_vendor_id             UUID;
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

  SELECT u.email, u.phone_verified_at
    INTO v_user_email, v_phone_verified_at
    FROM public.users u
   WHERE u.id = v_user;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'unauthorized' USING ERRCODE = '28000';
  END IF;
  IF v_phone_verified_at IS NULL THEN
    RAISE EXCEPTION 'phone_verification_required' USING ERRCODE = '42501';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.vendors
     WHERE owner_id = v_user AND status IN ('pending', 'approved')
  ) THEN
    RAISE EXCEPTION 'vendor_exists' USING ERRCODE = '23505';
  END IF;

  IF char_length(v_name) NOT BETWEEN 2 AND 255 THEN
    RAISE EXCEPTION 'invalid_name' USING ERRCODE = '22023';
  END IF;
  IF char_length(COALESCE(p_description, '')) > 2000
     OR char_length(COALESCE(p_legal_business_name, '')) > 255
     OR char_length(COALESCE(p_registration_number, '')) > 120
     OR char_length(COALESCE(p_contact_name, '')) > 255
     OR char_length(COALESCE(p_contact_email, '')) > 255
     OR char_length(COALESCE(p_contact_phone, '')) > 50
     OR char_length(COALESCE(p_business_address, '')) > 500 THEN
    RAISE EXCEPTION 'registration_details_invalid' USING ERRCODE = '22023';
  END IF;

  v_base_slug := COALESCE(
    NULLIF(trim(p_slug), ''),
    NULLIF(trim(BOTH '-' FROM regexp_replace(lower(v_name), '[^a-z0-9]+', '-', 'g')), '')
  );
  IF v_base_slug IS NULL
     OR char_length(v_base_slug) > 100
     OR v_base_slug !~ '^[a-z0-9]+(-[a-z0-9]+)*$' THEN
    RAISE EXCEPTION 'invalid_name' USING ERRCODE = '22023';
  END IF;

  v_slug := v_base_slug;
  WHILE EXISTS (SELECT 1 FROM public.vendors WHERE slug = v_slug) LOOP
    v_suffix := v_suffix + 1;
    v_slug := left(v_base_slug, 100 - char_length(v_suffix::TEXT) - 1) || '-' || v_suffix;
  END LOOP;

  INSERT INTO public.vendors (
    owner_id, name, slug, description, business_type, business_types, logo_url, cover_url, kind, status
  )
  VALUES (
    v_user, v_name, v_slug,
    NULLIF(btrim(p_description), ''), v_primary_business_type, v_business_types,
    NULLIF(btrim(p_logo_url), ''), NULLIF(btrim(p_cover_url), ''),
    'event', 'pending'
  )
  RETURNING id INTO v_vendor_id;

  INSERT INTO public.vendor_onboarding_profiles (
    vendor_id, legal_business_name, registration_number,
    contact_name, contact_email, contact_phone, business_address, status
  )
  VALUES (
    v_vendor_id,
    COALESCE(NULLIF(btrim(p_legal_business_name), ''), v_name),
    NULLIF(btrim(p_registration_number), ''),
    NULLIF(btrim(p_contact_name), ''),
    COALESCE(NULLIF(lower(btrim(p_contact_email)), ''), v_user_email),
    NULLIF(btrim(p_contact_phone), ''),
    NULLIF(btrim(p_business_address), ''),
    'submitted'
  );

  INSERT INTO public.media_assets (vendor_id, outlet_id, product_id, url, alt_text, media_type, sort_order)
  SELECT
    v_vendor_id,
    NULL,
    NULL,
    item.value #>> '{}',
    v_name || ' gallery image ' || item.ordinality,
    'image',
    (item.ordinality - 1)::INTEGER
  FROM jsonb_array_elements(p_gallery) WITH ORDINALITY AS item(value, ordinality);

  RETURN jsonb_build_object(
    'vendor_id', v_vendor_id,
    'slug', v_slug,
    'kind', 'event',
    'status', 'pending',
    'outlet_id', NULL
  );
END;
$function$;

REVOKE ALL ON FUNCTION app_private.register_event_vendor_application(
  TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, JSONB, TEXT[]
) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION app_private.register_event_vendor_application(
  TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, JSONB, TEXT[]
) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.register_event_vendor_application(
  p_name                  TEXT,
  p_slug                  TEXT DEFAULT NULL,
  p_description           TEXT DEFAULT NULL,
  p_business_type         TEXT DEFAULT NULL,
  p_legal_business_name   TEXT DEFAULT NULL,
  p_registration_number   TEXT DEFAULT NULL,
  p_contact_name          TEXT DEFAULT NULL,
  p_contact_email         TEXT DEFAULT NULL,
  p_contact_phone         TEXT DEFAULT NULL,
  p_business_address      TEXT DEFAULT NULL,
  p_logo_url              TEXT DEFAULT NULL,
  p_cover_url             TEXT DEFAULT NULL,
  p_gallery               JSONB DEFAULT '[]'::JSONB,
  p_business_types        TEXT[] DEFAULT NULL
)
RETURNS JSONB
LANGUAGE sql
VOLATILE
SECURITY INVOKER
SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT app_private.register_event_vendor_application(
    p_name,
    p_slug,
    p_description,
    p_business_type,
    p_legal_business_name,
    p_registration_number,
    p_contact_name,
    p_contact_email,
    p_contact_phone,
    p_business_address,
    p_logo_url,
    p_cover_url,
    p_gallery,
    p_business_types
  );
$function$;

REVOKE ALL ON FUNCTION public.register_event_vendor_application(
  TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, JSONB, TEXT[]
) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.register_event_vendor_application(
  TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, JSONB, TEXT[]
) TO authenticated, service_role;

NOTIFY pgrst, 'reload schema';
