-- Confirming handover completes both dine-in and takeaway items at this outlet.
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
$$;

REVOKE ALL ON FUNCTION public.fulfil_food_order_group(UUID, UUID, UUID, UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fulfil_food_order_group(UUID, UUID, UUID, UUID) TO service_role;
