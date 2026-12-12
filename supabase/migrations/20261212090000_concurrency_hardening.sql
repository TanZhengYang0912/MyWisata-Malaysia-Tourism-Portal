-- Concurrency hardening migration (P0 + P1):
-- 1. Guest subject ip_hash tracking & per-IP active unpaid hold counter (excluding caller's own guest subject for safe idempotent retries).
-- 2. Durable Stripe Checkout creation state machine (begin_stripe_checkout / complete_stripe_checkout) with persisted provider_expires_at for retry-safe Stripe idempotencyKey and dedicated provider_session_expired_at column for cron/webhook cleanup.
-- 3. Independent service_role single-flight bounded lazy reclaim RPC (reclaim_expired_holds_for_checkout) avoiding auth.uid() failures, lock-order deadlocks, and buyer-rollback amplification.
-- 4. Non-blocking per-session fault-isolated expire_checkout_sessions() with checkout-owner advisory lock ordering.
-- 5. Canonical upfront resource lock ordering in checkout_transaction_core and same-slot guard + deterministic slot lock ordering in reschedule_booking_core.
-- 6. Re-enable idempotent automatic compensation refund for checkout_hold_expired on Stripe/simulator payments.
-- 7. Bounded voucher claim over-issue (3x max_uses) while keeping atomic redemption hard-capped at max_uses.

-- ---------------------------------------------------------------------------
-- 1. Guest IP hash tracking for per-IP active unpaid hold limits
-- ---------------------------------------------------------------------------
ALTER TABLE public.guest_checkout_subjects
  ADD COLUMN IF NOT EXISTS ip_hash TEXT;

CREATE INDEX IF NOT EXISTS idx_guest_checkout_subjects_ip_hash
  ON public.guest_checkout_subjects(ip_hash)
  WHERE ip_hash IS NOT NULL AND revoked_at IS NULL;

CREATE OR REPLACE FUNCTION public.count_active_guest_checkouts_by_ip(
  p_ip_hash TEXT,
  p_exclude_guest_subject_id UUID DEFAULT NULL
) RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_count INTEGER := 0;
BEGIN
  IF COALESCE(auth.role(), '') <> 'service_role'
     AND COALESCE(auth.jwt() ->> 'role', '') <> 'service_role' THEN
    RAISE EXCEPTION 'service_role_required';
  END IF;
  IF NULLIF(BTRIM(COALESCE(p_ip_hash, '')), '') IS NULL THEN
    RETURN 0;
  END IF;

  SELECT COUNT(DISTINCT cs.id)::INTEGER
    INTO v_count
    FROM public.checkout_sessions cs
    JOIN public.guest_checkout_subjects gs ON gs.id = cs.guest_subject_id
   WHERE gs.ip_hash = p_ip_hash
     AND gs.revoked_at IS NULL
     AND cs.user_id IS NULL
     AND (p_exclude_guest_subject_id IS NULL OR cs.guest_subject_id <> p_exclude_guest_subject_id)
     AND cs.status IN ('pending_payment', 'requires_action')
     AND cs.expires_at > NOW();

  RETURN COALESCE(v_count, 0);
END;
$$;

REVOKE ALL ON FUNCTION public.count_active_guest_checkouts_by_ip(TEXT, UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.count_active_guest_checkouts_by_ip(TEXT, UUID) TO service_role;

-- ---------------------------------------------------------------------------
-- 2. Durable Stripe Checkout creation state machine + expiry tracking columns
-- ---------------------------------------------------------------------------
ALTER TABLE public.payments
  ADD COLUMN IF NOT EXISTS provider_expires_at BIGINT,
  ADD COLUMN IF NOT EXISTS provider_session_expired_at TIMESTAMPTZ;

CREATE INDEX IF NOT EXISTS idx_payments_stripe_expired_cleanup
  ON public.payments(updated_at, order_id)
  WHERE provider = 'stripe'
    AND provider_payment_id IS NOT NULL
    AND provider_session_expired_at IS NULL
    AND status IN ('cancelled', 'failed');

CREATE OR REPLACE FUNCTION public.begin_stripe_checkout(
  p_checkout_session_id UUID
) RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_session public.checkout_sessions%ROWTYPE;
  v_payment public.payments%ROWTYPE;
  v_amount_sen BIGINT;
  v_provider_expires_at BIGINT;
BEGIN
  IF COALESCE(auth.role(), '') <> 'service_role'
     AND COALESCE(auth.jwt() ->> 'role', '') <> 'service_role' THEN
    RAISE EXCEPTION 'service_role_required';
  END IF;

  SELECT * INTO v_session
    FROM public.checkout_sessions
   WHERE id = p_checkout_session_id
   FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'checkout_session_not_found'; END IF;
  IF v_session.payment_method NOT IN ('stripe_card', 'wallet_split') THEN
    RAISE EXCEPTION 'payment_provider_mismatch';
  END IF;

  SELECT * INTO v_payment
    FROM public.payments
   WHERE order_id = v_session.order_id
   ORDER BY created_at DESC
   LIMIT 1
   FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'checkout_payment_not_found'; END IF;

  v_amount_sen := ROUND(v_payment.amount * 100)::BIGINT;
  IF v_amount_sen <= 0 OR UPPER(v_session.currency) <> 'MYR' THEN
    RAISE EXCEPTION 'provider_amount_invalid';
  END IF;

  IF v_payment.provider = 'stripe'
     AND v_payment.provider_create_status = 'created'
     AND COALESCE(v_payment.provider_payment_id, '') ~ '^cs_(?:(?:test|live)_)?[A-Za-z0-9_-]{4,128}$' THEN
    RETURN jsonb_build_object(
      'state', 'created',
      'checkout_session_id', v_session.id,
      'order_id', v_session.order_id,
      'user_id', v_session.user_id,
      'amount_sen', v_amount_sen,
      'currency', UPPER(v_session.currency),
      'provider_payment_id', v_payment.provider_payment_id,
      'provider_expires_at', v_payment.provider_expires_at
    );
  END IF;

  -- If another worker started creating within the last 30s, fail closed to prevent concurrent race.
  -- After 30s (e.g., Lambda crash), persisted provider_expires_at + Stripe idempotencyKey recovers safely.
  IF v_payment.provider = 'stripe'
     AND v_payment.provider_create_status = 'creating'
     AND v_payment.provider_create_attempted_at IS NOT NULL
     AND v_payment.provider_create_attempted_at > NOW() - INTERVAL '30 seconds' THEN
    RETURN jsonb_build_object('state', 'indeterminate');
  END IF;

  IF v_session.status IN ('paid', 'failed', 'cancelled', 'expired') OR v_session.expires_at <= NOW() THEN
    RAISE EXCEPTION 'checkout_terminal_conflict';
  END IF;

  IF v_payment.provider NOT IN ('platform', 'stripe') THEN
    RAISE EXCEPTION 'payment_provider_mismatch';
  END IF;

  -- Freeze Stripe expires_at on first attempt (35 min -> retries up to 5 min later still satisfy Stripe >=30m
  -- and send identical parameters with the same Stripe idempotencyKey).
  v_provider_expires_at := COALESCE(
    v_payment.provider_expires_at,
    FLOOR(EXTRACT(EPOCH FROM NOW()))::BIGINT + 35 * 60
  );

  UPDATE public.payments
     SET provider = 'stripe',
         provider_create_status = 'creating',
         provider_create_attempted_at = NOW(),
         provider_create_completed_at = NULL,
         provider_expires_at = v_provider_expires_at,
         updated_at = NOW()
   WHERE id = v_payment.id;

  RETURN jsonb_build_object(
    'state', 'ready',
    'checkout_session_id', v_session.id,
    'order_id', v_session.order_id,
    'user_id', v_session.user_id,
    'amount_sen', v_amount_sen,
    'currency', UPPER(v_session.currency),
    'provider_payment_id', NULL,
    'provider_expires_at', v_provider_expires_at
  );
END;
$$;

REVOKE ALL ON FUNCTION public.begin_stripe_checkout(UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.begin_stripe_checkout(UUID) TO service_role;

CREATE OR REPLACE FUNCTION public.complete_stripe_checkout(
  p_checkout_session_id UUID,
  p_provider_payment_id TEXT
) RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_session public.checkout_sessions%ROWTYPE;
  v_payment public.payments%ROWTYPE;
BEGIN
  IF COALESCE(auth.role(), '') <> 'service_role'
     AND COALESCE(auth.jwt() ->> 'role', '') <> 'service_role' THEN
    RAISE EXCEPTION 'service_role_required';
  END IF;
  IF COALESCE(p_provider_payment_id, '') !~ '^cs_(?:(?:test|live)_)?[A-Za-z0-9_-]{4,128}$' THEN
    RAISE EXCEPTION 'provider_payment_id_invalid';
  END IF;

  SELECT * INTO v_session
    FROM public.checkout_sessions
   WHERE id = p_checkout_session_id
   FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'checkout_session_not_found'; END IF;
  IF v_session.payment_method NOT IN ('stripe_card', 'wallet_split') THEN
    RAISE EXCEPTION 'payment_provider_mismatch';
  END IF;

  SELECT * INTO v_payment
    FROM public.payments
   WHERE order_id = v_session.order_id
   ORDER BY created_at DESC
   LIMIT 1
   FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'checkout_payment_not_found'; END IF;
  IF v_payment.provider <> 'stripe' THEN RAISE EXCEPTION 'payment_provider_mismatch'; END IF;

  IF v_payment.provider_create_status = 'created' THEN
    IF v_payment.provider_payment_id IS DISTINCT FROM p_provider_payment_id THEN
      RAISE EXCEPTION 'provider_payment_id_mismatch';
    END IF;
    RETURN jsonb_build_object('state', 'created', 'provider_payment_id', v_payment.provider_payment_id);
  END IF;

  IF v_session.status IN ('paid', 'failed', 'cancelled', 'expired') THEN
    RAISE EXCEPTION 'checkout_terminal_conflict';
  END IF;
  IF v_payment.provider_create_status <> 'creating' THEN
    RAISE EXCEPTION 'provider_create_state_invalid';
  END IF;

  UPDATE public.payments
     SET provider_payment_id = p_provider_payment_id,
         provider_create_status = 'created',
         provider_create_completed_at = NOW(),
         status = 'requires_action',
         updated_at = NOW()
   WHERE id = v_payment.id;

  UPDATE public.checkout_sessions
     SET status = 'requires_action', updated_at = NOW()
   WHERE id = v_session.id AND status IN ('pending_payment', 'requires_action');

  RETURN jsonb_build_object('state', 'created', 'provider_payment_id', p_provider_payment_id);
END;
$$;

REVOKE ALL ON FUNCTION public.complete_stripe_checkout(UUID, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.complete_stripe_checkout(UUID, TEXT) TO service_role;

CREATE OR REPLACE FUNCTION public.settle_stripe_expired_session(
  p_checkout_session_id UUID,
  p_provider_payment_id TEXT,
  p_provider_event_id TEXT,
  p_payload_sha256 TEXT
) RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_session public.checkout_sessions%ROWTYPE;
  v_payment public.payments%ROWTYPE;
  v_result JSONB;
BEGIN
  IF COALESCE(auth.role(), '') <> 'service_role'
     AND COALESCE(auth.jwt() ->> 'role', '') <> 'service_role' THEN
    RAISE EXCEPTION 'service_role_required';
  END IF;
  IF COALESCE(p_provider_payment_id, '') !~ '^cs_(?:(?:test|live)_)?[A-Za-z0-9_-]{4,128}$' THEN
    RAISE EXCEPTION 'provider_payment_id_invalid';
  END IF;
  IF BTRIM(COALESCE(p_provider_event_id, '')) = '' OR LENGTH(p_provider_event_id) > 255 THEN
    RAISE EXCEPTION 'provider_event_id_invalid';
  END IF;
  IF COALESCE(p_payload_sha256, '') !~ '^[0-9a-f]{64}$' THEN
    RAISE EXCEPTION 'provider_payload_hash_invalid';
  END IF;

  PERFORM app_private.lock_checkout_owner(s.user_id, s.guest_subject_id)
     FROM public.checkout_sessions s
    WHERE s.id = p_checkout_session_id;

  SELECT * INTO v_session
    FROM public.checkout_sessions
   WHERE id = p_checkout_session_id
   FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'checkout_session_not_found'; END IF;

  SELECT * INTO v_payment
    FROM public.payments
   WHERE order_id = v_session.order_id
   ORDER BY created_at DESC
   LIMIT 1
   FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'checkout_payment_not_found'; END IF;
  IF v_payment.provider <> 'stripe' THEN RAISE EXCEPTION 'payment_provider_mismatch'; END IF;
  IF v_payment.provider_payment_id IS DISTINCT FROM BTRIM(p_provider_payment_id) THEN
    RAISE EXCEPTION 'provider_payment_id_mismatch';
  END IF;

  INSERT INTO public.payment_events(
    provider, provider_event_id, checkout_session_id, order_id, event_type, payload_hash
  ) VALUES (
    'stripe', BTRIM(p_provider_event_id), v_session.id, v_session.order_id, 'payment.expired', p_payload_sha256
  ) ON CONFLICT (provider, provider_event_id) DO NOTHING;

  IF v_session.status = 'paid' THEN
    RETURN jsonb_build_object(
      'checkout_session_id', v_session.id,
      'order_id', v_session.order_id,
      'status', v_session.status,
      'idempotent', TRUE
    );
  END IF;

  IF v_session.status IN ('cancelled', 'failed', 'expired') THEN
    UPDATE public.payments
       SET provider_session_expired_at = COALESCE(provider_session_expired_at, NOW()),
           updated_at = NOW()
     WHERE id = v_payment.id
       AND provider_session_expired_at IS NULL;
    RETURN jsonb_build_object(
      'checkout_session_id', v_session.id,
      'order_id', v_session.order_id,
      'status', v_session.status,
      'idempotent', TRUE
    );
  END IF;

  v_result := public.finalize_checkout(v_session.id, 'expired', BTRIM(p_provider_payment_id), NULL);
  UPDATE public.payments
     SET provider_session_expired_at = COALESCE(provider_session_expired_at, NOW()),
         updated_at = NOW()
   WHERE id = v_payment.id
     AND status IN ('cancelled', 'failed');

  RETURN jsonb_build_object(
    'checkout_session_id', v_session.id,
    'order_id', v_session.order_id,
    'status', 'expired',
    'idempotent', FALSE,
    'result', v_result
  );
END;
$$;

REVOKE ALL ON FUNCTION public.settle_stripe_expired_session(UUID, TEXT, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.settle_stripe_expired_session(UUID, TEXT, TEXT, TEXT) TO service_role;

-- ---------------------------------------------------------------------------
-- 3. Independent service_role single-flight bounded lazy reclaim RPC
--    Runs in its own short transaction before retrying prepare_checkout so:
--    - finalize_checkout runs under service_role (never fails auth.uid() checks)
--    - zero locks are held from the new buyer's checkout (no AB-BA deadlocks)
--    - reclaimed ghost holds remain committed even if the new buyer later fails
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.reclaim_expired_holds_for_checkout(
  p_variant_ids UUID[] DEFAULT ARRAY[]::UUID[],
  p_slot_ids UUID[] DEFAULT ARRAY[]::UUID[]
) RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_session RECORD;
  v_locked_id UUID;
  v_reclaimed INTEGER := 0;
BEGIN
  IF COALESCE(auth.role(), '') <> 'service_role'
     AND COALESCE(auth.jwt() ->> 'role', '') <> 'service_role' THEN
    RAISE EXCEPTION 'service_role_required';
  END IF;

  IF COALESCE(cardinality(p_variant_ids), 0) = 0 AND COALESCE(cardinality(p_slot_ids), 0) = 0 THEN
    RETURN 0;
  END IF;

  FOR v_session IN
    SELECT s.id, s.user_id, s.guest_subject_id
      FROM public.checkout_sessions s
     WHERE s.status IN ('pending_payment', 'requires_action')
       AND s.expires_at <= NOW()
       AND EXISTS (
         SELECT 1
           FROM public.checkout_reservations r
          WHERE r.checkout_session_id = s.id
            AND r.status = 'held'
            AND (
              (r.kind = 'inventory' AND r.variant_id = ANY(COALESCE(p_variant_ids, ARRAY[]::UUID[])))
              OR (r.kind = 'booking' AND r.slot_id = ANY(COALESCE(p_slot_ids, ARRAY[]::UUID[])))
            )
       )
     ORDER BY s.expires_at ASC, s.id ASC
     LIMIT 5
  LOOP
    -- Acquire owner advisory lock BEFORE row lock to match global lock hierarchy.
    IF NOT pg_catalog.pg_try_advisory_xact_lock(
      pg_catalog.hashtextextended('checkout-owner:' || COALESCE(v_session.user_id, v_session.guest_subject_id)::TEXT, 0)
    ) THEN
      CONTINUE;
    END IF;

    BEGIN
      SELECT id INTO v_locked_id
        FROM public.checkout_sessions
       WHERE id = v_session.id
         AND status IN ('pending_payment', 'requires_action')
         AND expires_at <= NOW()
         FOR UPDATE SKIP LOCKED;
      IF NOT FOUND THEN
        CONTINUE;
      END IF;
      PERFORM public.finalize_checkout(v_locked_id, 'expired');
      v_reclaimed := v_reclaimed + 1;
    EXCEPTION
      WHEN deadlock_detected OR lock_not_available THEN
        CONTINUE;
    END;
  END LOOP;

  RETURN v_reclaimed;
END;
$$;

REVOKE ALL ON FUNCTION public.reclaim_expired_holds_for_checkout(UUID[], UUID[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.reclaim_expired_holds_for_checkout(UUID[], UUID[]) TO service_role;

-- ---------------------------------------------------------------------------
-- 4. Non-blocking batched expire_checkout_sessions with owner-first lock order
--    and per-session fault isolation (LIMIT 50)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION app_private.expire_checkout_sessions()
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_session RECORD;
  v_locked_id UUID;
  v_count INTEGER := 0;
BEGIN
  IF COALESCE(auth.role(), '') <> 'service_role'
     AND COALESCE(auth.jwt() ->> 'role', '') <> 'service_role'
     AND (auth.uid() IS NULL OR NOT is_admin(auth.uid())) THEN
    RAISE EXCEPTION 'admin_or_service_role_required';
  END IF;

  FOR v_session IN
    SELECT id, user_id, guest_subject_id
      FROM public.checkout_sessions
     WHERE status IN ('pending_payment', 'requires_action')
       AND expires_at < NOW()
     ORDER BY expires_at ASC, id ASC
     LIMIT 50
  LOOP
    IF NOT pg_catalog.pg_try_advisory_xact_lock(
      pg_catalog.hashtextextended('checkout-owner:' || COALESCE(v_session.user_id, v_session.guest_subject_id)::TEXT, 0)
    ) THEN
      CONTINUE;
    END IF;

    BEGIN
      SELECT id INTO v_locked_id
        FROM public.checkout_sessions
       WHERE id = v_session.id
         AND status IN ('pending_payment', 'requires_action')
         AND expires_at < NOW()
         FOR UPDATE SKIP LOCKED;
      IF NOT FOUND THEN
        CONTINUE;
      END IF;
      PERFORM public.finalize_checkout(v_locked_id, 'expired');
      v_count := v_count + 1;
    EXCEPTION
      WHEN OTHERS THEN
        RAISE WARNING 'expire_checkout_sessions skipped session %: %', v_session.id, SQLERRM;
        CONTINUE;
    END;
  END LOOP;

  RETURN v_count;
END;
$$;

REVOKE ALL ON FUNCTION app_private.expire_checkout_sessions() FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION app_private.expire_checkout_sessions() TO service_role;

CREATE OR REPLACE FUNCTION public.expire_checkout_sessions()
RETURNS INTEGER
LANGUAGE sql
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
  SELECT app_private.expire_checkout_sessions();
$$;

REVOKE ALL ON FUNCTION public.expire_checkout_sessions() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.expire_checkout_sessions() TO service_role;

-- ---------------------------------------------------------------------------
-- 5. Deterministic upfront resource lock ordering in checkout_transaction_core
--    and same-slot guard + deterministic slot locking in reschedule_booking_core
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.checkout_transaction_core(
  p_cart_id uuid,
  p_selected_item_ids uuid[],
  p_idempotency_key text,
  p_request_hash text,
  p_payment_method text,
  p_subtotal numeric,
  p_discount numeric,
  p_total numeric,
  p_voucher_code text,
  p_lines jsonb,
  p_owner_user uuid,
  p_owner_guest uuid,
  p_contact jsonb
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_acc constant uuid := '11111111-0000-0000-0000-000000000008';
  v_budget jsonb;
  v_user UUID := p_owner_user;
  v_session checkout_sessions%ROWTYPE;
  v_order_id UUID;
  v_payment_id UUID;
  v_cart_item public.cart_items%ROWTYPE;
  v_product public.products%ROWTYPE;
  v_variant public.product_variants%ROWTYPE;
  v_slot public.booking_slots%ROWTYPE;
  v_night public.booking_slots%ROWTYPE;
  v_price_rule public.price_rules%ROWTYPE;
  v_authoritative_price NUMERIC;
  v_line_count INTEGER := 0;
  v_distinct_line_count INTEGER := 0;
  v_selected_count INTEGER := 0;
  v_line RECORD;
  v_order_item_id UUID;
  v_booking_id UUID;
  v_updated INTEGER;
  v_product_booking BOOLEAN;
  v_is_stay BOOLEAN;
  v_nights INTEGER;
  v_first TIMESTAMPTZ;
  v_stay_found INTEGER;
  v_override_sum NUMERIC;
  v_override_nights INTEGER;
  v_voucher vouchers%ROWTYPE;
  v_existing_redemptions INTEGER;
  v_existing_holds INTEGER;
  v_line_sum NUMERIC := 0;
  v_expected_discount NUMERIC := 0;
  v_eligible_subtotal NUMERIC := 0;
  v_is_free BOOLEAN := false;
  v_order_status TEXT := 'pending_payment';
  v_payment_status TEXT := 'pending';
  v_session_status TEXT := 'pending_payment';
  v_res_status TEXT := 'held';
BEGIN
  PERFORM app_private.lock_checkout_owner(p_owner_user, p_owner_guest);
  PERFORM 1 FROM public.users WHERE id = p_owner_user FOR SHARE;
  PERFORM public.validate_checkout_subject(v_user, p_owner_guest, p_contact);
  IF p_owner_guest IS NOT NULL AND p_payment_method IN ('wallet', 'wallet_split') THEN
    RAISE EXCEPTION 'guest_account_feature_denied';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(coalesce(v_user, p_owner_guest)::text || p_idempotency_key, 0));
  IF NOT EXISTS(
    SELECT 1 FROM public.carts
     WHERE id = p_cart_id
       AND user_id IS NOT DISTINCT FROM v_user
       AND guest_subject_id IS NOT DISTINCT FROM p_owner_guest
  ) THEN
    RAISE EXCEPTION 'cart_not_owned';
  END IF;
  IF p_owner_guest IS NOT NULL AND nullif(trim(p_voucher_code), '') IS NOT NULL THEN
    RAISE EXCEPTION 'guest_account_feature_denied';
  END IF;

  SELECT * INTO v_session
    FROM public.checkout_sessions
   WHERE user_id IS NOT DISTINCT FROM v_user
     AND guest_subject_id IS NOT DISTINCT FROM p_owner_guest
     AND idempotency_key = p_idempotency_key
   FOR UPDATE;
  IF FOUND THEN
    IF v_session.request_hash <> p_request_hash THEN RAISE EXCEPTION 'idempotency_key_reused'; END IF;
    RETURN jsonb_build_object(
      'checkout_session_id', v_session.id,
      'order_id', v_session.order_id,
      'status', v_session.status,
      'expires_at', v_session.expires_at
    );
  END IF;

  v_budget := app_private.reuse_unpaid_checkout(v_user, p_owner_guest, p_request_hash, p_total, p_lines);
  IF v_budget IS NOT NULL THEN RETURN v_budget; END IF;
  IF p_payment_method NOT IN ('mock_card', 'stripe_card', 'ewallet', 'bank_transfer', 'wallet', 'free_reservation') THEN
    RAISE EXCEPTION 'invalid_payment_method';
  END IF;

  IF p_total < 0 OR p_discount < 0 OR p_subtotal < 0 OR p_total <> ROUND(p_subtotal - p_discount, 2) THEN
    RAISE EXCEPTION 'invalid_checkout_totals';
  END IF;

  IF p_payment_method = 'free_reservation' THEN
    IF p_total <> 0 THEN RAISE EXCEPTION 'free_reservation_requires_zero_total'; END IF;
    v_is_free := true;
    v_order_status := 'paid';
    v_payment_status := 'succeeded';
    v_session_status := 'paid';
    v_res_status := 'committed';
  END IF;

  IF v_is_free AND (p_selected_item_ids IS NULL OR cardinality(p_selected_item_ids) = 0) THEN
    RAISE EXCEPTION 'checkout_lines_required';
  END IF;

  -- Global canonical upfront lock acquisition:
  -- 1) inventory rows ordered by (variant_id ASC, outlet_id ASC NULLS FIRST)
  -- 2) booking_slots rows (including expanded stay nights) ordered by (id ASC)
  -- Eliminates AB-BA deadlocks across multi-item carts, overlapping stays, and concurrent finalize_checkout.
  PERFORM i.id
    FROM public.inventory i
   WHERE EXISTS (
     SELECT 1
       FROM jsonb_to_recordset(p_lines) AS x(variant_id UUID, outlet_id UUID, requires_booking BOOLEAN)
      WHERE NOT COALESCE(x.requires_booking, false)
        AND x.variant_id = i.variant_id
        AND i.outlet_id IS NOT DISTINCT FROM x.outlet_id
   )
   ORDER BY i.variant_id ASC, i.outlet_id ASC NULLS FIRST, i.id ASC
     FOR UPDATE;

  PERFORM bs.id
    FROM public.booking_slots bs
   WHERE bs.id IN (
     SELECT x.slot_id
       FROM jsonb_to_recordset(p_lines) AS x(slot_id UUID, requires_booking BOOLEAN)
      WHERE COALESCE(x.requires_booking, false)
        AND x.slot_id IS NOT NULL
     UNION
     SELECT night.id
       FROM jsonb_to_recordset(p_lines) AS x(
         product_id UUID, outlet_id UUID, slot_id UUID, requires_booking BOOLEAN, nights INTEGER
       )
       JOIN public.booking_slots first_slot
         ON first_slot.id = x.slot_id
        AND first_slot.product_id = x.product_id
        AND first_slot.outlet_id = x.outlet_id
       JOIN public.booking_slots night
         ON night.product_id = x.product_id
        AND night.outlet_id = x.outlet_id
        AND night.starts_at IN (
          SELECT first_slot.starts_at + k * interval '24 hours'
            FROM generate_series(0, GREATEST(1, LEAST(COALESCE(x.nights, 1), 30)) - 1) AS k
        )
      WHERE COALESCE(x.requires_booking, false)
        AND COALESCE(x.nights, 1) > 1
   )
   ORDER BY bs.id ASC
     FOR UPDATE;

  FOR v_line IN
    SELECT *
      FROM jsonb_to_recordset(p_lines) AS x(
        cart_item_id UUID, product_id UUID, variant_id UUID, slot_id UUID, vendor_id UUID, outlet_id UUID,
        product_name TEXT, image_url TEXT, variant_name TEXT, slot_starts_at TIMESTAMPTZ,
        unit_price NUMERIC, quantity INTEGER, line_total NUMERIC, requires_booking BOOLEAN, nights INTEGER, stay_details JSONB
      )
     ORDER BY COALESCE(requires_booking, false) ASC,
              COALESCE(variant_id::TEXT, '') ASC,
              COALESCE(outlet_id::TEXT, '') ASC,
              COALESCE(slot_id::TEXT, '') ASC,
              cart_item_id ASC
  LOOP
    v_line_count := v_line_count + 1;
    v_nights := COALESCE(v_line.nights, 1);
    IF p_selected_item_ids IS NOT NULL AND NOT (v_line.cart_item_id = ANY(p_selected_item_ids)) THEN
      RAISE EXCEPTION 'checkout_line_not_selected';
    END IF;
    IF v_line.quantity IS NULL OR v_line.quantity < 1 OR v_line.line_total <> ROUND(v_line.unit_price * v_line.quantity, 2) THEN
      RAISE EXCEPTION 'invalid_line_quantity';
    END IF;
    IF v_nights < 1 OR v_nights > 30 THEN RAISE EXCEPTION 'invalid_line_nights'; END IF;

    SELECT * INTO v_cart_item
      FROM public.cart_items
     WHERE id = v_line.cart_item_id AND cart_id = p_cart_id
     FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'cart_line_not_found'; END IF;
    IF v_cart_item.variant_id IS DISTINCT FROM v_line.variant_id
       OR v_cart_item.slot_id IS DISTINCT FROM v_line.slot_id
       OR v_cart_item.outlet_id IS DISTINCT FROM v_line.outlet_id
       OR v_cart_item.quantity IS DISTINCT FROM v_line.quantity
       OR v_cart_item.nights IS DISTINCT FROM v_nights THEN
      RAISE EXCEPTION 'checkout_line_mismatch';
    END IF;

    SELECT * INTO v_product
      FROM public.products
     WHERE id = v_line.product_id
       AND vendor_id = v_line.vendor_id
       AND status = 'active'
       AND review_status = 'approved';
    IF NOT FOUND
       OR (
         v_product.outlet_id IS DISTINCT FROM v_line.outlet_id
         AND NOT EXISTS (
           SELECT 1
             FROM public.outlet_offers offer
            WHERE offer.product_id = v_product.id
              AND offer.outlet_id = v_line.outlet_id
              AND offer.status = 'active'
         )
       )
       OR v_product.requires_booking <> COALESCE(v_line.requires_booking, false) THEN
      RAISE EXCEPTION 'product_not_purchasable';
    END IF;

    v_product_booking := v_product.requires_booking;
    v_is_stay := v_product_booking AND v_product.category_id = v_acc;
    IF v_is_stay THEN
      IF v_cart_item.stay_details IS NULL
         OR v_line.stay_details IS DISTINCT FROM v_cart_item.stay_details
         OR jsonb_typeof(v_cart_item.stay_details->'primaryGuestName') IS DISTINCT FROM 'string'
         OR COALESCE(NULLIF(BTRIM(v_cart_item.stay_details->>'primaryGuestName'), ''), '') = ''
         OR char_length(v_cart_item.stay_details->>'primaryGuestName') > 100
         OR jsonb_typeof(v_cart_item.stay_details->'adults') IS DISTINCT FROM 'number'
         OR (CASE
              WHEN COALESCE(v_cart_item.stay_details->>'adults', '') ~ '^[0-9]+$'
              THEN (v_cart_item.stay_details->>'adults')::INTEGER NOT BETWEEN 1 AND 20
                   OR (v_cart_item.stay_details->>'adults')::INTEGER::NUMERIC <> (v_cart_item.stay_details->>'adults')::NUMERIC
              ELSE true
            END)
         OR COALESCE(v_cart_item.stay_details->>'estimatedArrival', '') NOT IN ('unknown', '15:00-18:00', '18:00-21:00', 'after-21:00')
         OR (CASE
              WHEN v_cart_item.stay_details ? 'additionalGuestNames'
                   AND jsonb_typeof(v_cart_item.stay_details->'additionalGuestNames') = 'array'
                   AND COALESCE(v_cart_item.stay_details->>'adults', '') ~ '^[0-9]+$'
              THEN jsonb_array_length(v_cart_item.stay_details->'additionalGuestNames') > ((v_cart_item.stay_details->>'adults')::INTEGER - 1)
                   OR EXISTS (
                     SELECT 1
                       FROM jsonb_array_elements(v_cart_item.stay_details->'additionalGuestNames') AS guest(value)
                      WHERE jsonb_typeof(guest.value) IS DISTINCT FROM 'string'
                         OR COALESCE(NULLIF(BTRIM(guest.value #>> '{}'), ''), '') = ''
                         OR char_length(guest.value #>> '{}') > 100
                   )
              WHEN v_cart_item.stay_details ? 'additionalGuestNames' THEN true
              ELSE false
            END)
         OR (CASE
              WHEN v_cart_item.stay_details ? 'specialRequest'
              THEN jsonb_typeof(v_cart_item.stay_details->'specialRequest') NOT IN ('string', 'null')
                   OR COALESCE(char_length(v_cart_item.stay_details->>'specialRequest') > 500, false)
              ELSE false
            END)
         OR EXISTS (
              SELECT 1
                FROM jsonb_object_keys(v_cart_item.stay_details) AS detail(key)
               WHERE detail.key NOT IN ('primaryGuestName', 'additionalGuestNames', 'adults', 'estimatedArrival', 'specialRequest')
            )
      THEN
        RAISE EXCEPTION 'stay_guest_details_required';
      END IF;
    ELSIF v_cart_item.stay_details IS NOT NULL OR v_line.stay_details IS NOT NULL THEN
      RAISE EXCEPTION 'stay_details_not_allowed';
    END IF;
    IF NOT v_is_stay AND v_nights <> 1 THEN RAISE EXCEPTION 'invalid_line_nights'; END IF;
    IF v_line.product_name IS DISTINCT FROM v_product.name OR v_line.image_url IS DISTINCT FROM v_product.cover_url THEN
      RAISE EXCEPTION 'checkout_product_snapshot_mismatch';
    END IF;
    IF v_line.outlet_id IS NOT NULL AND NOT EXISTS(
      SELECT 1 FROM public.outlets WHERE id = v_line.outlet_id AND vendor_id = v_line.vendor_id AND status = 'active'
    ) THEN
      RAISE EXCEPTION 'product_not_purchasable_at_outlet';
    END IF;

    v_variant := NULL;
    IF v_line.variant_id IS NOT NULL THEN
      SELECT * INTO v_variant
        FROM public.product_variants
       WHERE id = v_line.variant_id AND product_id = v_line.product_id AND is_active;
      IF NOT FOUND THEN RAISE EXCEPTION 'variant_not_purchasable'; END IF;
      IF v_variant.name IS DISTINCT FROM v_line.variant_name THEN
        RAISE EXCEPTION 'checkout_variant_snapshot_mismatch';
      END IF;
    ELSIF NOT v_product_booking THEN
      RAISE EXCEPTION 'variant_not_purchasable';
    END IF;

    v_slot := NULL;
    v_override_sum := 0;
    v_override_nights := 0;
    IF v_is_stay THEN
      SELECT starts_at INTO v_first
        FROM public.booking_slots
       WHERE id = v_line.slot_id AND product_id = v_line.product_id AND outlet_id = v_line.outlet_id;
      IF NOT FOUND THEN RAISE EXCEPTION 'booking_slot_invalid'; END IF;
      IF (v_first AT TIME ZONE 'Asia/Kuala_Lumpur')::date < (now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date THEN
        RAISE EXCEPTION 'stay_night_unavailable';
      END IF;
      v_stay_found := 0;
      FOR v_night IN
        SELECT * FROM public.booking_slots
         WHERE product_id = v_line.product_id AND outlet_id = v_line.outlet_id
           AND starts_at IN (SELECT v_first + k * interval '24 hours' FROM generate_series(0, v_nights - 1) AS k)
         ORDER BY id ASC
      LOOP
        IF v_night.status <> 'available' OR v_night.booked + v_line.quantity > v_night.capacity THEN
          RAISE EXCEPTION 'stay_night_unavailable';
        END IF;
        v_stay_found := v_stay_found + 1;
        IF v_night.price_override IS NOT NULL THEN
          v_override_sum := v_override_sum + v_night.price_override;
          v_override_nights := v_override_nights + 1;
        END IF;
      END LOOP;
      IF v_stay_found <> v_nights THEN RAISE EXCEPTION 'stay_night_unavailable'; END IF;
    END IF;
    IF v_product_booking THEN
      SELECT * INTO v_slot
        FROM public.booking_slots
       WHERE id = v_line.slot_id AND product_id = v_line.product_id AND outlet_id = v_line.outlet_id;
      IF NOT FOUND THEN RAISE EXCEPTION 'booking_slot_invalid'; END IF;
      IF v_line.slot_starts_at IS DISTINCT FROM v_slot.starts_at THEN
        RAISE EXCEPTION 'checkout_slot_snapshot_mismatch';
      END IF;
    END IF;

    v_authoritative_price := v_product.base_price + COALESCE(v_variant.price_offset, 0);
    IF v_product.outlet_id IS NULL AND v_line.outlet_id IS NOT NULL THEN
      SELECT price + COALESCE(v_variant.price_offset, 0) INTO v_authoritative_price
        FROM public.outlet_offers
       WHERE product_id = v_product.id AND outlet_id = v_line.outlet_id AND status = 'active'
       FOR SHARE;
      IF NOT FOUND THEN RAISE EXCEPTION 'product_not_purchasable_at_outlet'; END IF;
    END IF;
    IF v_is_stay THEN
      v_authoritative_price := v_authoritative_price * (v_nights - v_override_nights) + v_override_sum;
    ELSIF v_product_booking AND v_slot.price_override IS NOT NULL THEN
      v_authoritative_price := v_slot.price_override;
    ELSE
      SELECT * INTO v_price_rule
        FROM public.price_rules pr
       WHERE pr.product_id = v_product.id
         AND pr.is_active
         AND (pr.valid_from IS NULL OR pr.valid_from <= CURRENT_DATE)
         AND (pr.valid_until IS NULL OR pr.valid_until >= CURRENT_DATE)
         AND NOT (pr.rule_type = 'weekend' AND EXTRACT(DOW FROM NOW()) NOT IN (0, 6))
         AND NOT (pr.rule_type IN ('group_size', 'tiered') AND v_line.quantity < COALESCE(pr.min_quantity, 1))
         AND NOT (
           pr.rule_type = 'bundle'
           AND EXISTS (
             SELECT 1
               FROM unnest(COALESCE(pr.bundle_product_ids, ARRAY[]::UUID[])) AS required(product_id)
              WHERE NOT EXISTS (
                SELECT 1
                  FROM jsonb_to_recordset(p_lines) AS cart_line(product_id UUID)
                 WHERE cart_line.product_id = required.product_id
              )
           )
         )
       ORDER BY pr.priority DESC
       LIMIT 1;

      IF FOUND THEN
        IF v_price_rule.fixed_amount IS NOT NULL THEN
          v_authoritative_price := GREATEST(0, v_price_rule.fixed_amount);
        ELSIF v_price_rule.multiplier IS NOT NULL THEN
          v_authoritative_price := v_authoritative_price * v_price_rule.multiplier;
        END IF;
      END IF;
    END IF;

    IF v_is_free AND ROUND(v_authoritative_price, 2) <> 0 THEN
      RAISE EXCEPTION 'free_reservation_product_not_free';
    END IF;
    IF v_is_stay AND (v_line.unit_price IS NULL OR v_line.line_total IS NULL OR v_line.unit_price < 0
       OR ROUND(v_line.unit_price, 2) <> ROUND(v_authoritative_price, 2)
       OR ROUND(v_line.line_total, 2) <> ROUND(v_authoritative_price * v_line.quantity, 2)) THEN
      RAISE EXCEPTION 'invalid_checkout_totals';
    END IF;
    IF v_line.unit_price IS NULL OR v_line.line_total IS NULL OR v_line.unit_price < 0
       OR ROUND(v_line.unit_price, 2) <> ROUND(v_authoritative_price, 2)
       OR ROUND(v_line.line_total, 2) <> ROUND(v_authoritative_price * v_line.quantity, 2) THEN
      RAISE EXCEPTION 'checkout_line_price_mismatch';
    END IF;

    v_line_sum := v_line_sum + v_line.line_total;
  END LOOP;

  IF v_line_count = 0 THEN RAISE EXCEPTION 'checkout_lines_required'; END IF;
  SELECT COUNT(DISTINCT x.cart_item_id) INTO v_distinct_line_count
    FROM jsonb_to_recordset(p_lines) AS x(cart_item_id UUID);
  SELECT COUNT(DISTINCT selected_id) INTO v_selected_count
    FROM unnest(p_selected_item_ids) AS selected(selected_id);
  IF v_distinct_line_count <> v_line_count
     OR v_selected_count <> v_line_count
     OR cardinality(p_selected_item_ids) <> v_line_count THEN
    RAISE EXCEPTION 'checkout_selection_mismatch';
  END IF;

  IF ROUND(v_line_sum, 2) <> ROUND(p_subtotal, 2) THEN RAISE EXCEPTION 'checkout_subtotal_mismatch'; END IF;

  IF p_voucher_code IS NOT NULL AND length(trim(p_voucher_code)) > 0 THEN
    SELECT * INTO v_voucher
      FROM public.vouchers
     WHERE upper(code) = upper(trim(p_voucher_code)) AND is_active AND review_status = 'approved'
     FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'voucher_not_available'; END IF;
    IF v_voucher.valid_from IS NOT NULL AND v_voucher.valid_from > NOW() THEN RAISE EXCEPTION 'voucher_not_started'; END IF;
    IF v_voucher.valid_until IS NOT NULL AND v_voucher.valid_until < NOW() THEN RAISE EXCEPTION 'voucher_expired'; END IF;
    IF v_voucher.max_uses IS NOT NULL AND v_voucher.uses_count + v_voucher.reserved_uses >= v_voucher.max_uses THEN
      RAISE EXCEPTION 'voucher_limit_reached';
    END IF;
    IF v_voucher.redemption_mode NOT IN ('online', 'both') THEN RAISE EXCEPTION 'voucher_not_available_online'; END IF;
    SELECT COALESCE(SUM(x.line_total), 0) INTO v_eligible_subtotal
      FROM jsonb_to_recordset(p_lines) AS x(product_id UUID, vendor_id UUID, outlet_id UUID, line_total NUMERIC)
     WHERE x.vendor_id = v_voucher.vendor_id
       AND (v_voucher.outlet_id IS NULL OR x.outlet_id = v_voucher.outlet_id)
       AND (v_voucher.product_id IS NULL OR x.product_id = v_voucher.product_id);
    IF NOT EXISTS (
      SELECT 1 FROM jsonb_to_recordset(p_lines) AS x(product_id UUID, vendor_id UUID, outlet_id UUID)
       WHERE x.vendor_id = v_voucher.vendor_id
         AND (v_voucher.outlet_id IS NULL OR x.outlet_id = v_voucher.outlet_id)
         AND (v_voucher.product_id IS NULL OR x.product_id = v_voucher.product_id)
    ) THEN RAISE EXCEPTION 'voucher_not_applicable'; END IF;
    IF v_eligible_subtotal < COALESCE(v_voucher.min_spend, 0) THEN RAISE EXCEPTION 'voucher_minimum_spend'; END IF;
    SELECT count(*) INTO v_existing_redemptions FROM public.voucher_redemptions WHERE voucher_id = v_voucher.id AND user_id = v_user;
    SELECT count(*) INTO v_existing_holds FROM public.voucher_holds WHERE voucher_id = v_voucher.id AND user_id = v_user AND status = 'held';
    IF v_voucher.per_customer_limit IS NOT NULL AND v_existing_redemptions + v_existing_holds >= v_voucher.per_customer_limit THEN
      RAISE EXCEPTION 'voucher_customer_limit_reached';
    END IF;

    IF v_voucher.voucher_type = 'bogo' THEN
      SELECT COALESCE(LEAST(v_eligible_subtotal, SUM(FLOOR(x.quantity::NUMERIC / NULLIF(v_voucher.buy_quantity, 0)) * v_voucher.free_quantity * x.unit_price)), 0)
        INTO v_expected_discount
        FROM jsonb_to_recordset(p_lines) AS x(product_id UUID, vendor_id UUID, outlet_id UUID, quantity INTEGER, unit_price NUMERIC, line_total NUMERIC)
       WHERE x.vendor_id = v_voucher.vendor_id
         AND (v_voucher.outlet_id IS NULL OR x.outlet_id = v_voucher.outlet_id)
         AND (v_voucher.product_id IS NULL OR x.product_id = v_voucher.product_id);
    ELSIF v_voucher.voucher_type = 'percent' THEN
      v_expected_discount := LEAST(v_eligible_subtotal, v_eligible_subtotal * v_voucher.discount_value / 100);
    ELSE
      v_expected_discount := LEAST(v_eligible_subtotal, v_voucher.discount_value);
    END IF;
    IF ROUND(COALESCE(p_discount, 0), 2) <> ROUND(COALESCE(v_expected_discount, 0), 2) THEN
      RAISE EXCEPTION 'voucher_discount_mismatch';
    END IF;
  ELSIF ROUND(COALESCE(p_discount, 0), 2) <> 0 THEN
    RAISE EXCEPTION 'invalid_checkout_totals';
  END IF;

  INSERT INTO public.orders(user_id, guest_subject_id, contact_email, contact_name, contact_phone, stay_details, status, subtotal, discount_amount, total_amount, payment_method, voucher_code, paid_at)
  VALUES (v_user, p_owner_guest, p_contact->>'email', p_contact->>'name', p_contact->>'phone', COALESCE(p_contact->'stay_details', '{}'::jsonb), v_order_status, p_subtotal, p_discount, p_total, p_payment_method, NULLIF(trim(p_voucher_code), ''), CASE WHEN v_is_free THEN NOW() ELSE NULL END)
  RETURNING id INTO v_order_id;

  INSERT INTO public.payments(order_id, method, provider, amount, status, idempotency_key, processed_at)
  VALUES (
    v_order_id,
    p_payment_method,
    CASE WHEN v_is_free THEN 'platform' WHEN p_payment_method = 'stripe_card' THEN 'stripe' ELSE 'platform' END,
    p_total,
    v_payment_status,
    p_idempotency_key,
    CASE WHEN v_is_free THEN NOW() ELSE NULL END
  )
  RETURNING id INTO v_payment_id;

  INSERT INTO public.checkout_sessions(user_id, guest_subject_id, cart_id, order_id, payment_method, idempotency_key, request_hash, subtotal, discount_amount, total_amount, status)
  VALUES (v_user, p_owner_guest, p_cart_id, v_order_id, p_payment_method, p_idempotency_key, p_request_hash, p_subtotal, p_discount, p_total, v_session_status)
  RETURNING * INTO v_session;

  FOR v_line IN
    SELECT *
      FROM jsonb_to_recordset(p_lines) AS x(
        cart_item_id UUID, product_id UUID, variant_id UUID, slot_id UUID, vendor_id UUID, outlet_id UUID,
        product_name TEXT, image_url TEXT, variant_name TEXT, slot_starts_at TIMESTAMPTZ,
        unit_price NUMERIC, quantity INTEGER, line_total NUMERIC, requires_booking BOOLEAN, nights INTEGER, stay_details JSONB
      )
     ORDER BY COALESCE(requires_booking, false) ASC,
              COALESCE(variant_id::TEXT, '') ASC,
              COALESCE(outlet_id::TEXT, '') ASC,
              COALESCE(slot_id::TEXT, '') ASC,
              cart_item_id ASC
  LOOP
    v_nights := COALESCE(v_line.nights, 1);
    INSERT INTO public.order_items(order_id, vendor_id, outlet_id, product_id, variant_id, slot_id, product_name, image_url, variant_name, slot_starts_at, unit_price, quantity, line_total, nights, stay_details, fulfil_status)
    VALUES (v_order_id, v_line.vendor_id, v_line.outlet_id, v_line.product_id, v_line.variant_id, v_line.slot_id, v_line.product_name, v_line.image_url, v_line.variant_name, v_line.slot_starts_at, v_line.unit_price, v_line.quantity, v_line.line_total, v_nights, v_line.stay_details, 'pending')
    RETURNING id INTO v_order_item_id;

    IF COALESCE(v_line.requires_booking, false) THEN
      IF v_nights > 1 THEN
        UPDATE public.booking_slots
           SET booked = booked + v_line.quantity,
               status = CASE WHEN booked + v_line.quantity >= capacity THEN 'full' ELSE status END
         WHERE product_id = v_line.product_id AND outlet_id = v_line.outlet_id
           AND starts_at IN (SELECT v_line.slot_starts_at + k * interval '24 hours' FROM generate_series(0, v_nights - 1) AS k)
           AND status = 'available' AND booked + v_line.quantity <= capacity;
        GET DIAGNOSTICS v_updated = ROW_COUNT;
        IF v_updated <> v_nights THEN RAISE EXCEPTION 'stay_night_unavailable'; END IF;

        INSERT INTO public.checkout_reservations(checkout_session_id, kind, slot_id, outlet_id, quantity, cart_item_id, status)
        SELECT v_session.id, 'booking', s.id, v_line.outlet_id, v_line.quantity, v_line.cart_item_id, v_res_status
          FROM public.booking_slots s
         WHERE s.product_id = v_line.product_id AND s.outlet_id = v_line.outlet_id
           AND s.starts_at IN (SELECT v_line.slot_starts_at + k * interval '24 hours' FROM generate_series(0, v_nights - 1) AS k);
      ELSE
        UPDATE public.booking_slots
           SET booked = booked + v_line.quantity,
               status = CASE WHEN booked + v_line.quantity >= capacity THEN 'full' ELSE status END
         WHERE id = v_line.slot_id AND status = 'available' AND booked + v_line.quantity <= capacity;
        GET DIAGNOSTICS v_updated = ROW_COUNT;
        IF v_updated <> 1 THEN RAISE EXCEPTION 'booking_capacity_unavailable'; END IF;

        INSERT INTO public.checkout_reservations(checkout_session_id, kind, slot_id, outlet_id, quantity, cart_item_id, status)
        VALUES (v_session.id, 'booking', v_line.slot_id, v_line.outlet_id, v_line.quantity, v_line.cart_item_id, v_res_status);
      END IF;

      INSERT INTO public.bookings(order_item_id, slot_id, customer_id, guest_subject_id, demo_qr_code, status)
      VALUES (v_order_item_id, v_line.slot_id, v_user, p_owner_guest, 'MY-' || upper(right(replace(v_order_id::text, '-', ''), 10)), 'confirmed')
      RETURNING id INTO v_booking_id;

      INSERT INTO public.ticket_passes(booking_id, order_item_id, customer_id, guest_subject_id, policy, entry_limit, entries_used, status)
      VALUES (
        v_booking_id, v_order_item_id, v_user, p_owner_guest,
        CASE WHEN v_line.quantity > 1 THEN 'group_entry' ELSE 'single_entry' END,
        v_line.quantity, 0, 'active'
      )
      ON CONFLICT (booking_id) DO NOTHING;
    ELSE
      UPDATE public.inventory
         SET reserved = reserved + v_line.quantity, updated_at = NOW()
       WHERE variant_id = v_line.variant_id
         AND outlet_id IS NOT DISTINCT FROM v_line.outlet_id
         AND quantity - reserved >= v_line.quantity;
      GET DIAGNOSTICS v_updated = ROW_COUNT;
      IF v_updated <> 1 THEN RAISE EXCEPTION 'inventory_unavailable'; END IF;

      INSERT INTO public.checkout_reservations(checkout_session_id, kind, variant_id, outlet_id, quantity, cart_item_id, status)
      VALUES (v_session.id, 'inventory', v_line.variant_id, v_line.outlet_id, v_line.quantity, v_line.cart_item_id, v_res_status);

      IF EXISTS (
        SELECT 1
          FROM public.product_places AS product_place
         WHERE product_place.product_id = v_line.product_id
           AND product_place.relation_type = 'admission'
      ) THEN
        INSERT INTO public.bookings(order_item_id, slot_id, customer_id, guest_subject_id, status)
        VALUES (v_order_item_id, NULL, v_user, p_owner_guest, 'confirmed')
        RETURNING id INTO v_booking_id;

        INSERT INTO public.ticket_passes(booking_id, order_item_id, customer_id, guest_subject_id, policy, entry_limit, entries_used, status)
        VALUES (
          v_booking_id,
          v_order_item_id,
          v_user,
          p_owner_guest,
          CASE WHEN v_line.quantity > 1 THEN 'group_entry' ELSE 'single_entry' END,
          v_line.quantity,
          0,
          'active'
        )
        ON CONFLICT (booking_id) DO NOTHING;
      END IF;
    END IF;
  END LOOP;

  IF v_is_free THEN
    DELETE FROM public.cart_items WHERE cart_id = p_cart_id AND id = ANY(p_selected_item_ids);
  END IF;

  IF v_voucher.id IS NOT NULL THEN
    UPDATE public.vouchers SET reserved_uses = reserved_uses + 1 WHERE id = v_voucher.id;
    INSERT INTO public.voucher_holds(voucher_id, checkout_session_id, user_id) VALUES (v_voucher.id, v_session.id, v_user);
  END IF;

  RETURN jsonb_build_object(
    'checkout_session_id', v_session.id,
    'order_id', v_order_id,
    'payment_id', v_payment_id,
    'status', v_session_status,
    'expires_at', v_session.expires_at
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.reschedule_booking_core(
  p_booking_id uuid,
  p_new_slot_id uuid,
  p_owner_user uuid,
  p_owner_guest uuid
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_user UUID := p_owner_user;
  v_booking RECORD;
  v_new booking_slots%ROWTYPE;
  v_old booking_slots%ROWTYPE;
BEGIN
  IF p_owner_guest IS NULL THEN
    IF v_user IS NULL OR v_user IS DISTINCT FROM auth.uid() THEN RAISE EXCEPTION 'auth_required'; END IF;
  ELSIF coalesce(auth.role(), '') <> 'service_role' THEN
    RAISE EXCEPTION 'auth_required';
  END IF;

  SELECT b.*, oi.order_id, oi.quantity, o.user_id, o.guest_subject_id AS order_guest_subject_id
    INTO v_booking
    FROM public.bookings b
    JOIN public.order_items oi ON oi.id = b.order_item_id
    JOIN public.orders o ON o.id = oi.order_id
   WHERE b.id = p_booking_id FOR UPDATE;
  IF NOT FOUND OR v_booking.user_id IS DISTINCT FROM p_owner_user OR v_booking.order_guest_subject_id IS DISTINCT FROM p_owner_guest THEN
    RAISE EXCEPTION 'booking_not_owned';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.order_items oi JOIN public.products p ON p.id = oi.product_id
     WHERE oi.id = v_booking.order_item_id AND p.category_id = '11111111-0000-0000-0000-000000000008'
  ) THEN
    RAISE EXCEPTION 'stay_reschedule_unsupported';
  END IF;

  IF v_booking.status NOT IN ('confirmed') THEN RAISE EXCEPTION 'booking_not_reschedulable'; END IF;
  IF p_new_slot_id = v_booking.slot_id THEN RAISE EXCEPTION 'same_slot_reschedule'; END IF;

  -- Acquire both slot locks in deterministic UUID order (LEAST -> GREATEST) to prevent swap A<->B deadlocks.
  PERFORM id
    FROM public.booking_slots
   WHERE id IN (v_booking.slot_id, p_new_slot_id)
   ORDER BY id ASC
     FOR UPDATE;

  SELECT * INTO v_old FROM public.booking_slots WHERE id = v_booking.slot_id;
  SELECT * INTO v_new FROM public.booking_slots WHERE id = p_new_slot_id;
  IF NOT FOUND OR v_old.id IS NULL OR v_new.product_id <> v_old.product_id OR v_new.outlet_id <> v_old.outlet_id
     OR v_new.status <> 'available' OR v_new.booked + v_booking.quantity > v_new.capacity THEN
    RAISE EXCEPTION 'new_slot_unavailable';
  END IF;

  UPDATE public.booking_slots
     SET booked = GREATEST(0, booked - v_booking.quantity),
         status = CASE WHEN booked - v_booking.quantity < capacity THEN 'available' ELSE status END
   WHERE id = v_old.id;
  UPDATE public.booking_slots
     SET booked = booked + v_booking.quantity,
         status = CASE WHEN booked + v_booking.quantity >= capacity THEN 'full' ELSE status END
   WHERE id = v_new.id;
  UPDATE public.bookings SET slot_id = v_new.id WHERE id = p_booking_id;
  UPDATE public.order_items SET slot_id = v_new.id, slot_starts_at = v_new.starts_at WHERE id = v_booking.order_item_id;

  RETURN jsonb_build_object('booking_id', p_booking_id, 'slot_id', v_new.id, 'starts_at', v_new.starts_at);
END;
$function$;

-- ---------------------------------------------------------------------------
-- 6. Re-enable idempotent auto-refund for checkout_hold_expired on Stripe/simulators
--    (account eligibility loss and ToyyibPay remain manual review)
-- ---------------------------------------------------------------------------
DO $patch$
DECLARE
  src TEXT;
  changed TEXT;
BEGIN
  src := pg_get_functiondef('app_private.record_event_payment_exception(uuid,uuid,text,text,text,bigint,text)'::regprocedure);
  IF position('checkout_hold_expired' IN src) > 0 THEN
    changed := replace(
      src,
      'CASE WHEN p_reason IN (''checkout_eligibility_lost'',''checkout_hold_expired'') THEN false ELSE coalesce(auto,false) END',
      'CASE WHEN p_reason = ''checkout_eligibility_lost'' THEN false WHEN p_reason = ''checkout_hold_expired'' THEN (p_provider IN (''stripe'',''tng_ewallet_simulator'',''grabpay_simulator'',''bank_transfer_simulator'')) ELSE coalesce(auto,false) END'
    );
    IF changed = src THEN
      RAISE EXCEPTION 'auto_refund_hold_expired_patch_drift';
    END IF;
    EXECUTE changed;
  END IF;
END;
$patch$;

-- ---------------------------------------------------------------------------
-- 7. Bounded over-issue voucher claim model (3x max_uses) + atomic checkout cap
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION app_private.claim_voucher(p_voucher_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_user UUID := auth.uid();
  v_voucher public.vouchers%ROWTYPE;
  v_claim public.customer_voucher_claims%ROWTYPE;
  v_active_claims INTEGER := 0;
BEGIN
  IF v_user IS NULL THEN RAISE EXCEPTION 'voucher_claim_auth_required'; END IF;

  SELECT * INTO v_voucher
    FROM public.vouchers
   WHERE id = p_voucher_id
   FOR UPDATE;
  IF NOT FOUND OR NOT v_voucher.is_active OR v_voucher.review_status <> 'approved'
     OR NOT v_voucher.is_claimable OR v_voucher.redemption_mode NOT IN ('online', 'in_store', 'both') THEN
    RAISE EXCEPTION 'voucher_not_claimable';
  END IF;
  IF v_voucher.claim_from IS NOT NULL AND v_voucher.claim_from > NOW() THEN
    RAISE EXCEPTION 'voucher_claim_not_started';
  END IF;
  IF v_voucher.claim_until IS NOT NULL AND v_voucher.claim_until < NOW() THEN
    RAISE EXCEPTION 'voucher_claim_closed';
  END IF;
  IF v_voucher.valid_until IS NOT NULL AND v_voucher.valid_until < NOW() THEN
    RAISE EXCEPTION 'voucher_expired';
  END IF;
  IF v_voucher.max_uses IS NOT NULL
     AND v_voucher.uses_count + v_voucher.reserved_uses >= v_voucher.max_uses THEN
    RAISE EXCEPTION 'voucher_limit_reached';
  END IF;

  SELECT * INTO v_claim
    FROM public.customer_voucher_claims
   WHERE voucher_id = p_voucher_id AND user_id = v_user
   FOR UPDATE;
  IF FOUND THEN
    IF v_claim.status = 'claimed' THEN
      RETURN jsonb_build_object(
        'claimId', v_claim.id,
        'voucherId', v_claim.voucher_id,
        'status', v_claim.status,
        'claimedAt', v_claim.claimed_at,
        'expiresAt', v_claim.expires_at
      );
    END IF;
    RAISE EXCEPTION 'voucher_already_claimed';
  END IF;

  -- Bounded over-issue (3x max_uses): prevents both 10k-claim stampedes and 1:1 dead-claim hoarding.
  IF v_voucher.max_uses IS NOT NULL THEN
    SELECT COUNT(*)::INTEGER
      INTO v_active_claims
      FROM public.customer_voucher_claims
     WHERE voucher_id = p_voucher_id
       AND status = 'claimed'
       AND (expires_at IS NULL OR expires_at > NOW());
    IF v_active_claims + v_voucher.uses_count >= v_voucher.max_uses * 3 THEN
      RAISE EXCEPTION 'voucher_limit_reached';
    END IF;
  END IF;

  INSERT INTO public.customer_voucher_claims(voucher_id, user_id, expires_at)
  VALUES (p_voucher_id, v_user, v_voucher.valid_until)
  RETURNING * INTO v_claim;

  RETURN jsonb_build_object(
    'claimId', v_claim.id,
    'voucherId', v_claim.voucher_id,
    'status', v_claim.status,
    'claimedAt', v_claim.claimed_at,
    'expiresAt', v_claim.expires_at
  );
END;
$$;

REVOKE ALL ON FUNCTION app_private.claim_voucher(UUID) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION app_private.claim_voucher(UUID) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.claim_voucher(p_voucher_id UUID)
RETURNS JSONB
LANGUAGE sql
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
  SELECT app_private.claim_voucher(p_voucher_id);
$$;

REVOKE ALL ON FUNCTION public.claim_voucher(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.claim_voucher(UUID) TO authenticated;

NOTIFY pgrst, 'reload schema';
