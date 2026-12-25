-- Customers of a suspended vendor can still collect what they already paid for.
-- Pending and rejected vendors stay refused with the same error names.
SET lock_timeout = '5s';

CREATE OR REPLACE FUNCTION public.fulfil_event_pickup(p_order_id uuid, p_vendor_id uuid, p_location_id uuid, p_pickup_date date, p_pickup_slot_id uuid, p_operator_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
  IF coalesce(v_vendor_status, '') NOT IN ('approved', 'suspended') THEN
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
$function$;

CREATE OR REPLACE FUNCTION public.fulfil_food_order_group(p_order_id uuid, p_outlet_id uuid, p_vendor_id uuid, p_operator_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
  IF coalesce(v_vendor.status, '') NOT IN ('approved', 'suspended') THEN RAISE EXCEPTION 'food_vendor_unavailable'; END IF;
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
         fulfil_status = 'fulfilled',
         fulfilled_at = v_now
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
      'status', 'fulfilled',
      'items_scanned', v_updated,
      'item_details', v_item_details
    )
  );

  RETURN jsonb_build_object(
    'success', true,
    'order_id', p_order_id,
    'outlet_id', p_outlet_id,
    'mode', v_mode,
    'status', 'fulfilled',
    'items_scanned', v_updated,
    'operator_id', p_operator_id
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.fulfil_retail_pickup(p_order_id uuid, p_order_item_id uuid, p_vendor_id uuid, p_outlet_id uuid, p_operator_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_order public.orders%ROWTYPE;
  v_item public.order_items%ROWTYPE;
  v_vendor public.vendors%ROWTYPE;
  v_outlet public.outlets%ROWTYPE;
  v_category_slug TEXT;
  v_product_type TEXT;
  v_requires_booking BOOLEAN;
  v_now TIMESTAMPTZ := now();
  v_refund_paused BOOLEAN;
BEGIN
  IF p_operator_id IS NULL OR p_order_id IS NULL OR p_order_item_id IS NULL
     OR p_vendor_id IS NULL OR p_outlet_id IS NULL THEN
    RAISE EXCEPTION 'retail_pickup_not_found';
  END IF;

  -- Match refund request's order-first lock order. Do not hold refund locks.
  SELECT * INTO v_order
    FROM public.orders
   WHERE id = p_order_id
   FOR UPDATE;
  IF NOT FOUND OR lower(v_order.status) NOT IN ('paid', 'completed') THEN
    RAISE EXCEPTION 'retail_order_not_paid';
  END IF;

  SELECT * INTO v_item
    FROM public.order_items
   WHERE id = p_order_item_id
     AND order_id = p_order_id
     AND vendor_id = p_vendor_id
     AND outlet_id = p_outlet_id
   FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'retail_pickup_not_found'; END IF;
  IF v_item.fulfil_status = 'fulfilled' OR v_item.retail_qr_scanned_at IS NOT NULL THEN
    RAISE EXCEPTION 'retail_pickup_already_fulfilled';
  END IF;
  IF v_item.fulfil_status NOT IN ('pending', 'ready') THEN
    RAISE EXCEPTION 'retail_pickup_not_available';
  END IF;

  SELECT * INTO v_vendor FROM public.vendors WHERE id = p_vendor_id;
  SELECT * INTO v_outlet FROM public.outlets WHERE id = p_outlet_id;
  IF coalesce(v_vendor.status, '') NOT IN ('approved', 'suspended') THEN RAISE EXCEPTION 'retail_vendor_unavailable'; END IF;
  IF v_outlet.vendor_id IS DISTINCT FROM p_vendor_id OR v_outlet.status IS DISTINCT FROM 'active' THEN
    RAISE EXCEPTION 'retail_pickup_outlet_unavailable';
  END IF;
  IF v_vendor.owner_id IS DISTINCT FROM p_operator_id AND NOT EXISTS (
    SELECT 1 FROM public.outlet_managers om
     WHERE om.user_id = p_operator_id AND om.outlet_id = p_outlet_id
  ) THEN
    RAISE EXCEPTION 'retail_operator_forbidden';
  END IF;

  SELECT c.slug, p.product_type, p.requires_booking
    INTO v_category_slug, v_product_type, v_requires_booking
    FROM public.products p
    JOIN public.categories c ON c.id = p.category_id
   WHERE p.id = v_item.product_id;
  IF NOT FOUND OR v_category_slug IS DISTINCT FROM 'retail'
     OR v_requires_booking IS DISTINCT FROM FALSE
     OR v_product_type IS DISTINCT FROM 'product'
     OR v_item.event_location_id IS NOT NULL
     OR v_item.event_listing_id IS NOT NULL
     OR v_item.slot_starts_at IS NOT NULL THEN
    RAISE EXCEPTION 'retail_pickup_not_found';
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM public.refunds r
     WHERE r.order_id = p_order_id
       AND (
         lower(coalesce(r.status, '')) IN ('pending', 'approved', 'processed')
         OR lower(coalesce(r.status, '')) NOT IN ('failed', 'rejected')
         OR r.provider_refund_id IS NOT NULL
         OR r.provider_failure_code IS NOT NULL
         OR r.provider_failure_message IS NOT NULL
       )
  ) INTO v_refund_paused;
  IF v_refund_paused THEN RAISE EXCEPTION 'retail_refund_active'; END IF;

  PERFORM pg_catalog.set_config('app.retail_pickup_rpc', 'on', true);
  UPDATE public.order_items
     SET retail_qr_scanned_at = v_now,
         fulfil_status = 'fulfilled',
         fulfilled_at = v_now
   WHERE id = p_order_item_id
     AND order_id = p_order_id
     AND vendor_id = p_vendor_id
     AND outlet_id = p_outlet_id
     AND fulfil_status IN ('pending', 'ready')
     AND retail_qr_scanned_at IS NULL;
  IF NOT FOUND THEN RAISE EXCEPTION 'retail_pickup_already_fulfilled'; END IF;

  INSERT INTO public.audit_logs (actor_id, action, entity_type, entity_id, before_data, after_data, note)
  VALUES (
    p_operator_id,
    'retail_pickup.fulfilled',
    'order_item',
    p_order_item_id,
    jsonb_build_object('fulfil_status', v_item.fulfil_status),
    jsonb_build_object(
      'order_id', p_order_id,
      'vendor_id', p_vendor_id,
      'outlet_id', p_outlet_id,
      'product_name', v_item.product_name,
      'variant_name', v_item.variant_name,
      'quantity', v_item.quantity,
      'fulfil_status', 'fulfilled'
    ),
    'Retail order line handed over after signed QR verification'
  );

  RETURN jsonb_build_object(
    'orderId', p_order_id,
    'orderItemId', p_order_item_id,
    'status', 'fulfilled',
    'quantity', v_item.quantity,
    'fulfilledAt', v_now
  );
END;
$function$;

-- Unchanged access, stated here for the recreated public functions.
REVOKE ALL ON FUNCTION public.fulfil_event_pickup(uuid, uuid, uuid, date, uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fulfil_event_pickup(uuid, uuid, uuid, date, uuid, uuid) TO service_role;
REVOKE ALL ON FUNCTION public.fulfil_food_order_group(uuid, uuid, uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fulfil_food_order_group(uuid, uuid, uuid, uuid) TO service_role;
REVOKE ALL ON FUNCTION public.fulfil_retail_pickup(uuid, uuid, uuid, uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fulfil_retail_pickup(uuid, uuid, uuid, uuid, uuid) TO service_role;
