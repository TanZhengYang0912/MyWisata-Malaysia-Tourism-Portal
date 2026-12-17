SET lock_timeout = '5s';

-- ============================================================================
-- 1. Atomic business mutation + audit RPCs (no detached/swallowed audit writes)
-- ============================================================================
CREATE OR REPLACE FUNCTION public.event_staff_set_member_status(
  p_vendor_id uuid,
  p_location_id uuid,
  p_member_id uuid,
  p_actor_id uuid,
  p_action text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = 'public', 'pg_temp'
AS $function$
DECLARE
  v_now timestamptz := clock_timestamp();
  v_updated_id uuid;
  v_existing public.event_staff_members%ROWTYPE;
BEGIN
  IF auth.role() <> 'service_role' THEN
    RAISE EXCEPTION 'service_role_required' USING ERRCODE = '42501';
  END IF;
  IF p_action NOT IN ('approve', 'restore') THEN
    RAISE EXCEPTION 'invalid_action' USING ERRCODE = '22023';
  END IF;

  IF p_action = 'approve' THEN
    UPDATE public.event_staff_members
       SET approved_at = v_now,
           approved_by = p_actor_id
     WHERE id = p_member_id
       AND vendor_id = p_vendor_id
       AND event_location_id = p_location_id
       AND approved_at IS NULL
       AND removed_at IS NULL
    RETURNING id INTO v_updated_id;
  ELSE
    UPDATE public.event_staff_members
       SET removed_at = NULL,
           removed_by = NULL,
           approved_at = v_now,
           approved_by = p_actor_id
     WHERE id = p_member_id
       AND vendor_id = p_vendor_id
       AND event_location_id = p_location_id
       AND removed_at IS NOT NULL
    RETURNING id INTO v_updated_id;
  END IF;

  IF v_updated_id IS NULL THEN
    SELECT *
      INTO v_existing
      FROM public.event_staff_members
     WHERE id = p_member_id
       AND vendor_id = p_vendor_id
       AND event_location_id = p_location_id;
    IF NOT FOUND THEN
      RETURN jsonb_build_object('outcome', 'not_found');
    END IF;
    IF v_existing.approved_at IS NOT NULL AND v_existing.removed_at IS NULL THEN
      RETURN jsonb_build_object('outcome', 'already_active');
    END IF;
    RETURN jsonb_build_object('outcome', 'invalid_state');
  END IF;

  INSERT INTO public.audit_logs(actor_id, action, entity_type, entity_id, after_data)
  VALUES (
    p_actor_id,
    CASE WHEN p_action = 'approve' THEN 'event_staff.approved' ELSE 'event_staff.restored' END,
    'event_staff_member',
    p_member_id,
    jsonb_build_object('vendor_id', p_vendor_id, 'event_location_id', p_location_id)
  );

  RETURN jsonb_build_object('outcome', 'updated');
END;
$function$;

REVOKE ALL ON FUNCTION public.event_staff_set_member_status(uuid, uuid, uuid, uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.event_staff_set_member_status(uuid, uuid, uuid, uuid, text) TO service_role;

CREATE OR REPLACE FUNCTION public.event_staff_remove_member(
  p_vendor_id uuid,
  p_location_id uuid,
  p_member_id uuid,
  p_actor_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = 'public', 'pg_temp'
AS $function$
DECLARE
  v_updated_id uuid;
BEGIN
  IF auth.role() <> 'service_role' THEN
    RAISE EXCEPTION 'service_role_required' USING ERRCODE = '42501';
  END IF;

  UPDATE public.event_staff_members
     SET removed_at = clock_timestamp(),
         removed_by = p_actor_id
   WHERE id = p_member_id
     AND vendor_id = p_vendor_id
     AND event_location_id = p_location_id
     AND removed_at IS NULL
  RETURNING id INTO v_updated_id;

  IF v_updated_id IS NULL THEN
    IF NOT EXISTS (
      SELECT 1 FROM public.event_staff_members
       WHERE id = p_member_id
         AND vendor_id = p_vendor_id
         AND event_location_id = p_location_id
    ) THEN
      RETURN jsonb_build_object('outcome', 'not_found');
    END IF;
    RETURN jsonb_build_object('outcome', 'already_removed');
  END IF;

  INSERT INTO public.audit_logs(actor_id, action, entity_type, entity_id, after_data)
  VALUES (
    p_actor_id,
    'event_staff.removed',
    'event_staff_member',
    p_member_id,
    jsonb_build_object('vendor_id', p_vendor_id, 'event_location_id', p_location_id)
  );

  RETURN jsonb_build_object('outcome', 'removed');
END;
$function$;

REVOKE ALL ON FUNCTION public.event_staff_remove_member(uuid, uuid, uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.event_staff_remove_member(uuid, uuid, uuid, uuid) TO service_role;

CREATE OR REPLACE FUNCTION public.event_staff_join_member(
  p_vendor_id uuid,
  p_campaign_id uuid,
  p_location_id uuid,
  p_user_id uuid,
  p_display_name text,
  p_link_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = 'public', 'pg_temp'
AS $function$
DECLARE
  v_member public.event_staff_members%ROWTYPE;
  v_inserted_id uuid;
BEGIN
  IF auth.role() <> 'service_role' THEN
    RAISE EXCEPTION 'service_role_required' USING ERRCODE = '42501';
  END IF;

  SELECT *
    INTO v_member
    FROM public.event_staff_members
   WHERE vendor_id = p_vendor_id
     AND event_location_id = p_location_id
     AND user_id = p_user_id;

  IF FOUND THEN
    IF v_member.removed_at IS NOT NULL THEN
      RETURN jsonb_build_object('outcome', 'removed');
    END IF;
    RETURN jsonb_build_object('outcome', CASE WHEN v_member.approved_at IS NOT NULL THEN 'active' ELSE 'pending' END);
  END IF;

  INSERT INTO public.event_staff_members(
    vendor_id, campaign_id, event_location_id, user_id, display_name, joined_via
  ) VALUES (
    p_vendor_id, p_campaign_id, p_location_id, p_user_id, p_display_name, p_link_id
  )
  ON CONFLICT (vendor_id, event_location_id, user_id) DO NOTHING
  RETURNING id INTO v_inserted_id;

  IF v_inserted_id IS NULL THEN
    SELECT *
      INTO v_member
      FROM public.event_staff_members
     WHERE vendor_id = p_vendor_id
       AND event_location_id = p_location_id
       AND user_id = p_user_id;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'event_staff_join_failed';
    END IF;
    IF v_member.removed_at IS NOT NULL THEN
      RETURN jsonb_build_object('outcome', 'removed');
    END IF;
    RETURN jsonb_build_object('outcome', CASE WHEN v_member.approved_at IS NOT NULL THEN 'active' ELSE 'pending' END);
  END IF;

  INSERT INTO public.audit_logs(actor_id, action, entity_type, entity_id, after_data)
  VALUES (
    p_user_id,
    'event_staff.joined',
    'event_staff_member',
    v_inserted_id,
    jsonb_build_object(
      'vendor_id', p_vendor_id,
      'campaign_id', p_campaign_id,
      'event_location_id', p_location_id,
      'link_id', p_link_id
    )
  );

  RETURN jsonb_build_object('outcome', 'pending', 'memberId', v_inserted_id);
END;
$function$;

REVOKE ALL ON FUNCTION public.event_staff_join_member(uuid, uuid, uuid, uuid, text, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.event_staff_join_member(uuid, uuid, uuid, uuid, text, uuid) TO service_role;

CREATE OR REPLACE FUNCTION public.event_staff_upsert_link(
  p_vendor_id uuid,
  p_campaign_id uuid,
  p_location_id uuid,
  p_user_id uuid,
  p_rotate boolean
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = 'public', 'pg_temp'
AS $function$
DECLARE
  v_current_id uuid;
  v_new_id uuid;
BEGIN
  IF auth.role() <> 'service_role' THEN
    RAISE EXCEPTION 'service_role_required' USING ERRCODE = '42501';
  END IF;

  SELECT id
    INTO v_current_id
    FROM public.event_staff_links
   WHERE vendor_id = p_vendor_id
     AND event_location_id = p_location_id
     AND revoked_at IS NULL
   ORDER BY created_at DESC
   LIMIT 1
   FOR UPDATE;

  IF v_current_id IS NOT NULL AND NOT coalesce(p_rotate, false) THEN
    RETURN jsonb_build_object('linkId', v_current_id, 'created', false);
  END IF;

  IF v_current_id IS NOT NULL THEN
    UPDATE public.event_staff_links
       SET revoked_at = clock_timestamp()
     WHERE id = v_current_id
       AND revoked_at IS NULL;
  END IF;

  INSERT INTO public.event_staff_links(vendor_id, campaign_id, event_location_id, created_by)
  VALUES (p_vendor_id, p_campaign_id, p_location_id, p_user_id)
  RETURNING id INTO v_new_id;

  INSERT INTO public.audit_logs(actor_id, action, entity_type, entity_id, after_data)
  VALUES (
    p_user_id,
    CASE WHEN v_current_id IS NOT NULL THEN 'event_staff.link_rotated' ELSE 'event_staff.link_created' END,
    'event_staff_link',
    v_new_id,
    jsonb_build_object(
      'vendor_id', p_vendor_id,
      'campaign_id', p_campaign_id,
      'event_location_id', p_location_id
    ) || CASE WHEN v_current_id IS NOT NULL THEN jsonb_build_object('revoked_link_id', v_current_id) ELSE '{}'::jsonb END
  );

  RETURN jsonb_build_object('linkId', v_new_id, 'created', true);
EXCEPTION WHEN unique_violation THEN
  SELECT id
    INTO v_new_id
    FROM public.event_staff_links
   WHERE vendor_id = p_vendor_id
     AND event_location_id = p_location_id
     AND revoked_at IS NULL
   ORDER BY created_at DESC
   LIMIT 1;
  IF v_new_id IS NULL THEN RAISE; END IF;
  RETURN jsonb_build_object('linkId', v_new_id, 'created', false);
END;
$function$;

REVOKE ALL ON FUNCTION public.event_staff_upsert_link(uuid, uuid, uuid, uuid, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.event_staff_upsert_link(uuid, uuid, uuid, uuid, boolean) TO service_role;

CREATE OR REPLACE FUNCTION public.save_vendor_platform_fee_settings(
  p_actor_id uuid,
  p_tiers jsonb,
  p_event_default_sen integer,
  p_campaign_fees jsonb,
  p_reason text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = 'public', 'pg_temp'
AS $function$
DECLARE
  v_before jsonb;
  v_tier record;
  v_now timestamptz := clock_timestamp();
BEGIN
  IF auth.role() <> 'service_role' THEN
    RAISE EXCEPTION 'service_role_required' USING ERRCODE = '42501';
  END IF;
  IF p_actor_id IS NULL OR p_tiers IS NULL OR jsonb_typeof(p_tiers) <> 'array' THEN
    RAISE EXCEPTION 'fee_settings_invalid' USING ERRCODE = '22023';
  END IF;

  SELECT coalesce(jsonb_agg(jsonb_build_object(
    'rank', rank,
    'name', name,
    'feeType', fee_type,
    'percentRate', percent_rate,
    'fixedPerItemSen', fixed_per_item_sen,
    'minSalesSen', min_sales_sen
  ) ORDER BY rank), '[]'::jsonb)
    INTO v_before
    FROM public.vendor_fee_tiers;

  FOR v_tier IN
    SELECT *
      FROM jsonb_to_recordset(p_tiers) AS x(
        rank smallint,
        name text,
        "feeType" text,
        "percentRate" numeric,
        "fixedPerItemSen" bigint,
        "minSalesSen" bigint
      )
  LOOP
    INSERT INTO public.vendor_fee_tiers(
      rank, name, fee_type, percent_rate, fixed_per_item_sen, min_sales_sen, updated_at, updated_by
    ) VALUES (
      v_tier.rank,
      v_tier.name,
      v_tier."feeType",
      CASE WHEN v_tier."feeType" = 'percent' THEN v_tier."percentRate" ELSE NULL END,
      CASE WHEN v_tier."feeType" = 'fixed' THEN v_tier."fixedPerItemSen" ELSE NULL END,
      v_tier."minSalesSen",
      v_now,
      p_actor_id
    )
    ON CONFLICT (rank) DO UPDATE SET
      name = EXCLUDED.name,
      fee_type = EXCLUDED.fee_type,
      percent_rate = EXCLUDED.percent_rate,
      fixed_per_item_sen = EXCLUDED.fixed_per_item_sen,
      min_sales_sen = EXCLUDED.min_sales_sen,
      updated_at = EXCLUDED.updated_at,
      updated_by = EXCLUDED.updated_by;
  END LOOP;

  IF p_event_default_sen IS NULL THEN
    DELETE FROM public.platform_settings WHERE key = 'platform_fee.event_per_item_sen';
  ELSE
    INSERT INTO public.platform_settings(key, value, updated_by)
    VALUES ('platform_fee.event_per_item_sen', p_event_default_sen::text, p_actor_id)
    ON CONFLICT (key) DO UPDATE SET
      value = EXCLUDED.value,
      updated_by = EXCLUDED.updated_by;
  END IF;

  IF p_campaign_fees IS NOT NULL AND jsonb_array_length(p_campaign_fees) > 0 THEN
    PERFORM public.set_campaign_platform_fees(p_campaign_fees);
  END IF;

  INSERT INTO public.audit_logs(actor_id, action, entity_type, entity_id, before_data, after_data, note)
  VALUES (
    p_actor_id,
    'vendor.platform_fees_updated',
    'vendor_fee_tiers',
    p_actor_id,
    jsonb_build_object('tiers', v_before),
    jsonb_build_object('tiers', p_tiers, 'eventDefaultPerItemSen', p_event_default_sen, 'campaignFees', coalesce(p_campaign_fees, '[]'::jsonb)),
    p_reason
  );

  RETURN jsonb_build_object('saved', true);
END;
$function$;

REVOKE ALL ON FUNCTION public.save_vendor_platform_fee_settings(uuid, jsonb, integer, jsonb, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.save_vendor_platform_fee_settings(uuid, jsonb, integer, jsonb, text) TO service_role;

CREATE OR REPLACE FUNCTION public.set_affiliate_link_active_state(
  p_link_id uuid,
  p_active boolean,
  p_actor_id uuid,
  p_note text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = 'public', 'pg_temp'
AS $function$
DECLARE
  v_link public.affiliate_links%ROWTYPE;
BEGIN
  IF auth.role() <> 'service_role' THEN
    RAISE EXCEPTION 'service_role_required' USING ERRCODE = '42501';
  END IF;

  SELECT *
    INTO v_link
    FROM public.affiliate_links
   WHERE id = p_link_id
   FOR UPDATE;

  IF NOT FOUND OR v_link.is_active = p_active THEN
    RETURN jsonb_build_object('changed', false);
  END IF;

  UPDATE public.affiliate_links
     SET is_active = p_active
   WHERE id = p_link_id;

  INSERT INTO public.audit_logs(actor_id, action, entity_type, entity_id, before_data, after_data, note)
  VALUES (
    p_actor_id,
    CASE WHEN p_active THEN 'affiliate.link.reenabled' ELSE 'affiliate.link.disabled' END,
    'affiliate_links',
    p_link_id,
    jsonb_build_object('is_active', v_link.is_active),
    jsonb_build_object('is_active', p_active),
    p_note
  );

  RETURN jsonb_build_object('changed', true);
END;
$function$;

REVOKE ALL ON FUNCTION public.set_affiliate_link_active_state(uuid, boolean, uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.set_affiliate_link_active_state(uuid, boolean, uuid, text) TO service_role;

-- Atomic recommendation conversion + audit + notification inside existing RPCs
CREATE OR REPLACE FUNCTION app_private.admin_link_vendor_recommendation(p_vendor_id uuid, p_rec_id uuid)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = 'public', 'pg_temp'
AS $function$
DECLARE
  v_window_days INT := 90;
  v_conversion_id UUID;
  v_rec public.vendor_recommendations%ROWTYPE;
BEGIN
  IF NOT public.has_staff_permission(auth.uid(), 'admin.vendor.manage') THEN
    RAISE EXCEPTION 'admin_required';
  END IF;

  SELECT *
    INTO v_rec
    FROM public.vendor_recommendations
   WHERE id = p_rec_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'recommendation_not_approved_or_not_found: %', p_rec_id;
  END IF;
  IF auth.uid() = v_rec.recommender_id THEN RAISE EXCEPTION 'self_dealing'; END IF;

  PERFORM pg_advisory_xact_lock(hashtext('vendor_link:' || p_vendor_id::TEXT));
  IF EXISTS (
    SELECT 1
      FROM public.recommendation_conversions
     WHERE converted_vendor_id = p_vendor_id
       AND attribution_ends_at > now()
  ) THEN
    RAISE EXCEPTION 'vendor_already_linked';
  END IF;

  SELECT COALESCE(value::INT, 90)
    INTO v_window_days
    FROM public.platform_settings
   WHERE key = 'recommendation.attribution_window_days';

  UPDATE public.vendor_recommendations
     SET status = 'converted',
         converted_vendor_id = p_vendor_id,
         reviewed_at = now(),
         reviewer_id = auth.uid()
   WHERE id = p_rec_id
     AND status = 'approved';
  IF NOT FOUND THEN
    RAISE EXCEPTION 'recommendation_not_approved_or_not_found: %', p_rec_id;
  END IF;

  INSERT INTO public.recommendation_conversions (
    recommendation_id,
    converted_vendor_id,
    attribution_ends_at
  ) VALUES (
    p_rec_id,
    p_vendor_id,
    now() + (v_window_days || ' days')::INTERVAL
  )
  RETURNING id INTO v_conversion_id;

  INSERT INTO public.audit_logs (
    actor_id, action, entity_type, entity_id, after_data
  ) VALUES (
    auth.uid(),
    'recommendation.converted',
    'vendor_recommendation',
    p_rec_id,
    jsonb_build_object('convertedVendorId', p_vendor_id, 'conversionId', v_conversion_id)
  );

  INSERT INTO public.notifications (
    user_id, type, title, body, link
  ) VALUES (
    v_rec.recommender_id,
    'recommendation_converted',
    format('"%s" has joined MYLawatan!', v_rec.vendor_name),
    'Your recommendation led to a new vendor. You will earn commission from their sales for 90 days.',
    '/customer/recommendations'
  );

  RETURN v_conversion_id;
END;
$function$;

CREATE OR REPLACE FUNCTION app_private.convert_claimed_vendor_recommendation(p_vendor_id uuid, p_recommendation_id uuid)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = 'public', 'pg_temp'
AS $function$
DECLARE
  v_vendor public.vendors%ROWTYPE;
  v_rec public.vendor_recommendations%ROWTYPE;
  v_conversion_id UUID;
BEGIN
  IF auth.uid() IS NULL OR NOT public.has_staff_permission(auth.uid(), 'admin.vendor.manage') THEN
    RAISE EXCEPTION 'vendor_permission_required';
  END IF;

  SELECT * INTO v_vendor FROM public.vendors WHERE id = p_vendor_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'vendor_not_found'; END IF;
  IF v_vendor.status <> 'approved' THEN RAISE EXCEPTION 'vendor_not_approved'; END IF;

  SELECT * INTO v_rec
    FROM public.vendor_recommendations
   WHERE id = p_recommendation_id
   FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'recommendation_not_found'; END IF;
  IF v_rec.recommender_id = auth.uid() THEN RAISE EXCEPTION 'self_dealing'; END IF;

  IF NOT EXISTS (
    SELECT 1
      FROM public.vendor_recommendation_claims
     WHERE recommendation_id = p_recommendation_id
       AND vendor_id = p_vendor_id
  ) THEN
    RAISE EXCEPTION 'claim_link_not_found';
  END IF;

  SELECT id
    INTO v_conversion_id
    FROM public.recommendation_conversions
   WHERE recommendation_id = p_recommendation_id
   ORDER BY converted_at DESC
   LIMIT 1;
  IF v_conversion_id IS NOT NULL THEN RETURN v_conversion_id; END IF;

  IF v_rec.status NOT IN ('claimed', 'onboarding', 'vendor_pending_review') THEN
    RAISE EXCEPTION 'recommendation_not_ready_for_conversion';
  END IF;

  INSERT INTO public.recommendation_conversions (
    recommendation_id,
    converted_vendor_id,
    attribution_ends_at
  ) VALUES (
    p_recommendation_id,
    p_vendor_id,
    NOW() + COALESCE((
      SELECT NULLIF(value, '')::INT
        FROM public.platform_settings
       WHERE key = 'recommendation.attribution_window_days'
    ), 90) * INTERVAL '1 day'
  )
  RETURNING id INTO v_conversion_id;

  UPDATE public.vendor_recommendations
     SET status = 'converted',
         converted_vendor_id = p_vendor_id,
         reviewed_at = NOW(),
         reviewer_id = auth.uid()
   WHERE id = p_recommendation_id;

  PERFORM public.credit_pending_recommendation(
    v_rec.recommender_id,
    5000,
    'bonus',
    v_conversion_id,
    NULL,
    NULL,
    'Recommendation vendor conversion reward'
  );

  INSERT INTO public.audit_logs (
    actor_id, action, entity_type, entity_id, after_data
  ) VALUES (
    auth.uid(),
    'recommendation.converted',
    'vendor_recommendation',
    p_recommendation_id,
    jsonb_build_object('convertedVendorId', p_vendor_id, 'conversionId', v_conversion_id)
  );

  INSERT INTO public.notifications (
    user_id, type, title, body, link
  ) VALUES (
    v_rec.recommender_id,
    'recommendation_converted',
    format('"%s" has joined MYLawatan!', v_rec.vendor_name),
    'Your recommendation led to a new vendor. You will earn commission from their sales for 90 days.',
    '/customer/recommendations'
  );

  RETURN v_conversion_id;
END;
$function$;

-- ============================================================================
-- 2. Server-verified 15-minute staff idle timeout + guest order ticket guard
-- ============================================================================
CREATE TABLE IF NOT EXISTS app_private.staff_session_activity (
  session_id uuid PRIMARY KEY,
  user_id uuid NOT NULL,
  last_active_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

REVOKE ALL ON TABLE app_private.staff_session_activity FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE app_private.staff_session_activity TO service_role;

-- Seed recently verified active sessions (<15 min) so currently live admins
-- are not disrupted during deployment.
INSERT INTO app_private.staff_session_activity (session_id, user_id, last_active_at)
SELECT DISTINCT s.id, s.user_id, GREATEST(pw.updated_at, code.updated_at)
  FROM auth.sessions s
  JOIN auth.mfa_amr_claims pw ON pw.session_id = s.id AND pw.authentication_method = 'password'
  JOIN auth.mfa_amr_claims code ON code.session_id = s.id AND code.authentication_method = 'totp'
 WHERE (s.not_after IS NULL OR s.not_after > now())
   AND GREATEST(pw.updated_at, code.updated_at) > now() - INTERVAL '15 minutes'
ON CONFLICT (session_id) DO UPDATE SET
  last_active_at = GREATEST(app_private.staff_session_activity.last_active_at, EXCLUDED.last_active_at);

CREATE OR REPLACE FUNCTION public.touch_staff_session_activity(p_user_id uuid, p_session_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = 'public', 'app_private', 'pg_temp'
AS $function$
BEGIN
  IF auth.role() <> 'service_role' THEN
    RAISE EXCEPTION 'service_role_required' USING ERRCODE = '42501';
  END IF;
  IF p_user_id IS NULL OR p_session_id IS NULL THEN
    RETURN;
  END IF;

  INSERT INTO app_private.staff_session_activity(session_id, user_id, last_active_at)
  VALUES (p_session_id, p_user_id, clock_timestamp())
  ON CONFLICT (session_id) DO UPDATE SET
    user_id = EXCLUDED.user_id,
    last_active_at = clock_timestamp();
END;
$function$;

REVOKE ALL ON FUNCTION public.touch_staff_session_activity(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.touch_staff_session_activity(uuid, uuid) TO service_role;

CREATE OR REPLACE FUNCTION app_private.staff_session_verified(p_user_id uuid, p_session_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $function$
  SELECT app_private.staff_password_session(p_user_id, p_session_id)
    AND EXISTS (
      SELECT 1
      FROM auth.mfa_amr_claims pw
      JOIN auth.mfa_amr_claims code
        ON code.session_id = pw.session_id
       AND code.authentication_method = 'totp'
      WHERE pw.session_id = p_session_id
        AND pw.authentication_method = 'password'
        AND code.updated_at >= pw.updated_at
        AND pw.updated_at > now() - INTERVAL '12 hours'
    )
    AND EXISTS (
      SELECT 1
      FROM app_private.staff_session_activity activity_row
      WHERE activity_row.session_id = p_session_id
        AND activity_row.user_id = p_user_id
        AND activity_row.last_active_at > statement_timestamp() - INTERVAL '15 minutes'
    );
$function$;

CREATE OR REPLACE FUNCTION public.correct_guest_order_contact(
  p_order_id uuid,
  p_request_id uuid,
  p_expected_contact_email text,
  p_new_email text,
  p_support_ticket_id uuid,
  p_evidence_kind text,
  p_payment_id uuid DEFAULT NULL::uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = 'public', 'app_private', 'extensions', 'pg_temp'
AS $function$
DECLARE
  v_actor uuid;
  v_order public.orders%ROWTYPE;
  v_existing app_private.guest_contact_corrections%ROWTYPE;
  v_mail record;
  v_mail_ids uuid[] := ARRAY[]::uuid[];
  v_mail_count integer := 0;
  v_input_fingerprint text;
  v_event_key text;
  v_blocker text;
  v_token_hash text;
  v_mail_order_id uuid;
  v_mail_count_after integer;
  v_token_count integer;
BEGIN
  v_actor := app_private.assert_guest_contact_correction_authority();

  IF p_order_id IS NULL OR p_request_id IS NULL OR p_support_ticket_id IS NULL
    OR p_evidence_kind IS NULL OR p_evidence_kind NOT IN ('existing_order_access','provider_confirmed_payer')
    OR p_new_email IS NULL OR length(btrim(p_new_email)) > 254
    OR btrim(p_new_email) !~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$'
    OR p_expected_contact_email IS NULL
    OR (p_evidence_kind = 'provider_confirmed_payer' AND p_payment_id IS NULL)
    OR (p_evidence_kind = 'existing_order_access' AND p_payment_id IS NOT NULL) THEN
    RAISE EXCEPTION 'guest_contact_input_invalid' USING ERRCODE = '22023';
  END IF;

  PERFORM set_config('lock_timeout', '3s', true);
  PERFORM set_config('statement_timeout', '5s', true);

  v_input_fingerprint := encode(extensions.digest(convert_to(concat_ws('|',
    p_order_id::text,
    p_expected_contact_email,
    lower(btrim(p_new_email)),
    p_support_ticket_id::text,
    p_evidence_kind,
    coalesce(p_payment_id::text, '')
  ), 'UTF8'), 'sha256'), 'hex');
  v_event_key := 'guest-contact-correction:' || p_order_id::text || ':' || p_request_id::text;

  SELECT * INTO v_order
  FROM public.orders AS orders
  WHERE orders.id = p_order_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'guest_order_unavailable' USING ERRCODE = 'P0002';
  END IF;

  SELECT * INTO v_existing
  FROM app_private.guest_contact_corrections AS correction
  WHERE correction.request_id = p_request_id;

  IF FOUND THEN
    IF v_existing.actor_id = v_actor
      AND v_existing.order_id = p_order_id
      AND v_existing.input_fingerprint = v_input_fingerprint THEN
      RETURN jsonb_build_object('orderId', p_order_id, 'orderReference', v_order.display_id, 'delivery', 'queued', 'replayed', true);
    END IF;
    RAISE EXCEPTION 'guest_contact_request_conflict' USING ERRCODE = '23505';
  END IF;

  IF v_order.user_id IS NOT NULL OR v_order.guest_subject_id IS NULL
    OR v_order.status NOT IN ('paid','completed')
    OR v_order.contact_email IS DISTINCT FROM p_expected_contact_email
    OR lower(v_order.contact_email) = lower(btrim(p_new_email)) THEN
    RAISE EXCEPTION 'guest_order_contact_changed' USING ERRCODE = '40001';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.support_tickets AS ticket
    WHERE ticket.id = p_support_ticket_id
      AND ticket.status <> 'closed'
      AND (
        (
          nullif(btrim(v_order.display_id), '') IS NOT NULL
          AND (
            position(lower(btrim(v_order.display_id)) IN lower(coalesce(ticket.subject, '') || ' ' || coalesce(ticket.body, ''))) > 0
            OR EXISTS (
              SELECT 1 FROM public.support_ticket_replies AS reply
              WHERE reply.ticket_id = ticket.id
                AND position(lower(btrim(v_order.display_id)) IN lower(coalesce(reply.body, ''))) > 0
            )
          )
        )
        OR position(lower(p_order_id::text) IN lower(coalesce(ticket.subject, '') || ' ' || coalesce(ticket.body, ''))) > 0
        OR EXISTS (
          SELECT 1 FROM public.support_ticket_replies AS reply
          WHERE reply.ticket_id = ticket.id
            AND position(lower(p_order_id::text) IN lower(coalesce(reply.body, ''))) > 0
        )
      )
  ) THEN
    RAISE EXCEPTION 'support_case_unavailable' USING ERRCODE = 'P0002';
  END IF;

  IF p_evidence_kind = 'provider_confirmed_payer' AND NOT EXISTS (
    SELECT 1 FROM public.payments AS payment
    WHERE payment.id = p_payment_id
      AND payment.order_id = p_order_id
      AND payment.status = 'succeeded'
      AND payment.amount > 0
      AND payment.amount <= v_order.total_amount
  ) THEN
    RAISE EXCEPTION 'payment_evidence_unavailable' USING ERRCODE = '22023';
  END IF;

  v_blocker := app_private.guest_contact_correction_blocker(p_order_id);
  IF v_blocker IS NOT NULL THEN
    RAISE EXCEPTION 'FULFILMENT_CREDENTIAL_REISSUE_REQUIRED' USING ERRCODE = '55000';
  END IF;

  IF EXISTS (SELECT 1 FROM public.email_outbox AS mail WHERE mail.event_key = v_event_key) THEN
    RAISE EXCEPTION 'guest_contact_request_conflict' USING ERRCODE = '23505';
  END IF;

  FOR v_mail IN
    SELECT mail.id, mail.status, mail.delivery_state, mail.delivery_started_at, mail.attempts
    FROM public.email_outbox AS mail
    WHERE mail.user_id IS NULL
      AND mail.payload ? 'guestAccessToken'
      AND coalesce(mail.payload->>'receiptOrderId', mail.payload->>'reference') = p_order_id::text
      AND lower(mail.to_email) = lower(v_order.contact_email)
      AND mail.status IN ('pending','failed','sending')
    ORDER BY mail.id
    LIMIT 101
    FOR UPDATE
  LOOP
    v_mail_count := v_mail_count + 1;
    IF v_mail_count > 100 THEN
      RAISE EXCEPTION 'guest_mail_manual_review_required' USING ERRCODE = '54000';
    END IF;
    IF v_mail.delivery_state = 'unknown' OR (v_mail.status = 'failed' AND v_mail.attempts >= 5) THEN
      RAISE EXCEPTION 'EMAIL_DELIVERY_REVIEW_REQUIRED' USING ERRCODE = '55000';
    END IF;
    IF v_mail.delivery_state = 'in_flight'
      OR v_mail.delivery_state <> 'ready'
      OR v_mail.delivery_started_at IS NOT NULL
      OR (v_mail.status = 'sending' AND v_mail.delivery_started_at IS NOT NULL) THEN
      RAISE EXCEPTION 'EMAIL_DELIVERY_BUSY' USING ERRCODE = '55000';
    END IF;
    v_mail_ids := array_append(v_mail_ids, v_mail.id);
  END LOOP;

  IF EXISTS (SELECT 1 FROM public.email_outbox AS mail WHERE mail.event_key = v_event_key) THEN
    RAISE EXCEPTION 'guest_contact_request_conflict' USING ERRCODE = '23505';
  END IF;

  UPDATE public.email_outbox AS mail
  SET status = 'cancelled',
      lease_token = gen_random_uuid(),
      lease_expires_at = NULL,
      delivery_started_at = NULL,
      payload = mail.payload - 'guestAccessToken',
      last_error = 'superseded_guest_contact_correction',
      updated_at = now()
  WHERE mail.id = ANY(v_mail_ids);

  UPDATE public.orders AS orders
  SET contact_email = lower(btrim(p_new_email)),
      guest_session_revoked_at = coalesce(orders.guest_session_revoked_at, now()),
      updated_at = now()
  WHERE orders.id = p_order_id;

  UPDATE public.guest_order_access_tokens AS token
  SET revoked_at = clock_timestamp()
  WHERE token.order_id = p_order_id AND token.revoked_at IS NULL;

  UPDATE public.guest_order_access_sessions AS session
  SET revoked_at = clock_timestamp()
  WHERE session.order_id = p_order_id AND session.revoked_at IS NULL;

  PERFORM public.queue_guest_order_access(p_order_id, v_event_key, 'Your order contact email was updated. Use this secure link to reopen your order.');

  SELECT mail.to_email AS mail_to_email,
    mail.status AS mail_status,
    coalesce(mail.payload->>'receiptOrderId', mail.payload->>'reference')::uuid AS mail_order_id,
    encode(extensions.digest(mail.payload->>'guestAccessToken', 'sha256'), 'hex') AS mail_token_hash,
    length(mail.payload->>'guestAccessToken') AS guest_token_length
  INTO v_mail
  FROM public.email_outbox AS mail
  WHERE mail.event_key = v_event_key;

  IF NOT FOUND OR v_mail.mail_to_email IS DISTINCT FROM lower(btrim(p_new_email)) OR v_mail.mail_status <> 'pending'
    OR v_mail.guest_token_length <> 43 THEN
    RAISE EXCEPTION 'guest_contact_mail_enqueue_failed' USING ERRCODE = '55000';
  END IF;

  v_mail_order_id := v_mail.mail_order_id;
  v_token_hash := v_mail.mail_token_hash;
  IF v_mail_order_id IS DISTINCT FROM p_order_id OR v_token_hash IS NULL THEN
    RAISE EXCEPTION 'guest_contact_mail_enqueue_failed' USING ERRCODE = '55000';
  END IF;

  SELECT count(*) INTO v_token_count
  FROM public.guest_order_access_tokens AS token
  WHERE token.order_id = p_order_id
    AND token.token_hash = v_token_hash
    AND token.consumed_at IS NULL
    AND token.revoked_at IS NULL
    AND token.expires_at > clock_timestamp();

  SELECT count(*) INTO v_mail_count_after
  FROM public.email_outbox AS mail
  WHERE mail.event_key = v_event_key
    AND mail.to_email = lower(btrim(p_new_email))
    AND mail.status = 'pending';

  IF v_token_count <> 1 OR v_mail_count_after <> 1 THEN
    RAISE EXCEPTION 'guest_contact_mail_enqueue_failed' USING ERRCODE = '55000';
  END IF;

  INSERT INTO app_private.guest_contact_corrections(
    request_id, order_id, actor_id, support_ticket_id, evidence_kind, payment_id,
    input_fingerprint, old_email_hash, new_email_hash,
    old_email_masked, new_email_masked, event_key
  ) VALUES (
    p_request_id, p_order_id, v_actor, p_support_ticket_id, p_evidence_kind, p_payment_id,
    v_input_fingerprint,
    encode(extensions.digest(lower(v_order.contact_email), 'sha256'), 'hex'),
    encode(extensions.digest(lower(btrim(p_new_email)), 'sha256'), 'hex'),
    left(split_part(v_order.contact_email, '@', 1), 1) || '***@' || split_part(v_order.contact_email, '@', 2),
    left(split_part(lower(btrim(p_new_email)), '@', 1), 1) || '***@' || split_part(lower(btrim(p_new_email)), '@', 2),
    v_event_key
  );

  INSERT INTO public.audit_logs(actor_id, action, entity_type, entity_id, before_data, after_data, note)
  VALUES (
    v_actor,
    'guest_order.contact_email.corrected',
    'order',
    p_order_id,
    jsonb_build_object('contactEmail', left(split_part(v_order.contact_email, '@', 1), 1) || '***@' || split_part(v_order.contact_email, '@', 2)),
    jsonb_build_object('contactEmail', left(split_part(lower(btrim(p_new_email)), '@', 1), 1) || '***@' || split_part(lower(btrim(p_new_email)), '@', 2), 'requestId', p_request_id),
    'Support case ' || p_support_ticket_id::text || '; evidence: ' || p_evidence_kind
  );

  RETURN jsonb_build_object('orderId', p_order_id, 'orderReference', v_order.display_id, 'delivery', 'queued', 'replayed', false);
END;
$function$;

-- ============================================================================
-- 3. Transaction-exact auditEventId capture & Access Control receipt wrappers
-- ============================================================================
CREATE OR REPLACE FUNCTION app_private.capture_tx_audit_event_id()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
BEGIN
  PERFORM set_config('app.last_audit_event_id', NEW.id::text, true);
  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS audit_logs_capture_tx_event_id ON public.audit_logs;
CREATE TRIGGER audit_logs_capture_tx_event_id
  AFTER INSERT ON public.audit_logs
  FOR EACH ROW
  EXECUTE FUNCTION app_private.capture_tx_audit_event_id();

CREATE OR REPLACE FUNCTION public.create_staff_role_with_modules_with_receipt(
  p_name text, p_description text, p_module_keys text[], p_reason text
) RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path = 'public', 'pg_temp' AS $function$
DECLARE v_id uuid;
BEGIN
  PERFORM set_config('app.last_audit_event_id', '', true);
  v_id := public.create_staff_role_with_modules(p_name, p_description, p_module_keys, p_reason);
  RETURN jsonb_build_object('id', v_id, 'auditEventId', NULLIF(current_setting('app.last_audit_event_id', true), '')::uuid);
END; $function$;
REVOKE ALL ON FUNCTION public.create_staff_role_with_modules_with_receipt(text, text, text[], text) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.create_staff_role_with_modules_with_receipt(text, text, text[], text) TO authenticated;

CREATE OR REPLACE FUNCTION public.update_staff_role_with_modules_and_jit_with_receipt(
  p_role_id uuid, p_name text, p_description text, p_module_keys text[], p_active boolean,
  p_jit_permission_keys text[], p_expected_updated_at timestamptz, p_reason text
) RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path = 'public', 'pg_temp' AS $function$
BEGIN
  PERFORM set_config('app.last_audit_event_id', '', true);
  PERFORM public.update_staff_role_with_modules_and_jit(
    p_role_id, p_name, p_description, p_module_keys, p_active, p_jit_permission_keys, p_expected_updated_at, p_reason
  );
  RETURN jsonb_build_object('id', p_role_id, 'auditEventId', NULLIF(current_setting('app.last_audit_event_id', true), '')::uuid);
END; $function$;
REVOKE ALL ON FUNCTION public.update_staff_role_with_modules_and_jit_with_receipt(uuid, text, text, text[], boolean, text[], timestamptz, text) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.update_staff_role_with_modules_and_jit_with_receipt(uuid, text, text, text[], boolean, text[], timestamptz, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.assign_staff_role_with_receipt(
  p_role_id uuid, p_user_id uuid, p_reason text
) RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path = 'public', 'pg_temp' AS $function$
DECLARE v_id uuid;
BEGIN
  PERFORM set_config('app.last_audit_event_id', '', true);
  v_id := public.assign_staff_role(p_role_id, p_user_id, p_reason);
  RETURN jsonb_build_object('id', v_id, 'auditEventId', NULLIF(current_setting('app.last_audit_event_id', true), '')::uuid);
END; $function$;
REVOKE ALL ON FUNCTION public.assign_staff_role_with_receipt(uuid, uuid, text) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.assign_staff_role_with_receipt(uuid, uuid, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.revoke_staff_role_assignment_with_receipt(
  p_assignment_id uuid, p_reason text
) RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path = 'public', 'pg_temp' AS $function$
BEGIN
  PERFORM set_config('app.last_audit_event_id', '', true);
  PERFORM public.revoke_staff_role_assignment(p_assignment_id, p_reason);
  RETURN jsonb_build_object('id', p_assignment_id, 'auditEventId', NULLIF(current_setting('app.last_audit_event_id', true), '')::uuid);
END; $function$;
REVOKE ALL ON FUNCTION public.revoke_staff_role_assignment_with_receipt(uuid, text) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.revoke_staff_role_assignment_with_receipt(uuid, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.create_staff_module_with_receipt(
  p_key text, p_label text, p_label_key text, p_description text, p_section_key text, p_section_label text,
  p_section_label_key text, p_section_sort_order integer, p_href text, p_icon_key text, p_sort_order integer,
  p_permission_keys text[], p_group_key text, p_reason text
) RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path = 'public', 'pg_temp' AS $function$
DECLARE v_id uuid;
BEGIN
  PERFORM set_config('app.last_audit_event_id', '', true);
  v_id := public.create_staff_module(
    p_key, p_label, p_label_key, p_description, p_section_key, p_section_label,
    p_section_label_key, p_section_sort_order, p_href, p_icon_key, p_sort_order,
    p_permission_keys, p_group_key, p_reason
  );
  RETURN jsonb_build_object('id', v_id, 'auditEventId', NULLIF(current_setting('app.last_audit_event_id', true), '')::uuid);
END; $function$;
REVOKE ALL ON FUNCTION public.create_staff_module_with_receipt(text, text, text, text, text, text, text, integer, text, text, integer, text[], text, text) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.create_staff_module_with_receipt(text, text, text, text, text, text, text, integer, text, text, integer, text[], text, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.update_staff_module_with_receipt(
  p_module_id uuid, p_label text, p_label_key text, p_description text, p_section_key text, p_section_label text,
  p_section_label_key text, p_section_sort_order integer, p_href text, p_icon_key text, p_sort_order integer,
  p_permission_keys text[], p_group_key text, p_active boolean, p_reason text
) RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path = 'public', 'pg_temp' AS $function$
BEGIN
  PERFORM set_config('app.last_audit_event_id', '', true);
  PERFORM public.update_staff_module(
    p_module_id, p_label, p_label_key, p_description, p_section_key, p_section_label,
    p_section_label_key, p_section_sort_order, p_href, p_icon_key, p_sort_order,
    p_permission_keys, p_group_key, p_active, p_reason
  );
  RETURN jsonb_build_object('id', p_module_id, 'auditEventId', NULLIF(current_setting('app.last_audit_event_id', true), '')::uuid);
END; $function$;
REVOKE ALL ON FUNCTION public.update_staff_module_with_receipt(uuid, text, text, text, text, text, text, integer, text, text, integer, text[], text, boolean, text) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.update_staff_module_with_receipt(uuid, text, text, text, text, text, text, integer, text, text, integer, text[], text, boolean, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.prepare_staff_invitation_with_receipt(
  p_invited_email text, p_staff_role_id uuid, p_reason text, p_token_hash text, p_expires_at timestamptz
) RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path = 'public', 'pg_temp' AS $function$
DECLARE v_data jsonb;
BEGIN
  PERFORM set_config('app.last_audit_event_id', '', true);
  v_data := public.prepare_staff_invitation(p_invited_email, p_staff_role_id, p_reason, p_token_hash, p_expires_at);
  RETURN jsonb_build_object('data', v_data, 'auditEventId', NULLIF(current_setting('app.last_audit_event_id', true), '')::uuid);
END; $function$;
REVOKE ALL ON FUNCTION public.prepare_staff_invitation_with_receipt(text, uuid, text, text, timestamptz) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.prepare_staff_invitation_with_receipt(text, uuid, text, text, timestamptz) TO authenticated;

CREATE OR REPLACE FUNCTION public.prepare_staff_invitation_resend_with_receipt(
  p_invitation_id uuid, p_token_hash text, p_expires_at timestamptz
) RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path = 'public', 'pg_temp' AS $function$
DECLARE v_data jsonb;
BEGIN
  PERFORM set_config('app.last_audit_event_id', '', true);
  v_data := public.prepare_staff_invitation_resend(p_invitation_id, p_token_hash, p_expires_at);
  RETURN jsonb_build_object('data', v_data, 'auditEventId', NULLIF(current_setting('app.last_audit_event_id', true), '')::uuid);
END; $function$;
REVOKE ALL ON FUNCTION public.prepare_staff_invitation_resend_with_receipt(uuid, text, timestamptz) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.prepare_staff_invitation_resend_with_receipt(uuid, text, timestamptz) TO authenticated;

CREATE OR REPLACE FUNCTION public.revoke_staff_invitation_with_receipt(
  p_invitation_id uuid, p_reason text
) RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path = 'public', 'pg_temp' AS $function$
BEGIN
  PERFORM set_config('app.last_audit_event_id', '', true);
  PERFORM public.revoke_staff_invitation(p_invitation_id, p_reason);
  RETURN jsonb_build_object('id', p_invitation_id, 'auditEventId', NULLIF(current_setting('app.last_audit_event_id', true), '')::uuid);
END; $function$;
REVOKE ALL ON FUNCTION public.revoke_staff_invitation_with_receipt(uuid, text) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.revoke_staff_invitation_with_receipt(uuid, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.create_entitlement_policy_version_with_receipt(
  p_policy_id uuid, p_effect text, p_effective_from timestamptz, p_effective_until timestamptz, p_requirements jsonb, p_reason text
) RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path = 'public', 'pg_temp' AS $function$
DECLARE v_id uuid;
BEGIN
  PERFORM set_config('app.last_audit_event_id', '', true);
  v_id := public.create_entitlement_policy_version(p_policy_id, p_effect, p_effective_from, p_effective_until, p_requirements, p_reason);
  RETURN jsonb_build_object('id', v_id, 'auditEventId', NULLIF(current_setting('app.last_audit_event_id', true), '')::uuid);
END; $function$;
REVOKE ALL ON FUNCTION public.create_entitlement_policy_version_with_receipt(uuid, text, timestamptz, timestamptz, jsonb, text) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.create_entitlement_policy_version_with_receipt(uuid, text, timestamptz, timestamptz, jsonb, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.approve_entitlement_policy_version_with_receipt(
  p_version_id uuid, p_reason text
) RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path = 'public', 'pg_temp' AS $function$
BEGIN
  PERFORM set_config('app.last_audit_event_id', '', true);
  PERFORM public.approve_entitlement_policy_version(p_version_id, p_reason);
  RETURN jsonb_build_object('id', p_version_id, 'auditEventId', NULLIF(current_setting('app.last_audit_event_id', true), '')::uuid);
END; $function$;
REVOKE ALL ON FUNCTION public.approve_entitlement_policy_version_with_receipt(uuid, text) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.approve_entitlement_policy_version_with_receipt(uuid, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.activate_entitlement_policy_version_with_receipt(
  p_version_id uuid, p_reason text
) RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path = 'public', 'pg_temp' AS $function$
BEGIN
  PERFORM set_config('app.last_audit_event_id', '', true);
  PERFORM public.activate_entitlement_policy_version(p_version_id, p_reason);
  RETURN jsonb_build_object('id', p_version_id, 'auditEventId', NULLIF(current_setting('app.last_audit_event_id', true), '')::uuid);
END; $function$;
REVOKE ALL ON FUNCTION public.activate_entitlement_policy_version_with_receipt(uuid, text) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.activate_entitlement_policy_version_with_receipt(uuid, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.rollback_entitlement_policy_with_receipt(
  p_policy_id uuid, p_target_version integer, p_reason text
) RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path = 'public', 'pg_temp' AS $function$
DECLARE v_id uuid;
BEGIN
  PERFORM set_config('app.last_audit_event_id', '', true);
  v_id := public.rollback_entitlement_policy(p_policy_id, p_target_version, p_reason);
  RETURN jsonb_build_object('id', v_id, 'auditEventId', NULLIF(current_setting('app.last_audit_event_id', true), '')::uuid);
END; $function$;
REVOKE ALL ON FUNCTION public.rollback_entitlement_policy_with_receipt(uuid, integer, text) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.rollback_entitlement_policy_with_receipt(uuid, integer, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.set_entitlement_assignment_with_receipt(
  p_subject_type text, p_subject_id text, p_capability_key text, p_effect text, p_starts_at timestamptz, p_expires_at timestamptz, p_reason text
) RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path = 'public', 'pg_temp' AS $function$
DECLARE v_id uuid;
BEGIN
  PERFORM set_config('app.last_audit_event_id', '', true);
  v_id := public.set_entitlement_assignment(p_subject_type, p_subject_id, p_capability_key, p_effect, p_starts_at, p_expires_at, p_reason);
  RETURN jsonb_build_object('id', v_id, 'auditEventId', NULLIF(current_setting('app.last_audit_event_id', true), '')::uuid);
END; $function$;
REVOKE ALL ON FUNCTION public.set_entitlement_assignment_with_receipt(text, text, text, text, timestamptz, timestamptz, text) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.set_entitlement_assignment_with_receipt(text, text, text, text, timestamptz, timestamptz, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.revoke_entitlement_assignment_with_receipt(
  p_assignment_id uuid, p_reason text
) RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path = 'public', 'pg_temp' AS $function$
BEGIN
  PERFORM set_config('app.last_audit_event_id', '', true);
  PERFORM public.revoke_entitlement_assignment(p_assignment_id, p_reason);
  RETURN jsonb_build_object('id', p_assignment_id, 'auditEventId', NULLIF(current_setting('app.last_audit_event_id', true), '')::uuid);
END; $function$;
REVOKE ALL ON FUNCTION public.revoke_entitlement_assignment_with_receipt(uuid, text) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.revoke_entitlement_assignment_with_receipt(uuid, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.update_entitlement_capability_with_receipt(
  p_capability_key text, p_category text, p_risk_level text, p_customer_visible boolean, p_manually_assignable boolean, p_enabled boolean, p_reason text
) RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path = 'public', 'pg_temp' AS $function$
DECLARE v_id uuid;
BEGIN
  PERFORM set_config('app.last_audit_event_id', '', true);
  v_id := public.update_entitlement_capability(p_capability_key, p_category, p_risk_level, p_customer_visible, p_manually_assignable, p_enabled, p_reason);
  RETURN jsonb_build_object('id', v_id, 'auditEventId', NULLIF(current_setting('app.last_audit_event_id', true), '')::uuid);
END; $function$;
REVOKE ALL ON FUNCTION public.update_entitlement_capability_with_receipt(text, text, text, boolean, boolean, boolean, text) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.update_entitlement_capability_with_receipt(text, text, text, boolean, boolean, boolean, text) TO authenticated;

NOTIFY pgrst, 'reload schema';
