-- Forward-only hardening for:
-- 1. Operator recovery of ToyyibPay indeterminate-create payments
-- 2. Active checkout hold lock on cart_items mutations (+ finalize cleanup opt-in)
-- 3. Unified checkout_transaction_core cross-outlet pricing, shared-outlet requirement, and non-booking slot rejection
-- 4. Atomic server cart upsert RPCs (customer & guest) enforcing <= 99 qty / <= 100 rows & stay-detail canonical matching
-- 5. Canonical idempotent Cart RLS & quantity bound constraint
-- 6. Bounded 30-day expired guest cart & orphaned guest subject retention purge

-- ============================================================================
-- 1. ToyyibPay indeterminate-create operator recovery RPC
-- ============================================================================
CREATE OR REPLACE FUNCTION public.reconcile_indeterminate_toyyibpay_payment(
  p_payment_id uuid,
  p_actor_id uuid,
  p_resolution text,
  p_bill_code text DEFAULT NULL::text,
  p_note text DEFAULT NULL::text
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_order_id UUID;
  v_owner_user UUID;
  v_owner_guest UUID;
  v_payment public.payments%ROWTYPE;
  v_session public.checkout_sessions%ROWTYPE;
  v_note TEXT := btrim(COALESCE(p_note, ''));
  v_before JSONB;
  v_after JSONB;
BEGIN
  IF COALESCE(auth.role(), '') <> 'service_role'
     AND COALESCE(auth.jwt() ->> 'role', '') <> 'service_role' THEN
    RAISE EXCEPTION 'service_role_required';
  END IF;

  IF p_actor_id IS NULL OR NOT app_private.has_staff_permission(p_actor_id, 'admin.reconciliation.manage') THEN
    RAISE EXCEPTION 'reconciliation_permission_required';
  END IF;

  IF p_resolution NOT IN ('attach_bill', 'mark_not_created') THEN
    RAISE EXCEPTION 'invalid_reconciliation_resolution';
  END IF;

  IF char_length(v_note) < 5 OR char_length(v_note) > 500 THEN
    RAISE EXCEPTION 'reconciliation_note_required';
  END IF;

  -- Resolve owner before acquiring FOR UPDATE locks so lock hierarchy strictly matches
  -- sibling RPCs: lock_checkout_owner -> checkout_sessions -> payments.
  SELECT order_id INTO v_order_id
    FROM public.payments
   WHERE id = p_payment_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'payment_not_found';
  END IF;

  SELECT user_id, guest_subject_id INTO v_owner_user, v_owner_guest
    FROM public.checkout_sessions
   WHERE order_id = v_order_id
   ORDER BY created_at DESC, id DESC
   LIMIT 1;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'checkout_session_not_found';
  END IF;

  PERFORM app_private.lock_checkout_owner(v_owner_user, v_owner_guest);

  SELECT * INTO v_session
    FROM public.checkout_sessions
   WHERE order_id = v_order_id
   ORDER BY created_at DESC, id DESC
   LIMIT 1
   FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'checkout_session_not_found';
  END IF;

  SELECT * INTO v_payment
    FROM public.payments
   WHERE id = p_payment_id
   FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'payment_not_found';
  END IF;

  IF v_payment.provider IS DISTINCT FROM 'toyyibpay'
     OR v_payment.provider_create_status IS DISTINCT FROM 'creating' THEN
    RAISE EXCEPTION 'payment_not_awaiting_recovery';
  END IF;

  IF v_session.status = 'paid' THEN
    RAISE EXCEPTION 'checkout_already_paid';
  END IF;

  v_before := jsonb_build_object(
    'payment_id', v_payment.id,
    'order_id', v_payment.order_id,
    'checkout_session_id', v_session.id,
    'provider_create_status', v_payment.provider_create_status,
    'provider_payment_id', v_payment.provider_payment_id,
    'payment_status', v_payment.status,
    'session_status', v_session.status
  );

  IF p_resolution = 'attach_bill' THEN
    IF COALESCE(p_bill_code, '') !~ '^[A-Za-z0-9]{8}$' THEN
      RAISE EXCEPTION 'provider_payment_id_invalid';
    END IF;

    UPDATE public.payments
       SET provider_payment_id = p_bill_code,
           provider_create_status = 'created',
           provider_create_completed_at = COALESCE(provider_create_completed_at, NOW()),
           status = CASE WHEN status = 'pending' THEN 'requires_action' ELSE status END,
           updated_at = NOW()
     WHERE id = v_payment.id
     RETURNING * INTO v_payment;

    IF v_session.status = 'pending_payment' THEN
      UPDATE public.checkout_sessions
         SET status = 'requires_action',
             updated_at = NOW()
       WHERE id = v_session.id
       RETURNING * INTO v_session;
    END IF;
  ELSE
    IF v_session.status IN ('pending_payment', 'requires_action') THEN
      PERFORM public.finalize_checkout(v_session.id, 'failed', NULL, NULL);
    END IF;

    UPDATE public.payments
       SET provider_create_status = 'not_started',
           failure_reason = v_note,
           status = CASE WHEN status IN ('pending', 'requires_action') THEN 'failed' ELSE status END,
           updated_at = NOW()
     WHERE id = v_payment.id
     RETURNING * INTO v_payment;

    SELECT * INTO v_session
      FROM public.checkout_sessions
     WHERE id = v_session.id;
  END IF;

  v_after := jsonb_build_object(
    'payment_id', v_payment.id,
    'order_id', v_payment.order_id,
    'checkout_session_id', v_session.id,
    'resolution', p_resolution,
    'provider_create_status', v_payment.provider_create_status,
    'provider_payment_id', v_payment.provider_payment_id,
    'payment_status', v_payment.status,
    'session_status', v_session.status
  );

  INSERT INTO public.audit_logs (actor_id, action, entity_type, entity_id, before_data, after_data, note)
  VALUES (p_actor_id, 'toyyibpay.creating_reconciled', 'payment', v_payment.id, v_before, v_after, v_note);

  RETURN v_after;
END;
$function$;

REVOKE ALL ON FUNCTION public.reconcile_indeterminate_toyyibpay_payment(uuid, uuid, text, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.reconcile_indeterminate_toyyibpay_payment(uuid, uuid, text, text, text) TO service_role;

-- ============================================================================
-- 2. Protect cart_items held by open unpaid checkout sessions (+ finalize opt-in)
-- ============================================================================
CREATE OR REPLACE FUNCTION app_private.guard_reserved_cart_item_mutation()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  IF COALESCE(current_setting('mylawatan.allow_reserved_cart_cleanup', true), '') = 'on' THEN
    IF TG_OP = 'DELETE' THEN
      RETURN OLD;
    END IF;
    RETURN NEW;
  END IF;

  IF EXISTS (
    SELECT 1
      FROM public.checkout_reservations cr
      JOIN public.checkout_sessions cs ON cs.id = cr.checkout_session_id
     WHERE cr.cart_item_id = OLD.id
       AND cr.status = 'held'
       AND cs.status IN ('pending_payment', 'requires_action')
       AND cs.expires_at > NOW()
  ) THEN
    RAISE EXCEPTION 'cart_item_locked_by_active_checkout';
  END IF;

  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION app_private.guard_reserved_cart_item_mutation() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_guard_reserved_cart_item_mutation ON public.cart_items;
CREATE TRIGGER trg_guard_reserved_cart_item_mutation
  BEFORE UPDATE OR DELETE ON public.cart_items
  FOR EACH ROW
  EXECUTE FUNCTION app_private.guard_reserved_cart_item_mutation();

DO $migration$
DECLARE
  v_src TEXT := pg_get_functiondef('public.finalize_checkout(uuid,text,text,text)'::regprocedure);
  v_old TEXT := $old$
  DELETE FROM public.cart_items ci
   WHERE ci.cart_id = v_session.cart_id
     AND ci.id IN (
       SELECT reservation.cart_item_id
         FROM public.checkout_reservations reservation
        WHERE reservation.checkout_session_id = v_session.id
          AND reservation.status = 'committed'
          AND reservation.cart_item_id IS NOT NULL
     );
$old$;
  v_new TEXT := $new$
  PERFORM set_config('mylawatan.allow_reserved_cart_cleanup', 'on', true);
  DELETE FROM public.cart_items ci
   WHERE ci.cart_id = v_session.cart_id
     AND ci.id IN (
       SELECT reservation.cart_item_id
         FROM public.checkout_reservations reservation
        WHERE reservation.checkout_session_id = v_session.id
          AND reservation.status = 'committed'
          AND reservation.cart_item_id IS NOT NULL
     );
  PERFORM set_config('mylawatan.allow_reserved_cart_cleanup', 'off', true);
$new$;
BEGIN
  v_src := replace(v_src, E'\r\n', E'\n');
  IF position(v_old IN v_src) = 0 THEN
    RAISE EXCEPTION 'finalize_checkout_source_drift';
  END IF;
  EXECUTE replace(v_src, v_old, v_new);
END;
$migration$;

-- ============================================================================
-- 3. Align checkout_transaction_core outlet offers, shared outlet requirement,
--    and non-booking slot rejection
-- ============================================================================
DO $migration$
DECLARE
  v_src TEXT := pg_get_functiondef('public.checkout_transaction_core(uuid,uuid[],text,text,text,numeric,numeric,numeric,text,jsonb,uuid,uuid,jsonb)'::regprocedure);
  v_old_guard TEXT := $old$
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
$old$;
  v_new_guard TEXT := $new$
    IF NOT FOUND
       OR v_line.outlet_id IS NULL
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
       OR (NOT COALESCE(v_product.requires_booking, false) AND (v_cart_item.slot_id IS NOT NULL OR v_line.slot_id IS NOT NULL))
       OR v_product.requires_booking <> COALESCE(v_line.requires_booking, false) THEN
      RAISE EXCEPTION 'product_not_purchasable';
    END IF;
$new$;
  v_old_price TEXT := $old$
    v_authoritative_price := v_product.base_price + COALESCE(v_variant.price_offset, 0);
    IF v_product.outlet_id IS NULL AND v_line.outlet_id IS NOT NULL THEN
      SELECT price + COALESCE(v_variant.price_offset, 0) INTO v_authoritative_price
        FROM public.outlet_offers
       WHERE product_id = v_product.id AND outlet_id = v_line.outlet_id AND status = 'active'
       FOR SHARE;
      IF NOT FOUND THEN RAISE EXCEPTION 'product_not_purchasable_at_outlet'; END IF;
    END IF;
$old$;
  v_new_price TEXT := $new$
    v_authoritative_price := v_product.base_price + COALESCE(v_variant.price_offset, 0);
    IF (v_product.outlet_id IS NULL OR v_product.outlet_id IS DISTINCT FROM v_line.outlet_id) AND v_line.outlet_id IS NOT NULL THEN
      SELECT price + COALESCE(v_variant.price_offset, 0) INTO v_authoritative_price
        FROM public.outlet_offers
       WHERE product_id = v_product.id AND outlet_id = v_line.outlet_id AND status = 'active'
       FOR SHARE;
      IF NOT FOUND THEN RAISE EXCEPTION 'product_not_purchasable_at_outlet'; END IF;
    END IF;
$new$;
BEGIN
  v_src := replace(v_src, E'\r\n', E'\n');
  IF position(v_old_guard IN v_src) = 0 OR position(v_old_price IN v_src) = 0 THEN
    RAISE EXCEPTION 'checkout_transaction_core_source_drift';
  END IF;
  v_src := replace(v_src, v_old_guard, v_new_guard);
  v_src := replace(v_src, v_old_price, v_new_price);
  EXECUTE v_src;
END;
$migration$;

-- ============================================================================
-- 4. Atomic cart upsert RPCs (serialized per owner cart, <= 99 qty, <= 100 rows)
-- ============================================================================
CREATE OR REPLACE FUNCTION app_private.upsert_cart_item_core(
  p_user_id uuid,
  p_guest_subject_id uuid,
  p_variant_id uuid,
  p_slot_id uuid,
  p_outlet_id uuid,
  p_qty integer,
  p_nights integer DEFAULT 1,
  p_unit_price numeric DEFAULT 0,
  p_stay_details jsonb DEFAULT NULL::jsonb
) RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_cart_id UUID;
  v_existing_id UUID;
  v_existing_qty INTEGER;
  v_row_count INTEGER;
  v_nights INTEGER := COALESCE(p_nights, 1);
  v_unit_price NUMERIC := ROUND(COALESCE(p_unit_price, 0), 2);
  v_new_id UUID;
BEGIN
  IF (p_user_id IS NOT NULL) = (p_guest_subject_id IS NOT NULL) THEN
    RAISE EXCEPTION 'cart_owner_required';
  END IF;
  IF p_variant_id IS NULL AND p_slot_id IS NULL THEN
    RAISE EXCEPTION 'cart_item_requires_variant_or_slot';
  END IF;
  IF p_qty IS NULL OR p_qty NOT BETWEEN 1 AND 99 THEN
    RAISE EXCEPTION 'invalid_cart_quantity';
  END IF;
  IF v_nights NOT BETWEEN 1 AND 30 THEN
    RAISE EXCEPTION 'invalid_cart_nights';
  END IF;
  IF v_unit_price < 0 THEN
    RAISE EXCEPTION 'invalid_cart_price';
  END IF;

  PERFORM app_private.lock_checkout_owner(p_user_id, p_guest_subject_id);

  IF p_user_id IS NOT NULL THEN
    INSERT INTO public.carts (user_id)
    VALUES (p_user_id)
    ON CONFLICT (user_id) DO NOTHING;

    SELECT id INTO v_cart_id
      FROM public.carts
     WHERE user_id = p_user_id
     FOR UPDATE;
  ELSE
    INSERT INTO public.carts (guest_subject_id)
    VALUES (p_guest_subject_id)
    ON CONFLICT (guest_subject_id) DO NOTHING;

    SELECT id INTO v_cart_id
      FROM public.carts
     WHERE guest_subject_id = p_guest_subject_id
     FOR UPDATE;
  END IF;

  IF v_cart_id IS NULL THEN
    RAISE EXCEPTION 'cart_unavailable';
  END IF;

  SELECT ci.id, ci.quantity
    INTO v_existing_id, v_existing_qty
    FROM public.cart_items ci
   WHERE ci.cart_id = v_cart_id
     AND ci.variant_id IS NOT DISTINCT FROM p_variant_id
     AND ci.slot_id IS NOT DISTINCT FROM p_slot_id
     AND ci.outlet_id IS NOT DISTINCT FROM p_outlet_id
     AND COALESCE(ci.nights, 1) = v_nights
     AND (
       (ci.stay_details IS NULL AND p_stay_details IS NULL)
       OR (
         ci.stay_details IS NOT NULL
         AND p_stay_details IS NOT NULL
         AND (ci.stay_details ->> 'primaryGuestName') IS NOT DISTINCT FROM (p_stay_details ->> 'primaryGuestName')
         AND COALESCE(ci.stay_details -> 'additionalGuestNames', '[]'::jsonb) = COALESCE(p_stay_details -> 'additionalGuestNames', '[]'::jsonb)
         AND (ci.stay_details ->> 'adults') IS NOT DISTINCT FROM (p_stay_details ->> 'adults')
         AND (ci.stay_details ->> 'estimatedArrival') IS NOT DISTINCT FROM (p_stay_details ->> 'estimatedArrival')
         AND NULLIF(ci.stay_details ->> 'specialRequest', '') IS NOT DISTINCT FROM NULLIF(p_stay_details ->> 'specialRequest', '')
       )
     )
   ORDER BY ci.last_added_at DESC, ci.created_at DESC, ci.id DESC
   LIMIT 1
   FOR UPDATE;

  IF FOUND THEN
    UPDATE public.cart_items
       SET quantity = LEAST(99, v_existing_qty + p_qty),
           unit_price = v_unit_price,
           last_added_at = NOW()
     WHERE id = v_existing_id;
    RETURN v_existing_id;
  END IF;

  SELECT count(*) INTO v_row_count
    FROM public.cart_items
   WHERE cart_id = v_cart_id;
  IF v_row_count >= 100 THEN
    RAISE EXCEPTION 'cart_limit_exceeded';
  END IF;

  INSERT INTO public.cart_items (
    cart_id, variant_id, slot_id, outlet_id, quantity, nights, unit_price, stay_details, last_added_at
  )
  VALUES (
    v_cart_id, p_variant_id, p_slot_id, p_outlet_id, LEAST(99, p_qty), v_nights, v_unit_price, p_stay_details, NOW()
  )
  RETURNING id INTO v_new_id;

  RETURN v_new_id;
END;
$function$;

REVOKE ALL ON FUNCTION app_private.upsert_cart_item_core(uuid, uuid, uuid, uuid, uuid, integer, integer, numeric, jsonb) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.upsert_authenticated_cart_item(
  p_variant_id uuid,
  p_slot_id uuid,
  p_outlet_id uuid,
  p_qty integer,
  p_nights integer DEFAULT 1,
  p_unit_price numeric DEFAULT 0,
  p_stay_details jsonb DEFAULT NULL::jsonb
) RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_user_id UUID := auth.uid();
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'authentication_required';
  END IF;
  RETURN app_private.upsert_cart_item_core(
    v_user_id, NULL, p_variant_id, p_slot_id, p_outlet_id, p_qty, p_nights, p_unit_price, p_stay_details
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.upsert_authenticated_cart_item(uuid, uuid, uuid, integer, integer, numeric, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.upsert_authenticated_cart_item(uuid, uuid, uuid, integer, integer, numeric, jsonb) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.upsert_guest_cart_item(
  p_guest_subject_id uuid,
  p_variant_id uuid,
  p_slot_id uuid,
  p_outlet_id uuid,
  p_qty integer,
  p_nights integer DEFAULT 1,
  p_unit_price numeric DEFAULT 0,
  p_stay_details jsonb DEFAULT NULL::jsonb
) RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  IF COALESCE(auth.role(), '') <> 'service_role'
     AND COALESCE(auth.jwt() ->> 'role', '') <> 'service_role' THEN
    RAISE EXCEPTION 'service_role_required';
  END IF;
  IF p_guest_subject_id IS NULL OR NOT EXISTS (
    SELECT 1
      FROM public.guest_checkout_subjects
     WHERE id = p_guest_subject_id
       AND revoked_at IS NULL
       AND expires_at > NOW()
  ) THEN
    RAISE EXCEPTION 'guest_subject_unavailable';
  END IF;
  RETURN app_private.upsert_cart_item_core(
    NULL, p_guest_subject_id, p_variant_id, p_slot_id, p_outlet_id, p_qty, p_nights, p_unit_price, p_stay_details
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.upsert_guest_cart_item(uuid, uuid, uuid, uuid, integer, integer, numeric, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.upsert_guest_cart_item(uuid, uuid, uuid, uuid, integer, integer, numeric, jsonb) TO service_role;

-- ============================================================================
-- 5. Canonical Cart RLS policies and DB-level quantity upper bound
-- ============================================================================
ALTER TABLE public.carts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.cart_items ENABLE ROW LEVEL SECURITY;

DO $migration$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'carts' AND policyname = 'carts_own'
  ) THEN
    CREATE POLICY carts_own ON public.carts
      FOR ALL
      TO authenticated
      USING (user_id = (SELECT auth.uid()))
      WITH CHECK (user_id = (SELECT auth.uid()));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'cart_items' AND policyname = 'cart_items_own'
  ) THEN
    CREATE POLICY cart_items_own ON public.cart_items
      FOR ALL
      TO authenticated
      USING (
        EXISTS (
          SELECT 1 FROM public.carts c
           WHERE c.id = cart_items.cart_id AND c.user_id = (SELECT auth.uid())
        )
      )
      WITH CHECK (
        EXISTS (
          SELECT 1 FROM public.carts c
           WHERE c.id = cart_items.cart_id AND c.user_id = (SELECT auth.uid())
        )
      );
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conrelid = 'public.cart_items'::regclass AND conname = 'cart_items_quantity_max_check'
  ) THEN
    ALTER TABLE public.cart_items
      ADD CONSTRAINT cart_items_quantity_max_check CHECK (quantity BETWEEN 1 AND 99);
  END IF;
END;
$migration$;

-- ============================================================================
-- 6. Bounded 30-day expired guest cart and orphaned subject cleanup RPC
-- ============================================================================
CREATE OR REPLACE FUNCTION public.purge_expired_guest_carts(p_retention_days integer DEFAULT 30)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_cutoff TIMESTAMPTZ;
  v_subject_ids UUID[];
  v_deleted_items INTEGER := 0;
  v_deleted_carts INTEGER := 0;
  v_deleted_subjects INTEGER := 0;
BEGIN
  IF COALESCE(auth.role(), '') <> 'service_role'
     AND COALESCE(auth.jwt() ->> 'role', '') <> 'service_role' THEN
    RAISE EXCEPTION 'service_role_required';
  END IF;
  IF p_retention_days IS NULL OR p_retention_days NOT BETWEEN 1 AND 365 THEN
    RAISE EXCEPTION 'invalid_retention_days';
  END IF;

  v_cutoff := NOW() - make_interval(days => p_retention_days);

  SELECT ARRAY(
    SELECT s.id
      FROM public.guest_checkout_subjects s
     WHERE COALESCE(s.revoked_at, s.expires_at) < v_cutoff
       AND NOT EXISTS (
         SELECT 1 FROM public.checkout_sessions cs
          WHERE cs.guest_subject_id = s.id
            AND cs.status IN ('pending_payment', 'requires_action')
       )
       AND (
         EXISTS (
           SELECT 1
             FROM public.carts c
            WHERE c.guest_subject_id = s.id
              AND c.user_id IS NULL
              AND (
                EXISTS (
                  SELECT 1 FROM public.cart_items ci
                   WHERE ci.cart_id = c.id
                     AND NOT EXISTS (
                       SELECT 1 FROM public.checkout_reservations cr
                        WHERE cr.cart_item_id = ci.id AND cr.status = 'held'
                     )
                )
                OR (
                  NOT EXISTS (SELECT 1 FROM public.cart_items ci WHERE ci.cart_id = c.id)
                  AND NOT EXISTS (SELECT 1 FROM public.checkout_sessions cs WHERE cs.cart_id = c.id)
                )
              )
         )
         OR (
           NOT EXISTS (SELECT 1 FROM public.carts c WHERE c.guest_subject_id = s.id)
           AND NOT EXISTS (SELECT 1 FROM public.orders o WHERE o.guest_subject_id = s.id)
           AND NOT EXISTS (SELECT 1 FROM public.checkout_sessions cs WHERE cs.guest_subject_id = s.id)
           AND NOT EXISTS (SELECT 1 FROM public.bookings b WHERE b.guest_subject_id = s.id)
           AND NOT EXISTS (SELECT 1 FROM public.ticket_passes tp WHERE tp.guest_subject_id = s.id)
           AND NOT EXISTS (SELECT 1 FROM public.digital_entitlements de WHERE de.guest_subject_id = s.id)
         )
       )
     ORDER BY s.expires_at ASC, s.id ASC
     LIMIT 100
     FOR UPDATE OF s SKIP LOCKED
  ) INTO v_subject_ids;

  IF v_subject_ids IS NULL OR cardinality(v_subject_ids) = 0 THEN
    RETURN jsonb_build_object('deleted_subjects', 0, 'deleted_carts', 0, 'deleted_items', 0);
  END IF;

  WITH deleted_ci AS (
    DELETE FROM public.cart_items ci
     USING public.carts c
     WHERE ci.cart_id = c.id
       AND c.guest_subject_id = ANY(v_subject_ids)
       AND c.user_id IS NULL
       AND NOT EXISTS (
         SELECT 1 FROM public.checkout_reservations cr
          WHERE cr.cart_item_id = ci.id
            AND cr.status = 'held'
       )
    RETURNING ci.id
  )
  SELECT count(*)::INTEGER INTO v_deleted_items FROM deleted_ci;

  WITH deleted_c AS (
    DELETE FROM public.carts c
     WHERE c.guest_subject_id = ANY(v_subject_ids)
       AND c.user_id IS NULL
       AND NOT EXISTS (SELECT 1 FROM public.cart_items ci WHERE ci.cart_id = c.id)
       AND NOT EXISTS (SELECT 1 FROM public.checkout_sessions cs WHERE cs.cart_id = c.id)
    RETURNING c.id
  )
  SELECT count(*)::INTEGER INTO v_deleted_carts FROM deleted_c;

  WITH deleted_s AS (
    DELETE FROM public.guest_checkout_subjects s
     WHERE s.id = ANY(v_subject_ids)
       AND NOT EXISTS (SELECT 1 FROM public.carts c WHERE c.guest_subject_id = s.id)
       AND NOT EXISTS (SELECT 1 FROM public.orders o WHERE o.guest_subject_id = s.id)
       AND NOT EXISTS (SELECT 1 FROM public.checkout_sessions cs WHERE cs.guest_subject_id = s.id)
       AND NOT EXISTS (SELECT 1 FROM public.bookings b WHERE b.guest_subject_id = s.id)
       AND NOT EXISTS (SELECT 1 FROM public.ticket_passes tp WHERE tp.guest_subject_id = s.id)
       AND NOT EXISTS (SELECT 1 FROM public.digital_entitlements de WHERE de.guest_subject_id = s.id)
    RETURNING s.id
  )
  SELECT count(*)::INTEGER INTO v_deleted_subjects FROM deleted_s;

  RETURN jsonb_build_object(
    'deleted_subjects', v_deleted_subjects,
    'deleted_carts', v_deleted_carts,
    'deleted_items', v_deleted_items
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.purge_expired_guest_carts(integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.purge_expired_guest_carts(integer) TO service_role;
