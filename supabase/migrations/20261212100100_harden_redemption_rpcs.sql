-- Harden store voucher, food order, and event pickup redemption RPCs to match
-- retail pickup's atomic status & refund guards, and fix redemption history
-- category stats so selecting a kind tab does not zero out other category counts.

CREATE OR REPLACE FUNCTION public.redeem_store_voucher(
  p_claim_id UUID,
  p_voucher_id UUID,
  p_vendor_id UUID,
  p_outlet_id UUID,
  p_redeemed_by UUID,
  p_token_fingerprint TEXT
) RETURNS JSONB
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_claim public.customer_voucher_claims%ROWTYPE;
  v_voucher public.vouchers%ROWTYPE;
  v_vendor public.vendors%ROWTYPE;
  v_outlet public.outlets%ROWTYPE;
  v_redemption public.voucher_store_redemptions%ROWTYPE;
BEGIN
  SELECT * INTO v_vendor FROM public.vendors WHERE id = p_vendor_id;
  IF NOT FOUND OR v_vendor.status IS DISTINCT FROM 'approved' THEN
    RAISE EXCEPTION 'store_redemption_vendor_unavailable';
  END IF;

  SELECT * INTO v_outlet
    FROM public.outlets
   WHERE id = p_outlet_id AND vendor_id = p_vendor_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'store_redemption_outlet_forbidden';
  END IF;
  IF v_outlet.status IS DISTINCT FROM 'active' THEN
    RAISE EXCEPTION 'store_redemption_outlet_unavailable';
  END IF;

  SELECT * INTO v_voucher
    FROM public.vouchers
   WHERE id = p_voucher_id AND vendor_id = p_vendor_id
   FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'store_redemption_voucher_not_found'; END IF;
  IF NOT v_voucher.is_active OR v_voucher.review_status <> 'approved' THEN
    RAISE EXCEPTION 'store_redemption_voucher_inactive';
  END IF;
  IF v_voucher.redemption_mode NOT IN ('in_store', 'both') THEN
    RAISE EXCEPTION 'store_redemption_mode_not_supported';
  END IF;
  IF v_voucher.valid_from IS NOT NULL AND v_voucher.valid_from > NOW() THEN
    RAISE EXCEPTION 'store_redemption_not_started';
  END IF;
  IF v_voucher.valid_until IS NOT NULL AND v_voucher.valid_until < NOW() THEN
    RAISE EXCEPTION 'store_redemption_expired';
  END IF;
  IF v_voucher.outlet_id IS NOT NULL AND v_voucher.outlet_id <> p_outlet_id THEN
    RAISE EXCEPTION 'store_redemption_wrong_outlet';
  END IF;
  IF v_voucher.max_uses IS NOT NULL AND v_voucher.uses_count + v_voucher.reserved_uses >= v_voucher.max_uses THEN
    RAISE EXCEPTION 'store_redemption_limit_reached';
  END IF;

  SELECT * INTO v_claim
    FROM public.customer_voucher_claims
   WHERE id = p_claim_id AND voucher_id = p_voucher_id
   FOR UPDATE;
  IF NOT FOUND OR v_claim.status <> 'claimed' THEN
    RAISE EXCEPTION 'store_redemption_claim_unavailable';
  END IF;
  IF v_claim.expires_at IS NOT NULL AND v_claim.expires_at < NOW() THEN
    RAISE EXCEPTION 'store_redemption_claim_expired';
  END IF;

  INSERT INTO public.voucher_store_redemptions (
    claim_id, voucher_id, user_id, vendor_id, outlet_id, redeemed_by, token_fingerprint
  ) VALUES (
    v_claim.id, v_voucher.id, v_claim.user_id, p_vendor_id, p_outlet_id, p_redeemed_by, p_token_fingerprint
  ) RETURNING * INTO v_redemption;

  UPDATE public.vouchers
     SET uses_count = uses_count + 1
   WHERE id = v_voucher.id;
  UPDATE public.customer_voucher_claims
     SET status = 'redeemed', redeemed_at = v_redemption.redeemed_at
   WHERE id = v_claim.id;

  RETURN jsonb_build_object(
    'id', v_redemption.id,
    'claim_id', v_redemption.claim_id,
    'voucher_id', v_redemption.voucher_id,
    'outlet_id', v_redemption.outlet_id,
    'redeemed_at', v_redemption.redeemed_at
  );
EXCEPTION
  WHEN unique_violation THEN
    RAISE EXCEPTION 'store_redemption_claim_already_redeemed';
END;
$$;

REVOKE ALL ON FUNCTION public.redeem_store_voucher(UUID, UUID, UUID, UUID, UUID, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.redeem_store_voucher(UUID, UUID, UUID, UUID, UUID, TEXT) TO service_role;

CREATE OR REPLACE FUNCTION public.fulfil_food_order_group(
  p_order_id UUID,
  p_outlet_id UUID,
  p_vendor_id UUID,
  p_operator_id UUID
) RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_order public.orders%ROWTYPE;
  v_vendor public.vendors%ROWTYPE;
  v_outlet public.outlets%ROWTYPE;
  v_refund_paused BOOLEAN;
  v_expected INTEGER;
  v_updated INTEGER;
  v_mode TEXT;
  v_item_details JSONB;
  v_now TIMESTAMPTZ := now();
BEGIN
  SELECT * INTO v_order FROM public.orders WHERE id = p_order_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'food_order_not_found'; END IF;
  IF lower(v_order.status) NOT IN ('paid', 'completed') THEN RAISE EXCEPTION 'food_order_not_paid'; END IF;

  SELECT * INTO v_vendor FROM public.vendors WHERE id = p_vendor_id;
  SELECT * INTO v_outlet FROM public.outlets WHERE id = p_outlet_id;
  IF v_vendor.status IS DISTINCT FROM 'approved' THEN RAISE EXCEPTION 'food_vendor_unavailable'; END IF;
  IF v_outlet.vendor_id IS DISTINCT FROM p_vendor_id OR v_outlet.status IS DISTINCT FROM 'active' THEN
    RAISE EXCEPTION 'food_outlet_unavailable';
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM public.refunds r
     WHERE r.order_id = p_order_id
       AND lower(coalesce(r.status, '')) NOT IN ('rejected', 'cancelled', 'canceled', 'voided')
       AND (
         lower(coalesce(r.status, '')) <> 'failed'
         OR r.provider_refund_id IS NOT NULL
         OR r.provider_failure_code IS NOT NULL
         OR r.provider_failure_message IS NOT NULL
       )
  ) INTO v_refund_paused;
  IF v_refund_paused THEN RAISE EXCEPTION 'food_refund_active'; END IF;

  SELECT count(*), min(oi.food_fulfilment_mode)
    INTO v_expected, v_mode
    FROM public.order_items oi
    JOIN public.products p ON p.id = oi.product_id
    JOIN public.categories c ON c.id = p.category_id
   WHERE oi.order_id = p_order_id
     AND oi.outlet_id = p_outlet_id
     AND oi.vendor_id = p_vendor_id
     AND c.slug = 'food'
     AND oi.fulfil_status <> 'cancelled';
  IF v_expected = 0 THEN RAISE EXCEPTION 'food_order_already_fulfilled'; END IF;
  IF EXISTS (
    SELECT 1 FROM public.order_items oi
    JOIN public.products p ON p.id = oi.product_id
    JOIN public.categories c ON c.id = p.category_id
    WHERE oi.order_id = p_order_id AND oi.outlet_id = p_outlet_id AND oi.vendor_id = p_vendor_id
      AND c.slug = 'food' AND oi.fulfil_status <> 'cancelled'
      AND (oi.fulfil_status NOT IN ('pending', 'ready') OR oi.food_qr_scanned_at IS NOT NULL)
  ) THEN RAISE EXCEPTION 'food_order_already_fulfilled'; END IF;
  IF v_mode IS NULL OR v_mode NOT IN ('dine_in', 'takeaway') OR EXISTS (
    SELECT 1 FROM public.order_items oi
    JOIN public.products p ON p.id = oi.product_id
    JOIN public.categories c ON c.id = p.category_id
    WHERE oi.order_id = p_order_id AND oi.outlet_id = p_outlet_id AND oi.vendor_id = p_vendor_id
      AND c.slug = 'food' AND oi.fulfil_status <> 'cancelled'
      AND oi.food_fulfilment_mode IS DISTINCT FROM v_mode
  ) THEN RAISE EXCEPTION 'food_order_mode_inconsistent'; END IF;

  UPDATE public.order_items oi
     SET food_qr_scanned_at = v_now,
         fulfil_status = CASE WHEN v_mode = 'takeaway' THEN 'fulfilled' ELSE oi.fulfil_status END,
         fulfilled_at = CASE WHEN v_mode = 'takeaway' THEN v_now ELSE oi.fulfilled_at END
    FROM public.products p
    JOIN public.categories c ON c.id = p.category_id
   WHERE oi.order_id = p_order_id
     AND oi.outlet_id = p_outlet_id
     AND oi.vendor_id = p_vendor_id
     AND oi.product_id = p.id
     AND c.slug = 'food'
     AND oi.fulfil_status <> 'cancelled'
     AND oi.food_qr_scanned_at IS NULL
     AND oi.fulfil_status IN ('pending', 'ready');
  GET DIAGNOSTICS v_updated = ROW_COUNT;
  IF v_updated <> v_expected THEN RAISE EXCEPTION 'food_order_fulfilment_conflict'; END IF;

  SELECT coalesce(jsonb_agg(jsonb_build_object(
    'name', oi.product_name,
    'variant', oi.variant_name,
    'quantity', oi.quantity
  ) ORDER BY oi.id), '[]'::JSONB)
    INTO v_item_details
    FROM public.order_items oi
    JOIN public.products p ON p.id = oi.product_id
    JOIN public.categories c ON c.id = p.category_id
   WHERE oi.order_id = p_order_id AND oi.outlet_id = p_outlet_id
     AND oi.vendor_id = p_vendor_id AND c.slug = 'food'
     AND oi.food_qr_scanned_at = v_now;

  INSERT INTO public.audit_logs (actor_id, action, entity_type, entity_id, after_data)
  VALUES (
    p_operator_id,
    'food_order.scanned',
    'order',
    p_order_id,
    jsonb_build_object(
      'vendor_id', p_vendor_id,
      'outlet_id', p_outlet_id,
      'mode', v_mode,
      'status', CASE WHEN v_mode = 'takeaway' THEN 'fulfilled' ELSE 'checked_in' END,
      'items_scanned', v_updated,
      'item_details', v_item_details
    )
  );

  RETURN jsonb_build_object(
    'success', true,
    'order_id', p_order_id,
    'outlet_id', p_outlet_id,
    'mode', v_mode,
    'status', CASE WHEN v_mode = 'takeaway' THEN 'fulfilled' ELSE 'checked_in' END,
    'items_scanned', v_updated,
    'operator_id', p_operator_id
  );
END;
$$;

REVOKE ALL ON FUNCTION public.fulfil_food_order_group(UUID, UUID, UUID, UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fulfil_food_order_group(UUID, UUID, UUID, UUID) TO service_role;

CREATE OR REPLACE FUNCTION public.fulfil_event_pickup(
  p_order_id UUID,
  p_vendor_id UUID,
  p_location_id UUID,
  p_pickup_date DATE,
  p_pickup_slot_id UUID,
  p_operator_id UUID
) RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_status TEXT;
  v_vendor_status TEXT;
  v_refund_paused BOOLEAN;
  v_now TIMESTAMPTZ;
  v_today DATE;
  v_total INTEGER;
  v_open INTEGER;
  v_missing_time INTEGER;
  v_future_time INTEGER;
  v_pickup_times JSONB;
  v_item_details JSONB;
BEGIN
  SELECT lower(status) INTO v_status
    FROM public.orders
   WHERE id = p_order_id
   FOR UPDATE;
  IF NOT FOUND OR v_status NOT IN ('paid', 'completed') THEN
    RAISE EXCEPTION 'event_pickup_not_paid';
  END IF;

  SELECT status INTO v_vendor_status FROM public.vendors WHERE id = p_vendor_id;
  IF v_vendor_status IS DISTINCT FROM 'approved' THEN
    RAISE EXCEPTION 'event_pickup_vendor_unavailable';
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM public.refunds r
     WHERE r.order_id = p_order_id
       AND lower(coalesce(r.status, '')) NOT IN ('rejected', 'cancelled', 'canceled', 'voided')
       AND (
         lower(coalesce(r.status, '')) <> 'failed'
         OR r.provider_refund_id IS NOT NULL
         OR r.provider_failure_code IS NOT NULL
         OR r.provider_failure_message IS NOT NULL
       )
  ) INTO v_refund_paused;
  IF v_refund_paused THEN
    RAISE EXCEPTION 'event_pickup_refund_active';
  END IF;

  v_now := clock_timestamp();
  v_today := (v_now AT TIME ZONE 'Asia/Kuala_Lumpur')::DATE;
  IF p_pickup_date IS DISTINCT FROM v_today THEN
    RAISE EXCEPTION 'event_pickup_wrong_date';
  END IF;

  PERFORM 1
    FROM public.order_items
   WHERE order_id = p_order_id
     AND vendor_id = p_vendor_id
     AND event_location_id = p_location_id
     AND pickup_date = p_pickup_date
     AND (p_pickup_slot_id IS NULL OR pickup_slot_id = p_pickup_slot_id)
     AND fulfil_status <> 'cancelled'
   FOR UPDATE;

  SELECT count(*),
         count(*) FILTER (WHERE fulfil_status IN ('pending', 'ready')),
         count(*) FILTER (WHERE fulfil_status IN ('pending', 'ready') AND slot_starts_at IS NULL),
         count(*) FILTER (WHERE fulfil_status IN ('pending', 'ready') AND slot_starts_at > v_now)
    INTO v_total, v_open, v_missing_time, v_future_time
    FROM public.order_items
   WHERE order_id = p_order_id
     AND vendor_id = p_vendor_id
     AND event_location_id = p_location_id
     AND pickup_date = p_pickup_date
     AND (p_pickup_slot_id IS NULL OR pickup_slot_id = p_pickup_slot_id)
     AND fulfil_status <> 'cancelled';

  IF v_total = 0 THEN RAISE EXCEPTION 'event_pickup_not_found'; END IF;
  IF v_open = 0 THEN RAISE EXCEPTION 'event_pickup_already_fulfilled'; END IF;
  IF v_missing_time > 0 THEN RAISE EXCEPTION 'event_pickup_time_unavailable'; END IF;
  IF v_future_time > 0 THEN RAISE EXCEPTION 'event_pickup_not_yet'; END IF;

  SELECT COALESCE(jsonb_agg(slot_times.slot_starts_at ORDER BY slot_times.slot_starts_at), '[]'::JSONB)
    INTO v_pickup_times
    FROM (
      SELECT DISTINCT slot_starts_at::TEXT AS slot_starts_at
        FROM public.order_items
       WHERE order_id = p_order_id
         AND vendor_id = p_vendor_id
         AND event_location_id = p_location_id
         AND pickup_date = p_pickup_date
         AND (p_pickup_slot_id IS NULL OR pickup_slot_id = p_pickup_slot_id)
         AND fulfil_status IN ('pending', 'ready')
    ) AS slot_times;

  SELECT COALESCE(
           jsonb_agg(
             jsonb_build_object('name', product_name, 'variant', variant_name, 'quantity', quantity)
             ORDER BY product_name, id
           ),
           '[]'::JSONB
         )
    INTO v_item_details
    FROM public.order_items
   WHERE order_id = p_order_id
     AND vendor_id = p_vendor_id
     AND event_location_id = p_location_id
     AND pickup_date = p_pickup_date
     AND (p_pickup_slot_id IS NULL OR pickup_slot_id = p_pickup_slot_id)
     AND fulfil_status IN ('pending', 'ready');

  UPDATE public.order_items
     SET fulfil_status = 'fulfilled', fulfilled_at = v_now
   WHERE order_id = p_order_id
     AND vendor_id = p_vendor_id
     AND event_location_id = p_location_id
     AND pickup_date = p_pickup_date
     AND (p_pickup_slot_id IS NULL OR pickup_slot_id = p_pickup_slot_id)
     AND fulfil_status IN ('pending', 'ready');

  INSERT INTO public.audit_logs (actor_id, action, entity_type, entity_id, after_data)
  VALUES (
    p_operator_id,
    'event_pickup.fulfilled',
    'order',
    p_order_id,
    jsonb_build_object(
      'vendor_id', p_vendor_id,
      'location_id', p_location_id,
      'pickup_date', p_pickup_date,
      'pickup_slot_id', p_pickup_slot_id,
      'pickup_times', v_pickup_times,
      'item_details', v_item_details,
      'items', v_open
    )
  );

  RETURN jsonb_build_object(
    'orderId', p_order_id,
    'status', 'fulfilled',
    'items', v_open,
    'pickupSlotId', p_pickup_slot_id,
    'pickupTimes', v_pickup_times,
    'itemDetails', v_item_details
  );
END;
$$;

REVOKE ALL ON FUNCTION public.fulfil_event_pickup(UUID, UUID, UUID, DATE, UUID, UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fulfil_event_pickup(UUID, UUID, UUID, DATE, UUID, UUID) TO service_role;

-- Compute per-kind summary counters before applying p_kind so selecting a category tab
-- preserves other category counts while pagination totals match the active kind & search filters.
CREATE OR REPLACE FUNCTION public.list_vendor_redemption_history(
  p_vendor_id UUID,
  p_scope_outlet_ids UUID[],
  p_outlet_id UUID,
  p_kind TEXT,
  p_query TEXT,
  p_page INTEGER,
  p_page_size INTEGER
) RETURNS JSONB
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  WITH args AS (
    SELECT greatest(1, coalesce(p_page, 1)) AS requested_page,
      least(50, greatest(1, coalesce(p_page_size, 15))) AS page_size,
      lower(trim(coalesce(p_query, ''))) AS search_query,
      coalesce(nullif(trim(coalesce(p_kind, 'all')), ''), 'all') AS requested_kind
  ), records AS (
    SELECT r.id::TEXT AS id, 'voucher'::TEXT AS kind, r.redeemed_at,
      o.id AS outlet_id, coalesce(o.name, 'Assigned outlet') AS outlet_name,
      concat_ws(', ', o.city, o.state) AS outlet_location,
      coalesce(v.code, '—') AS item_code, coalesce(v.name, 'Store Voucher') AS item_name,
      CASE WHEN v.voucher_type = 'percent' THEN coalesce(v.discount_value, 0)::TEXT || '% OFF'
        WHEN v.voucher_type = 'fixed' THEN 'RM' || to_char(coalesce(v.discount_value, 0), 'FM999999990.00') || ' OFF'
        ELSE 'Buy 1 Free 1' END AS item_details,
      coalesce(customer.full_name, 'Verified Customer') AS customer_name, coalesce(customer.email, '—') AS customer_email,
      staff.full_name AS staff_name, staff.email AS staff_email, coalesce(v.discount_value, 0)::NUMERIC AS discount_value,
      0::INTEGER AS ticket_admissions
    FROM public.voucher_store_redemptions r
    JOIN public.vouchers v ON v.id = r.voucher_id
    JOIN public.outlets o ON o.id = r.outlet_id AND o.vendor_id = p_vendor_id
    LEFT JOIN public.users customer ON customer.id = r.user_id
    LEFT JOIN public.users staff ON staff.id = r.redeemed_by
    WHERE r.vendor_id = p_vendor_id AND r.outlet_id = ANY(coalesce(p_scope_outlet_ids, ARRAY[]::UUID[]))
      AND (p_outlet_id IS NULL OR r.outlet_id = p_outlet_id)
    UNION ALL
    SELECT e.id::TEXT, 'ticket', e.scanned_at, o.id, coalesce(o.name, 'Assigned outlet'), concat_ws(', ', o.city, o.state),
      coalesce(b.display_id, upper(left(b.id::TEXT, 8))), coalesce(oi.product_name, 'Experience Ticket'),
      coalesce(e.entries_admitted, 0)::TEXT || ' entries admitted', coalesce(u.full_name, 'Guest Ticket Holder'),
      coalesce(u.email, '—'), NULL::TEXT, NULL::TEXT, 0::NUMERIC, greatest(coalesce(e.entries_admitted, 0), 0)::INTEGER
    FROM public.check_in_events e
    JOIN public.bookings b ON b.id = e.booking_id
    JOIN public.order_items oi ON oi.id = b.order_item_id AND oi.vendor_id = p_vendor_id AND oi.outlet_id = e.outlet_id
    LEFT JOIN public.products product ON product.id = oi.product_id
    JOIN public.outlets o ON o.id = e.outlet_id AND o.vendor_id = p_vendor_id
    LEFT JOIN public.users u ON u.id = b.customer_id
    WHERE e.vendor_id = p_vendor_id AND e.outlet_id = ANY(coalesce(p_scope_outlet_ids, ARRAY[]::UUID[]))
      AND (p_outlet_id IS NULL OR e.outlet_id = p_outlet_id)
      AND (product.id IS NULL OR product.requires_booking IS TRUE OR EXISTS (
        SELECT 1
          FROM public.product_places AS admission_place
         WHERE admission_place.product_id = product.id
           AND admission_place.relation_type = 'admission'
      ))
    UNION ALL
    SELECT b.id::TEXT, 'ticket', b.check_in_at, o.id, coalesce(o.name, 'Assigned outlet'), concat_ws(', ', o.city, o.state),
      coalesce(b.display_id, upper(left(b.id::TEXT, 8))), coalesce(oi.product_name, 'Experience Ticket'),
      coalesce(tp.entries_used, oi.quantity, 1)::TEXT || ' entries admitted', coalesce(u.full_name, 'Guest Ticket Holder'),
      coalesce(u.email, '—'), NULL::TEXT, NULL::TEXT, 0::NUMERIC, greatest(coalesce(tp.entries_used, oi.quantity, 1), 0)::INTEGER
    FROM public.bookings b
    JOIN public.order_items oi ON oi.id = b.order_item_id AND oi.vendor_id = p_vendor_id
    LEFT JOIN public.products product ON product.id = oi.product_id
    JOIN public.outlets o ON o.id = oi.outlet_id AND o.vendor_id = p_vendor_id
    LEFT JOIN public.users u ON u.id = b.customer_id
    LEFT JOIN public.ticket_passes tp ON tp.booking_id = b.id
    WHERE b.check_in_at IS NOT NULL AND oi.outlet_id = ANY(coalesce(p_scope_outlet_ids, ARRAY[]::UUID[]))
      AND (p_outlet_id IS NULL OR oi.outlet_id = p_outlet_id)
      AND (product.id IS NULL OR product.requires_booking IS TRUE OR EXISTS (
        SELECT 1
          FROM public.product_places AS admission_place
         WHERE admission_place.product_id = product.id
           AND admission_place.relation_type = 'admission'
      ))
      AND NOT EXISTS (SELECT 1 FROM public.check_in_events e WHERE e.booking_id = b.id)
    UNION ALL
    SELECT a.id::TEXT, 'food_order'::TEXT, a.created_at, o.id, coalesce(o.name, 'Assigned outlet'), concat_ws(', ', o.city, o.state),
      upper(left(a.entity_id::TEXT, 8)),
      coalesce((SELECT string_agg(DISTINCT item->>'name', ', ') FROM jsonb_array_elements(coalesce(a.after_data->'item_details', '[]'::JSONB)) AS elements(item)), 'Food order'),
      initcap(replace(coalesce(a.after_data->>'mode', 'food'), '_', ' ')) || ' · ' || coalesce(a.after_data->>'items_scanned', '0') || ' items scanned',
      coalesce(customer.full_name, 'Verified Customer'), coalesce(customer.email, '—'), staff.full_name, staff.email,
      0::NUMERIC, 0::INTEGER
    FROM public.audit_logs a
    JOIN public.outlets o ON o.id::TEXT = a.after_data->>'outlet_id' AND o.vendor_id = p_vendor_id
    JOIN public.orders ord ON ord.id = a.entity_id
    LEFT JOIN public.users customer ON customer.id = ord.user_id
    LEFT JOIN public.users staff ON staff.id = a.actor_id
    WHERE a.action = 'food_order.scanned' AND a.entity_type = 'order'
      AND a.after_data->>'vendor_id' = p_vendor_id::TEXT
      AND o.id = ANY(coalesce(p_scope_outlet_ids, ARRAY[]::UUID[]))
      AND (p_outlet_id IS NULL OR o.id = p_outlet_id)
    UNION ALL
    SELECT a.id::TEXT, 'event_pickup', a.created_at, loc.id, coalesce(loc.name, 'Event location'), coalesce(loc.address, ''),
      upper(left(a.entity_id::TEXT, 8)),
      coalesce((SELECT string_agg(DISTINCT item->>'name', ', ') FROM jsonb_array_elements(coalesce(a.after_data->'item_details', '[]'::JSONB)) AS elements(item)), 'Event pickup'),
      'Collected', coalesce(customer.full_name, 'Verified Customer'), coalesce(customer.email, '—'), staff.full_name, staff.email,
      0::NUMERIC, 0::INTEGER
    FROM public.audit_logs a
    LEFT JOIN public.orders ord ON ord.id = a.entity_id
    LEFT JOIN public.users customer ON customer.id = ord.user_id
    LEFT JOIN public.users staff ON staff.id = a.actor_id
    LEFT JOIN public.promotion_campaign_locations loc ON loc.id::TEXT = a.after_data->>'location_id'
    WHERE a.action = 'event_pickup.fulfilled' AND a.entity_type = 'order'
      AND a.after_data->>'vendor_id' = p_vendor_id::TEXT
      AND (p_outlet_id IS NULL OR loc.id = p_outlet_id)
    UNION ALL
    SELECT a.id::TEXT, 'retail_pickup', a.created_at, o.id, coalesce(o.name, 'Assigned outlet'), concat_ws(', ', o.city, o.state),
      upper(left(oi.order_id::TEXT, 8)), coalesce(oi.product_name, 'Retail item'), 'Quantity: ' || coalesce(oi.quantity, 0)::TEXT,
      coalesce(customer.full_name, 'Verified Customer'), coalesce(customer.email, '—'), staff.full_name, staff.email,
      0::NUMERIC, 0::INTEGER
    FROM public.audit_logs a
    JOIN public.order_items oi ON oi.id = a.entity_id
    JOIN public.products product ON product.id = oi.product_id AND product.product_type = 'product' AND product.requires_booking IS FALSE
    JOIN public.categories category ON category.id = product.category_id AND category.slug = 'retail'
    JOIN public.outlets o ON o.id = oi.outlet_id AND o.vendor_id = p_vendor_id
    JOIN public.orders ord ON ord.id = oi.order_id
    LEFT JOIN public.users customer ON customer.id = ord.user_id
    LEFT JOIN public.users staff ON staff.id = a.actor_id
    WHERE a.action = 'retail_pickup.fulfilled' AND a.entity_type = 'order_item'
      AND a.after_data->>'vendor_id' = p_vendor_id::TEXT AND a.after_data->>'outlet_id' = oi.outlet_id::TEXT
      AND oi.vendor_id = p_vendor_id AND oi.retail_qr_scanned_at IS NOT NULL
      AND oi.outlet_id = ANY(coalesce(p_scope_outlet_ids, ARRAY[]::UUID[]))
      AND (p_outlet_id IS NULL OR oi.outlet_id = p_outlet_id)
  ), searched AS (
    SELECT r.* FROM records r CROSS JOIN args a
    WHERE a.search_query = '' OR concat_ws(' ', r.item_name, r.item_details, r.item_code, r.customer_name, r.customer_email, r.outlet_name, r.staff_name) ILIKE '%' || a.search_query || '%'
  ), filtered AS (
    SELECT s.* FROM searched s CROSS JOIN args a
    WHERE a.requested_kind = 'all' OR s.kind = a.requested_kind
  ), stats AS (
    SELECT count(*)::INTEGER AS total_count,
      count(*) FILTER (WHERE (redeemed_at AT TIME ZONE 'Asia/Kuala_Lumpur')::DATE = (now() AT TIME ZONE 'Asia/Kuala_Lumpur')::DATE)::INTEGER AS today_count,
      count(*) FILTER (WHERE kind = 'voucher')::INTEGER AS voucher_count,
      coalesce(sum(ticket_admissions) FILTER (WHERE kind = 'ticket'), 0)::INTEGER AS ticket_count,
      count(DISTINCT outlet_id)::INTEGER AS active_outlets_count,
      count(*) FILTER (WHERE kind = 'retail_pickup')::INTEGER AS retail_count,
      count(*) FILTER (WHERE kind = 'event_pickup')::INTEGER AS event_pickup_count,
      count(*) FILTER (WHERE kind = 'food_order')::INTEGER AS food_order_count
    FROM searched
  ), page_counts AS (
    SELECT count(*)::INTEGER AS filtered_total FROM filtered
  ), page_info AS (
    SELECT s.*, pc.filtered_total,
      greatest(1, ceil(pc.filtered_total::NUMERIC / a.page_size)::INTEGER) AS total_pages,
      least(a.requested_page, greatest(1, ceil(pc.filtered_total::NUMERIC / a.page_size)::INTEGER)) AS page,
      a.page_size
    FROM stats s CROSS JOIN page_counts pc CROSS JOIN args a
  )
  SELECT jsonb_build_object(
    'items', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'id', f.id, 'kind', f.kind, 'redeemedAt', f.redeemed_at,
        'outlet', jsonb_build_object('id', f.outlet_id, 'name', f.outlet_name, 'fullName', f.outlet_name, 'location', f.outlet_location),
        'item', jsonb_build_object('code', f.item_code, 'name', f.item_name, 'details', f.item_details, 'discountValue', f.discount_value),
        'customer', jsonb_build_object('name', f.customer_name, 'email', f.customer_email),
        'staff', CASE WHEN f.staff_name IS NULL THEN NULL ELSE jsonb_build_object('name', f.staff_name, 'email', coalesce(f.staff_email, '—')) END
      ) ORDER BY f.redeemed_at DESC, f.id DESC)
      FROM (
        SELECT filtered.* FROM filtered CROSS JOIN page_info
        ORDER BY filtered.redeemed_at DESC, filtered.id DESC
        LIMIT (SELECT page_size FROM page_info)
        OFFSET (SELECT (page - 1) * page_size FROM page_info)
      ) f
    ), '[]'::JSONB),
    'pagination', jsonb_build_object('page', page_info.page, 'pageSize', page_info.page_size, 'total', page_info.filtered_total, 'totalPages', page_info.total_pages),
    'stats', jsonb_build_object('totalCount', page_info.total_count, 'todayCount', page_info.today_count,
      'voucherCount', page_info.voucher_count, 'ticketCount', page_info.ticket_count,
      'activeOutletsCount', page_info.active_outlets_count, 'retailCount', page_info.retail_count,
      'eventPickupCount', page_info.event_pickup_count, 'foodOrderCount', page_info.food_order_count)
  )
  FROM page_info;
$$;

REVOKE ALL ON FUNCTION public.list_vendor_redemption_history(UUID, UUID[], UUID, TEXT, TEXT, INTEGER, INTEGER) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.list_vendor_redemption_history(UUID, UUID[], UUID, TEXT, TEXT, INTEGER, INTEGER) TO service_role;

NOTIFY pgrst, 'reload schema';
