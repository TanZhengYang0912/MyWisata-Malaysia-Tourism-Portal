-- Payment & Withdrawal Deep System Audit Fixes
-- Wave 1: Top-up reconciliation & terminal state preservation

CREATE OR REPLACE FUNCTION app_private.update_wallet_topup_provider_state(
  p_operation_id uuid, p_owner_user_id uuid, p_state text,
  p_session_status text DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, app_private, pg_temp
AS $$
DECLARE v_operation app_private.wallet_topup_operations%ROWTYPE;
BEGIN
  IF p_state NOT IN ('checking','open','expired','cancelled','failed','paid_pending_credit') THEN
    RAISE EXCEPTION 'wallet_topup_state_invalid';
  END IF;
  SELECT * INTO v_operation FROM app_private.wallet_topup_operations
   WHERE id=p_operation_id AND owner_user_id=p_owner_user_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'wallet_topup_operation_not_found'; END IF;
  IF v_operation.state = 'credited' THEN
    RETURN to_jsonb(v_operation);
  ELSIF v_operation.state NOT IN ('expired','cancelled','failed') THEN
    UPDATE app_private.wallet_topup_operations SET
      state=p_state,
      last_provider_check_at=clock_timestamp(), updated_at=clock_timestamp()
     WHERE id=p_operation_id;
  END IF;
  SELECT * INTO v_operation FROM app_private.wallet_topup_operations WHERE id=p_operation_id;
  RETURN to_jsonb(v_operation);
END;
$$;

CREATE OR REPLACE FUNCTION app_private.finish_wallet_topup_reconciliation(
  p_operation_id uuid, p_lease_token uuid, p_state text DEFAULT NULL
) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, app_private, pg_temp
AS $$
BEGIN
  UPDATE app_private.wallet_topup_operations SET
    state=CASE WHEN state='credited' OR p_state IS NULL THEN state ELSE p_state END,
    reconcile_lease_token=NULL,reconcile_lease_expires_at=NULL,
    updated_at=clock_timestamp()
   WHERE id=p_operation_id AND reconcile_lease_token=p_lease_token
     AND reconcile_lease_expires_at>clock_timestamp()
     AND (p_state IS NULL OR p_state IN ('open','checking','paid_pending_credit','credited','expired','cancelled','failed'));
  RETURN FOUND;
END;
$$;

-- Wave 2: Auto-process wallet_split event cancellations & release review claims on failed refund attempts

CREATE OR REPLACE FUNCTION public.cancel_event_reservations(
  p_campaign_id uuid,
  p_location_id uuid,
  p_registration_id uuid,
  p_reason text
)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_today DATE := (now() AT TIME ZONE 'Asia/Kuala_Lumpur')::DATE;
  v_order_ids UUID[];
  v_order public.orders%ROWTYPE;
  v_payment public.payments%ROWTYPE;
  v_event_starts_at TIMESTAMPTZ;
  v_auto BOOLEAN;
  v_free INTEGER := 0;
  v_auto_count INTEGER := 0;
  v_manual_count INTEGER := 0;
  v_order_id UUID;
BEGIN
  PERFORM app_private.cancel_pending_event_checkouts(p_campaign_id,p_location_id,p_registration_id);
  SELECT array_agg(DISTINCT oi.order_id) INTO v_order_ids
    FROM public.order_items oi
    JOIN public.orders o ON o.id = oi.order_id
    JOIN public.promotion_campaign_locations l ON l.id = oi.event_location_id
    LEFT JOIN public.promotion_campaign_vendors reg
      ON reg.event_location_id = oi.event_location_id AND reg.vendor_id = oi.vendor_id
   WHERE (nullif(current_setting('mywisata.shortage_listing',true),'') IS NULL OR (oi.event_listing_id=nullif(current_setting('mywisata.shortage_listing',true),'')::uuid AND oi.pickup_date=nullif(current_setting('mywisata.shortage_date',true),'')::date AND NOT EXISTS(SELECT 1 FROM public.order_items other WHERE other.order_id=oi.order_id AND (other.event_listing_id IS DISTINCT FROM oi.event_listing_id OR other.pickup_date IS DISTINCT FROM oi.pickup_date OR other.fulfil_status='fulfilled')))) AND oi.event_location_id IS NOT NULL
     AND oi.fulfil_status IN ('pending', 'ready')
     AND oi.pickup_date >= v_today
     AND lower(o.status) IN ('paid', 'completed')
     AND (p_campaign_id IS NULL OR l.campaign_id = p_campaign_id)
     AND (p_location_id IS NULL OR oi.event_location_id = p_location_id)
     AND (p_registration_id IS NULL OR reg.id = p_registration_id);

  FOREACH v_order_id IN ARRAY COALESCE(v_order_ids, ARRAY[]::UUID[]) LOOP
    SELECT * INTO v_order FROM public.orders WHERE id = v_order_id FOR UPDATE;
    IF lower(v_order.status) NOT IN ('paid', 'completed') THEN CONTINUE; END IF;

    UPDATE public.order_items
       SET fulfil_status = 'cancelled'
     WHERE order_id = v_order.id AND event_location_id IS NOT NULL AND fulfil_status IN ('pending', 'ready');
    UPDATE public.checkout_reservations
       SET status = 'released'
     WHERE kind = 'event' AND status IN ('held', 'committed')
       AND checkout_session_id IN (SELECT id FROM public.checkout_sessions WHERE order_id = v_order.id);

    IF v_order.total_amount = 0 THEN
      UPDATE public.orders SET status = 'cancelled', cancelled_at = now(), updated_at = now() WHERE id = v_order.id;
      v_free := v_free + 1;
    ELSE
      SELECT * INTO v_payment FROM public.payments
       WHERE order_id = v_order.id AND status = 'succeeded'
       ORDER BY created_at DESC LIMIT 1;
      IF FOUND AND NOT EXISTS (
        SELECT 1 FROM public.refunds r WHERE r.payment_id = v_payment.id AND r.status IN ('pending', 'approved', 'processed')
      ) THEN
        SELECT c.starts_at INTO v_event_starts_at
          FROM public.order_items oi
          JOIN public.promotion_campaign_locations l ON l.id = oi.event_location_id
          JOIN public.promotion_campaigns c ON c.id = l.campaign_id
         WHERE oi.order_id = v_order.id AND oi.event_location_id IS NOT NULL
         LIMIT 1;
        v_auto := now() < v_event_starts_at AND (
          v_payment.method = 'wallet'
          OR (v_payment.method = 'wallet_split' AND (
            v_payment.provider IS NULL
            OR v_payment.provider IN ('platform', 'platform_wallet', 'stripe', 'tng_ewallet_simulator', 'grabpay_simulator', 'bank_transfer_simulator')
          ))
          OR (v_payment.provider = 'stripe' AND v_payment.method = 'stripe_card')
          OR v_payment.provider IN ('tng_ewallet_simulator', 'grabpay_simulator', 'bank_transfer_simulator')
        );
        INSERT INTO public.refunds (payment_id, order_id, amount, reason, status, auto_process)
        VALUES (v_payment.id, v_order.id, v_order.total_amount,
                'Event cancelled: ' || COALESCE(NULLIF(btrim(p_reason), ''), 'cancelled by organiser'), 'pending', v_auto);
        IF v_auto THEN v_auto_count := v_auto_count + 1; ELSE v_manual_count := v_manual_count + 1; END IF;
      END IF;
    END IF;

    IF v_order.user_id IS NOT NULL THEN
      INSERT INTO public.notifications (user_id, type, title, body, link)
      VALUES (v_order.user_id, 'event_reservation_cancelled', 'Your event reservation was cancelled',
              CASE WHEN v_order.total_amount = 0 THEN 'The organiser cancelled this reservation.'
                   ELSE 'The organiser cancelled this reservation. Your refund is being processed.' END,
              '/customer/orders/' || v_order.id);
    ELSE
      PERFORM public.queue_guest_order_access(v_order.id,'guest-event-cancelled:'||v_order.id,'The organiser cancelled this reservation. Paid reservations follow the existing refund process.');
    END IF;
  END LOOP;

  INSERT INTO public.audit_logs (actor_id, action, entity_type, entity_id, after_data, note)
  VALUES (auth.uid(), 'event_reservations.cancelled',
          CASE WHEN p_campaign_id IS NOT NULL THEN 'promotion_campaign'
               WHEN p_location_id IS NOT NULL THEN 'promotion_campaign_location'
               ELSE 'promotion_campaign_vendor' END,
          COALESCE(p_campaign_id, p_location_id, p_registration_id),
          jsonb_build_object('free', v_free, 'auto_refunds', v_auto_count, 'manual_refunds', v_manual_count),
          NULLIF(btrim(p_reason), ''));

  RETURN jsonb_build_object('free', v_free, 'autoRefunds', v_auto_count, 'manualRefunds', v_manual_count);
END;
$function$;

CREATE OR REPLACE FUNCTION public.release_event_refund_review_claim(p_refund uuid, p_actor uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  IF coalesce(auth.role(), '') <> 'service_role'
     OR p_actor IS NULL
     OR NOT public.has_staff_permission(p_actor, 'admin.refunds.manage') THEN
    RAISE EXCEPTION 'super_admin_required';
  END IF;
  UPDATE public.refunds
     SET review_claimed_at = NULL,
         review_claimed_by = NULL,
         updated_at = now()
   WHERE id = p_refund
     AND status = 'pending'
     AND provider_refund_id IS NULL
     AND refund_scope IS DISTINCT FROM 'event_payment_compensation';
END;
$function$;

REVOKE ALL ON FUNCTION public.release_event_refund_review_claim(uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.release_event_refund_review_claim(uuid, uuid) TO service_role;

-- Wave 3: Align price_rules date/weekend checks with Asia/Kuala_Lumpur

CREATE OR REPLACE FUNCTION public.checkout_transaction_core(p_cart_id uuid, p_selected_item_ids uuid[], p_idempotency_key text, p_request_hash text, p_payment_method text, p_subtotal numeric, p_discount numeric, p_total numeric, p_voucher_code text, p_lines jsonb, p_owner_user uuid, p_owner_guest uuid, p_contact jsonb)
 RETURNS jsonb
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
  IF p_payment_method NOT IN ('mock_card', 'stripe_card', 'ewallet', 'bank_transfer', 'wallet', 'wallet_split', 'free_reservation') THEN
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
  ELSIF p_total <= 0 THEN
    RAISE EXCEPTION 'paid_method_requires_positive_total';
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
         AND (pr.valid_from IS NULL OR pr.valid_from <= (NOW() AT TIME ZONE 'Asia/Kuala_Lumpur')::date)
         AND (pr.valid_until IS NULL OR pr.valid_until >= (NOW() AT TIME ZONE 'Asia/Kuala_Lumpur')::date)
         AND NOT (pr.rule_type = 'weekend' AND EXTRACT(DOW FROM (NOW() AT TIME ZONE 'Asia/Kuala_Lumpur')) NOT IN (0, 6))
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

-- Wave 4: High-risk deadlock, overdue/reconcile governance, approver exclusions, escalation note, Stripe payout proof, adjustment reason category

CREATE OR REPLACE FUNCTION app_private.assess_withdrawal_risk(p_withdrawal_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_actor             UUID := auth.uid();
  v_request           withdrawal_requests%ROWTYPE;
  v_user              RECORD;
  v_threshold_sen     BIGINT;
  v_amount_sen        BIGINT;
  v_recent_failed     INT;
  v_active_count      INT;
  v_account_age_days  INT;
  v_risk_level        TEXT;
  v_snapshot          JSONB;
  v_assessed_at       TIMESTAMPTZ := now();
  v_existing_override TIMESTAMPTZ;
BEGIN
  IF v_actor IS NOT NULL AND NOT public.is_approver(v_actor) THEN
    RAISE EXCEPTION 'approver_required';
  END IF;

  SELECT * INTO v_request
    FROM public.withdrawal_requests
   WHERE id = p_withdrawal_id
   FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'withdrawal_not_found'; END IF;

  SELECT kyc_status, stripe_payouts_enabled, created_at
    INTO v_user
    FROM public.users
   WHERE id = v_request.user_id;

  SELECT COALESCE(value::BIGINT, 50000)
    INTO v_threshold_sen
    FROM public.platform_settings
   WHERE key = 'withdrawal.dual_approval_threshold_sen';

  v_amount_sen := ROUND(v_request.amount * 100)::BIGINT;

  SELECT COUNT(*)::INT INTO v_recent_failed
    FROM public.withdrawal_requests
   WHERE user_id = v_request.user_id
     AND status IN ('failed', 'rejected')
     AND created_at >= now() - INTERVAL '30 days';

  SELECT COUNT(*)::INT INTO v_active_count
    FROM public.withdrawal_requests
   WHERE user_id = v_request.user_id
     AND status IN ('pending','pending_second_approval','approved','processing','hold','overdue');

  v_account_age_days := GREATEST(0, EXTRACT(DAY FROM now() - v_user.created_at)::INT);

  -- Risk rules — mirrors computeRiskLevel in lib/wallet/withdrawal-risk.ts
  IF v_user.kyc_status <> 'approved'
     OR (COALESCE(v_request.payout_provider, 'stripe_connect') = 'stripe_connect' AND NOT COALESCE(v_user.stripe_payouts_enabled, false))
     OR v_recent_failed >= 3
     OR v_active_count > 1
  THEN
    v_risk_level := 'high';
  ELSIF v_amount_sen >= COALESCE(v_threshold_sen, 50000)
     OR v_recent_failed >= 1
     OR v_account_age_days < 30
  THEN
    v_risk_level := 'review';
  ELSE
    v_risk_level := 'low';
  END IF;

  v_snapshot := jsonb_build_object(
    'kyc_status',                  v_user.kyc_status,
    'payout_provider',             COALESCE(v_request.payout_provider, 'stripe_connect'),
    'payouts_enabled',             CASE WHEN COALESCE(v_request.payout_provider, 'stripe_connect') = 'stripe_connect' THEN COALESCE(v_user.stripe_payouts_enabled, false) ELSE true END,
    'amount_sen',                  v_amount_sen,
    'dual_approval_threshold_sen', COALESCE(v_threshold_sen, 50000),
    'recent_failed_count',         v_recent_failed,
    'active_request_count',        v_active_count,
    'account_age_days',            v_account_age_days
  );

  -- Preserve override fields when reassessing. If already overridden, skip the
  -- risk_level/snapshot update (override stands until Super Admin changes it).
  SELECT overridden_at INTO v_existing_override
    FROM public.withdrawal_risk_assessments
   WHERE withdrawal_id = p_withdrawal_id;

  INSERT INTO public.withdrawal_risk_assessments
    (withdrawal_id, risk_level, snapshot, assessed_at)
  VALUES
    (p_withdrawal_id, v_risk_level, v_snapshot, v_assessed_at)
  ON CONFLICT (withdrawal_id) DO UPDATE
    SET risk_level  = EXCLUDED.risk_level,
        snapshot    = EXCLUDED.snapshot,
        assessed_at = EXCLUDED.assessed_at
  WHERE withdrawal_risk_assessments.overridden_at IS NULL;

  -- Return current row (post-upsert or existing-overridden).
  SELECT risk_level, snapshot, assessed_at
    INTO v_risk_level, v_snapshot, v_assessed_at
    FROM public.withdrawal_risk_assessments
   WHERE withdrawal_id = p_withdrawal_id;

  RETURN jsonb_build_object(
    'risk_level',  v_risk_level,
    'snapshot',    v_snapshot,
    'assessed_at', v_assessed_at
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.submit_wallet_withdrawal_server(p_user_id uuid, p_request_id uuid, p_amount_sen bigint, p_destination_id uuid, p_expected_tng_phone text, p_expected_provider_reference text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_user RECORD;
  v_wallet public.wallets%ROWTYPE;
  v_destination public.payout_destinations%ROWTYPE;
  v_existing public.withdrawal_requests%ROWTYPE;
  v_min_amount_sen BIGINT;
  v_dual_threshold_sen BIGINT;
  v_dual BOOLEAN;
BEGIN
  IF COALESCE(auth.role(), '') <> 'service_role' THEN RAISE EXCEPTION 'service_role_required'; END IF;
  IF p_user_id IS NULL THEN RAISE EXCEPTION 'user_id_required'; END IF;
  IF p_request_id IS NULL THEN RAISE EXCEPTION 'request_id_required'; END IF;
  IF p_destination_id IS NULL THEN RAISE EXCEPTION 'payout_destination_required'; END IF;
  IF p_amount_sen IS NULL OR p_amount_sen <= 0 THEN RAISE EXCEPTION 'amount_must_be_positive'; END IF;

  SELECT email_verified_at, phone_verified_at, profile_completed_at, status, kyc_status, stripe_connect_account_id,
         stripe_payouts_enabled, phone, phone_verified_at
    INTO v_user
    FROM public.users
   WHERE id = p_user_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'user_not_found'; END IF;
  IF v_user.email_verified_at IS NULL OR v_user.phone_verified_at IS NULL OR v_user.profile_completed_at IS NULL OR NOT public.profile_completion_eligible(p_user_id) OR COALESCE(v_user.status, 'suspended') <> 'active' OR v_user.kyc_status <> 'approved' THEN RAISE EXCEPTION 'kyc_required'; END IF;

  SELECT * INTO v_existing
    FROM public.withdrawal_requests
   WHERE id = p_request_id FOR UPDATE;
  IF FOUND THEN
    IF v_existing.user_id <> p_user_id
       OR ROUND(v_existing.amount * 100)::BIGINT <> p_amount_sen
       OR v_existing.destination_id IS DISTINCT FROM p_destination_id THEN
      RAISE EXCEPTION 'withdrawal_request_id_conflict';
    END IF;
    RETURN jsonb_build_object(
      'request_id', v_existing.id,
      'requires_dual_approval', v_existing.requires_dual_approval,
      'status', v_existing.status,
      'replayed', true
    );
  END IF;

  SELECT * INTO v_destination
    FROM public.payout_destinations
   WHERE id = p_destination_id AND user_id = p_user_id FOR UPDATE;
  IF NOT FOUND OR v_destination.verification_status <> 'verified' THEN
    RAISE EXCEPTION 'payout_destination_required';
  END IF;
  IF v_destination.cooldown_until IS NOT NULL AND v_destination.cooldown_until > NOW() THEN
    RAISE EXCEPTION 'payout_destination_cooldown';
  END IF;

  IF v_destination.dest_type = 'ewallet' THEN
    IF v_destination.provider <> 'tng_direct_credit' THEN RAISE EXCEPTION 'payout_provider_unsupported'; END IF;
    IF v_user.phone_verified_at IS NULL
       OR NULLIF(BTRIM(COALESCE(p_expected_tng_phone, '')), '') IS NULL
       OR v_user.phone IS DISTINCT FROM p_expected_tng_phone
       OR NULLIF(BTRIM(COALESCE(p_expected_provider_reference, '')), '') IS NULL
       OR v_destination.provider_reference IS DISTINCT FROM p_expected_provider_reference THEN
      RAISE EXCEPTION 'payout_destination_identity_mismatch';
    END IF;
  ELSIF v_destination.dest_type = 'bank' THEN
    IF v_destination.provider <> 'stripe_connect'
       OR v_user.stripe_connect_account_id IS NULL
       OR NOT COALESCE(v_user.stripe_payouts_enabled, FALSE) THEN
      RAISE EXCEPTION 'payout_account_required';
    END IF;
    IF p_expected_tng_phone IS NOT NULL OR p_expected_provider_reference IS NOT NULL THEN
      RAISE EXCEPTION 'payout_destination_identity_mismatch';
    END IF;
  ELSE
    RAISE EXCEPTION 'payout_provider_unsupported';
  END IF;

  SELECT COALESCE(value::BIGINT, 5000) INTO v_min_amount_sen
    FROM public.platform_settings WHERE key = 'withdrawal.min_amount_sen';
  IF p_amount_sen < COALESCE(v_min_amount_sen, 5000) THEN RAISE EXCEPTION 'below_min_withdrawal'; END IF;
  SELECT COALESCE(value::BIGINT, 50000) INTO v_dual_threshold_sen
    FROM public.platform_settings WHERE key = 'withdrawal.dual_approval_threshold_sen';
  v_dual := p_amount_sen >= COALESCE(v_dual_threshold_sen, 50000);

  IF EXISTS (
    SELECT 1 FROM public.withdrawal_requests wr
     WHERE wr.user_id = p_user_id
       AND wr.status IN ('pending', 'pending_second_approval', 'approved', 'processing', 'hold', 'overdue')
     FOR UPDATE
  ) THEN RAISE EXCEPTION 'active_withdrawal_exists'; END IF;

  SELECT * INTO v_wallet FROM public.wallets WHERE user_id = p_user_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'wallet_not_found'; END IF;
  IF v_wallet.earnings_sen < p_amount_sen THEN RAISE EXCEPTION 'insufficient_earnings'; END IF;

  INSERT INTO public.withdrawal_requests
    (id, user_id, wallet_id, destination_id, amount, destination_label, status, requires_dual_approval)
  VALUES (
    p_request_id, p_user_id, v_wallet.id, v_destination.id, p_amount_sen::NUMERIC / 100,
    CASE WHEN v_destination.dest_type = 'ewallet'
      THEN CONCAT('TNG eWallet ', COALESCE(v_destination.masked_ref, ''))
      ELSE COALESCE(v_destination.label, 'Verified payout destination') END,
    'pending', v_dual
  );

  PERFORM app_private.assess_withdrawal_risk(p_request_id);

  UPDATE public.wallets
     SET earnings_sen = earnings_sen - p_amount_sen,
         reserved_earnings_sen = reserved_earnings_sen + p_amount_sen,
         updated_at = NOW()
   WHERE id = v_wallet.id;

  INSERT INTO public.wallet_transactions(user_id, wallet_id, type, amount_sen, bucket, direction, withdrawal_id, note)
  VALUES (p_user_id, v_wallet.id, 'withdrawal_reserve', p_amount_sen, 'earnings', 'debit', p_request_id,
    'Withdrawal reserved — pending review');
  INSERT INTO public.audit_logs(actor_id, action, entity_type, entity_id, before_data, after_data, note)
  VALUES (
    p_user_id, 'withdrawal.submitted', 'withdrawal', p_request_id,
    jsonb_build_object('earnings_sen', v_wallet.earnings_sen, 'reserved_earnings_sen', v_wallet.reserved_earnings_sen),
    jsonb_build_object('earnings_sen', v_wallet.earnings_sen - p_amount_sen,
      'reserved_earnings_sen', v_wallet.reserved_earnings_sen + p_amount_sen),
    'Customer submitted withdrawal request'
  );
  INSERT INTO public.notifications(user_id, type, title, body, link)
  VALUES (p_user_id, 'withdrawal_submitted', 'Withdrawal request submitted',
    'Your withdrawal is pending review. You will receive an update when its status changes.', '/customer/wallet');

  RETURN jsonb_build_object(
    'request_id', p_request_id,
    'requires_dual_approval', v_dual,
    'status', 'pending',
    'replayed', false
  );
END;
$function$;

CREATE OR REPLACE FUNCTION app_private.override_withdrawal_risk(p_withdrawal_id uuid, p_reason text, p_ip inet DEFAULT NULL::inet)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_actor   UUID := auth.uid();
  v_request withdrawal_requests%ROWTYPE;
  v_risk    withdrawal_risk_assessments%ROWTYPE;
  v_now     TIMESTAMPTZ := now();
BEGIN
  IF v_actor IS NULL OR NOT public.is_super_admin(v_actor) THEN
    RAISE EXCEPTION 'super_admin_required';
  END IF;
  IF char_length(BTRIM(COALESCE(p_reason, ''))) < 10 THEN
    RAISE EXCEPTION 'override_reason_too_short';
  END IF;

  SELECT * INTO v_request
    FROM public.withdrawal_requests
   WHERE id = p_withdrawal_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'withdrawal_not_found'; END IF;
  IF v_request.user_id = v_actor THEN RAISE EXCEPTION 'self_dealing'; END IF;
  IF v_request.status NOT IN (
    'pending','pending_second_approval','approved','hold','overdue'
  ) THEN
    RAISE EXCEPTION 'withdrawal_not_overridable';
  END IF;

  SELECT * INTO v_risk
    FROM public.withdrawal_risk_assessments
   WHERE withdrawal_id = p_withdrawal_id;
  IF NOT FOUND THEN
    PERFORM app_private.assess_withdrawal_risk(p_withdrawal_id);
    SELECT * INTO v_risk
      FROM public.withdrawal_risk_assessments
     WHERE withdrawal_id = p_withdrawal_id;
  END IF;
  IF NOT FOUND THEN RAISE EXCEPTION 'risk_not_assessed'; END IF;
  IF v_risk.risk_level <> 'high' THEN RAISE EXCEPTION 'risk_not_high'; END IF;

  UPDATE public.withdrawal_risk_assessments
     SET overridden_by   = v_actor,
         override_reason = BTRIM(p_reason),
         overridden_at   = v_now
   WHERE withdrawal_id = p_withdrawal_id;

  INSERT INTO public.audit_logs(actor_id, action, entity_type, entity_id, before_data, after_data, ip_address, note)
  VALUES (
    v_actor, 'withdrawal.risk_overridden', 'withdrawal', p_withdrawal_id,
    jsonb_build_object('risk_level', v_risk.risk_level, 'overridden_at', null),
    jsonb_build_object('risk_level', 'review', 'overridden_at', v_now),
    p_ip, p_reason
  );

  INSERT INTO public.notifications(user_id, type, title, body, link)
  VALUES (
    v_request.user_id,
    'withdrawal_risk_reviewed',
    'Withdrawal risk review completed',
    'Your withdrawal has passed an additional risk review and is awaiting final approval.',
    '/customer/wallet'
  );

  RETURN jsonb_build_object(
    'request_id',   p_withdrawal_id,
    'risk_level',   'review',
    'overridden_at', v_now
  );
END;
$function$;

CREATE OR REPLACE FUNCTION app_private.approve_wallet_withdrawal(p_withdrawal_id uuid, p_note text DEFAULT NULL::text, p_ip inet DEFAULT NULL::inet, p_reason_category text DEFAULT 'review_completed'::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_actor UUID := auth.uid();
  v_request public.withdrawal_requests%ROWTYPE;
  v_user RECORD;
  v_threshold_sen BIGINT;
  v_amount_sen BIGINT;
  v_recent_failed INT;
  v_active_count INT;
  v_account_age_days INT;
  v_risk_level TEXT;
  v_snapshot JSONB;
  v_risk_overridden BOOLEAN;
  v_approve_count INT;
  v_final_status TEXT;
  v_ready BOOLEAN;
  v_required INT;
  v_note TEXT;
BEGIN
  IF v_actor IS NULL OR NOT public.has_staff_permission(v_actor, 'admin.withdrawal.approve') THEN
    RAISE EXCEPTION 'withdrawal_permission_required';
  END IF;
  v_note := NULLIF(BTRIM(p_note), '');
  IF v_note IS NOT NULL AND (char_length(v_note) < 10 OR char_length(v_note) > 500) THEN
    RAISE EXCEPTION 'note_length_invalid';
  END IF;
  IF NULLIF(BTRIM(COALESCE(p_reason_category, '')), '') IS NULL THEN
    RAISE EXCEPTION 'reason_category_required';
  END IF;
  SELECT *
    INTO v_request
    FROM public.withdrawal_requests
   WHERE id = p_withdrawal_id
   FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'withdrawal_not_found'; END IF;
  IF v_request.user_id = v_actor THEN RAISE EXCEPTION 'self_dealing'; END IF;
  IF v_request.status NOT IN ('pending', 'pending_second_approval', 'overdue') THEN
    RAISE EXCEPTION 'withdrawal_not_approvable';
  END IF;

  v_amount_sen := ROUND(v_request.amount * 100)::BIGINT;
  SELECT kyc_status, stripe_payouts_enabled, created_at
    INTO v_user
    FROM public.users
   WHERE id = v_request.user_id;
  SELECT COALESCE(value::BIGINT, 50000)
    INTO v_threshold_sen
    FROM public.platform_settings
   WHERE key = 'withdrawal.dual_approval_threshold_sen';
  SELECT COUNT(*)::INT
    INTO v_recent_failed
    FROM public.withdrawal_requests
   WHERE user_id = v_request.user_id
     AND status IN ('failed', 'rejected')
     AND created_at >= NOW() - INTERVAL '30 days';
  SELECT COUNT(*)::INT
    INTO v_active_count
    FROM public.withdrawal_requests
   WHERE user_id = v_request.user_id
     AND status IN ('pending', 'pending_second_approval', 'approved', 'processing', 'hold', 'overdue');
  v_account_age_days := GREATEST(0, EXTRACT(DAY FROM NOW() - v_user.created_at)::INT);

  IF v_user.kyc_status <> 'approved'
     OR (
       COALESCE(v_request.payout_provider, 'stripe_connect') = 'stripe_connect'
       AND NOT COALESCE(v_user.stripe_payouts_enabled, FALSE)
     )
     OR v_recent_failed >= 3
     OR v_active_count > 1 THEN
    v_risk_level := 'high';
  ELSIF v_amount_sen >= COALESCE(v_threshold_sen, 50000)
        OR v_recent_failed >= 1
        OR v_account_age_days < 30 THEN
    v_risk_level := 'review';
  ELSE
    v_risk_level := 'low';
  END IF;

  v_snapshot := jsonb_build_object(
    'kyc_status', v_user.kyc_status,
    'payout_provider', COALESCE(v_request.payout_provider, 'stripe_connect'),
    'payouts_enabled', CASE
      WHEN COALESCE(v_request.payout_provider, 'stripe_connect') = 'stripe_connect'
        THEN COALESCE(v_user.stripe_payouts_enabled, FALSE)
      ELSE TRUE
    END,
    'amount_sen', v_amount_sen,
    'approval_cycle', v_request.approval_cycle,
    'recent_failed_count', v_recent_failed,
    'active_request_count', v_active_count,
    'account_age_days', v_account_age_days
  );
  SELECT overridden_at IS NOT NULL
    INTO v_risk_overridden
    FROM public.withdrawal_risk_assessments
   WHERE withdrawal_id = p_withdrawal_id;
  INSERT INTO public.withdrawal_risk_assessments(withdrawal_id, risk_level, snapshot, assessed_at)
  VALUES (p_withdrawal_id, v_risk_level, v_snapshot, NOW())
  ON CONFLICT (withdrawal_id) DO UPDATE SET
    risk_level = EXCLUDED.risk_level,
    snapshot = EXCLUDED.snapshot,
    assessed_at = EXCLUDED.assessed_at
  WHERE withdrawal_risk_assessments.overridden_at IS NULL;
  SELECT risk_level, overridden_at IS NOT NULL
    INTO v_risk_level, v_risk_overridden
    FROM public.withdrawal_risk_assessments
   WHERE withdrawal_id = p_withdrawal_id;
  IF v_risk_level = 'high' AND NOT COALESCE(v_risk_overridden, FALSE) THEN
    RAISE EXCEPTION 'high_risk_override_required';
  END IF;

  BEGIN
    INSERT INTO public.withdrawal_approvals(
      request_id, approver_id, action, note, approval_cycle, reason_category
    ) VALUES (
      p_withdrawal_id, v_actor, 'approve', v_note, v_request.approval_cycle, p_reason_category
    );
  EXCEPTION WHEN unique_violation THEN
    RAISE EXCEPTION 'already_approved_by_this_actor';
  END;

  SELECT COUNT(DISTINCT approver_id)::INT
    INTO v_approve_count
    FROM public.withdrawal_approvals
   WHERE request_id = p_withdrawal_id
     AND approval_cycle = v_request.approval_cycle
     AND action = 'approve';
  v_required := CASE WHEN v_request.requires_dual_approval THEN 2 ELSE 1 END;
  v_ready := NOT v_request.requires_dual_approval OR v_approve_count >= v_required;
  v_final_status := CASE WHEN v_ready THEN 'approved' ELSE 'pending_second_approval' END;

  UPDATE public.withdrawal_requests
     SET status = v_final_status,
         overdue_from_status = NULL,
         updated_at = NOW()
   WHERE id = p_withdrawal_id;
  INSERT INTO public.audit_logs(
    actor_id, action, entity_type, entity_id, before_data, after_data, ip_address, note
  ) VALUES (
    v_actor,
    'withdrawal.approval_recorded',
    'withdrawal',
    p_withdrawal_id,
    jsonb_build_object(
      'status', v_request.status,
      'approval_count', v_approve_count - 1,
      'approval_cycle', v_request.approval_cycle
    ),
    jsonb_build_object(
      'status', v_final_status,
      'approval_count', v_approve_count,
      'approval_cycle', v_request.approval_cycle,
      'ready', v_ready
    ),
    p_ip,
    v_note
  );
  INSERT INTO public.notifications(user_id, type, title, body, link, event_key, category, metadata)
  VALUES (
    v_request.user_id,
    CASE WHEN v_ready THEN 'withdrawal_approved' ELSE 'withdrawal_second_approval_pending' END,
    CASE WHEN v_ready THEN 'Withdrawal approved — payout in progress' ELSE 'Withdrawal partially approved — awaiting second review' END,
    CASE WHEN v_ready THEN 'Your withdrawal has been approved and will be transferred to your selected payout destination shortly.' ELSE 'Your withdrawal has received its first approval and requires one more review.' END,
    '/customer/wallet',
    'withdrawal_approval:' || p_withdrawal_id::TEXT || ':' || v_request.approval_cycle::TEXT || ':' || v_approve_count::TEXT,
    'wallet',
    jsonb_build_object(
      'withdrawal_id', p_withdrawal_id,
      'approval_cycle', v_request.approval_cycle,
      'approval_count', v_approve_count
    )
  );

  RETURN jsonb_build_object(
    'request_id', p_withdrawal_id,
    'status', v_final_status,
    'ready', v_ready,
    'approval_count', v_approve_count,
    'required_approvals', v_required,
    'risk_level', v_risk_level,
    'user_id', v_request.user_id,
    'amount_rm', v_request.amount,
    'approval_cycle', v_request.approval_cycle
  );
END;
$function$;

CREATE OR REPLACE FUNCTION app_private.resume_wallet_withdrawal(p_id uuid, p_reason text, p_ip inet DEFAULT NULL::inet, p_reason_category text DEFAULT 'other'::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_actor UUID := auth.uid();
  v_request withdrawal_requests%ROWTYPE;
  v_old_cycle INTEGER;
  v_new_cycle INTEGER;
BEGIN
  IF v_actor IS NULL OR NOT public.has_staff_permission(v_actor, 'admin.withdrawal.approve') THEN RAISE EXCEPTION 'approver_required'; END IF;
  IF char_length(BTRIM(COALESCE(p_reason, ''))) < 10 OR char_length(BTRIM(p_reason)) > 500 THEN
    RAISE EXCEPTION 'withdrawal_reason_invalid';
  END IF;
  IF NULLIF(BTRIM(COALESCE(p_reason_category, '')), '') IS NULL THEN RAISE EXCEPTION 'reason_category_required'; END IF;
  SELECT * INTO v_request FROM public.withdrawal_requests WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'withdrawal_not_found'; END IF;
  IF v_request.user_id = v_actor THEN RAISE EXCEPTION 'self_dealing'; END IF;
  IF v_request.status <> 'hold' THEN RAISE EXCEPTION 'withdrawal_not_resumable'; END IF;
  v_old_cycle := COALESCE(v_request.approval_cycle, 1);
  v_new_cycle := v_old_cycle + 1;
  INSERT INTO public.withdrawal_approvals(request_id, approver_id, action, note, approval_cycle, reason_category)
  VALUES (p_id, v_actor, 'resume', p_reason, v_old_cycle, p_reason_category);
  UPDATE public.withdrawal_requests
     SET status = 'pending', approval_cycle = v_new_cycle,
         customer_reason = NULL, customer_reason_category = NULL, customer_visible_at = NULL, updated_at = NOW()
   WHERE id = p_id;
  UPDATE public.withdrawal_risk_assessments
     SET overridden_by = NULL,
         override_reason = NULL,
         overridden_at = NULL
   WHERE withdrawal_id = p_id;
  PERFORM app_private.assess_withdrawal_risk(p_id);
  INSERT INTO public.audit_logs(actor_id, action, entity_type, entity_id, before_data, after_data, ip_address, note)
  VALUES (v_actor, 'withdrawal.resumed', 'withdrawal', p_id,
          jsonb_build_object('status', 'hold', 'approval_cycle', v_old_cycle),
          jsonb_build_object('status', 'pending', 'approval_cycle', v_new_cycle, 'reason_category', p_reason_category),
          p_ip, p_reason);
  INSERT INTO public.notifications(user_id, type, title, body, link, event_key, category, metadata)
  VALUES (v_request.user_id, 'withdrawal_resumed', 'Withdrawal review resumed',
          'Your withdrawal review has resumed. A fresh approval review is now in progress.',
          '/customer/wallet', 'withdrawal_resumed:' || p_id::text || ':' || v_new_cycle::text,
          'wallet', jsonb_build_object('withdrawal_id', p_id, 'approval_cycle', v_new_cycle));
  RETURN jsonb_build_object('user_id', v_request.user_id, 'amount_rm', v_request.amount, 'status', 'pending', 'approval_cycle', v_new_cycle);
END;
$function$;

CREATE OR REPLACE FUNCTION app_private.escalate_withdrawals(p_now timestamp with time zone DEFAULT now())
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_escalation_hours      BIGINT;
  v_hold_escalation_hours BIGINT;
  v_rec                   withdrawal_requests%ROWTYPE;
  v_escalated             INT := 0;
BEGIN
  SELECT COALESCE(value::BIGINT, 48)
    INTO v_escalation_hours
    FROM public.platform_settings
   WHERE key = 'withdrawal.escalation_hours';

  SELECT COALESCE(value::BIGINT, 168)
    INTO v_hold_escalation_hours
    FROM public.platform_settings
   WHERE key = 'withdrawal.hold_escalation_hours';

  FOR v_rec IN
    SELECT * FROM public.withdrawal_requests
     WHERE (
       status IN ('pending', 'pending_second_approval')
       AND created_at <= p_now - (COALESCE(v_escalation_hours, 48) || ' hours')::INTERVAL
     ) OR (
       status = 'hold'
       AND updated_at <= p_now - (COALESCE(v_hold_escalation_hours, 168) || ' hours')::INTERVAL
     )
     FOR UPDATE SKIP LOCKED
  LOOP
    UPDATE public.withdrawal_requests
       SET overdue_from_status = v_rec.status,
           status              = 'overdue',
           updated_at          = p_now
     WHERE id = v_rec.id;

    INSERT INTO public.audit_logs(actor_id, action, entity_type, entity_id, before_data, after_data, note)
    VALUES (
      NULL, 'withdrawal.escalated', 'withdrawal', v_rec.id,
      jsonb_build_object('status', v_rec.status),
      jsonb_build_object('status', 'overdue'),
      'Auto-escalated after ' || CASE WHEN v_rec.status = 'hold' THEN COALESCE(v_hold_escalation_hours, 168) ELSE COALESCE(v_escalation_hours, 48) END || 'h'
    );

    -- Notify customer.
    INSERT INTO public.notifications(user_id, type, title, body, link)
    VALUES (
      v_rec.user_id, 'withdrawal_overdue',
      'Withdrawal review is taking longer than expected',
      'Your withdrawal is under extended review. Our team will contact you if additional information is needed.',
      '/customer/wallet'
    );

    v_escalated := v_escalated + 1;
  END LOOP;

  RETURN v_escalated;
END;
$function$;

CREATE OR REPLACE FUNCTION app_private.deliver_withdrawal_approver_notifications(p_id uuid, p_cycle integer, p_stage text, p_token uuid, p_cursor uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  job app_private.withdrawal_approver_jobs%ROWTYPE;
  withdrawal public.withdrawal_requests%ROWTYPE;
  recipients jsonb;
  stage_suffix text;
  notification_type text;
  notification_key_prefix text;
  notification_title text;
  notification_body text;
BEGIN
  PERFORM app_private.require_kyc_job_service();
  SELECT * INTO withdrawal FROM public.withdrawal_requests WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN
    UPDATE app_private.withdrawal_approver_jobs SET completed = true, token = NULL, lease_until = NULL
     WHERE withdrawal_id = p_id AND cycle = p_cycle AND stage = p_stage AND token = p_token AND cursor_id IS NOT DISTINCT FROM p_cursor;
    RETURN jsonb_build_object('stale', true, 'recipients', '[]'::jsonb);
  END IF;

  SELECT * INTO job FROM app_private.withdrawal_approver_jobs
   WHERE withdrawal_id = p_id AND cycle = p_cycle AND stage = p_stage
     AND token = p_token AND cursor_id IS NOT DISTINCT FROM p_cursor AND lease_until > now() AND NOT completed
   FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('stale', true, 'recipients', '[]'::jsonb); END IF;

  IF withdrawal.status IS DISTINCT FROM p_stage OR coalesce(withdrawal.approval_cycle, 1) IS DISTINCT FROM p_cycle THEN
    UPDATE app_private.withdrawal_approver_jobs SET completed = true, token = NULL, lease_until = NULL
     WHERE withdrawal_id = p_id AND cycle = p_cycle AND stage = p_stage AND token = p_token;
    RETURN jsonb_build_object('stale', true, 'recipients', '[]'::jsonb);
  END IF;

  SELECT coalesce(jsonb_agg(to_jsonb(batch)), '[]'::jsonb) INTO recipients
    FROM (
      SELECT users.id, users.email, users.full_name, users.preferred_locale
        FROM public.users
       WHERE users.id <> withdrawal.user_id
         AND (p_cursor IS NULL OR users.id > p_cursor)
         AND users.status = 'active'
         AND (CASE WHEN p_stage = 'overdue'
              THEN EXISTS (
                SELECT 1 FROM public.user_roles AS assignment
                JOIN public.roles AS role_row ON role_row.id = assignment.role_id
                WHERE assignment.user_id = users.id
                  AND assignment.vendor_id IS NULL
                  AND assignment.outlet_id IS NULL
                  AND role_row.name = 'super_admin'
              )
              ELSE EXISTS (
                SELECT 1 FROM public.user_roles
                 WHERE user_roles.user_id = users.id AND user_roles.vendor_id IS NULL AND user_roles.outlet_id IS NULL
              ) AND public.has_staff_permission(users.id, 'admin.withdrawal.approve')
             END)
         AND (p_stage <> 'pending_second_approval' OR NOT EXISTS (
           SELECT 1 FROM public.withdrawal_approvals AS wa
            WHERE wa.request_id = withdrawal.id
              AND coalesce(wa.approval_cycle, 1) = coalesce(withdrawal.approval_cycle, 1)
              AND wa.action = 'approve'
              AND wa.approver_id = users.id
         ))
       ORDER BY users.id LIMIT 25
    ) AS batch;

  stage_suffix := CASE WHEN p_stage = 'pending_second_approval' THEN ':stage:second' ELSE '' END;
  notification_type := CASE WHEN p_stage = 'overdue' THEN 'withdrawal_overdue' ELSE 'withdrawal_approval_task' END;
  notification_key_prefix := CASE WHEN p_stage = 'overdue' THEN 'withdrawal_overdue:' ELSE 'withdrawal_submitted:' END;
  notification_title := CASE WHEN p_stage = 'overdue' THEN 'Withdrawal review is overdue' ELSE 'Withdrawal awaiting review' END;
  notification_body := CASE WHEN p_stage = 'overdue'
    THEN 'An overdue withdrawal needs Super Admin attention in the protected Admin workspace.'
    ELSE 'A withdrawal review task is waiting. Open the protected Admin page to review it.' END;

  INSERT INTO public.notifications(user_id, type, title, body, link, category, event_key, metadata)
  SELECT recipient.id, notification_type, notification_title, notification_body,
         '/admin/withdrawals/' || p_id::text, 'wallet',
         notification_key_prefix || p_id::text || ':cycle:' || p_cycle::text || ':approver:' || recipient.id::text || stage_suffix,
         jsonb_build_object('withdrawal_id', p_id, 'approval_cycle', p_cycle)
    FROM jsonb_to_recordset(recipients) AS recipient(id uuid)
  ON CONFLICT (event_key) DO NOTHING;

  RETURN jsonb_build_object('stale', false, 'recipients', recipients);
END;
$function$;

CREATE OR REPLACE FUNCTION public.reconcile_stuck_withdrawal_payout(
  p_withdrawal_id uuid,
  p_actor_id uuid,
  p_outcome text,
  p_note text,
  p_ip inet DEFAULT NULL::inet,
  p_reason_category text DEFAULT 'other'::text
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_request public.withdrawal_requests%ROWTYPE;
  v_wallet public.wallets%ROWTYPE;
  v_amount_sen bigint;
  v_note text;
BEGIN
  IF COALESCE(auth.role(), '') <> 'service_role' THEN
    RAISE EXCEPTION 'service_role_required';
  END IF;
  IF p_actor_id IS NULL OR NOT public.is_super_admin(p_actor_id) THEN
    RAISE EXCEPTION 'super_admin_required';
  END IF;
  IF p_outcome NOT IN ('unlock', 'paid', 'failed') THEN
    RAISE EXCEPTION 'invalid_reconciliation_outcome';
  END IF;
  v_note := BTRIM(COALESCE(p_note, ''));
  IF char_length(v_note) < 10 OR char_length(v_note) > 500 THEN
    RAISE EXCEPTION 'withdrawal_reason_invalid';
  END IF;

  SELECT * INTO v_request
    FROM public.withdrawal_requests
   WHERE id = p_withdrawal_id
   FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'withdrawal_not_found'; END IF;
  IF v_request.user_id = p_actor_id THEN RAISE EXCEPTION 'self_dealing'; END IF;
  IF NOT (
    v_request.status = 'processing'
    OR (v_request.status = 'approved' AND v_request.payout_execution_claim_token IS NOT NULL)
  ) THEN
    RAISE EXCEPTION 'withdrawal_not_reconcilable';
  END IF;

  v_amount_sen := ROUND(v_request.amount * 100)::bigint;

  IF p_outcome = 'unlock' THEN
    IF v_request.status <> 'approved' OR v_request.stripe_payout_id IS NOT NULL THEN
      RAISE EXCEPTION 'withdrawal_not_unlockable';
    END IF;
    UPDATE public.withdrawal_requests
       SET payout_execution_claim_token = NULL,
           payout_execution_claimed_at = NULL,
           payout_attempt_started_at = NULL,
           updated_at = NOW()
     WHERE id = p_withdrawal_id;

    INSERT INTO public.audit_logs(actor_id, action, entity_type, entity_id, before_data, after_data, ip_address, note)
    VALUES (
      p_actor_id, 'withdrawal.payout_reconciled', 'withdrawal', p_withdrawal_id,
      jsonb_build_object('status', v_request.status, 'locked', true),
      jsonb_build_object('status', 'approved', 'outcome', 'unlock', 'locked', false, 'reason_category', p_reason_category),
      p_ip, v_note
    );
    RETURN jsonb_build_object('request_id', p_withdrawal_id, 'status', 'approved', 'outcome', 'unlock', 'user_id', v_request.user_id, 'amount_rm', v_request.amount);
  END IF;

  SELECT * INTO v_wallet FROM public.wallets WHERE id = v_request.wallet_id FOR UPDATE;
  IF NOT FOUND OR v_wallet.reserved_earnings_sen < v_amount_sen THEN
    RAISE EXCEPTION 'withdrawal_reserve_missing';
  END IF;

  IF p_outcome = 'paid' THEN
    IF (COALESCE(v_request.payout_provider, 'stripe_connect') = 'stripe_connect' AND (v_request.stripe_transfer_id IS NULL OR v_request.stripe_payout_id IS NULL))
       OR (v_request.payout_provider = 'tng_direct_credit' AND v_request.payout_provider_event_id IS NULL) THEN
      RAISE EXCEPTION 'withdrawal_not_reconcilable';
    END IF;
    UPDATE public.wallets
       SET reserved_earnings_sen = reserved_earnings_sen - v_amount_sen,
           withdrawn_earnings_sen = withdrawn_earnings_sen + v_amount_sen,
           updated_at = NOW()
     WHERE id = v_wallet.id;

    INSERT INTO public.wallet_transactions(
      user_id, wallet_id, type, amount_sen, bucket, direction, withdrawal_id, idempotency_key, note
    ) VALUES (
      v_request.user_id, v_wallet.id, 'withdrawal_complete', v_amount_sen,
      'earnings', 'debit', p_withdrawal_id,
      'withdrawal_complete:' || p_withdrawal_id, v_note
    ) ON CONFLICT (user_id, idempotency_key) WHERE idempotency_key IS NOT NULL DO NOTHING;

    UPDATE public.withdrawal_requests
       SET status = 'paid',
           payout_execution_claim_token = NULL,
           payout_execution_claimed_at = NULL,
           payout_failure_code = NULL,
           payout_failure_message = NULL,
           payout_failure_category = NULL,
           payout_failure_at = NULL,
           payout_failure_retryable = NULL,
           updated_at = NOW()
     WHERE id = p_withdrawal_id;

    INSERT INTO public.notifications(user_id, type, title, body, link, event_key, category, metadata)
    VALUES (
      v_request.user_id, 'withdrawal_paid', 'Withdrawal completed',
      'Your approved withdrawal payout has been reconciled as completed.',
      '/customer/wallet', 'withdrawal_paid:' || p_withdrawal_id::text, 'wallet',
      jsonb_build_object('withdrawal_id', p_withdrawal_id)
    ) ON CONFLICT (event_key) DO NOTHING;
  ELSE
    UPDATE public.wallets
       SET earnings_sen = earnings_sen + v_amount_sen,
           reserved_earnings_sen = reserved_earnings_sen - v_amount_sen,
           updated_at = NOW()
     WHERE id = v_wallet.id;

    INSERT INTO public.wallet_transactions(
      user_id, wallet_id, type, amount_sen, bucket, direction, withdrawal_id, note
    ) VALUES (
      v_request.user_id, v_wallet.id, 'withdrawal_cancel', v_amount_sen,
      'earnings', 'credit', p_withdrawal_id, v_note
    );

    UPDATE public.withdrawal_requests
       SET status = 'failed',
           payout_execution_claim_token = NULL,
           payout_execution_claimed_at = NULL,
           payout_failure_code = 'MANUAL_RECONCILIATION_FAILED',
           payout_failure_message = LEFT(v_note, 500),
           payout_failure_category = 'unknown',
           payout_failure_at = NOW(),
           payout_failure_retryable = false,
           updated_at = NOW()
     WHERE id = p_withdrawal_id;

    INSERT INTO public.notifications(user_id, type, title, body, link, event_key, category, metadata)
    VALUES (
      v_request.user_id, 'withdrawal_failed', 'Withdrawal payout failed',
      'Your withdrawal payout could not be completed and the funds have been returned to your earnings balance.',
      '/customer/wallet', 'withdrawal_failed:' || p_withdrawal_id::text, 'wallet',
      jsonb_build_object('withdrawal_id', p_withdrawal_id)
    ) ON CONFLICT (event_key) DO NOTHING;
  END IF;

  INSERT INTO public.audit_logs(actor_id, action, entity_type, entity_id, before_data, after_data, ip_address, note)
  VALUES (
    p_actor_id, 'withdrawal.payout_reconciled', 'withdrawal', p_withdrawal_id,
    jsonb_build_object('status', v_request.status),
    jsonb_build_object('status', p_outcome, 'outcome', p_outcome, 'reason_category', p_reason_category),
    p_ip, v_note
  );

  RETURN jsonb_build_object('request_id', p_withdrawal_id, 'status', p_outcome, 'outcome', p_outcome, 'user_id', v_request.user_id, 'amount_rm', v_request.amount);
END;
$function$;

REVOKE ALL ON FUNCTION public.reconcile_stuck_withdrawal_payout(uuid, uuid, text, text, inet, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.reconcile_stuck_withdrawal_payout(uuid, uuid, text, text, inet, text) TO service_role;

CREATE OR REPLACE FUNCTION app_private.staff_withdrawal_binding(
  p_user_id uuid,
  p_action text,
  p_withdrawal_id uuid,
  p_payload jsonb
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE w public.withdrawal_requests%ROWTYPE;
BEGIN
  SELECT * INTO w FROM public.withdrawal_requests WHERE id=p_withdrawal_id FOR UPDATE;
  IF NOT FOUND OR w.user_id=p_user_id THEN RAISE EXCEPTION 'withdrawal_not_authorizable'; END IF;
  IF p_action NOT IN ('approve','retry-payout','fraud-override','reconcile-payout') THEN RAISE EXCEPTION 'invalid_action'; END IF;
  IF (p_action='approve' AND w.status NOT IN ('pending','pending_second_approval','overdue'))
    OR (p_action='retry-payout' AND w.status<>'approved')
    OR (p_action='reconcile-payout' AND NOT (w.status='processing' OR (w.status='approved' AND w.payout_execution_claim_token IS NOT NULL)))
    OR (p_action='fraud-override' AND w.status NOT IN ('pending','pending_second_approval','approved','hold','overdue')) THEN
    RAISE EXCEPTION 'withdrawal_not_authorizable';
  END IF;
  IF p_action IN ('fraud-override', 'reconcile-payout') THEN
    IF NOT public.is_super_admin(p_user_id) THEN RAISE EXCEPTION 'super_admin_required'; END IF;
  ELSIF NOT public.has_staff_permission(p_user_id,'admin.withdrawal.approve') THEN
    RAISE EXCEPTION 'withdrawal_permission_required';
  END IF;
  RETURN app_private.staff_withdrawal_snapshot(p_withdrawal_id)||jsonb_build_object('action',p_action,'payload',p_payload);
END;
$function$;

CREATE OR REPLACE FUNCTION public.authorize_staff_withdrawal_action(
  p_withdrawal_id uuid,
  p_action text,
  p_payload jsonb,
  p_proof_id uuid,
  p_ip inet DEFAULT NULL::inet,
  p_actor_id uuid DEFAULT NULL::uuid,
  p_session_id uuid DEFAULT NULL::uuid
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE v_actor uuid; v_session uuid; v_binding jsonb; v_proof app_private.withdrawal_authorization_proofs%ROWTYPE; v_result jsonb;
BEGIN
  IF auth.role()='authenticated' THEN
    v_actor:=auth.uid(); v_session:=NULLIF(auth.jwt()->>'session_id','')::uuid;
    IF p_actor_id IS NOT NULL OR p_session_id IS NOT NULL THEN RAISE EXCEPTION 'actor_override_forbidden'; END IF;
  ELSIF auth.role()='service_role' AND p_action IN ('retry-payout', 'reconcile-payout') THEN
    v_actor:=p_actor_id; v_session:=p_session_id;
  ELSE RAISE EXCEPTION 'authenticated_actor_required'; END IF;
  IF NOT app_private.staff_session_verified(v_actor,v_session) THEN RAISE EXCEPTION 'staff_verification_required'; END IF;
  v_binding:=app_private.staff_withdrawal_binding(v_actor,p_action,p_withdrawal_id,p_payload);
  SELECT * INTO v_proof FROM app_private.withdrawal_authorization_proofs
    WHERE id=p_proof_id AND user_id=v_actor AND session_id=v_session AND expires_at>now() AND consumed_at IS NULL
      AND method='password_totp' FOR UPDATE;
  IF NOT FOUND OR v_proof.binding IS DISTINCT FROM v_binding THEN RAISE EXCEPTION 'proof_required'; END IF;
  UPDATE app_private.withdrawal_authorization_proofs SET consumed_at=now() WHERE id=v_proof.id;
  IF p_action='approve' THEN
    v_result:=app_private.approve_wallet_withdrawal(p_withdrawal_id,p_payload->>'note',p_ip,p_payload->>'reasonCategory');
  ELSIF p_action='fraud-override' THEN
    v_result:=app_private.override_withdrawal_risk(p_withdrawal_id,p_payload->>'reason',p_ip);
  ELSIF p_action='retry-payout' AND auth.role()='service_role' THEN
    v_result:=public.record_withdrawal_payout_retry(p_withdrawal_id,v_actor,p_payload->>'note',p_ip,p_payload->>'reasonCategory');
  ELSIF p_action='reconcile-payout' AND auth.role()='service_role' THEN
    v_result:=public.reconcile_stuck_withdrawal_payout(p_withdrawal_id,v_actor,p_payload->>'outcome',p_payload->>'note',p_ip,COALESCE(p_payload->>'reasonCategory','other'));
  ELSE RAISE EXCEPTION 'invalid_action'; END IF;
  RETURN v_result;
END;
$function$;

ALTER TABLE public.payout_provider_events
  DROP CONSTRAINT IF EXISTS payout_provider_events_ingestion_source_check;
ALTER TABLE public.payout_provider_events
  ADD CONSTRAINT payout_provider_events_ingestion_source_check
  CHECK (ingestion_source = ANY (ARRAY['tng_mock_webhook'::text, 'stripe_connect_webhook'::text, 'migration_backfill'::text, 'unknown'::text]));

ALTER TABLE public.payout_provider_events
  DROP CONSTRAINT IF EXISTS payout_provider_events_verification_method_check;
ALTER TABLE public.payout_provider_events
  ADD CONSTRAINT payout_provider_events_verification_method_check
  CHECK (verification_method = ANY (ARRAY['hmac_sha256'::text, 'stripe_signature'::text, 'legacy_unverified'::text, 'unverified'::text]));

CREATE OR REPLACE FUNCTION public.record_stripe_connect_payout_event(
  p_withdrawal_id uuid,
  p_event_id text,
  p_provider_payout_id text,
  p_status text,
  p_failure_code text,
  p_failure_category text,
  p_failure_retryable boolean,
  p_payload_sha256 text,
  p_amount_sen bigint,
  p_currency text,
  p_provider_occurred_at timestamptz
) RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  IF COALESCE(auth.role(), '') <> 'service_role' THEN
    RAISE EXCEPTION 'service_role_required';
  END IF;
  INSERT INTO public.payout_provider_events(
    withdrawal_id, provider, event_id, provider_payout_id, status,
    failure_code, failure_category, failure_retryable, payload_sha256,
    amount_sen, currency, provider_occurred_at, signature_verified,
    verification_method, ingestion_source
  ) VALUES (
    p_withdrawal_id, 'stripe_connect', LEFT(p_event_id, 255), LEFT(p_provider_payout_id, 255), p_status,
    LEFT(p_failure_code, 120), p_failure_category, COALESCE(p_failure_retryable, false), p_payload_sha256,
    p_amount_sen, UPPER(COALESCE(p_currency, 'MYR')), COALESCE(p_provider_occurred_at, NOW()), true,
    'stripe_signature', 'stripe_connect_webhook'
  ) ON CONFLICT (provider, event_id) DO NOTHING;
END;
$function$;

REVOKE ALL ON FUNCTION public.record_stripe_connect_payout_event(uuid, text, text, text, text, text, boolean, text, bigint, text, timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.record_stripe_connect_payout_event(uuid, text, text, text, text, text, boolean, text, bigint, text, timestamptz) TO service_role;

ALTER TABLE public.wallet_adjustments
  ADD COLUMN IF NOT EXISTS reason_category text;

DROP FUNCTION IF EXISTS public.apply_wallet_adjustment(uuid, text, text, bigint, text, uuid);
DROP FUNCTION IF EXISTS app_private.apply_wallet_adjustment(uuid, text, text, bigint, text, uuid);

CREATE OR REPLACE FUNCTION app_private.apply_wallet_adjustment(p_user_id uuid, p_bucket text, p_direction text, p_amount_sen bigint, p_reason text, p_request_id uuid DEFAULT NULL::uuid, p_reason_category text DEFAULT 'other'::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_actor UUID := auth.uid();
  v_wallet public.wallets%ROWTYPE;
  v_existing_tx_id UUID;
  v_transaction_id UUID;
  v_before JSONB;
  v_after JSONB;
  v_type TEXT;
BEGIN
  IF v_actor IS NULL
     OR NOT public.is_super_admin(v_actor)
     OR NOT EXISTS (SELECT 1 FROM public.users WHERE id = v_actor AND status = 'active') THEN
    RAISE EXCEPTION 'super_admin_required';
  END IF;
  IF p_bucket NOT IN ('topup', 'earnings') OR p_direction NOT IN ('credit', 'debit') THEN
    RAISE EXCEPTION 'invalid_wallet_adjustment';
  END IF;
  IF p_amount_sen IS NULL OR p_amount_sen <= 0 THEN
    RAISE EXCEPTION 'invalid_wallet_adjustment_amount';
  END IF;
  IF char_length(BTRIM(COALESCE(p_reason, ''))) < 10 THEN
    RAISE EXCEPTION 'wallet_adjustment_reason_too_short';
  END IF;

  IF p_request_id IS NOT NULL THEN
    PERFORM pg_advisory_xact_lock(hashtext('wallet_adj:' || v_actor::text || ':' || p_request_id::text));
    SELECT wa.wallet_transaction_id
      INTO v_existing_tx_id
      FROM public.wallet_adjustments AS wa
     WHERE wa.actor_id = v_actor
       AND wa.request_id = p_request_id;
    IF v_existing_tx_id IS NOT NULL THEN
      SELECT * INTO v_wallet FROM public.wallets WHERE user_id = p_user_id;
      RETURN jsonb_build_object(
        'transaction_id', v_existing_tx_id,
        'topup_sen', COALESCE(v_wallet.topup_sen, 0)::text,
        'earnings_sen', COALESCE(v_wallet.earnings_sen, 0)::text,
        'deduplicated', true
      );
    END IF;
  END IF;

  SELECT * INTO v_wallet FROM public.wallets WHERE user_id = p_user_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'wallet_not_found'; END IF;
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
    (p_user_id, v_wallet.id, v_type, p_amount_sen, p_bucket, p_direction, p_reason)
  RETURNING id INTO v_transaction_id;

  INSERT INTO public.wallet_adjustments(user_id, wallet_transaction_id, actor_id, reason, reason_category, request_id)
  VALUES (p_user_id, v_transaction_id, v_actor, p_reason, COALESCE(NULLIF(BTRIM(p_reason_category), ''), 'other'), p_request_id);

  SELECT jsonb_build_object('topup_sen', topup_sen, 'earnings_sen', earnings_sen)
    INTO v_after FROM public.wallets WHERE id = v_wallet.id;
  INSERT INTO public.audit_logs(actor_id, action, entity_type, entity_id, before_data, after_data, note)
  VALUES (v_actor, 'wallet.adjusted', 'wallet_transaction', v_transaction_id, v_before, v_after || jsonb_build_object('reason_category', COALESCE(NULLIF(BTRIM(p_reason_category), ''), 'other')), p_reason);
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

CREATE OR REPLACE FUNCTION public.apply_wallet_adjustment(
  p_user_id uuid,
  p_bucket text,
  p_direction text,
  p_amount_sen bigint,
  p_reason text,
  p_request_id uuid DEFAULT NULL::uuid,
  p_reason_category text DEFAULT 'other'::text
) RETURNS jsonb
LANGUAGE sql
SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT app_private.apply_wallet_adjustment(
    p_user_id,
    p_bucket,
    p_direction,
    p_amount_sen,
    p_reason,
    p_request_id,
    p_reason_category
  );
$function$;

REVOKE ALL ON FUNCTION public.apply_wallet_adjustment(uuid, text, text, bigint, text, uuid, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.apply_wallet_adjustment(uuid, text, text, bigint, text, uuid, text) TO authenticated;

-- ---------------------------------------------------------------------------
-- Wave 5: Customer & Vendor Payout Destinations (Default Switch & Removal)
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.set_default_payout_destination(
  p_user_id uuid,
  p_destination_id uuid
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_destination public.payout_destinations%ROWTYPE;
BEGIN
  IF COALESCE(auth.role(), '') <> 'service_role' THEN
    RAISE EXCEPTION 'service_role_required';
  END IF;
  IF p_user_id IS NULL THEN RAISE EXCEPTION 'user_id_required'; END IF;
  IF p_destination_id IS NULL THEN RAISE EXCEPTION 'destination_id_required'; END IF;

  SELECT * INTO v_destination
    FROM public.payout_destinations
   WHERE id = p_destination_id AND user_id = p_user_id
   FOR UPDATE;

  IF NOT FOUND OR v_destination.verification_status <> 'verified' THEN
    RAISE EXCEPTION 'payout_destination_required';
  END IF;
  IF v_destination.cooldown_until IS NOT NULL AND v_destination.cooldown_until > NOW() THEN
    RAISE EXCEPTION 'payout_destination_cooldown';
  END IF;

  UPDATE public.payout_destinations
     SET is_default = false,
         updated_at = NOW()
   WHERE user_id = p_user_id
     AND is_default = true
     AND id <> p_destination_id;

  UPDATE public.payout_destinations
     SET is_default = true,
         updated_at = NOW()
   WHERE id = p_destination_id
  RETURNING * INTO v_destination;

  RETURN jsonb_build_object(
    'id', v_destination.id,
    'dest_type', v_destination.dest_type,
    'provider', v_destination.provider,
    'label', v_destination.label,
    'masked_ref', v_destination.masked_ref,
    'verification_status', v_destination.verification_status,
    'is_default', v_destination.is_default,
    'cooldown_until', v_destination.cooldown_until
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.set_default_payout_destination(uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.set_default_payout_destination(uuid, uuid) TO service_role;

CREATE OR REPLACE FUNCTION public.remove_payout_destination(
  p_user_id uuid,
  p_destination_id uuid
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_destination public.payout_destinations%ROWTYPE;
  v_has_history BOOLEAN := false;
  v_mode TEXT;
BEGIN
  IF COALESCE(auth.role(), '') <> 'service_role' THEN
    RAISE EXCEPTION 'service_role_required';
  END IF;
  IF p_user_id IS NULL THEN RAISE EXCEPTION 'user_id_required'; END IF;
  IF p_destination_id IS NULL THEN RAISE EXCEPTION 'destination_id_required'; END IF;

  SELECT * INTO v_destination
    FROM public.payout_destinations
   WHERE id = p_destination_id AND user_id = p_user_id
   FOR UPDATE;

  IF NOT FOUND OR v_destination.verification_status = 'disabled' THEN
    RAISE EXCEPTION 'payout_destination_not_found';
  END IF;

  IF EXISTS (
    SELECT 1
      FROM public.withdrawal_requests wr
     WHERE wr.destination_id = p_destination_id
       AND wr.status IN ('pending', 'pending_second_approval', 'approved', 'processing', 'hold', 'overdue')
     FOR UPDATE
  ) THEN
    RAISE EXCEPTION 'active_withdrawal_exists';
  END IF;

  SELECT EXISTS (
    SELECT 1
      FROM public.withdrawal_requests wr
     WHERE wr.destination_id = p_destination_id
  ) INTO v_has_history;

  IF v_has_history THEN
    UPDATE public.payout_destinations
       SET verification_status = 'disabled',
           disabled_at = COALESCE(disabled_at, NOW()),
           is_default = false,
           updated_at = NOW()
     WHERE id = p_destination_id;
    v_mode := 'disabled';
  ELSE
    DELETE FROM public.payout_destinations
     WHERE id = p_destination_id;
    v_mode := 'deleted';
  END IF;

  IF v_destination.is_default THEN
    UPDATE public.payout_destinations
       SET is_default = true,
           updated_at = NOW()
     WHERE id = (
       SELECT pd.id
         FROM public.payout_destinations pd
        WHERE pd.user_id = p_user_id
          AND pd.verification_status = 'verified'
          AND (pd.cooldown_until IS NULL OR pd.cooldown_until <= NOW())
        ORDER BY pd.created_at DESC
        LIMIT 1
     );
  END IF;

  RETURN jsonb_build_object(
    'removed', true,
    'id', p_destination_id,
    'mode', v_mode
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.remove_payout_destination(uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.remove_payout_destination(uuid, uuid) TO service_role;
