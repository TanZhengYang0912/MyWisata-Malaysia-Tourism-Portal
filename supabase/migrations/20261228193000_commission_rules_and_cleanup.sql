-- Commission rules agreed on 2026-12-28, and the removal of a function nothing calls.
--   * one order pays at most RM50 (platform_settings, so it can change without a deploy);
--   * commission earned before its owner became a shop owner or manager is still paid;
--   * a link remembers why it was switched off, so one switched off only because its owner
--     applied to be a shop can come back, and one switched off for fraud cannot;
--   * a signed-in buyer's click is found again on another device.
SET lock_timeout = '5s';

-- Nothing has called the vendor gallery function since galleries moved to the media routes.
DROP FUNCTION public.set_vendor_gallery(uuid, jsonb);
DROP FUNCTION app_private.set_vendor_gallery(uuid, jsonb);

INSERT INTO public.platform_settings (key, value, description)
VALUES ('affiliate.max_commission_per_order_rm', '50', 'Highest commission one order can pay, in RM')
ON CONFLICT (key) DO NOTHING;

CREATE OR REPLACE FUNCTION app_private.create_affiliate_attribution(p_order_id uuid, p_click_id uuid, p_commission_rate numeric)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_order public.orders%ROWTYPE;
  v_click public.affiliate_clicks%ROWTYPE;
  v_link public.affiliate_links%ROWTYPE;
  v_owner public.users%ROWTYPE;
  v_existing public.affiliate_attributions%ROWTYPE;
  v_cookie_days integer;
  v_month_start timestamptz;
  v_month_end timestamptz;
  v_month_total numeric;
  v_amount numeric;
  v_max_amount numeric;
  v_attribution_id uuid;
BEGIN
  IF COALESCE(auth.role(), '') <> 'service_role' THEN
    RAISE EXCEPTION 'service_role_required' USING ERRCODE = '42501';
  END IF;
  IF p_order_id IS NULL OR p_click_id IS NULL OR p_commission_rate IS NULL
    OR p_commission_rate <= 0 OR p_commission_rate > 1 THEN
    RAISE EXCEPTION 'affiliate_attribution_input_invalid';
  END IF;

  -- Establish a consistent order -> owner lock order for retries and distinct
  -- orders. A replay returns the durable prior outcome before checking a cap.
  SELECT * INTO v_order FROM public.orders WHERE id = p_order_id FOR SHARE;
  IF NOT FOUND THEN RETURN jsonb_build_object('outcome', 'skipped'); END IF;
  SELECT * INTO v_existing FROM public.affiliate_attributions WHERE order_id = p_order_id;
  IF FOUND THEN RETURN jsonb_build_object('outcome', 'existing', 'attribution_id', v_existing.id); END IF;
  IF lower(v_order.status) NOT IN ('paid', 'completed') THEN
    RETURN jsonb_build_object('outcome', 'skipped');
  END IF;

  SELECT * INTO v_click FROM public.affiliate_clicks WHERE id = p_click_id;
  IF NOT FOUND THEN RETURN jsonb_build_object('outcome', 'skipped'); END IF;
  SELECT * INTO v_link FROM public.affiliate_links WHERE id = v_click.link_id;
  IF NOT FOUND OR NOT v_link.is_active THEN RETURN jsonb_build_object('outcome', 'skipped'); END IF;

  SELECT * INTO v_owner FROM public.users WHERE id = v_link.user_id FOR UPDATE;
  IF NOT FOUND OR v_owner.kyc_status = 'rejected' OR v_owner.email_verified_at IS NULL OR v_owner.phone_verified_at IS NULL OR v_owner.profile_completed_at IS NULL OR NOT public.profile_completion_eligible(v_owner.id) THEN
    RETURN jsonb_build_object('outcome', 'skipped');
  END IF;
  IF EXISTS (SELECT 1 FROM public.vendors v WHERE v.owner_id = v_link.user_id
    AND v.status IN ('pending', 'approved', 'suspended'))
    OR EXISTS (SELECT 1 FROM public.outlet_managers om WHERE om.user_id = v_link.user_id) THEN
    RETURN jsonb_build_object('outcome', 'skipped');
  END IF;
  IF v_order.user_id IS NOT NULL AND v_order.user_id = v_link.user_id THEN
    RETURN jsonb_build_object('outcome', 'skipped');
  END IF;

  SELECT CASE WHEN value ~ '^[0-9]+$' AND value::integer > 0 THEN value::integer ELSE 30 END INTO v_cookie_days
    FROM public.platform_settings WHERE key = 'affiliate.cookie_days';
  v_cookie_days := COALESCE(v_cookie_days, 30);
  IF v_cookie_days < 1 OR v_click.created_at > COALESCE(v_order.created_at, now())
    OR v_click.created_at < COALESCE(v_order.created_at, now()) - make_interval(days => v_cookie_days) THEN
    RETURN jsonb_build_object('outcome', 'skipped');
  END IF;

  -- The cap comes before the monthly limit, which must count what is really paid.
  SELECT CASE WHEN value ~ '^[0-9]{1,6}([.][0-9]{1,2})?$' AND value::numeric > 0 THEN value::numeric END INTO v_max_amount
    FROM public.platform_settings WHERE key = 'affiliate.max_commission_per_order_rm';
  v_amount := LEAST(round(v_order.total_amount * p_commission_rate, 2), COALESCE(v_max_amount, 50));
  IF v_amount <= 0 THEN RETURN jsonb_build_object('outcome', 'skipped'); END IF;

  IF v_owner.kyc_status IS DISTINCT FROM 'approved' THEN
    v_month_start := date_trunc('month', now() AT TIME ZONE 'Asia/Kuala_Lumpur') AT TIME ZONE 'Asia/Kuala_Lumpur';
    v_month_end := (v_month_start AT TIME ZONE 'Asia/Kuala_Lumpur' + interval '1 month') AT TIME ZONE 'Asia/Kuala_Lumpur';
    SELECT COALESCE(sum(aa.commission_amount), 0) INTO v_month_total
    FROM public.affiliate_attributions aa
    JOIN public.affiliate_clicks c ON c.id = aa.click_id
    JOIN public.affiliate_links l ON l.id = c.link_id
    WHERE l.user_id = v_link.user_id
      AND aa.status IN ('pending', 'confirmed')
      AND aa.created_at >= v_month_start AND aa.created_at < v_month_end;
    IF v_month_total + v_amount > 100 THEN
      RETURN jsonb_build_object('outcome', 'monthly_cap_reached');
    END IF;
  END IF;

  INSERT INTO public.affiliate_attributions
    (click_id, order_id, commission_rate, commission_amount, status)
  VALUES (p_click_id, p_order_id, p_commission_rate, v_amount, 'pending')
  RETURNING id INTO v_attribution_id;

  RETURN jsonb_build_object('outcome', 'created', 'attribution_id', v_attribution_id,
    'owner_id', v_link.user_id, 'amount_rm', v_amount);
END;
$function$;

-- Called only through the public wrapper, which runs as the owner.
REVOKE ALL ON FUNCTION app_private.create_affiliate_attribution(uuid, uuid, numeric) FROM PUBLIC, anon, authenticated;

-- The owner's role is checked when the commission is created. Checking it again here kept money
-- that was already earned waiting forever.
CREATE OR REPLACE FUNCTION public.clear_affiliate_commission(p_attribution_id uuid, p_matured_before timestamp with time zone DEFAULT NULL::timestamp with time zone)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_attribution public.affiliate_attributions%ROWTYPE;
  v_owner public.users%ROWTYPE;
  v_order_id uuid;
  v_order_status text;
  v_owner_id uuid;
  v_amount_sen bigint;
  v_order_blocker text;
BEGIN
  IF COALESCE(auth.role(), '') <> 'service_role' THEN
    RAISE EXCEPTION 'service_role_required' USING ERRCODE = '42501';
  END IF;

  SELECT order_id INTO v_order_id FROM public.affiliate_attributions WHERE id = p_attribution_id;
  IF NOT FOUND THEN RETURN jsonb_build_object('outcome', 'skipped'); END IF;

  -- Match event/refund writers: serialize on the order before taking the
  -- attribution lock, then re-read the order state after acquiring the lock.
  SELECT lower(status) INTO v_order_status FROM public.orders WHERE id = v_order_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'affiliate_order_missing'; END IF;
  SELECT * INTO v_attribution FROM public.affiliate_attributions WHERE id = p_attribution_id FOR UPDATE;
  IF NOT FOUND OR v_attribution.status <> 'pending' THEN RETURN jsonb_build_object('outcome', 'skipped'); END IF;
  IF v_attribution.order_id <> v_order_id THEN RAISE EXCEPTION 'affiliate_order_changed'; END IF;

  -- Terminal order reversal takes precedence over a stale operational case.
  IF v_order_status IN ('cancelled', 'refunded') THEN
    UPDATE public.affiliate_attributions SET status = 'reversed', reversed_at = now() WHERE id = p_attribution_id;
    RETURN jsonb_build_object('outcome', 'reversed', 'reason', 'order ' || v_order_status);
  END IF;
  IF EXISTS (SELECT 1 FROM public.affiliate_guest_commission_reviews r
    WHERE r.attribution_id = p_attribution_id AND r.status = 'pending') THEN
    RETURN jsonb_build_object('outcome', 'review_required');
  END IF;
  IF p_matured_before IS NOT NULL AND v_attribution.created_at >= p_matured_before THEN
    RETURN jsonb_build_object('outcome', 'skipped');
  END IF;
  IF v_attribution.hold_until IS NOT NULL THEN RETURN jsonb_build_object('outcome', 'skipped'); END IF;

  v_order_blocker := app_private.affiliate_order_release_blocker(v_order_id);
  IF v_order_blocker IS NOT NULL THEN
    RETURN jsonb_build_object('outcome', 'order_review_required', 'reason', v_order_blocker);
  END IF;

  SELECT l.user_id INTO v_owner_id
    FROM public.affiliate_clicks c JOIN public.affiliate_links l ON l.id = c.link_id
    WHERE c.id = v_attribution.click_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'affiliate_owner_missing'; END IF;
  SELECT * INTO v_owner FROM public.users WHERE id = v_owner_id FOR SHARE;
  IF NOT FOUND OR v_owner.status IS DISTINCT FROM 'active'
    OR v_owner.email_verified_at IS NULL OR v_owner.phone_verified_at IS NULL
    OR v_owner.profile_completed_at IS NULL OR NOT public.profile_completion_eligible(v_owner.id)
    OR v_owner.kyc_status IS DISTINCT FROM 'approved' THEN
    RETURN jsonb_build_object('outcome', 'skipped');
  END IF;

  v_amount_sen := round(v_attribution.commission_amount * 100)::bigint;
  IF v_amount_sen <= 0 THEN RAISE EXCEPTION 'affiliate_amount_invalid'; END IF;
  INSERT INTO public.wallets(user_id) VALUES (v_owner_id) ON CONFLICT (user_id) DO NOTHING;
  PERFORM public.credit_earnings(v_owner_id, v_amount_sen, v_order_id,
    'Affiliate commission for order ' || left(v_order_id::text, 8));
  UPDATE public.affiliate_attributions SET status = 'confirmed', cleared_at = now(), confirmed_at = now()
    WHERE id = p_attribution_id;
  RETURN jsonb_build_object('outcome', 'confirmed', 'user_id', v_owner_id,
    'order_id', v_order_id, 'amount_rm', v_amount_sen::numeric / 100);
END;
$function$;

REVOKE ALL ON FUNCTION public.clear_affiliate_commission(uuid, timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.clear_affiliate_commission(uuid, timestamptz) TO service_role;

-- NULL on a link that is off means the reason is unknown; such a link is never switched on by itself.
ALTER TABLE public.affiliate_links
  ADD COLUMN disabled_reason text CHECK (disabled_reason IN ('vendor_ineligible', 'fraud', 'admin'));

DROP FUNCTION public.set_affiliate_link_active_state(uuid, boolean, uuid, text);
-- Switching off: p_reason is stored. Switching on: p_reason, when given, must still be the reason
-- the link is off, so a sweep working from an older read cannot undo a fraud decision.
CREATE OR REPLACE FUNCTION public.set_affiliate_link_active_state(p_link_id uuid, p_active boolean, p_actor_id uuid, p_note text, p_reason text DEFAULT NULL)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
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

  IF NOT FOUND THEN
    RETURN jsonb_build_object('changed', false);
  END IF;
  IF v_link.is_active = p_active THEN
    -- Already off, but now for a decision that must last.
    IF NOT p_active AND p_reason IN ('fraud', 'admin') THEN
      UPDATE public.affiliate_links SET disabled_reason = p_reason WHERE id = p_link_id;
    END IF;
    RETURN jsonb_build_object('changed', false);
  END IF;
  IF p_active AND p_reason IS NOT NULL AND v_link.disabled_reason IS DISTINCT FROM p_reason THEN
    RETURN jsonb_build_object('changed', false);
  END IF;

  UPDATE public.affiliate_links
     SET is_active = p_active,
         disabled_reason = CASE WHEN p_active THEN NULL ELSE p_reason END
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

REVOKE ALL ON FUNCTION public.set_affiliate_link_active_state(uuid, boolean, uuid, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.set_affiliate_link_active_state(uuid, boolean, uuid, text, text) TO service_role;

CREATE OR REPLACE FUNCTION public.admin_review_affiliate_fraud_flag(p_flag_id uuid, p_actor_id uuid, p_action text)
 RETURNS TABLE(id uuid, status character varying)
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
DECLARE
  v_flag public.affiliate_fraud_flags%ROWTYPE;
  v_link public.affiliate_links%ROWTYPE;
BEGIN
  IF p_action NOT IN ('dismiss', 'confirm') THEN
    RAISE EXCEPTION 'invalid_fraud_review_action' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_flag FROM public.affiliate_fraud_flags
  WHERE affiliate_fraud_flags.id = p_flag_id FOR UPDATE;
  IF NOT FOUND THEN RETURN; END IF;

  IF p_action = 'confirm' AND v_flag.link_id IS NOT NULL THEN
    SELECT * INTO v_link FROM public.affiliate_links
    WHERE affiliate_links.id = v_flag.link_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'affiliate_link_missing'; END IF;
  END IF;

  UPDATE public.affiliate_fraud_flags
  SET status = CASE WHEN p_action = 'dismiss' THEN 'dismissed' ELSE 'reviewed' END,
      reviewed_by = p_actor_id, reviewed_at = now()
  WHERE affiliate_fraud_flags.id = p_flag_id
  RETURNING affiliate_fraud_flags.id, affiliate_fraud_flags.status INTO id, status;

  IF p_action = 'confirm' AND v_flag.link_id IS NOT NULL AND FOUND THEN
    UPDATE public.affiliate_links SET is_active = false, disabled_reason = 'fraud'
    WHERE affiliate_links.id = v_flag.link_id;
  END IF;
  IF p_action = 'confirm' AND v_flag.link_id IS NOT NULL AND v_link.is_active THEN

    INSERT INTO public.audit_logs (
      actor_id, action, entity_type, entity_id, before_data, after_data, note
    ) VALUES (
      p_actor_id, 'affiliate.link.disabled', 'affiliate_links', v_flag.link_id,
      '{"is_active":true}'::jsonb, '{"is_active":false}'::jsonb,
      'admin confirmed fraud flag ' || p_flag_id::text
    );
  END IF;

  RETURN NEXT;
END;
$function$;

REVOKE ALL ON FUNCTION public.admin_review_affiliate_fraud_flag(uuid, uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_review_affiliate_fraud_flag(uuid, uuid, text) TO service_role;

CREATE OR REPLACE FUNCTION public.admin_set_affiliate_link_state(p_link_id uuid, p_actor_id uuid, p_is_active boolean, p_note text DEFAULT NULL::text)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
DECLARE
  v_link public.affiliate_links%ROWTYPE;
BEGIN
  SELECT * INTO v_link FROM public.affiliate_links
  WHERE affiliate_links.id = p_link_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'affiliate_link_missing'; END IF;
  IF v_link.is_active IS NOT DISTINCT FROM p_is_active THEN RETURN; END IF;

  UPDATE public.affiliate_links SET is_active = p_is_active,
    disabled_reason = CASE WHEN p_is_active THEN NULL ELSE 'admin' END
  WHERE affiliate_links.id = p_link_id;

  INSERT INTO public.audit_logs (
    actor_id, action, entity_type, entity_id, before_data, after_data, note
  ) VALUES (
    p_actor_id,
    CASE WHEN p_is_active THEN 'affiliate.link.reenabled' ELSE 'affiliate.link.disabled' END,
    'affiliate_links', p_link_id,
    jsonb_build_object('is_active', v_link.is_active),
    jsonb_build_object('is_active', p_is_active),
    COALESCE(p_note, CASE WHEN p_is_active THEN 'admin re-enabled link ' ELSE 'auto-disabled link ' END || p_link_id::text)
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.admin_set_affiliate_link_state(uuid, uuid, boolean, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_set_affiliate_link_state(uuid, uuid, boolean, text) TO service_role;

CREATE OR REPLACE FUNCTION public.get_affiliate_fraud_sweep_batch(p_token uuid, p_velocity_cutoff timestamp with time zone, p_limit integer DEFAULT 50)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE v_job app_private.affiliate_job_progress%ROWTYPE; v_rows jsonb;
BEGIN
  IF COALESCE(auth.role(), '') <> 'service_role' THEN RAISE EXCEPTION 'service_role_required' USING ERRCODE = '42501'; END IF;
  IF p_token IS NULL OR p_velocity_cutoff IS NULL OR p_limit NOT BETWEEN 1 AND 100 THEN RAISE EXCEPTION 'affiliate_job_input_invalid'; END IF;
  SELECT * INTO v_job FROM app_private.affiliate_job_progress WHERE scope='fraud_sweep' AND lease_token=p_token AND lease_expires_at > now();
  IF NOT FOUND THEN RAISE EXCEPTION 'affiliate_job_lease_stale'; END IF;
  WITH link_page AS (
    SELECT l.id,l.user_id,l.is_active,l.disabled_reason,l.created_at
    FROM public.affiliate_links l
    WHERE l.created_at <= v_job.cutoff
      AND (v_job.cursor_created_at IS NULL OR (l.created_at,l.id) > (v_job.cursor_created_at,v_job.cursor_id))
    ORDER BY l.created_at,l.id LIMIT p_limit
  ), stats AS (
    SELECT l.id,l.user_id,l.is_active,l.disabled_reason,l.created_at,
      COALESCE(clicks.total_clicks,0) AS total_clicks,
      COALESCE(clicks.recent_clicks,0) AS recent_clicks,
      COALESCE(visitors.top_visitor_count,0) AS top_visitor_count,
      COALESCE(referrals.has_referral,false) AS has_referral,
      CASE WHEN EXISTS (SELECT 1 FROM public.vendors v WHERE v.owner_id=l.user_id AND v.status IN ('pending','approved','suspended')) THEN 'vendor_owner'
        WHEN EXISTS (SELECT 1 FROM public.outlet_managers om WHERE om.user_id=l.user_id) THEN 'outlet_manager' END AS ineligible_role
    FROM link_page l
    LEFT JOIN LATERAL (
      SELECT count(*) AS total_clicks,count(*) FILTER (WHERE c.created_at >= p_velocity_cutoff) AS recent_clicks
      FROM public.affiliate_clicks c WHERE c.link_id=l.id AND c.created_at <= v_job.cutoff
    ) clicks ON true
    LEFT JOIN LATERAL (
      SELECT max(visitor_counts.visitor_count) AS top_visitor_count FROM (
        SELECT count(*) AS visitor_count FROM public.affiliate_clicks c
        WHERE c.link_id=l.id AND c.created_at <= v_job.cutoff AND c.ip_hash IS NOT NULL
        GROUP BY c.ip_hash
      ) visitor_counts
    ) visitors ON true
    LEFT JOIN LATERAL (
      SELECT EXISTS (
        SELECT 1 FROM public.affiliate_clicks c JOIN public.affiliate_attributions a ON a.click_id=c.id
        WHERE c.link_id=l.id AND c.created_at <= v_job.cutoff
      ) AS has_referral
    ) referrals ON true
  )
  SELECT COALESCE(jsonb_agg(jsonb_build_object('id',s.id,'user_id',s.user_id,'is_active',s.is_active,
    'disabled_reason',s.disabled_reason,
    'created_at',s.created_at,'total_clicks',s.total_clicks,'recent_clicks',s.recent_clicks,
    'top_visitor_count',s.top_visitor_count,'has_referral',s.has_referral,'ineligible_role',s.ineligible_role)
    ORDER BY s.created_at,s.id),'[]'::jsonb)
  INTO v_rows FROM stats s;
  RETURN v_rows;
END;
$function$;

REVOKE ALL ON FUNCTION public.get_affiliate_fraud_sweep_batch(uuid, timestamptz, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_affiliate_fraud_sweep_batch(uuid, timestamptz, integer) TO service_role;

CREATE INDEX affiliate_clicks_clicker_created_idx
  ON public.affiliate_clicks (clicker_id, created_at DESC) WHERE clicker_id IS NOT NULL;
