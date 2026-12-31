-- Persist and validate 7-type business_type atomically inside the recommendation
-- creation, resubmission, and vendor claim RPCs so API routes never perform
-- non-atomic follow-up UPDATEs.

DROP FUNCTION IF EXISTS public.claim_vendor_recommendation(text, text, text, text, uuid, text, text, text, text, double precision, double precision);
DROP FUNCTION IF EXISTS app_private.claim_vendor_recommendation(text, text, text, text, uuid, text, text, text, text, double precision, double precision);

CREATE OR REPLACE FUNCTION app_private.claim_vendor_recommendation(p_token_hash text, p_business_name text, p_legal_business_name text, p_description text, p_category_id uuid, p_outlet_name text, p_contact_email text, p_contact_phone text, p_business_address text, p_latitude double precision, p_longitude double precision, p_business_type text DEFAULT NULL)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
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

  PERFORM pg_advisory_xact_lock(hashtext('register_vendor'), hashtext(v_user_id::TEXT));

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
  IF v_recommendation.recommender_id = v_user_id THEN
    RAISE EXCEPTION 'self_referral';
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

  IF p_business_type IS NOT NULL THEN
    IF p_business_type NOT IN ('restaurant','tour_operator','accommodation','retail','wellness','adventure','other') THEN
      RAISE EXCEPTION 'claim_details_invalid';
    END IF;
    IF (CASE p_business_type
          WHEN 'restaurant' THEN 'food'
          WHEN 'tour_operator' THEN 'activity'
          WHEN 'accommodation' THEN 'accommodation'
          WHEN 'retail' THEN 'retail'
          WHEN 'wellness' THEN 'activity'
          WHEN 'adventure' THEN 'activity'
          WHEN 'other' THEN 'activity'
        END) <> lower(BTRIM(COALESCE(v_category_slug, ''))) THEN
      RAISE EXCEPTION 'claim_details_invalid';
    END IF;
    v_business_type := p_business_type;
  ELSE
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
  END IF;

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
$function$;

CREATE OR REPLACE FUNCTION public.claim_vendor_recommendation(
  p_token_hash text,
  p_business_name text,
  p_legal_business_name text,
  p_description text,
  p_category_id uuid,
  p_outlet_name text,
  p_contact_email text,
  p_contact_phone text,
  p_business_address text,
  p_latitude double precision,
  p_longitude double precision,
  p_business_type text DEFAULT NULL
)
 RETURNS jsonb
 LANGUAGE sql
 SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT app_private.claim_vendor_recommendation(
    p_token_hash,
    p_business_name,
    p_legal_business_name,
    p_description,
    p_category_id,
    p_outlet_name,
    p_contact_email,
    p_contact_phone,
    p_business_address,
    p_latitude,
    p_longitude,
    p_business_type
  );
$function$;

REVOKE ALL ON FUNCTION public.claim_vendor_recommendation(text, text, text, text, uuid, text, text, text, text, double precision, double precision, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.claim_vendor_recommendation(text, text, text, text, uuid, text, text, text, text, double precision, double precision, text) TO authenticated, service_role;
REVOKE ALL ON FUNCTION app_private.claim_vendor_recommendation(text, text, text, text, uuid, text, text, text, text, double precision, double precision, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION app_private.claim_vendor_recommendation(text, text, text, text, uuid, text, text, text, text, double precision, double precision, text) TO authenticated, service_role;

DROP FUNCTION IF EXISTS public.submit_recommendation_with_evidence(text, text, text, uuid, text, text, text, double precision, double precision, text, text, text, uuid[], boolean);
DROP FUNCTION IF EXISTS app_private.submit_recommendation_with_evidence(text, text, text, uuid, text, text, text, double precision, double precision, text, text, text, uuid[], boolean);

CREATE OR REPLACE FUNCTION app_private.submit_recommendation_with_evidence(p_vendor_name text, p_description text, p_why_recommend text, p_category_id uuid, p_google_place_id text, p_location_name text, p_formatted_address text, p_latitude double precision, p_longitude double precision, p_contact_phone text, p_contact_email text, p_contact_website text, p_image_ids uuid[], p_image_attested boolean DEFAULT false, p_business_type text DEFAULT NULL)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_user uuid := auth.uid();
  v_rec_id uuid;
  v_count int;
  v_category_slug text;
  v_business_type text;
  v_vendor_name text := NULLIF(BTRIM(COALESCE(p_vendor_name, '')), '');
  v_description text := NULLIF(BTRIM(COALESCE(p_description, '')), '');
  v_why text := NULLIF(BTRIM(COALESCE(p_why_recommend, '')), '');
  v_location_name text := NULLIF(BTRIM(COALESCE(p_location_name, '')), '');
  v_formatted_address text := NULLIF(BTRIM(COALESCE(p_formatted_address, '')), '');
  v_phone text := NULLIF(BTRIM(COALESCE(p_contact_phone, '')), '');
  v_email text := NULLIF(BTRIM(COALESCE(p_contact_email, '')), '');
  v_website text := NULLIF(BTRIM(COALESCE(p_contact_website, '')), '');
BEGIN
  IF v_user IS NULL THEN RAISE EXCEPTION 'unauthorized'; END IF;
  IF NOT app_private.customer_can_submit_recommendation(v_user) THEN
    RAISE EXCEPTION 'verification_requirements_required';
  END IF;
  IF NOT COALESCE(p_image_attested, false) THEN
    RAISE EXCEPTION 'image_attestation_required';
  END IF;
  IF v_vendor_name IS NULL OR char_length(v_vendor_name) NOT BETWEEN 3 AND 255 THEN
    RAISE EXCEPTION 'vendor_name_invalid';
  END IF;
  IF v_description IS NULL OR char_length(v_description) NOT BETWEEN 20 AND 2000 THEN
    RAISE EXCEPTION 'description_invalid';
  END IF;
  IF v_why IS NULL OR char_length(v_why) NOT BETWEEN 20 AND 500 THEN
    RAISE EXCEPTION 'why_recommend_invalid';
  END IF;
  IF p_category_id IS NULL THEN
    RAISE EXCEPTION 'category_invalid';
  END IF;
  SELECT c.slug INTO v_category_slug
    FROM public.categories c
   WHERE c.id = p_category_id AND COALESCE(c.is_active, true);
  IF NOT FOUND THEN
    RAISE EXCEPTION 'category_invalid';
  END IF;
  IF p_business_type IS NOT NULL THEN
    IF p_business_type NOT IN ('restaurant','tour_operator','accommodation','retail','wellness','adventure','other') THEN
      RAISE EXCEPTION 'category_invalid';
    END IF;
    IF (CASE p_business_type
          WHEN 'restaurant' THEN 'food'
          WHEN 'tour_operator' THEN 'activity'
          WHEN 'accommodation' THEN 'accommodation'
          WHEN 'retail' THEN 'retail'
          WHEN 'wellness' THEN 'activity'
          WHEN 'adventure' THEN 'activity'
          WHEN 'other' THEN 'activity'
        END) <> v_category_slug THEN
      RAISE EXCEPTION 'category_invalid';
    END IF;
    v_business_type := p_business_type;
  ELSE
    v_business_type := CASE v_category_slug
      WHEN 'food' THEN 'restaurant'
      WHEN 'activity' THEN 'tour_operator'
      WHEN 'accommodation' THEN 'accommodation'
      WHEN 'retail' THEN 'retail'
      ELSE NULL
    END;
  END IF;
  IF v_location_name IS NULL OR char_length(v_location_name) NOT BETWEEN 2 AND 255
     OR v_formatted_address IS NULL OR char_length(v_formatted_address) NOT BETWEEN 5 AND 500
     OR p_latitude IS NULL OR p_latitude NOT BETWEEN -90 AND 90
     OR p_longitude IS NULL OR p_longitude NOT BETWEEN -180 AND 180 THEN
    RAISE EXCEPTION 'location_invalid';
  END IF;
  IF v_phone IS NOT NULL AND char_length(v_phone) > 50 THEN RAISE EXCEPTION 'contact_invalid'; END IF;
  IF v_email IS NOT NULL AND (char_length(v_email) > 254 OR v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$') THEN
    RAISE EXCEPTION 'contact_invalid';
  END IF;
  IF v_website IS NOT NULL AND (char_length(v_website) > 500 OR v_website !~* '^https?://') THEN
    RAISE EXCEPTION 'contact_invalid';
  END IF;
  IF v_phone IS NULL AND v_email IS NULL AND v_website IS NULL THEN
    RAISE EXCEPTION 'contact_required';
  END IF;
  IF p_image_ids IS NULL OR array_length(p_image_ids, 1) NOT BETWEEN 1 AND 5
     OR (SELECT count(DISTINCT x) FROM unnest(p_image_ids) AS x) <> array_length(p_image_ids, 1) THEN
    RAISE EXCEPTION 'images_required';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext('rec_submit:' || v_user::text));

  IF EXISTS (
    SELECT 1
      FROM public.vendor_recommendations vr
     WHERE vr.recommender_id = v_user
       AND vr.vendor_name_normalized = lower(v_vendor_name)
       AND vr.status <> 'rejected'
  ) THEN
    RAISE EXCEPTION 'duplicate_recommendation';
  END IF;

  SELECT count(*) INTO v_count
    FROM public.vendor_recommendations
   WHERE recommender_id = v_user
     AND created_at > now() - interval '24 hours';
  IF v_count >= 5 THEN RAISE EXCEPTION 'rate_limited'; END IF;

  INSERT INTO public.vendor_recommendations (
    recommender_id, vendor_name, vendor_name_normalized, description, category_id, business_type, vendor_address,
    why_recommend, google_place_id, location_name, formatted_address, latitude, longitude,
    contact_phone, contact_email, contact_website, image_attested_at, status
  ) VALUES (
    v_user, v_vendor_name, lower(v_vendor_name), v_description, p_category_id, v_business_type, v_formatted_address,
    v_why, NULLIF(BTRIM(COALESCE(p_google_place_id, '')), ''), v_location_name, v_formatted_address, p_latitude, p_longitude,
    v_phone, v_email, v_website, now(), 'pending'
  ) RETURNING id INTO v_rec_id;

  UPDATE public.recommendation_images
     SET recommendation_id = v_rec_id, is_staged = false, sort_order = staged.ordinality - 1
    FROM unnest(p_image_ids) WITH ORDINALITY AS staged(id, ordinality)
   WHERE recommendation_images.id = staged.id
     AND recommendation_images.owner_id = v_user
     AND recommendation_images.is_staged
     AND recommendation_images.removed_at IS NULL;

  IF (
    SELECT count(*) FROM public.recommendation_images
     WHERE recommendation_id = v_rec_id AND NOT is_staged AND removed_at IS NULL
  ) <> array_length(p_image_ids, 1) THEN
    RAISE EXCEPTION 'staged_images_invalid';
  END IF;

  RETURN v_rec_id;
END;
$function$;

CREATE OR REPLACE FUNCTION public.submit_recommendation_with_evidence(
  p_vendor_name text,
  p_description text,
  p_why_recommend text,
  p_category_id uuid,
  p_google_place_id text,
  p_location_name text,
  p_formatted_address text,
  p_latitude double precision,
  p_longitude double precision,
  p_contact_phone text,
  p_contact_email text,
  p_contact_website text,
  p_image_ids uuid[],
  p_image_attested boolean DEFAULT false,
  p_business_type text DEFAULT NULL
)
 RETURNS uuid
 LANGUAGE sql
 SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT app_private.submit_recommendation_with_evidence(
    p_vendor_name,
    p_description,
    p_why_recommend,
    p_category_id,
    p_google_place_id,
    p_location_name,
    p_formatted_address,
    p_latitude,
    p_longitude,
    p_contact_phone,
    p_contact_email,
    p_contact_website,
    p_image_ids,
    p_image_attested,
    p_business_type
  );
$function$;

REVOKE ALL ON FUNCTION public.submit_recommendation_with_evidence(text, text, text, uuid, text, text, text, double precision, double precision, text, text, text, uuid[], boolean, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.submit_recommendation_with_evidence(text, text, text, uuid, text, text, text, double precision, double precision, text, text, text, uuid[], boolean, text) TO authenticated, service_role;
REVOKE ALL ON FUNCTION app_private.submit_recommendation_with_evidence(text, text, text, uuid, text, text, text, double precision, double precision, text, text, text, uuid[], boolean, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION app_private.submit_recommendation_with_evidence(text, text, text, uuid, text, text, text, double precision, double precision, text, text, text, uuid[], boolean, text) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION app_private.resubmit_recommendation(p_id uuid, p_expected_updated_at timestamp with time zone, p_data jsonb, p_retained_image_ids uuid[], p_staged_image_ids uuid[])
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE r public.vendor_recommendations%ROWTYPE; actor uuid := auth.uid(); all_ids uuid[]; image_count integer;
  lat double precision; lng double precision; category uuid; category_slug text; chosen_business_type text; version timestamptz;
BEGIN
  IF actor IS NULL THEN RAISE EXCEPTION 'authentication_required'; END IF;
  IF public.customer_can_submit_recommendation(actor) IS DISTINCT FROM true THEN RAISE EXCEPTION 'profile_or_kyc_required'; END IF;
  PERFORM pg_advisory_xact_lock(hashtext('rec_submit:' || actor::text));
  SELECT * INTO r FROM public.vendor_recommendations WHERE id=p_id AND recommender_id=actor FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'recommendation_not_found'; END IF;
  IF p_expected_updated_at IS NULL OR r.updated_at IS DISTINCT FROM p_expected_updated_at THEN RAISE EXCEPTION 'recommendation_changed'; END IF;
  IF r.status <> 'changes_requested' OR r.converted_vendor_id IS NOT NULL THEN RAISE EXCEPTION 'recommendation_not_editable'; END IF;
  IF jsonb_typeof(p_data) IS DISTINCT FROM 'object' OR p_data->>'imageAttested' IS DISTINCT FROM 'true'
    OR char_length(btrim(coalesce(p_data->>'vendorName',''))) NOT BETWEEN 3 AND 255
    OR char_length(btrim(coalesce(p_data->>'description',''))) NOT BETWEEN 20 AND 2000
    OR char_length(btrim(coalesce(p_data->>'whyRecommend',''))) NOT BETWEEN 20 AND 500
    OR char_length(btrim(coalesce(p_data#>>'{location,name}',''))) NOT BETWEEN 2 AND 255
    OR char_length(btrim(coalesce(p_data#>>'{location,formattedAddress}',''))) NOT BETWEEN 5 AND 500
    OR char_length(coalesce(p_data#>>'{location,placeId}',''))>255
    OR char_length(coalesce(p_data#>>'{contact,phone}',''))>50
    OR char_length(coalesce(p_data#>>'{contact,email}',''))>254
    OR char_length(coalesce(p_data#>>'{contact,website}',''))>500
    OR coalesce(nullif(btrim(p_data#>>'{contact,phone}'),''),nullif(btrim(p_data#>>'{contact,email}'),''),nullif(btrim(p_data#>>'{contact,website}'),'')) IS NULL
  THEN RAISE EXCEPTION 'recommendation_invalid'; END IF;
  lat := (p_data#>>'{location,latitude}')::double precision;
  lng := (p_data#>>'{location,longitude}')::double precision;
  category := (p_data->>'categoryId')::uuid;
  IF lat IS NULL OR lng IS NULL OR lat NOT BETWEEN -90 AND 90 OR lng NOT BETWEEN -180 AND 180 THEN
    RAISE EXCEPTION 'recommendation_invalid';
  END IF;
  SELECT c.slug INTO category_slug FROM public.categories c WHERE c.id=category AND c.is_active;
  IF NOT FOUND THEN RAISE EXCEPTION 'recommendation_invalid'; END IF;
  chosen_business_type := nullif(btrim(coalesce(p_data->>'businessType','')), '');
  IF chosen_business_type IS NOT NULL THEN
    IF chosen_business_type NOT IN ('restaurant','tour_operator','accommodation','retail','wellness','adventure','other') THEN
      RAISE EXCEPTION 'recommendation_invalid';
    END IF;
    IF (CASE chosen_business_type
          WHEN 'restaurant' THEN 'food'
          WHEN 'tour_operator' THEN 'activity'
          WHEN 'accommodation' THEN 'accommodation'
          WHEN 'retail' THEN 'retail'
          WHEN 'wellness' THEN 'activity'
          WHEN 'adventure' THEN 'activity'
          WHEN 'other' THEN 'activity'
        END) <> category_slug THEN
      RAISE EXCEPTION 'recommendation_invalid';
    END IF;
  ELSE
    chosen_business_type := CASE category_slug
      WHEN 'food' THEN 'restaurant'
      WHEN 'activity' THEN 'tour_operator'
      WHEN 'accommodation' THEN 'accommodation'
      WHEN 'retail' THEN 'retail'
      ELSE NULL
    END;
  END IF;
  IF EXISTS(SELECT 1 FROM public.vendor_recommendations WHERE recommender_id=actor AND id<>p_id
    AND public.normalize_vendor_name(vendor_name)=public.normalize_vendor_name(p_data->>'vendorName') AND status<>'rejected') THEN RAISE EXCEPTION 'duplicate'; END IF;
  IF (SELECT count(*) FROM public.vendor_recommendations WHERE recommender_id=actor AND id<>p_id AND created_at>now()-interval '24 hours')>=5
    OR (SELECT count(*) FROM public.recommendation_review_events WHERE recommender_id=actor AND action='resubmit' AND created_at>now()-interval '24 hours')>=5
  THEN RAISE EXCEPTION 'rate_limited'; END IF;
  p_retained_image_ids := coalesce(p_retained_image_ids,'{}');
  p_staged_image_ids := coalesce(p_staged_image_ids,'{}');
  all_ids := p_retained_image_ids || p_staged_image_ids;
  image_count := cardinality(all_ids);
  IF image_count NOT BETWEEN 1 AND 5 OR (SELECT count(DISTINCT i) FROM unnest(all_ids) i)<>image_count THEN RAISE EXCEPTION 'staged_images_invalid'; END IF;
  PERFORM id FROM public.recommendation_images WHERE id=ANY(all_ids) ORDER BY id FOR UPDATE;
  IF (SELECT count(*) FROM public.recommendation_images WHERE id=ANY(p_retained_image_ids) AND recommendation_id=p_id AND owner_id=actor AND NOT is_staged AND removed_at IS NULL AND upload_completed)<>cardinality(p_retained_image_ids)
    OR (SELECT count(*) FROM public.recommendation_images WHERE id=ANY(p_staged_image_ids) AND recommendation_id IS NULL AND owner_id=actor AND is_staged AND removed_at IS NULL AND upload_completed AND created_at>now()-interval '24 hours')<>cardinality(p_staged_image_ids)
  THEN RAISE EXCEPTION 'staged_images_invalid'; END IF;
  UPDATE public.recommendation_images SET removed_at=now(),removed_by=actor
    WHERE recommendation_id=p_id AND NOT is_staged AND removed_at IS NULL AND NOT(id=ANY(p_retained_image_ids));
  UPDATE public.recommendation_images i SET sort_order=chosen.ordinality-1
    FROM unnest(p_retained_image_ids) WITH ORDINALITY chosen(id,ordinality) WHERE i.id=chosen.id;
  UPDATE public.recommendation_images i SET recommendation_id=p_id,is_staged=false,sort_order=cardinality(p_retained_image_ids)+chosen.ordinality-1
    FROM unnest(p_staged_image_ids) WITH ORDINALITY chosen(id,ordinality) WHERE i.id=chosen.id;
  UPDATE public.vendor_recommendations SET vendor_name=btrim(p_data->>'vendorName'),vendor_name_normalized=public.normalize_vendor_name(p_data->>'vendorName'),
    description=btrim(p_data->>'description'),why_recommend=btrim(p_data->>'whyRecommend'),category_id=category,business_type=chosen_business_type,
    vendor_address=btrim(p_data#>>'{location,formattedAddress}'),google_place_id=nullif(btrim(p_data#>>'{location,placeId}'),''),
    location_name=btrim(p_data#>>'{location,name}'),formatted_address=btrim(p_data#>>'{location,formattedAddress}'),latitude=lat,longitude=lng,
    contact_phone=nullif(btrim(p_data#>>'{contact,phone}'),''),contact_email=nullif(btrim(p_data#>>'{contact,email}'),''),contact_website=nullif(btrim(p_data#>>'{contact,website}'),''),
    image_attested_at=now(),status='pending',assigned_to=NULL,claimed_at=NULL,reviewer_id=NULL,reviewed_at=NULL,
    rejection_reason=NULL,changes_requested_at=NULL,changes_requested_reason=NULL,suggested_place_id=NULL,resolved_place_id=NULL,place_resolution_status='unresolved'
    WHERE id=p_id RETURNING updated_at INTO version;
  INSERT INTO public.recommendation_review_events(recommendation_id,recommender_id,from_status,to_status,action,actor_id,actor_role,customer_message)
    VALUES(p_id,actor,'changes_requested','pending','resubmit',actor,'customer','Recommendation details updated and resubmitted.');
  RETURN jsonb_build_object('id',p_id,'status','pending','version',version);
END; $function$;
