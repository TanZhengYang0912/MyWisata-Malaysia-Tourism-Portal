-- Profile & Recommend a Vendor Security Hardening, Consistency & Retention Lifecycle
-- 1. Lock down vendor_recommendations anonymous/public reads + provide public safe projection & DB aggregates
-- 2. Protect public.users bio/avatar/violation columns at DB trigger + column grant boundary
-- 3. Make bio violation increments atomic and require server moderation evidence
-- 4. Harden submit_recommendation_with_evidence (auth eligibility, field lengths, category check, duplicate check, explicit image attestation)
-- 5. Add 20-day closed account privacy purge helper for avatar, personal travel details, and saved travellers

SET lock_timeout = '5s';

-- ---------------------------------------------------------------------------
-- 1. Recommendation privacy projection & table RLS hardening
-- ---------------------------------------------------------------------------

REVOKE ALL ON TABLE public.vendor_recommendations FROM anon;

DROP POLICY IF EXISTS vendor_rec_read ON public.vendor_recommendations;
CREATE POLICY vendor_rec_read
  ON public.vendor_recommendations
  FOR SELECT
  TO authenticated
  USING (
    ((SELECT auth.uid()) = recommender_id)
    OR app_private.can_review_recommendation((SELECT auth.uid()))
  );

CREATE OR REPLACE VIEW public.public_vendor_recommendations
  WITH (security_barrier = true)
AS
SELECT
  vr.id,
  vr.recommender_id,
  vr.vendor_name,
  vr.description,
  vr.why_recommend,
  vr.category_id,
  c.name AS category_name,
  vr.state,
  vr.status,
  vr.resolved_place_id,
  vr.converted_vendor_id,
  vr.created_at
FROM public.vendor_recommendations vr
LEFT JOIN public.categories c ON c.id = vr.category_id
WHERE vr.status IN ('approved', 'converted');

REVOKE ALL ON TABLE public.public_vendor_recommendations FROM PUBLIC;
GRANT SELECT ON TABLE public.public_vendor_recommendations TO anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.get_converted_vendor_earliest_suggestions()
RETURNS TABLE (
  vendor_id uuid,
  first_suggested_at timestamptz
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT
    vr.converted_vendor_id AS vendor_id,
    MIN(vr.created_at) AS first_suggested_at
  FROM public.vendor_recommendations vr
  WHERE vr.status = 'converted'
    AND vr.converted_vendor_id IS NOT NULL
  GROUP BY vr.converted_vendor_id;
$function$;

REVOKE ALL ON FUNCTION public.get_converted_vendor_earliest_suggestions() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_converted_vendor_earliest_suggestions() TO anon, authenticated, service_role;

DROP FUNCTION IF EXISTS public.admin_recommendation_facets(uuid, text, text);
CREATE OR REPLACE FUNCTION public.admin_recommendation_facets(
  p_category_id uuid DEFAULT NULL,
  p_state text DEFAULT NULL,
  p_search text DEFAULT NULL,
  p_reviewer_id uuid DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_search text := NULLIF(BTRIM(regexp_replace(COALESCE(p_search, ''), '[%_(),]+', ' ', 'g')), '');
  v_state text := NULLIF(BTRIM(COALESCE(p_state, '')), '');
  v_status_counts jsonb;
  v_states jsonb;
  v_reviewer_ids jsonb;
BEGIN
  IF COALESCE(auth.role(), '') <> 'service_role'
     AND NOT public.can_review_recommendation(auth.uid()) THEN
    RAISE EXCEPTION 'forbidden';
  END IF;

  SELECT COALESCE(jsonb_object_agg(t.status, t.cnt), '{}'::jsonb)
    INTO v_status_counts
    FROM (
      SELECT vr.status, COUNT(*)::int AS cnt
        FROM public.vendor_recommendations vr
       WHERE (p_category_id IS NULL OR vr.category_id = p_category_id)
         AND (v_state IS NULL OR vr.state = v_state)
         AND (v_search IS NULL OR vr.vendor_name ILIKE '%' || v_search || '%')
         AND (p_reviewer_id IS NULL OR vr.reviewer_id = p_reviewer_id)
       GROUP BY vr.status
    ) AS t;

  SELECT COALESCE(jsonb_agg(s.state ORDER BY s.state), '[]'::jsonb)
    INTO v_states
    FROM (
      SELECT DISTINCT vr.state
        FROM public.vendor_recommendations vr
       WHERE vr.state IS NOT NULL
         AND BTRIM(vr.state) <> ''
         AND (p_category_id IS NULL OR vr.category_id = p_category_id)
         AND (v_state IS NULL OR vr.state = v_state)
         AND (v_search IS NULL OR vr.vendor_name ILIKE '%' || v_search || '%')
    ) AS s;

  SELECT COALESCE(jsonb_agg(r.reviewer_id), '[]'::jsonb)
    INTO v_reviewer_ids
    FROM (
      SELECT DISTINCT vr.reviewer_id
        FROM public.vendor_recommendations vr
       WHERE vr.reviewer_id IS NOT NULL
         AND (p_category_id IS NULL OR vr.category_id = p_category_id)
         AND (v_state IS NULL OR vr.state = v_state)
         AND (v_search IS NULL OR vr.vendor_name ILIKE '%' || v_search || '%')
    ) AS r;

  RETURN jsonb_build_object(
    'statusCounts', v_status_counts,
    'states', v_states,
    'reviewerIds', v_reviewer_ids
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.admin_recommendation_facets(uuid, text, text, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.admin_recommendation_facets(uuid, text, text, uuid) TO authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 2. Protect public.users bio/avatar/violation columns + moderation tracking
-- ---------------------------------------------------------------------------

ALTER TABLE public.users
  ADD COLUMN IF NOT EXISTS bio_moderated_at timestamptz,
  ADD COLUMN IF NOT EXISTS privacy_purged_at timestamptz;

CREATE INDEX IF NOT EXISTS idx_users_closed_purge_due
  ON public.users (closed_at)
  WHERE status = 'deleted' AND privacy_purged_at IS NULL AND closed_at IS NOT NULL;

DO $$
BEGIN
  PERFORM set_config('app.allow_verification_write', 'on', true);
  PERFORM set_config('app.allow_profile_write', 'on', true);
  UPDATE public.users
     SET bio_moderated_at = COALESCE(bio_moderated_at, updated_at, created_at, now())
   WHERE bio IS NOT NULL
     AND char_length(BTRIM(bio)) >= 3
     AND bio_moderated_at IS NULL;
END $$;

REVOKE UPDATE ON TABLE public.users FROM authenticated;
GRANT UPDATE (full_name, display_name, city, country, city_id, country_code, city_source, preferred_locale, updated_at)
  ON TABLE public.users TO authenticated;

CREATE OR REPLACE FUNCTION public.protect_verification_fields()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  IF NEW.phone IS DISTINCT FROM OLD.phone
     AND current_setting('app.allow_verification_write', true) IS DISTINCT FROM 'on' THEN
    RAISE EXCEPTION 'phone_change_requires_otp';
  END IF;

  IF (
       NEW.bio IS DISTINCT FROM OLD.bio
       OR NEW.avatar_url IS DISTINCT FROM OLD.avatar_url
       OR NEW.bio_violation_count IS DISTINCT FROM OLD.bio_violation_count
       OR NEW.bio_cooldown_until IS DISTINCT FROM OLD.bio_cooldown_until
       OR NEW.bio_moderated_at IS DISTINCT FROM OLD.bio_moderated_at
       OR NEW.privacy_purged_at IS DISTINCT FROM OLD.privacy_purged_at
     )
     AND COALESCE(auth.role(), '') <> 'service_role'
     AND current_setting('app.allow_profile_write', true) IS DISTINCT FROM 'on'
     AND current_setting('app.allow_verification_write', true) IS DISTINCT FROM 'on' THEN
    RAISE EXCEPTION 'profile_fields_are_server_managed';
  END IF;

  IF current_setting('app.allow_verification_write', true) = 'on' THEN
    RETURN NEW;
  END IF;

  IF NEW.email IS DISTINCT FROM OLD.email
     OR NEW.tier IS DISTINCT FROM OLD.tier
     OR NEW.email_verified_at IS DISTINCT FROM OLD.email_verified_at
     OR NEW.phone_verified_at IS DISTINCT FROM OLD.phone_verified_at
     OR NEW.profile_completed_at IS DISTINCT FROM OLD.profile_completed_at
     OR NEW.kyc_status IS DISTINCT FROM OLD.kyc_status THEN
    RAISE EXCEPTION 'verification_fields_are_server_managed';
  END IF;

  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION app_private.bind_profile_avatar_asset(
  p_owner_user_id uuid,
  p_digest text,
  p_storage_path text,
  p_expected_avatar_url text,
  p_public_url text
) RETURNS TABLE(changed boolean, avatar_url text)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE v_current_url text;
BEGIN
  SELECT u.avatar_url INTO v_current_url FROM public.users u
    WHERE u.id = p_owner_user_id AND u.status = 'active' FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'profile_owner_unavailable'; END IF;
  IF v_current_url IS DISTINCT FROM p_expected_avatar_url THEN RAISE EXCEPTION 'avatar_profile_changed'; END IF;
  PERFORM 1 FROM app_private.profile_avatar_assets a WHERE a.owner_user_id = p_owner_user_id
    AND a.digest = p_digest AND a.storage_path = p_storage_path AND a.state = 'active' FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'avatar_asset_unavailable';
  END IF;
  IF v_current_url IS NOT DISTINCT FROM p_public_url THEN
    UPDATE app_private.profile_avatar_assets SET last_referenced_at = clock_timestamp()
      WHERE owner_user_id = p_owner_user_id AND storage_path = p_storage_path;
    RETURN QUERY SELECT false, p_public_url;
    RETURN;
  END IF;
  PERFORM set_config('app.allow_profile_write', 'on', true);
  UPDATE public.users SET avatar_url = p_public_url, updated_at = clock_timestamp() WHERE id = p_owner_user_id;
  UPDATE app_private.profile_avatar_assets SET last_referenced_at = clock_timestamp()
    WHERE owner_user_id = p_owner_user_id AND storage_path = p_storage_path;
  RETURN QUERY SELECT true, p_public_url;
END;
$function$;

CREATE OR REPLACE FUNCTION public.admin_manage_user(
  p_actor_id uuid,
  p_user_id uuid,
  p_action text,
  p_reason text
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_user users%ROWTYPE;
  v_before JSONB;
  v_after JSONB;
  v_new_tier TEXT;
  v_title TEXT;
  v_body TEXT;
  v_audit_action TEXT := 'user_management.' || COALESCE(p_action, 'unknown');
BEGIN
  IF p_actor_id IS NULL OR NOT public.has_staff_permission(p_actor_id, 'admin.user_management.manage') THEN
    RAISE EXCEPTION 'super_admin_required';
  END IF;
  IF p_user_id IS NULL OR p_user_id = p_actor_id THEN
    RAISE EXCEPTION 'self_target_forbidden';
  END IF;
  IF p_action NOT IN ('clear_bio_restriction', 'suspend', 'unsuspend', 'soft_delete', 'restore') THEN
    RAISE EXCEPTION 'invalid_user_management_action';
  END IF;
  IF char_length(BTRIM(COALESCE(p_reason, ''))) < 10 THEN
    RAISE EXCEPTION 'reason_too_short';
  END IF;

  SELECT * INTO v_user FROM users WHERE id = p_user_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'user_not_found'; END IF;
  IF EXISTS (
    SELECT 1 FROM user_roles ur JOIN roles r ON r.id = ur.role_id
    WHERE ur.user_id = p_user_id AND r.name IN ('super_admin', 'approver', 'admin')
  ) THEN
    RAISE EXCEPTION 'privileged_target';
  END IF;

  v_before := jsonb_build_object(
    'status', v_user.status,
    'bioViolationCount', v_user.bio_violation_count,
    'bioCooldownUntil', v_user.bio_cooldown_until,
    'tier', v_user.tier,
    'kycStatus', v_user.kyc_status
  );

  IF p_action = 'clear_bio_restriction' THEN
    PERFORM set_config('app.allow_profile_write', 'on', true);
    UPDATE users SET bio_violation_count = 0, bio_cooldown_until = NULL, updated_at = NOW() WHERE id = p_user_id;
    v_title := 'Bio restriction cleared';
    v_body := 'An administrator cleared your Bio restriction. Reason: ' || BTRIM(p_reason);
  ELSIF p_action = 'suspend' THEN
    IF v_user.status <> 'active' THEN RAISE EXCEPTION 'user_must_be_active'; END IF;
    PERFORM set_config('app.allow_account_status_write', 'on', true);
    UPDATE users SET status = 'suspended', updated_at = NOW() WHERE id = p_user_id;
    v_title := 'Account suspended';
    v_body := 'Your account has been suspended. Reason: ' || BTRIM(p_reason);
  ELSIF p_action = 'unsuspend' THEN
    IF v_user.status <> 'suspended' THEN RAISE EXCEPTION 'user_must_be_suspended'; END IF;
    PERFORM set_config('app.allow_account_status_write', 'on', true);
    UPDATE users SET status = 'active', updated_at = NOW() WHERE id = p_user_id;
    v_title := 'Account reinstated';
    v_body := 'Your account has been reinstated. Reason: ' || BTRIM(p_reason);
  ELSIF p_action = 'soft_delete' THEN
    IF v_user.status <> 'active' THEN RAISE EXCEPTION 'user_must_be_active'; END IF;
    IF EXISTS (SELECT 1 FROM withdrawal_requests WHERE user_id = p_user_id AND status IN ('pending', 'processing')) THEN
      RAISE EXCEPTION 'pending_withdrawal_blocks_delete';
    END IF;
    PERFORM set_config('app.allow_account_status_write', 'on', true);
    PERFORM set_config('app.allow_profile_write', 'on', true);
    UPDATE users SET status = 'deleted', closed_at = NOW(), privacy_purged_at = NULL, updated_at = NOW() WHERE id = p_user_id;
    v_title := 'Account closed';
    v_body := 'Your account was closed by an administrator. Personal travel details and avatar remain recoverable for 20 days. Reason: ' || BTRIM(p_reason);
  ELSE
    IF v_user.status <> 'deleted' THEN RAISE EXCEPTION 'user_must_be_deleted'; END IF;
    v_new_tier := CASE WHEN v_user.email_verified_at IS NOT NULL THEN 'email_verified' ELSE 'email_unverified' END;
    PERFORM set_config('app.allow_account_status_write', 'on', true);
    PERFORM set_config('app.allow_verification_write', 'on', true);
    PERFORM set_config('app.allow_profile_write', 'on', true);
    UPDATE users
       SET status = 'active', closed_at = NULL, privacy_purged_at = NULL, tier = v_new_tier,
           kyc_status = 'unverified', phone_verified_at = NULL,
           profile_completed_at = NULL, bio_violation_count = 0,
           bio_cooldown_until = NULL, updated_at = NOW()
     WHERE id = p_user_id;
    v_title := 'Account restored';
    v_body := 'Your account was restored and verification progress must be completed again. Reason: ' || BTRIM(p_reason);
  END IF;

  SELECT * INTO v_user FROM users WHERE id = p_user_id;
  v_after := jsonb_build_object(
    'status', v_user.status,
    'bioViolationCount', v_user.bio_violation_count,
    'bioCooldownUntil', v_user.bio_cooldown_until,
    'tier', v_user.tier,
    'kycStatus', v_user.kyc_status
  );

  INSERT INTO public.audit_logs (actor_id, action, entity_type, entity_id, before_data, after_data, note)
  VALUES (p_actor_id, v_audit_action, 'user', p_user_id, v_before, v_after, BTRIM(p_reason));

  INSERT INTO public.notifications (user_id, type, title, body, link)
  VALUES (p_user_id, v_audit_action, v_title, v_body, '/customer/profile');

  RETURN jsonb_build_object(
    'action', p_action,
    'userId', p_user_id,
    'email', v_user.email,
    'name', COALESCE(v_user.full_name, v_user.display_name, v_user.email),
    'status', v_user.status,
    'tier', v_user.tier,
    'kycStatus', v_user.kyc_status
  );
END;
$function$;

CREATE OR REPLACE FUNCTION app_private.close_my_account()
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE v_status TEXT;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'unauthorized'; END IF;
  SELECT status INTO v_status FROM public.users WHERE id = auth.uid() FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'user_not_found'; END IF;
  IF v_status = 'suspended' THEN RAISE EXCEPTION 'account_suspended'; END IF;
  IF v_status = 'deleted' THEN RETURN; END IF;

  PERFORM set_config('app.allow_account_status_write', 'on', true);
  PERFORM set_config('app.allow_profile_write', 'on', true);
  UPDATE public.users
     SET status = 'deleted',
         closed_at = now(),
         privacy_purged_at = NULL,
         updated_at = now()
   WHERE id = auth.uid();
END;
$function$;

CREATE OR REPLACE FUNCTION app_private.restore_my_account()
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE v_status TEXT; v_email_verified BOOLEAN; v_tier TEXT;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'unauthorized'; END IF;
  SELECT status, email_verified_at IS NOT NULL INTO v_status, v_email_verified
    FROM public.users WHERE id = auth.uid() FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'user_not_found'; END IF;
  IF v_status = 'suspended' THEN RAISE EXCEPTION 'account_suspended'; END IF;
  IF v_status <> 'deleted' THEN RAISE EXCEPTION 'account_not_deleted'; END IF;

  v_tier := CASE WHEN v_email_verified THEN 'email_verified' ELSE 'email_unverified' END;
  PERFORM set_config('app.allow_account_status_write', 'on', true);
  PERFORM set_config('app.allow_verification_write', 'on', true);
  PERFORM set_config('app.allow_profile_write', 'on', true);
  UPDATE public.users
     SET status = 'active', closed_at = NULL, privacy_purged_at = NULL,
         tier = v_tier,
         kyc_status = 'unverified',
         phone_verified_at = NULL,
         profile_completed_at = NULL,
         updated_at = now()
   WHERE id = auth.uid();
  RETURN v_tier;
END;
$function$;

-- ---------------------------------------------------------------------------
-- 3. Atomic bio moderation violation & verified bio save RPCs
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.record_profile_bio_violation(
  p_user_id uuid
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_user public.users%ROWTYPE;
  v_new_count integer;
  v_cooldown_until timestamptz;
BEGIN
  IF COALESCE(auth.role(), '') <> 'service_role' THEN
    RAISE EXCEPTION 'service_role_required';
  END IF;
  IF p_user_id IS NULL THEN
    RAISE EXCEPTION 'user_id_required';
  END IF;

  SELECT * INTO v_user FROM public.users WHERE id = p_user_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'user_not_found'; END IF;

  v_new_count := COALESCE(v_user.bio_violation_count, 0) + 1;
  IF v_new_count >= 3 AND v_new_count < 5 THEN
    v_cooldown_until := now() + interval '7 days';
  ELSE
    v_cooldown_until := v_user.bio_cooldown_until;
  END IF;

  PERFORM set_config('app.allow_profile_write', 'on', true);
  UPDATE public.users
     SET bio_violation_count = v_new_count,
         bio_cooldown_until = v_cooldown_until,
         updated_at = now()
   WHERE id = p_user_id;

  RETURN jsonb_build_object(
    'violation_count', v_new_count,
    'bio_cooldown_until', v_cooldown_until,
    'permanently_flagged', v_new_count >= 5
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.record_profile_bio_violation(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.record_profile_bio_violation(uuid) TO service_role;

CREATE OR REPLACE FUNCTION public.save_moderated_profile_bio(
  p_user_id uuid,
  p_bio text
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_user public.users%ROWTYPE;
  v_trimmed text := BTRIM(COALESCE(p_bio, ''));
BEGIN
  IF COALESCE(auth.role(), '') <> 'service_role' THEN
    RAISE EXCEPTION 'service_role_required';
  END IF;
  IF p_user_id IS NULL THEN
    RAISE EXCEPTION 'user_id_required';
  END IF;
  IF char_length(v_trimmed) < 3 OR char_length(v_trimmed) > 30 THEN
    RAISE EXCEPTION 'bio_length_invalid';
  END IF;

  SELECT * INTO v_user FROM public.users WHERE id = p_user_id FOR UPDATE;
  IF NOT FOUND OR v_user.status <> 'active' THEN
    RAISE EXCEPTION 'profile_owner_unavailable';
  END IF;
  IF COALESCE(v_user.bio_violation_count, 0) >= 5 THEN
    RAISE EXCEPTION 'permanently_flagged';
  END IF;
  IF v_user.bio_cooldown_until IS NOT NULL AND v_user.bio_cooldown_until > now() THEN
    RAISE EXCEPTION 'bio_cooldown';
  END IF;

  IF v_user.bio IS NOT DISTINCT FROM v_trimmed AND v_user.bio_moderated_at IS NOT NULL THEN
    RETURN jsonb_build_object('changed', false, 'tier', v_user.tier);
  END IF;

  PERFORM set_config('app.allow_profile_write', 'on', true);
  UPDATE public.users
     SET bio = v_trimmed,
         bio_cooldown_until = NULL,
         bio_moderated_at = now(),
         updated_at = now()
   WHERE id = p_user_id;

  RETURN jsonb_build_object('changed', true, 'tier', v_user.tier);
END;
$function$;

REVOKE ALL ON FUNCTION public.save_moderated_profile_bio(uuid, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.save_moderated_profile_bio(uuid, text) TO service_role;

CREATE OR REPLACE FUNCTION public.profile_completion_eligible(p_user_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT EXISTS (
    SELECT 1 FROM public.users u
    WHERE u.id = p_user_id
      AND char_length(btrim(coalesce(u.full_name, ''))) >= 2
      AND btrim(coalesce(u.city, '')) <> ''
      AND btrim(coalesce(u.country, '')) <> ''
      AND btrim(coalesce(u.avatar_url, '')) <> ''
      AND lower(regexp_replace(split_part(btrim(coalesce(u.avatar_url, '')), '?', 1), '^.*/', '')) NOT IN
        ('default-avatar.png', 'default-avatar.jpg', 'default-avatar.jpeg', 'default-avatar.webp', 'default-avatar.svg')
      AND u.bio_moderated_at IS NOT NULL
      AND (
        char_length(btrim(coalesce(u.bio, ''))) BETWEEN 3 AND 30
        OR (u.profile_completed_at IS NOT NULL AND char_length(btrim(coalesce(u.bio, ''))) BETWEEN 31 AND 200)
      )
  );
$function$;

-- ---------------------------------------------------------------------------
-- 4. Harden submit_recommendation_with_evidence + explicit p_image_attested
-- ---------------------------------------------------------------------------

DROP FUNCTION IF EXISTS public.submit_recommendation_with_evidence(text, text, text, uuid, text, text, text, double precision, double precision, text, text, text, uuid[]);
DROP FUNCTION IF EXISTS app_private.submit_recommendation_with_evidence(text, text, text, uuid, text, text, text, double precision, double precision, text, text, text, uuid[]);

CREATE OR REPLACE FUNCTION app_private.submit_recommendation_with_evidence(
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
  p_image_attested boolean DEFAULT false
) RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_user uuid := auth.uid();
  v_rec_id uuid;
  v_count int;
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
  IF p_category_id IS NULL OR NOT EXISTS (
    SELECT 1 FROM public.categories c WHERE c.id = p_category_id AND COALESCE(c.is_active, true)
  ) THEN
    RAISE EXCEPTION 'category_invalid';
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
    recommender_id, vendor_name, vendor_name_normalized, description, category_id, vendor_address,
    why_recommend, google_place_id, location_name, formatted_address, latitude, longitude,
    contact_phone, contact_email, contact_website, image_attested_at, status
  ) VALUES (
    v_user, v_vendor_name, lower(v_vendor_name), v_description, p_category_id, v_formatted_address,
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

REVOKE ALL ON FUNCTION app_private.submit_recommendation_with_evidence(text, text, text, uuid, text, text, text, double precision, double precision, text, text, text, uuid[], boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app_private.submit_recommendation_with_evidence(text, text, text, uuid, text, text, text, double precision, double precision, text, text, text, uuid[], boolean) TO authenticated, service_role;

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
  p_image_attested boolean DEFAULT false
) RETURNS uuid
LANGUAGE sql
VOLATILE
SECURITY INVOKER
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
    p_image_attested
  );
$function$;

REVOKE ALL ON FUNCTION public.submit_recommendation_with_evidence(text, text, text, uuid, text, text, text, double precision, double precision, text, text, text, uuid[], boolean) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.submit_recommendation_with_evidence(text, text, text, uuid, text, text, text, double precision, double precision, text, text, text, uuid[], boolean) TO authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 5. Purge personal travel details, saved travellers & avatars after 20 days closed
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.purge_expired_closed_accounts(
  p_limit integer DEFAULT 25
) RETURNS TABLE(user_id uuid)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_user_ids uuid[];
BEGIN
  IF COALESCE(auth.role(), '') <> 'service_role' THEN
    RAISE EXCEPTION 'service_role_required';
  END IF;
  IF p_limit IS NULL OR p_limit < 1 OR p_limit > 100 THEN
    RAISE EXCEPTION 'invalid_batch_size';
  END IF;

  SELECT COALESCE(array_agg(candidates.id), ARRAY[]::uuid[])
    INTO v_user_ids
    FROM (
      SELECT u.id
        FROM public.users u
       WHERE u.status = 'deleted'
         AND u.privacy_purged_at IS NULL
         AND u.closed_at IS NOT NULL
         AND u.closed_at <= now() - interval '20 days'
       ORDER BY u.closed_at ASC, u.id ASC
       LIMIT p_limit
       FOR UPDATE SKIP LOCKED
    ) AS candidates;

  IF cardinality(v_user_ids) = 0 THEN
    RETURN;
  END IF;

  DELETE FROM public.profile_personal_details
   WHERE public.profile_personal_details.user_id = ANY(v_user_ids);

  DELETE FROM public.saved_travellers
   WHERE public.saved_travellers.user_id = ANY(v_user_ids);

  PERFORM set_config('app.allow_profile_write', 'on', true);
  UPDATE public.users
     SET avatar_url = NULL,
         privacy_purged_at = now(),
         updated_at = now()
   WHERE id = ANY(v_user_ids);

  -- Mark any active avatar assets older or newer for those purged accounts as immediately reclaimable.
  UPDATE app_private.profile_avatar_assets a
     SET state = 'deleting',
         cleanup_claimed_at = clock_timestamp() - interval '20 minutes',
         cleanup_claim_token = NULL
   WHERE a.owner_user_id = ANY(v_user_ids)
     AND a.state = 'active';

  RETURN QUERY SELECT unnest(v_user_ids) AS user_id;
END;
$function$;

REVOKE ALL ON FUNCTION public.purge_expired_closed_accounts(integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.purge_expired_closed_accounts(integer) TO service_role;

NOTIFY pgrst, 'reload schema';
