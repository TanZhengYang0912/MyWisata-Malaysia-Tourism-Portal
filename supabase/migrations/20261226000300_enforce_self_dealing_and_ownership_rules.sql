-- Rules that protect money, reviews and ownership live in the database, so
-- every caller meets them. Each function keeps its live body, signature,
-- security mode and grants; only the checks are new.
SET lock_timeout = '5s';

CREATE OR REPLACE FUNCTION app_private.apply_wallet_adjustment(p_user_id uuid, p_bucket text, p_direction text, p_amount_sen bigint, p_reason text, p_request_id uuid DEFAULT NULL::uuid, p_reason_category text DEFAULT 'other'::text, p_actor_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_actor UUID := COALESCE(p_actor_id, auth.uid());
  v_wallet public.wallets%ROWTYPE;
  v_existing RECORD;
  v_transaction_id UUID;
  v_before JSONB;
  v_after JSONB;
  v_type TEXT;
  v_reason TEXT := BTRIM(COALESCE(p_reason, ''));
  v_reason_category TEXT := COALESCE(NULLIF(BTRIM(p_reason_category), ''), 'other');
  v_fingerprint TEXT;
  v_matches_payload BOOLEAN;
BEGIN
  IF COALESCE(auth.role(), '') <> 'service_role'
     AND COALESCE(auth.jwt() ->> 'role', '') <> 'service_role' THEN
    RAISE EXCEPTION 'service_role_required';
  END IF;
  IF v_actor IS NULL
     OR NOT public.is_super_admin(v_actor)
     OR NOT EXISTS (SELECT 1 FROM public.users WHERE id = v_actor AND status = 'active') THEN
    RAISE EXCEPTION 'super_admin_required';
  END IF;
  IF v_actor IS NOT NULL AND v_actor = p_user_id THEN
    RAISE EXCEPTION 'self_dealing';
  END IF;
  IF p_request_id IS NULL THEN
    RAISE EXCEPTION 'wallet_adjustment_request_id_required';
  END IF;
  IF p_bucket NOT IN ('topup', 'earnings') OR p_direction NOT IN ('credit', 'debit') THEN
    RAISE EXCEPTION 'invalid_wallet_adjustment';
  END IF;
  IF p_amount_sen IS NULL OR p_amount_sen <= 0 THEN
    RAISE EXCEPTION 'invalid_wallet_adjustment_amount';
  END IF;
  IF char_length(v_reason) < 10 THEN
    RAISE EXCEPTION 'wallet_adjustment_reason_too_short';
  END IF;

  v_fingerprint := encode(
    extensions.digest(
      convert_to(
        jsonb_build_array(
          p_user_id::text,
          p_bucket,
          p_direction,
          p_amount_sen,
          v_reason,
          v_reason_category
        )::text,
        'UTF8'
      ),
      'sha256'
    ),
    'hex'
  );

  PERFORM pg_advisory_xact_lock(hashtextextended('wallet_adj:' || v_actor::text || ':' || p_request_id::text, 0));
  SELECT wa.wallet_transaction_id,
         wa.user_id,
         wa.reason,
         wa.reason_category,
         wa.request_fingerprint,
         wt.bucket,
         wt.direction,
         wt.amount_sen
    INTO v_existing
    FROM public.wallet_adjustments AS wa
    LEFT JOIN public.wallet_transactions AS wt
      ON wt.id = wa.wallet_transaction_id
   WHERE wa.actor_id = v_actor
     AND wa.request_id = p_request_id;
  IF FOUND AND v_existing.wallet_transaction_id IS NOT NULL THEN
    v_matches_payload := CASE
      WHEN v_existing.request_fingerprint IS NOT NULL THEN
        v_existing.request_fingerprint = v_fingerprint
      ELSE
        v_existing.user_id = p_user_id
        AND v_existing.bucket = p_bucket
        AND v_existing.direction = p_direction
        AND v_existing.amount_sen = p_amount_sen
        AND BTRIM(COALESCE(v_existing.reason, '')) = v_reason
        AND COALESCE(NULLIF(BTRIM(v_existing.reason_category), ''), 'other') = v_reason_category
    END;
    IF NOT COALESCE(v_matches_payload, FALSE) THEN
      RAISE EXCEPTION 'wallet_adjustment_idempotency_conflict';
    END IF;
    SELECT * INTO v_wallet FROM public.wallets WHERE user_id = p_user_id;
    RETURN jsonb_build_object(
      'transaction_id', v_existing.wallet_transaction_id,
      'topup_sen', COALESCE(v_wallet.topup_sen, 0)::text,
      'earnings_sen', COALESCE(v_wallet.earnings_sen, 0)::text,
      'deduplicated', true
    );
  END IF;

  SELECT * INTO v_wallet FROM public.wallets WHERE user_id = p_user_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'wallet_not_found';
  END IF;
  v_before := jsonb_build_object('topup_sen', v_wallet.topup_sen, 'earnings_sen', v_wallet.earnings_sen);

  IF p_bucket = 'topup' THEN
    IF p_direction = 'debit' AND v_wallet.topup_sen < p_amount_sen THEN
      RAISE EXCEPTION 'insufficient_wallet_balance';
    END IF;
    UPDATE public.wallets
       SET topup_sen = topup_sen + CASE WHEN p_direction = 'credit' THEN p_amount_sen ELSE -p_amount_sen END,
           updated_at = NOW()
     WHERE id = v_wallet.id;
  ELSE
    IF p_direction = 'debit' AND v_wallet.earnings_sen < p_amount_sen THEN
      RAISE EXCEPTION 'insufficient_wallet_balance';
    END IF;
    UPDATE public.wallets
       SET earnings_sen = earnings_sen + CASE WHEN p_direction = 'credit' THEN p_amount_sen ELSE -p_amount_sen END,
           updated_at = NOW()
     WHERE id = v_wallet.id;
  END IF;

  v_type := CASE WHEN p_direction = 'credit' THEN 'adjustment_credit' ELSE 'adjustment_debit' END;
  INSERT INTO public.wallet_transactions
    (user_id, wallet_id, type, amount_sen, bucket, direction, note)
  VALUES
    (p_user_id, v_wallet.id, v_type, p_amount_sen, p_bucket, p_direction, v_reason)
  RETURNING id INTO v_transaction_id;

  INSERT INTO public.wallet_adjustments
    (user_id, wallet_transaction_id, actor_id, reason, reason_category, request_id, request_fingerprint)
  VALUES
    (p_user_id, v_transaction_id, v_actor, v_reason, v_reason_category, p_request_id, v_fingerprint);

  SELECT jsonb_build_object('topup_sen', topup_sen, 'earnings_sen', earnings_sen)
    INTO v_after
    FROM public.wallets
   WHERE id = v_wallet.id;

  INSERT INTO public.audit_logs(actor_id, action, entity_type, entity_id, before_data, after_data, note)
  VALUES (
    v_actor,
    'wallet.adjusted',
    'wallet_transaction',
    v_transaction_id,
    v_before,
    v_after || jsonb_build_object('reason_category', v_reason_category),
    v_reason
  );

  INSERT INTO public.notifications(user_id, type, title, body, link)
  VALUES (
    p_user_id,
    'wallet_adjustment',
    'Wallet balance adjusted',
    'An administrator made a Wallet adjustment. Open your Wallet for the updated balance.',
    '/customer/wallet'
  );

  RETURN jsonb_build_object(
    'transaction_id', v_transaction_id,
    'topup_sen', v_after ->> 'topup_sen',
    'earnings_sen', v_after ->> 'earnings_sen'
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.claim_event_refund_review(p_refund uuid, p_actor uuid, p_version text, p_note text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  r public.refunds%ROWTYPE;
  e jsonb;
BEGIN
  IF coalesce(auth.role(), '') <> 'service_role'
     OR p_actor IS NULL
     OR NOT public.has_staff_permission(p_actor, 'admin.refunds.manage') THEN
    RAISE EXCEPTION 'super_admin_required';
  END IF;
  SELECT * INTO r FROM public.refunds WHERE id = p_refund FOR UPDATE;
  IF NOT FOUND OR r.status <> 'pending' THEN
    RAISE EXCEPTION 'refund_not_pending';
  END IF;
  -- Before the early return for ordinary orders. A guest order has no user_id and passes.
  IF EXISTS (SELECT 1 FROM public.orders o WHERE o.id = r.order_id AND o.user_id = p_actor) THEN
    RAISE EXCEPTION 'self_dealing';
  END IF;
  IF r.review_claimed_at IS NOT NULL AND r.review_claimed_by IS DISTINCT FROM p_actor THEN
    RAISE EXCEPTION 'refund_review_claimed';
  END IF;
  PERFORM id FROM public.orders WHERE id = r.order_id FOR UPDATE;
  e := app_private.event_refund_evidence(r.id);
  IF jsonb_array_length(e->'items') = 0 THEN
    RETURN jsonb_build_object('event', false);
  END IF;
  IF p_version IS NULL OR p_version IS DISTINCT FROM e->>'version' THEN
    RAISE EXCEPTION 'refund_evidence_changed';
  END IF;
  IF EXISTS(SELECT 1 FROM public.order_items WHERE order_id = r.order_id AND fulfil_status = 'fulfilled')
     AND length(btrim(coalesce(p_note, ''))) < 5 THEN
    RAISE EXCEPTION 'collected_refund_note_required';
  END IF;
  UPDATE public.refunds
     SET review_evidence_version = p_version,
         review_claimed_at = now(),
         review_claimed_by = p_actor,
         review_note = nullif(btrim(p_note), ''),
         updated_at = now()
   WHERE id = r.id;
  INSERT INTO public.audit_logs(actor_id, action, entity_type, entity_id, after_data, note)
  VALUES (p_actor, 'event_refund.review_claimed', 'refund', r.id, jsonb_build_object('evidenceVersion', p_version), p_note);
  RETURN jsonb_build_object('event', true, 'version', p_version);
END;
$function$;

CREATE OR REPLACE FUNCTION app_private.resolve_guest_affiliate_commission_review(p_attribution_id uuid, p_expected_version integer, p_decision text, p_admin_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_review public.affiliate_guest_commission_reviews%ROWTYPE;
  v_attribution public.affiliate_attributions%ROWTYPE;
  v_owner_id uuid;
BEGIN
  IF COALESCE(auth.role(), '') <> 'service_role' THEN
    RAISE EXCEPTION 'service_role_required' USING ERRCODE = '42501';
  END IF;
  IF p_decision NOT IN ('release', 'reject') OR p_admin_id IS NULL THEN
    RAISE EXCEPTION 'affiliate_review_input_invalid';
  END IF;
  SELECT * INTO v_attribution FROM public.affiliate_attributions WHERE id=p_attribution_id FOR UPDATE;
  IF NOT FOUND OR v_attribution.status <> 'pending' THEN
    RETURN jsonb_build_object('outcome', 'stale');
  END IF;
  SELECT * INTO v_review FROM public.affiliate_guest_commission_reviews
    WHERE attribution_id=p_attribution_id FOR UPDATE;
  IF NOT FOUND OR v_review.status <> 'pending' OR v_review.version <> p_expected_version THEN
    RETURN jsonb_build_object('outcome', 'stale');
  END IF;
  SELECT l.user_id INTO v_owner_id FROM public.affiliate_clicks c
    JOIN public.affiliate_links l ON l.id=c.link_id WHERE c.id=v_attribution.click_id;
  IF p_admin_id IS NOT NULL AND p_admin_id = v_owner_id THEN
    RAISE EXCEPTION 'self_dealing';
  END IF;
  UPDATE public.affiliate_guest_commission_reviews SET
    status = CASE p_decision WHEN 'release' THEN 'released' ELSE 'rejected' END,
    version = version + 1, decided_by = p_admin_id, decided_at = now()
  WHERE attribution_id = p_attribution_id;
  INSERT INTO public.affiliate_guest_commission_review_events(attribution_id,version,action,actor_id)
  VALUES (p_attribution_id,v_review.version + 1,CASE p_decision WHEN 'release' THEN 'released' ELSE 'rejected' END,p_admin_id);
  IF p_decision = 'reject' THEN
    UPDATE public.affiliate_attributions SET status='rejected', rejected_at=now(), rejected_by=p_admin_id
    WHERE id=p_attribution_id;
  END IF;
  RETURN jsonb_build_object('outcome', 'resolved', 'decision', p_decision,
    'version', v_review.version + 1, 'owner_id', v_owner_id, 'amount_rm', v_attribution.commission_amount);
END;
$function$;

CREATE OR REPLACE FUNCTION app_private.staff_review_vendor(p_vendor_id uuid, p_action text, p_reason text, p_override_missing_documents boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_actor_id UUID := auth.uid();
  v_vendor public.vendors%ROWTYPE;
  v_approval JSONB;
BEGIN
  IF v_actor_id IS NULL OR NOT public.has_staff_permission(v_actor_id, 'admin.vendor.manage') THEN
    RAISE EXCEPTION 'vendor_permission_required';
  END IF;
  IF p_action NOT IN ('approve', 'reject', 'request_information') THEN
    RAISE EXCEPTION 'vendor_review_action_invalid';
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
  IF v_vendor.status NOT IN ('pending', 'rejected') AND p_action <> 'request_information' THEN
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
      vendor_id, status, review_note, reviewed_by, reviewed_at, updated_at
    ) VALUES (
      p_vendor_id, 'needs_information', NULLIF(BTRIM(p_reason), ''), v_actor_id, NOW(), NOW()
    )
    ON CONFLICT (vendor_id) DO UPDATE SET
      status = EXCLUDED.status,
      review_note = EXCLUDED.review_note,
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
      jsonb_build_object('onboarding_status', 'needs_information'),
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
    vendor_id, status, review_note, reviewed_by, reviewed_at, updated_at
  ) VALUES (
    p_vendor_id, 'rejected', NULLIF(BTRIM(p_reason), ''), v_actor_id, NOW(), NOW()
  )
  ON CONFLICT (vendor_id) DO UPDATE SET
    status = EXCLUDED.status,
    review_note = EXCLUDED.review_note,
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
    jsonb_build_object('status', 'rejected'),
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

CREATE OR REPLACE FUNCTION app_private.staff_set_vendor_suspension(p_vendor_id uuid, p_action text, p_reason text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_actor_id UUID := auth.uid();
  v_vendor public.vendors%ROWTYPE;
  v_new_status TEXT;
BEGIN
  IF v_actor_id IS NULL OR NOT public.has_staff_permission(v_actor_id, 'admin.vendor.manage') THEN
    RAISE EXCEPTION 'vendor_permission_required';
  END IF;
  IF p_action NOT IN ('suspend', 'unsuspend') THEN
    RAISE EXCEPTION 'vendor_suspension_action_invalid';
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

  IF (p_action = 'suspend' AND v_vendor.status <> 'approved')
     OR (p_action = 'unsuspend' AND v_vendor.status <> 'suspended') THEN
    RAISE EXCEPTION 'vendor_invalid_state';
  END IF;

  v_new_status := CASE WHEN p_action = 'suspend' THEN 'suspended' ELSE 'approved' END;
  UPDATE public.vendors
     SET status = v_new_status,
         updated_at = NOW()
   WHERE id = p_vendor_id;

  INSERT INTO public.audit_logs (
    actor_id, action, entity_type, entity_id, before_data, after_data, note
  ) VALUES (
    v_actor_id,
    CASE WHEN p_action = 'suspend' THEN 'vendor.suspended' ELSE 'vendor.unsuspended' END,
    'vendor',
    p_vendor_id,
    jsonb_build_object('status', v_vendor.status),
    jsonb_build_object('status', v_new_status),
    NULLIF(LEFT(BTRIM(COALESCE(p_reason, '')), 500), '')
  );

  RETURN jsonb_build_object(
    'vendor_id', p_vendor_id,
    'previous_status', v_vendor.status,
    'status', v_new_status,
    'reason_recorded', NULLIF(BTRIM(p_reason), '') IS NOT NULL
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.set_vendor_fee_tier_pin(p_vendor_id uuid, p_actor_id uuid, p_pinned_rank integer, p_has_expected_pinned_rank boolean DEFAULT false, p_expected_pinned_rank integer DEFAULT NULL::integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_before public.vendors%ROWTYPE;
  v_after public.vendors%ROWTYPE;
BEGIN
  IF coalesce(auth.role(), '') <> 'service_role' THEN
    RAISE EXCEPTION 'service_role_required';
  END IF;
  IF p_actor_id IS NULL THEN
    RAISE EXCEPTION 'actor_required';
  END IF;
  IF p_pinned_rank IS NOT NULL AND p_pinned_rank NOT IN (1, 2, 3) THEN
    RAISE EXCEPTION 'invalid_fee_tier_rank';
  END IF;

  SELECT * INTO v_before FROM public.vendors WHERE id = p_vendor_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'vendor_not_found';
  END IF;
  -- Nobody reviews a vendor they own or manage.
  IF EXISTS (
    SELECT 1
      FROM public.vendors dealer
     WHERE dealer.id = p_vendor_id
       AND (dealer.owner_id = p_actor_id OR EXISTS (
         SELECT 1
           FROM public.outlet_managers dealer_manager
           JOIN public.outlets dealer_outlet ON dealer_outlet.id = dealer_manager.outlet_id
          WHERE dealer_outlet.vendor_id = dealer.id
            AND dealer_manager.user_id = p_actor_id
       ))
  ) THEN
    RAISE EXCEPTION 'self_dealing';
  END IF;
  IF p_has_expected_pinned_rank AND v_before.fee_tier_pinned IS DISTINCT FROM p_expected_pinned_rank THEN
    RAISE EXCEPTION 'fee_tier_changed';
  END IF;

  UPDATE public.vendors
  SET fee_tier_pinned = p_pinned_rank, updated_at = now()
  WHERE id = p_vendor_id
  RETURNING * INTO v_after;

  INSERT INTO public.audit_logs (actor_id, action, entity_type, entity_id, before_data, after_data)
  VALUES (
    p_actor_id,
    'vendor.fee_tier_pinned',
    'vendor',
    p_vendor_id,
    jsonb_build_object('pinnedRank', v_before.fee_tier_pinned),
    jsonb_build_object('pinnedRank', p_pinned_rank)
  );

  RETURN jsonb_build_object(
    'rank', v_after.fee_tier_rank,
    'pinnedRank', v_after.fee_tier_pinned,
    'salesSen', v_after.fee_tier_sales_sen::numeric,
    'evaluatedAt', v_after.fee_tier_evaluated_at
  );
END;
$function$;

CREATE OR REPLACE FUNCTION app_private.review_catalogue_item(p_entity_type text, p_entity_id uuid, p_expected_updated_at timestamp with time zone, p_action text, p_note text)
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

  INSERT INTO public.content_reviews(entity_type, entity_id, vendor_id, reviewer_id, action, note)
  VALUES (p_entity_type, p_entity_id, v_vendor_id, v_actor_id, v_review_status, nullif(btrim(p_note), ''))
  RETURNING id INTO v_review_id;

  INSERT INTO public.audit_logs(actor_id, action, entity_type, entity_id, before_data, after_data, note)
  VALUES (
    v_actor_id,
    'content.' || p_action,
    p_entity_type,
    p_entity_id,
    jsonb_build_object('review_status', coalesce(v_before->>'review_status', v_before->>'status')),
    jsonb_build_object('review_status', v_review_status, 'reviewed_at', v_reviewed_at),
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

CREATE OR REPLACE FUNCTION app_private.review_vendor_event_promotion(p_promotion_id uuid, p_action text, p_note text DEFAULT NULL::text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_from_status TEXT;
  v_to_status TEXT;
  v_starts_on DATE;
  v_ends_on DATE;
  v_max_concurrent INT;
  v_max_overlap INT;
BEGIN
  IF public.has_staff_permission(auth.uid(), 'admin.event_promotion.review') IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'admin_required';
  END IF;
  IF p_action NOT IN ('approve', 'reject', 'request_changes') THEN
    RAISE EXCEPTION 'invalid_action';
  END IF;
  IF p_action IN ('reject', 'request_changes') AND char_length(BTRIM(COALESCE(p_note, ''))) < 10 THEN
    RAISE EXCEPTION 'note_required';
  END IF;

  SELECT status, starts_on, ends_on INTO v_from_status, v_starts_on, v_ends_on
    FROM public.vendor_event_promotions
   WHERE id = p_promotion_id
     FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'not_found'; END IF;
  -- Nobody reviews a vendor they own or manage.
  IF EXISTS (
    SELECT 1
      FROM public.vendors dealer
     WHERE dealer.id = (SELECT p.vendor_id FROM public.vendor_event_promotions p WHERE p.id = p_promotion_id)
       AND (dealer.owner_id = auth.uid() OR EXISTS (
         SELECT 1
           FROM public.outlet_managers dealer_manager
           JOIN public.outlets dealer_outlet ON dealer_outlet.id = dealer_manager.outlet_id
          WHERE dealer_outlet.vendor_id = dealer.id
            AND dealer_manager.user_id = auth.uid()
       ))
  ) THEN
    RAISE EXCEPTION 'self_dealing';
  END IF;
  IF v_from_status != 'pending' THEN RAISE EXCEPTION 'not_pending'; END IF;

  IF p_action = 'approve' THEN
    IF v_starts_on < (now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date THEN RAISE EXCEPTION 'dates_passed'; END IF;
    PERFORM pg_advisory_xact_lock(hashtext('event_promotion_capacity'));

    SELECT COALESCE(value::INT, 4) INTO v_max_concurrent
      FROM public.platform_settings WHERE key = 'event_promotion.max_concurrent';
    v_max_concurrent := COALESCE(v_max_concurrent, 4);

    SELECT COALESCE(MAX(day_count), 0) INTO v_max_overlap
      FROM (
        SELECT COUNT(*) AS day_count
          FROM generate_series(v_starts_on, v_ends_on, interval '1 day') AS d(day)
          JOIN public.vendor_event_promotions p2
            ON p2.id <> p_promotion_id
           AND p2.status IN ('approved', 'paid')
           AND p2.starts_on <= d.day::date
           AND p2.ends_on >= d.day::date
         GROUP BY d.day
      ) counts;

    IF v_max_overlap >= v_max_concurrent THEN
      RAISE EXCEPTION 'capacity_exceeded';
    END IF;
  END IF;

  v_to_status := CASE p_action
    WHEN 'approve' THEN 'approved'
    WHEN 'reject' THEN 'rejected'
    ELSE 'changes_requested'
  END;

  UPDATE public.vendor_event_promotions
     SET status = v_to_status,
         reviewer_id = auth.uid(),
         reviewed_at = now(),
         rejection_reason = CASE WHEN p_action = 'reject' THEN BTRIM(p_note) ELSE NULL END,
         changes_requested_at = CASE WHEN p_action = 'request_changes' THEN now() ELSE NULL END,
         changes_requested_reason = CASE WHEN p_action = 'request_changes' THEN BTRIM(p_note) ELSE NULL END,
         updated_at = now()
   WHERE id = p_promotion_id;

  INSERT INTO public.vendor_event_promotion_review_events
    (promotion_id, from_status, to_status, action, actor_id, actor_role, note)
  VALUES
    (p_promotion_id, v_from_status, v_to_status, p_action, auth.uid(), 'admin', p_note);
END;
$function$;

CREATE OR REPLACE FUNCTION app_private.set_vendor_event_promotion_visibility(p_promotion_id uuid, p_action text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_from_status TEXT;
  v_starts_on DATE;
  v_ends_on DATE;
  v_to_status TEXT;
  v_max_concurrent INT;
  v_max_overlap INT;
BEGIN
  IF public.has_staff_permission(auth.uid(), 'admin.event_promotion.review') IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'admin_required';
  END IF;
  IF p_action NOT IN ('pause', 'resume') THEN
    RAISE EXCEPTION 'invalid_action';
  END IF;

  SELECT status, starts_on, ends_on INTO v_from_status, v_starts_on, v_ends_on
    FROM public.vendor_event_promotions
   WHERE id = p_promotion_id
     FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'not_found'; END IF;
  -- Nobody reviews a vendor they own or manage.
  IF EXISTS (
    SELECT 1
      FROM public.vendors dealer
     WHERE dealer.id = (SELECT p.vendor_id FROM public.vendor_event_promotions p WHERE p.id = p_promotion_id)
       AND (dealer.owner_id = auth.uid() OR EXISTS (
         SELECT 1
           FROM public.outlet_managers dealer_manager
           JOIN public.outlets dealer_outlet ON dealer_outlet.id = dealer_manager.outlet_id
          WHERE dealer_outlet.vendor_id = dealer.id
            AND dealer_manager.user_id = auth.uid()
       ))
  ) THEN
    RAISE EXCEPTION 'self_dealing';
  END IF;

  IF p_action = 'pause' THEN
    IF v_from_status != 'paid' THEN RAISE EXCEPTION 'not_paid'; END IF;
    v_to_status := 'paused';
  ELSE
    IF v_from_status != 'paused' THEN RAISE EXCEPTION 'not_paused'; END IF;
    IF v_ends_on < CURRENT_DATE THEN RAISE EXCEPTION 'promotion_ended'; END IF;

    PERFORM pg_advisory_xact_lock(hashtext('event_promotion_capacity'));

    SELECT COALESCE(value::INT, 4) INTO v_max_concurrent
      FROM public.platform_settings WHERE key = 'event_promotion.max_concurrent';
    v_max_concurrent := COALESCE(v_max_concurrent, 4);

    SELECT COALESCE(MAX(day_count), 0) INTO v_max_overlap
      FROM (
        SELECT COUNT(*) AS day_count
          FROM generate_series(v_starts_on, v_ends_on, interval '1 day') AS d(day)
          JOIN public.vendor_event_promotions p2
            ON p2.id <> p_promotion_id
           AND p2.status IN ('approved', 'paid')
           AND p2.starts_on <= d.day::date
           AND p2.ends_on >= d.day::date
         GROUP BY d.day
      ) counts;

    IF v_max_overlap >= v_max_concurrent THEN
      RAISE EXCEPTION 'capacity_exceeded';
    END IF;

    v_to_status := 'paid';
  END IF;

  UPDATE public.vendor_event_promotions
     SET status = v_to_status,
         updated_at = now()
   WHERE id = p_promotion_id;

  INSERT INTO public.vendor_event_promotion_review_events
    (promotion_id, from_status, to_status, action, actor_id, actor_role, note)
  VALUES
    (p_promotion_id, v_from_status, v_to_status, p_action, auth.uid(), 'admin', NULL);
END;
$function$;

CREATE OR REPLACE FUNCTION app_private.review_campaign_vendor_registration(p_registration_id uuid, p_action text, p_note text DEFAULT NULL::text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_from_status TEXT;
  v_to_status TEXT;
BEGIN
  PERFORM app_private.lock_event_campaign((SELECT campaign_id FROM public.promotion_campaign_vendors WHERE id=p_registration_id));
 IF p_action='approve' THEN PERFORM app_private.assert_event_location_open((SELECT event_location_id FROM public.promotion_campaign_vendors WHERE id=p_registration_id)); END IF;
  IF NOT public.has_staff_permission(auth.uid(), 'admin.promotion_campaign.manage') THEN
    RAISE EXCEPTION 'admin_required';
  END IF;
  IF p_action NOT IN ('approve', 'reject', 'request_changes') THEN
    RAISE EXCEPTION 'invalid_action';
  END IF;
  IF p_action IN ('reject', 'request_changes') AND char_length(BTRIM(COALESCE(p_note, ''))) < 10 THEN
    RAISE EXCEPTION 'note_required';
  END IF;

  SELECT status INTO v_from_status
    FROM public.promotion_campaign_vendors
   WHERE id = p_registration_id
     FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'not_found'; END IF;
  -- Nobody reviews a vendor they own or manage.
  IF EXISTS (
    SELECT 1
      FROM public.vendors dealer
     WHERE dealer.id = (SELECT r.vendor_id FROM public.promotion_campaign_vendors r WHERE r.id = p_registration_id)
       AND (dealer.owner_id = auth.uid() OR EXISTS (
         SELECT 1
           FROM public.outlet_managers dealer_manager
           JOIN public.outlets dealer_outlet ON dealer_outlet.id = dealer_manager.outlet_id
          WHERE dealer_outlet.vendor_id = dealer.id
            AND dealer_manager.user_id = auth.uid()
       ))
  ) THEN
    RAISE EXCEPTION 'self_dealing';
  END IF;
  IF v_from_status != 'pending' THEN RAISE EXCEPTION 'not_pending'; END IF;

  v_to_status := CASE p_action
    WHEN 'approve' THEN 'approved'
    WHEN 'reject' THEN 'rejected'
    ELSE 'changes_requested'
  END;

  UPDATE public.promotion_campaign_vendors
     SET status = v_to_status,
         reviewer_id = auth.uid(),
         reviewed_at = now(),
         rejection_reason = CASE WHEN p_action = 'reject' THEN BTRIM(p_note) ELSE NULL END,
         changes_requested_at = CASE WHEN p_action = 'request_changes' THEN now() ELSE NULL END,
         changes_requested_reason = CASE WHEN p_action = 'request_changes' THEN BTRIM(p_note) ELSE NULL END,
         updated_at = now()
   WHERE id = p_registration_id;

  INSERT INTO public.promotion_campaign_vendor_review_events
    (registration_id, from_status, to_status, action, actor_id, actor_role, note)
  VALUES
    (p_registration_id, v_from_status, v_to_status, p_action, auth.uid(), 'admin', p_note);
END;
$function$;

CREATE OR REPLACE FUNCTION app_private.review_campaign_vendor_registration_with_stall(p_registration_id uuid, p_action text, p_note text, p_expected_updated_at timestamp with time zone, p_stall_number text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE r public.promotion_campaign_vendors%ROWTYPE;
BEGIN
  IF auth.uid() IS NULL OR NOT public.has_staff_permission(auth.uid(),'admin.promotion_campaign.manage') THEN RAISE EXCEPTION 'admin_required'; END IF;
  IF p_action IS NULL OR p_action NOT IN ('approve','reject','request_changes') THEN RAISE EXCEPTION 'invalid_action'; END IF;
  SELECT * INTO r FROM public.promotion_campaign_vendors WHERE id=p_registration_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'not_found'; END IF;
  -- Nobody reviews a vendor they own or manage.
  IF EXISTS (
    SELECT 1
      FROM public.vendors dealer
     WHERE dealer.id = r.vendor_id
       AND (dealer.owner_id = auth.uid() OR EXISTS (
         SELECT 1
           FROM public.outlet_managers dealer_manager
           JOIN public.outlets dealer_outlet ON dealer_outlet.id = dealer_manager.outlet_id
          WHERE dealer_outlet.vendor_id = dealer.id
            AND dealer_manager.user_id = auth.uid()
       ))
  ) THEN
    RAISE EXCEPTION 'self_dealing';
  END IF;
  PERFORM app_private.lock_event_campaign(r.campaign_id);
  SELECT * INTO r FROM public.promotion_campaign_vendors WHERE id=p_registration_id FOR UPDATE;
  IF r.status<>'pending' THEN RAISE EXCEPTION 'not_pending'; END IF;
  IF p_action='approve' THEN
    IF p_expected_updated_at IS NULL OR r.updated_at IS DISTINCT FROM p_expected_updated_at THEN RAISE EXCEPTION 'event_change_stale'; END IF;
    UPDATE public.promotion_campaign_vendors SET stall_number=nullif(btrim(p_stall_number),''),status='approved',
      reviewer_id=auth.uid(),reviewed_at=clock_timestamp(),rejection_reason=NULL,changes_requested_reason=NULL,
      changes_requested_at=NULL,updated_at=clock_timestamp() WHERE id=r.id;
    INSERT INTO public.promotion_campaign_vendor_review_events(registration_id,from_status,to_status,action,actor_id,actor_role,note)
      VALUES(r.id,'pending','approved','approve',auth.uid(),'admin',p_note);
  ELSE
    PERFORM public.review_campaign_vendor_registration(r.id,p_action,p_note);
  END IF;
  RETURN jsonb_build_object('ok',true,'notificationQueued',p_action='approve');
END; $function$;

CREATE OR REPLACE FUNCTION app_private.change_campaign_vendor_stall(p_registration_id uuid, p_expected_updated_at timestamp with time zone, p_stall_number text, p_reason text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE r public.promotion_campaign_vendors%ROWTYPE; changed boolean;
BEGIN
  IF auth.uid() IS NULL OR NOT public.has_staff_permission(auth.uid(),'admin.promotion_campaign.manage') THEN RAISE EXCEPTION 'promotion_campaign_permission_required'; END IF;
  IF nullif(btrim(p_stall_number),'') IS NULL OR char_length(btrim(p_stall_number))>40 THEN RAISE EXCEPTION 'invalid_stall_number'; END IF;
  SELECT * INTO r FROM public.promotion_campaign_vendors WHERE id=p_registration_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'not_found'; END IF;
  -- Nobody reviews a vendor they own or manage.
  IF EXISTS (
    SELECT 1
      FROM public.vendors dealer
     WHERE dealer.id = r.vendor_id
       AND (dealer.owner_id = auth.uid() OR EXISTS (
         SELECT 1
           FROM public.outlet_managers dealer_manager
           JOIN public.outlets dealer_outlet ON dealer_outlet.id = dealer_manager.outlet_id
          WHERE dealer_outlet.vendor_id = dealer.id
            AND dealer_manager.user_id = auth.uid()
       ))
  ) THEN
    RAISE EXCEPTION 'self_dealing';
  END IF;
  PERFORM app_private.lock_event_campaign(r.campaign_id);
  SELECT * INTO r FROM public.promotion_campaign_vendors WHERE id=p_registration_id FOR UPDATE;
  IF r.status<>'approved' THEN RAISE EXCEPTION 'not_editable'; END IF;
  IF NOT EXISTS(SELECT 1 FROM public.promotion_campaigns WHERE id=r.campaign_id AND status IN ('approved','paused') AND ends_at>clock_timestamp()) THEN RAISE EXCEPTION 'campaign_not_open'; END IF;
  IF p_expected_updated_at IS NULL OR r.updated_at IS DISTINCT FROM p_expected_updated_at THEN RAISE EXCEPTION 'event_change_stale'; END IF;
  changed:=lower(btrim(r.stall_number))<>lower(btrim(p_stall_number));
  IF NOT changed THEN RETURN jsonb_build_object('stallNumber',r.stall_number,'updatedAt',r.updated_at,'notificationQueued',false); END IF;
  PERFORM set_config('mywisata.event_change_reason',coalesce(btrim(p_reason),''),true);
  UPDATE public.promotion_campaign_vendors SET stall_number=btrim(p_stall_number),updated_at=clock_timestamp() WHERE id=r.id RETURNING * INTO r;
  PERFORM set_config('mywisata.event_change_reason','',true);
  RETURN jsonb_build_object('stallNumber',r.stall_number,'updatedAt',r.updated_at,'notificationQueued',true);
END; $function$;

CREATE OR REPLACE FUNCTION app_private.claim_vendor_recommendation(p_token_hash text, p_business_name text, p_legal_business_name text, p_description text, p_category_id uuid, p_outlet_name text, p_contact_email text, p_contact_phone text, p_business_address text, p_latitude double precision, p_longitude double precision)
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
$function$;

CREATE OR REPLACE FUNCTION app_private.resubmit_vendor_event_promotion(p_promotion_id uuid, p_title text, p_details text, p_starts_on date, p_ends_on date, p_poster_url text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_vendor_id UUID;
  v_from_status TEXT;
  v_is_owner BOOLEAN;
BEGIN
  SELECT vendor_id, status INTO v_vendor_id, v_from_status
    FROM public.vendor_event_promotions
   WHERE id = p_promotion_id
     FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'not_found'; END IF;
  IF v_from_status NOT IN ('changes_requested', 'approved') THEN RAISE EXCEPTION 'not_editable'; END IF;

  SELECT EXISTS (
    SELECT 1 FROM public.vendors v WHERE v.id = v_vendor_id AND v.owner_id = auth.uid() AND v.status = 'approved'
  ) INTO v_is_owner;
  IF NOT v_is_owner THEN RAISE EXCEPTION 'forbidden'; END IF;
  IF p_starts_on < (now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date THEN RAISE EXCEPTION 'dates_passed'; END IF;
  -- The dates decide the fee, so they stay fixed while a card payment is open.
  IF EXISTS (
    SELECT 1 FROM public.vendor_event_promotions p
     WHERE p.id = p_promotion_id AND p.pending_checkout_session_id IS NOT NULL
  ) THEN
    RAISE EXCEPTION 'payment_in_progress';
  END IF;

  UPDATE public.vendor_event_promotions
     SET title = p_title,
         details = p_details,
         starts_on = p_starts_on,
         ends_on = p_ends_on,
         poster_url = p_poster_url,
         status = 'pending',
         reviewer_id = NULL,
         reviewed_at = NULL,
         rejection_reason = NULL,
         changes_requested_at = NULL,
         changes_requested_reason = NULL,
         amount_sen = NULL,
         payment_method = NULL,
         stripe_checkout_session_id = NULL,
         paid_at = NULL,
         updated_at = now()
   WHERE id = p_promotion_id;

  INSERT INTO public.vendor_event_promotion_review_events
    (promotion_id, from_status, to_status, action, actor_id, actor_role, note)
  VALUES
    (p_promotion_id, v_from_status, 'pending', 'resubmit', auth.uid(), 'vendor', NULL);
END;
$function$;

CREATE OR REPLACE FUNCTION app_private.pay_vendor_event_promotion_from_wallet(p_promotion_id uuid)
 RETURNS bigint
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_vendor_id UUID;
  v_starts_on DATE;
  v_ends_on DATE;
  v_status TEXT;
  v_is_owner BOOLEAN;
  v_cost_per_day_sen BIGINT;
  v_days BIGINT;
  v_amount_sen BIGINT;
  v_wallet RECORD;
BEGIN
  SELECT vendor_id, starts_on, ends_on, status
    INTO v_vendor_id, v_starts_on, v_ends_on, v_status
    FROM public.vendor_event_promotions
   WHERE id = p_promotion_id
     FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'not_found'; END IF;
  IF v_status != 'approved' THEN RAISE EXCEPTION 'not_payable'; END IF;
  IF v_starts_on < (now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date THEN RAISE EXCEPTION 'dates_passed'; END IF;

  SELECT EXISTS (
    SELECT 1 FROM public.vendors v WHERE v.id = v_vendor_id AND v.owner_id = auth.uid() AND v.status = 'approved'
  ) INTO v_is_owner;
  IF NOT v_is_owner THEN RAISE EXCEPTION 'forbidden'; END IF;

  SELECT COALESCE(value::BIGINT, 10000) INTO v_cost_per_day_sen
    FROM public.platform_settings WHERE key = 'event_promotion.cost_per_day_sen';
  v_days := (v_ends_on - v_starts_on) + 1;
  v_amount_sen := v_days * COALESCE(v_cost_per_day_sen, 10000);

  SELECT * INTO v_wallet FROM public.wallets WHERE user_id = auth.uid() FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'wallet_not_found'; END IF;
  IF v_wallet.earnings_sen < v_amount_sen THEN RAISE EXCEPTION 'insufficient_earnings'; END IF;

  UPDATE public.wallets
     SET earnings_sen = earnings_sen - v_amount_sen,
         updated_at = now()
   WHERE id = v_wallet.id;

  INSERT INTO public.wallet_transactions(user_id, wallet_id, type, amount_sen, bucket, direction, note)
  VALUES (auth.uid(), v_wallet.id, 'event_promotion_payment', v_amount_sen, 'earnings', 'debit',
    'Event promotion fee — ' || v_days || ' day(s)');

  UPDATE public.vendor_event_promotions
     SET status = 'paid',
         amount_sen = v_amount_sen,
         payment_method = 'wallet',
         paid_at = now(),
         updated_at = now()
   WHERE id = p_promotion_id;

  INSERT INTO public.vendor_event_promotion_review_events
    (promotion_id, from_status, to_status, action, actor_id, actor_role, note)
  VALUES
    (p_promotion_id, 'approved', 'paid', 'pay', auth.uid(), 'vendor', 'Paid from wallet earnings');

  INSERT INTO public.audit_logs(actor_id, action, entity_type, entity_id, before_data, after_data, note)
  VALUES (
    auth.uid(), 'event_promotion.paid', 'vendor_event_promotion', p_promotion_id,
    jsonb_build_object('status', 'approved'),
    jsonb_build_object('status', 'paid', 'amount_sen', v_amount_sen, 'payment_method', 'wallet'),
    'Vendor paid event promotion fee from wallet earnings'
  );

  RETURN v_amount_sen;
END;
$function$;

CREATE OR REPLACE FUNCTION app_private.save_event_pickup_slot(p_registration_id uuid, p_slot_id uuid, p_slot_date date, p_starts_at time without time zone, p_ends_at time without time zone, p_capacity integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_reg public.promotion_campaign_vendors%ROWTYPE;
  v_location public.promotion_campaign_locations%ROWTYPE;
  v_slot public.promotion_campaign_pickup_slots%ROWTYPE;
BEGIN
  PERFORM app_private.assert_event_location_open((SELECT event_location_id FROM public.promotion_campaign_vendors WHERE id=p_registration_id));
  SELECT * INTO v_reg FROM public.promotion_campaign_vendors WHERE id = p_registration_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'not_found'; END IF;
  IF NOT public.can_manage_vendor_events(v_reg.vendor_id) THEN RAISE EXCEPTION 'forbidden'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.vendors v WHERE v.id = v_reg.vendor_id AND v.status = 'approved') THEN
    RAISE EXCEPTION 'forbidden';
  END IF;
  IF v_reg.status NOT IN ('pending', 'approved') THEN RAISE EXCEPTION 'not_editable'; END IF;

  SELECT * INTO v_location FROM public.promotion_campaign_locations WHERE id = v_reg.event_location_id;
  IF p_starts_at IS NULL OR p_ends_at IS NULL OR p_ends_at <= p_starts_at
     OR p_capacity IS NULL OR p_capacity NOT BETWEEN 1 AND 10000 THEN
    RAISE EXCEPTION 'pickup_slot_invalid';
  END IF;
  IF p_starts_at < v_location.opens_at OR p_ends_at > v_location.closes_at THEN
    RAISE EXCEPTION 'pickup_slot_outside_hours';
  END IF;
  IF p_slot_date IS NOT NULL AND (p_slot_date < v_location.starts_on OR p_slot_date > v_location.ends_on) THEN
    RAISE EXCEPTION 'pickup_slot_outside_dates';
  END IF;

  BEGIN
    IF p_slot_id IS NULL THEN
      INSERT INTO public.promotion_campaign_pickup_slots (registration_id, slot_date, starts_at, ends_at, capacity)
      VALUES (p_registration_id, p_slot_date, p_starts_at, p_ends_at, p_capacity)
      RETURNING * INTO v_slot;
    ELSE
      UPDATE public.promotion_campaign_pickup_slots
         SET slot_date = p_slot_date, starts_at = p_starts_at, ends_at = p_ends_at, capacity = p_capacity, updated_at = now()
       WHERE id = p_slot_id AND registration_id = p_registration_id
       RETURNING * INTO v_slot;
      IF NOT FOUND THEN RAISE EXCEPTION 'not_found'; END IF;
    END IF;
  EXCEPTION WHEN unique_violation THEN
    RAISE EXCEPTION 'pickup_slot_duplicate';
  END;

  RETURN to_jsonb(v_slot);
END;
$function$;

CREATE OR REPLACE FUNCTION app_private.delete_event_pickup_slot(p_slot_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_vendor_id UUID;
BEGIN
  PERFORM app_private.lock_event_campaign((SELECT r.campaign_id FROM public.promotion_campaign_pickup_slots s JOIN public.promotion_campaign_vendors r ON r.id=s.registration_id WHERE s.id=p_slot_id));
  SELECT reg.vendor_id INTO v_vendor_id
    FROM public.promotion_campaign_pickup_slots s
    JOIN public.promotion_campaign_vendors reg ON reg.id = s.registration_id
   WHERE s.id = p_slot_id
     FOR UPDATE OF s;
  IF NOT FOUND THEN RAISE EXCEPTION 'not_found'; END IF;
  IF NOT public.can_manage_vendor_events(v_vendor_id) THEN RAISE EXCEPTION 'forbidden'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.vendors v WHERE v.id = v_vendor_id AND v.status = 'approved') THEN
    RAISE EXCEPTION 'forbidden';
  END IF;
  -- Customers already hold this slot: keep it so their pickup time stays valid.
  IF EXISTS (
    SELECT 1 FROM public.checkout_reservations r
      JOIN public.checkout_sessions s ON s.id = r.checkout_session_id
     WHERE r.kind = 'event' AND r.pickup_slot_id = p_slot_id
       AND (r.status = 'committed' OR (r.status = 'held' AND s.expires_at > now()))
  ) THEN
    RAISE EXCEPTION 'pickup_slot_in_use';
  END IF;
  DELETE FROM public.promotion_campaign_pickup_slots WHERE id = p_slot_id;
END;
$function$;

CREATE OR REPLACE FUNCTION app_private.submit_campaign_vendor_registration(p_location_id uuid, p_vendor_id uuid, p_stall_number text, p_stall_description text, p_stall_poster_url text, p_products jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_is_owner BOOLEAN;
  v_location public.promotion_campaign_locations%ROWTYPE;
  v_campaign public.promotion_campaigns%ROWTYPE;
  v_registration_id UUID;
BEGIN
  PERFORM app_private.assert_event_location_open(p_location_id);
  SELECT EXISTS (
    SELECT 1 FROM public.vendors v WHERE v.id = p_vendor_id AND v.owner_id = auth.uid() AND v.status = 'approved'
  ) OR EXISTS (
    SELECT 1 FROM public.outlet_managers om
    JOIN public.outlets o ON o.id = om.outlet_id
    JOIN public.vendors mv ON mv.id = o.vendor_id AND mv.status = 'approved'
   WHERE om.user_id = auth.uid() AND o.vendor_id = p_vendor_id
  ) INTO v_is_owner;
  IF NOT v_is_owner THEN RAISE EXCEPTION 'forbidden'; END IF;

  SELECT * INTO v_location FROM public.promotion_campaign_locations WHERE id = p_location_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'campaign_not_found'; END IF;
  SELECT * INTO v_campaign FROM public.promotion_campaigns WHERE id = v_location.campaign_id;
  IF v_campaign.status <> 'approved' OR v_campaign.ends_at <= now()
     OR v_location.ends_on < (now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date THEN
    RAISE EXCEPTION 'campaign_not_open';
  END IF;

  IF char_length(btrim(COALESCE(p_stall_number, ''))) > 40 THEN RAISE EXCEPTION 'invalid_stall_number'; END IF;
  IF char_length(btrim(COALESCE(p_stall_description, ''))) NOT BETWEEN 10 AND 2000 THEN RAISE EXCEPTION 'invalid_stall_description'; END IF;
  IF p_stall_poster_url IS NULL OR btrim(p_stall_poster_url) = '' THEN RAISE EXCEPTION 'poster_required'; END IF;

  IF EXISTS (SELECT 1 FROM public.promotion_campaign_vendors WHERE event_location_id = p_location_id AND vendor_id = p_vendor_id) THEN
    RAISE EXCEPTION 'already_registered';
  END IF;

  INSERT INTO public.promotion_campaign_vendors
    (campaign_id, event_location_id, vendor_id, submitted_by, stall_number, stall_description, stall_poster_url)
  VALUES
    (v_location.campaign_id, p_location_id, p_vendor_id, auth.uid(), btrim(p_stall_number), btrim(p_stall_description), p_stall_poster_url)
  RETURNING id INTO v_registration_id;

  PERFORM public.write_campaign_listings(v_registration_id, p_vendor_id, p_products);

  INSERT INTO public.promotion_campaign_vendor_review_events
    (registration_id, from_status, to_status, action, actor_id, actor_role, note)
  VALUES
    (v_registration_id, 'none', 'pending', 'submit', auth.uid(), 'vendor', NULL);

  RETURN v_registration_id;
END;
$function$;

CREATE OR REPLACE FUNCTION app_private.resubmit_campaign_vendor_registration(p_registration_id uuid, p_stall_number text, p_stall_description text, p_stall_poster_url text, p_products jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_vendor_id UUID;
  v_from_status TEXT;
  v_is_owner BOOLEAN;
BEGIN
  PERFORM app_private.assert_event_location_open((SELECT event_location_id FROM public.promotion_campaign_vendors WHERE id=p_registration_id));
  SELECT vendor_id, status INTO v_vendor_id, v_from_status
    FROM public.promotion_campaign_vendors
   WHERE id = p_registration_id
     FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'not_found'; END IF;
  IF v_from_status <> 'changes_requested' THEN RAISE EXCEPTION 'not_editable'; END IF;

  SELECT EXISTS (
    SELECT 1 FROM public.vendors v WHERE v.id = v_vendor_id AND v.owner_id = auth.uid()
  ) OR EXISTS (
    SELECT 1 FROM public.outlet_managers om
    JOIN public.outlets o ON o.id = om.outlet_id
   WHERE om.user_id = auth.uid() AND o.vendor_id = v_vendor_id
  ) INTO v_is_owner;
  IF NOT v_is_owner THEN RAISE EXCEPTION 'forbidden'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.vendors v WHERE v.id = v_vendor_id AND v.status = 'approved') THEN
    RAISE EXCEPTION 'forbidden';
  END IF;

  IF char_length(btrim(COALESCE(p_stall_number, ''))) > 40 THEN RAISE EXCEPTION 'invalid_stall_number'; END IF;
  IF char_length(btrim(COALESCE(p_stall_description, ''))) NOT BETWEEN 10 AND 2000 THEN RAISE EXCEPTION 'invalid_stall_description'; END IF;
  IF p_stall_poster_url IS NULL OR btrim(p_stall_poster_url) = '' THEN RAISE EXCEPTION 'poster_required'; END IF;

  UPDATE public.promotion_campaign_vendors
     SET stall_number = btrim(p_stall_number),
         stall_description = btrim(p_stall_description),
         stall_poster_url = p_stall_poster_url,
         status = 'pending',
         reviewer_id = NULL,
         reviewed_at = NULL,
         rejection_reason = NULL,
         changes_requested_at = NULL,
         changes_requested_reason = NULL,
         updated_at = now()
   WHERE id = p_registration_id;

  DELETE FROM public.promotion_campaign_vendor_products WHERE registration_id = p_registration_id;
  PERFORM public.write_campaign_listings(p_registration_id, v_vendor_id, p_products);

  INSERT INTO public.promotion_campaign_vendor_review_events
    (registration_id, from_status, to_status, action, actor_id, actor_role, note)
  VALUES
    (p_registration_id, v_from_status, 'pending', 'resubmit', auth.uid(), 'vendor', NULL);
END;
$function$;

CREATE OR REPLACE FUNCTION app_private.update_campaign_listing(p_listing_id uuid, p_daily_quantity integer, p_active boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_vendor_id UUID;
  v_status TEXT;
  v_listing public.promotion_campaign_vendor_products%ROWTYPE;
BEGIN
 PERFORM app_private.lock_event_campaign((SELECT r.campaign_id FROM public.promotion_campaign_vendor_products p JOIN public.promotion_campaign_vendors r ON r.id=p.registration_id WHERE p.id=p_listing_id));
  SELECT reg.vendor_id, reg.status INTO v_vendor_id, v_status
    FROM public.promotion_campaign_vendor_products vp
    JOIN public.promotion_campaign_vendors reg ON reg.id = vp.registration_id
   WHERE vp.id = p_listing_id
     FOR UPDATE OF vp;
  IF NOT FOUND THEN RAISE EXCEPTION 'not_found'; END IF;

  IF NOT (
    EXISTS (SELECT 1 FROM public.vendors v WHERE v.id = v_vendor_id AND v.owner_id = auth.uid())
    OR EXISTS (
      SELECT 1 FROM public.outlet_managers om
      JOIN public.outlets o ON o.id = om.outlet_id
     WHERE om.user_id = auth.uid() AND o.vendor_id = v_vendor_id
    )
  ) THEN
    RAISE EXCEPTION 'forbidden';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.vendors v WHERE v.id = v_vendor_id AND v.status = 'approved') THEN
    RAISE EXCEPTION 'forbidden';
  END IF;

  IF v_status NOT IN ('pending', 'approved') THEN RAISE EXCEPTION 'not_editable'; END IF;
  IF p_daily_quantity IS NULL OR p_daily_quantity NOT BETWEEN 0 AND 10000 OR p_active IS NULL THEN
    RAISE EXCEPTION 'invalid_product_entry';
  END IF;

  UPDATE public.promotion_campaign_vendor_products
     SET daily_quantity = p_daily_quantity, active = p_active, updated_at = now()
   WHERE id = p_listing_id
   RETURNING * INTO v_listing;

  RETURN to_jsonb(v_listing);
END;
$function$;

CREATE OR REPLACE FUNCTION public.apply_external_reservation(p_source_id uuid, p_external_booking_id text, p_slot_id uuid, p_quantity integer, p_action text, p_guest_name text DEFAULT NULL::text, p_guest_email text DEFAULT NULL::text, p_payload jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_source public.external_booking_sources%ROWTYPE;
  v_existing public.external_reservations%ROWTYPE;
  v_slot public.booking_slots%ROWTYPE;
  v_res_id UUID;
BEGIN
  SELECT * INTO v_source FROM public.external_booking_sources WHERE id = p_source_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'source_not_found';
  END IF;

  SELECT * INTO v_existing
    FROM public.external_reservations
   WHERE source_id = p_source_id AND external_booking_id = p_external_booking_id
   FOR UPDATE;

  IF p_action = 'cancel' THEN
    IF NOT FOUND THEN
      RETURN jsonb_build_object('success', true, 'action', 'noop_not_found');
    END IF;

    IF v_existing.external_status = 'cancelled' THEN
      RETURN jsonb_build_object('success', true, 'action', 'already_cancelled');
    END IF;

    IF v_existing.conflict_status = 'none' THEN
      SELECT * INTO v_slot FROM public.booking_slots WHERE id = v_existing.slot_id FOR UPDATE;
      IF FOUND THEN
        UPDATE public.booking_slots
           SET booked = GREATEST(0, booked - v_existing.quantity),
               status = CASE WHEN booked - v_existing.quantity < capacity THEN 'available' ELSE status END
         WHERE id = v_existing.slot_id;

        INSERT INTO public.sync_outbox(aggregate_type, aggregate_id, event_type, payload)
        VALUES ('slot_capacity', v_existing.slot_id, 'slot.cancelled', jsonb_build_object(
          'slot_id', v_existing.slot_id,
          'freed_quantity', v_existing.quantity,
          'external_booking_id', p_external_booking_id
        ));
      END IF;
    END IF;

    UPDATE public.external_reservations
       SET external_status = 'cancelled',
           updated_at = now()
     WHERE id = v_existing.id;

    RETURN jsonb_build_object('success', true, 'action', 'cancelled', 'reservation_id', v_existing.id);
  END IF;

  -- Default action: 'book' / 'create'
  IF FOUND THEN
    IF v_existing.external_status = 'confirmed' THEN
      RETURN jsonb_build_object('success', true, 'action', 'already_confirmed', 'reservation_id', v_existing.id);
    END IF;
  END IF;

  -- Lock target slot
  SELECT * INTO v_slot FROM public.booking_slots WHERE id = p_slot_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'slot_not_found';
  END IF;
  -- A source books only its own outlet, and only its own product when it names one.
  IF v_slot.outlet_id IS DISTINCT FROM v_source.outlet_id
     OR (v_source.product_id IS NOT NULL AND v_slot.product_id IS DISTINCT FROM v_source.product_id) THEN
    RAISE EXCEPTION 'slot_not_in_source';
  END IF;

  IF v_slot.status = 'cancelled' THEN
    RAISE EXCEPTION 'slot_cancelled';
  END IF;

  -- CAPACITY AUTHORITY: Never allow external system to exceed slot capacity.
  IF v_slot.booked + p_quantity > v_slot.capacity THEN
    INSERT INTO public.external_reservations (
      source_id, slot_id, external_booking_id, external_status,
      quantity, guest_name, guest_email, conflict_status, payload
    ) VALUES (
      p_source_id, p_slot_id, p_external_booking_id, 'confirmed',
      p_quantity, p_guest_name, p_guest_email, 'overbooked', p_payload
    )
    ON CONFLICT (source_id, external_booking_id) DO UPDATE
      SET external_status = 'confirmed', conflict_status = 'overbooked', updated_at = now()
    RETURNING id INTO v_res_id;

    RETURN jsonb_build_object(
      'success', false,
      'conflict', 'overbooked',
      'reservation_id', v_res_id,
      'capacity', v_slot.capacity,
      'booked', v_slot.booked,
      'requested', p_quantity
    );
  END IF;

  -- Normal path: capacity available
  UPDATE public.booking_slots
     SET booked = booked + p_quantity,
         status = CASE WHEN booked + p_quantity >= capacity THEN 'full' ELSE status END
   WHERE id = p_slot_id;

  INSERT INTO public.external_reservations (
    source_id, slot_id, external_booking_id, external_status,
    quantity, guest_name, guest_email, conflict_status, payload
  ) VALUES (
    p_source_id, p_slot_id, p_external_booking_id, 'confirmed',
    p_quantity, p_guest_name, p_guest_email, 'none', p_payload
  )
  ON CONFLICT (source_id, external_booking_id) DO UPDATE
    SET external_status = 'confirmed', conflict_status = 'none', updated_at = now()
  RETURNING id INTO v_res_id;

  INSERT INTO public.sync_outbox(aggregate_type, aggregate_id, event_type, payload)
  VALUES ('slot_capacity', p_slot_id, 'slot.booked', jsonb_build_object(
    'slot_id', p_slot_id,
    'booked', v_slot.booked + p_quantity,
    'capacity', v_slot.capacity,
    'external_booking_id', p_external_booking_id
  ));

  RETURN jsonb_build_object(
    'success', true,
    'action', 'confirmed',
    'reservation_id', v_res_id,
    'slot_id', p_slot_id,
    'booked', v_slot.booked + p_quantity,
    'capacity', v_slot.capacity
  );
END;
$function$;

-- Unchanged access, stated here for the recreated public functions.
REVOKE ALL ON FUNCTION public.claim_event_refund_review(uuid, uuid, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_event_refund_review(uuid, uuid, text, text) TO service_role;
REVOKE ALL ON FUNCTION public.set_vendor_fee_tier_pin(uuid, uuid, integer, boolean, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.set_vendor_fee_tier_pin(uuid, uuid, integer, boolean, integer) TO service_role;
REVOKE ALL ON FUNCTION public.apply_external_reservation(uuid, text, uuid, integer, text, text, text, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.apply_external_reservation(uuid, text, uuid, integer, text, text, text, jsonb) TO service_role;
