-- One order can use one voucher per vendor plus one platform voucher.
-- p_voucher_code keeps its name and type and now carries one code or several,
-- joined by commas, so no checkout function changes its signature. Each voucher
-- gets its own hold with its own discount; redemption and settlement read those.
SET lock_timeout = '2s';

-- Old files create this key; joined codes are not a single voucher code.
ALTER TABLE public.orders DROP CONSTRAINT IF EXISTS fk_order_voucher;
ALTER TABLE public.orders ALTER COLUMN voucher_code TYPE text;
ALTER TABLE public.vouchers ADD CONSTRAINT voucher_code_no_comma CHECK (position(',' in code) = 0);

ALTER TABLE public.voucher_holds
  ADD COLUMN order_id uuid REFERENCES public.orders(id) ON DELETE CASCADE,
  ADD COLUMN discount_sen bigint CHECK (discount_sen > 0),
  ADD COLUMN line_discounts jsonb,
  DROP CONSTRAINT voucher_holds_checkout_session_id_key,
  ADD CONSTRAINT voucher_holds_session_voucher_key UNIQUE (checkout_session_id, voucher_id);
CREATE INDEX voucher_holds_order ON public.voucher_holds(order_id);
COMMENT ON COLUMN public.voucher_holds.discount_sen IS
  'What this voucher took off, in sen. Null on holds made before several vouchers were allowed.';
COMMENT ON COLUMN public.voucher_holds.line_discounts IS
  'Vendor vouchers only: sen taken off per order_items.id. The values add up to discount_sen.';

-- Same running rounding as platform_line_discounts, over the lines the voucher covers.
CREATE FUNCTION app_private.split_voucher_discount(p_order uuid, p_discount bigint, p_vendor uuid, p_outlet uuid, p_product uuid)
RETURNS jsonb LANGUAGE sql STABLE SET search_path = '' AS $$
  WITH lines AS (
    SELECT id, line_total, sum(line_total) OVER (ORDER BY id) AS running, sum(line_total) OVER () AS total
      FROM public.order_items
     WHERE order_id = p_order AND vendor_id = p_vendor
       AND (p_outlet IS NULL OR outlet_id = p_outlet)
       AND (p_product IS NULL OR product_id = p_product)
  )
  SELECT jsonb_object_agg(id, (round(p_discount * running / nullif(total, 0))
    - round(p_discount * (running - line_total) / nullif(total, 0)))::bigint) FROM lines
$$;

-- Checks and prices the vouchers of one checkout. Vendor vouchers come first,
-- each on its own lines; the platform voucher works on what is left to pay.
CREATE FUNCTION app_private.quote_checkout_vouchers(p_user uuid, p_codes text, p_lines jsonb)
RETURNS jsonb LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  v_codes text[];
  v_voucher public.vouchers%ROWTYPE;
  v_found integer;
  v_vendors integer;
  v_distinct_vendors integer;
  v_subtotal numeric;
  v_base numeric;
  v_matching integer;
  v_discount numeric;
  v_taken numeric := 0;
  v_result jsonb := '[]'::jsonb;
BEGIN
  SELECT array_agg(DISTINCT upper(trim(part))) INTO v_codes
    FROM unnest(string_to_array(p_codes, ',')) AS part WHERE trim(part) <> '';
  IF v_codes IS NULL THEN RETURN v_result; END IF;
  IF p_user IS NULL THEN RAISE EXCEPTION 'guest_account_feature_denied'; END IF;

  -- One lock order for every checkout, so orders that share vouchers never deadlock.
  PERFORM 1 FROM public.vouchers
    WHERE upper(code) = ANY(v_codes) AND is_active AND review_status = 'approved' AND vendor_review_status = 'approved'
    ORDER BY id FOR UPDATE;
  SELECT count(*), count(vendor_id), count(DISTINCT vendor_id) INTO v_found, v_vendors, v_distinct_vendors
    FROM public.vouchers
   WHERE upper(code) = ANY(v_codes) AND is_active AND review_status = 'approved' AND vendor_review_status = 'approved';
  IF v_found <> cardinality(v_codes) THEN RAISE EXCEPTION 'voucher_not_available'; END IF;
  IF v_vendors <> v_distinct_vendors OR v_found - v_vendors > 1 THEN RAISE EXCEPTION 'voucher_combination_invalid'; END IF;

  SELECT coalesce(sum(x.line_total), 0) INTO v_subtotal FROM jsonb_to_recordset(p_lines) AS x(line_total numeric);

  FOR v_voucher IN
    SELECT * FROM public.vouchers
     WHERE upper(code) = ANY(v_codes) AND is_active AND review_status = 'approved' AND vendor_review_status = 'approved'
     ORDER BY (vendor_id IS NULL), id
  LOOP
    IF v_voucher.valid_from IS NOT NULL AND v_voucher.valid_from > now() THEN RAISE EXCEPTION 'voucher_not_started'; END IF;
    IF v_voucher.valid_until IS NOT NULL AND v_voucher.valid_until < now() THEN RAISE EXCEPTION 'voucher_expired'; END IF;
    IF v_voucher.max_uses IS NOT NULL AND v_voucher.uses_count + v_voucher.reserved_uses >= v_voucher.max_uses THEN
      RAISE EXCEPTION 'voucher_limit_reached';
    END IF;
    IF v_voucher.redemption_mode NOT IN ('online', 'both') THEN RAISE EXCEPTION 'voucher_not_available_online'; END IF;

    SELECT count(*), coalesce(sum(x.line_total), 0),
           sum(floor(x.quantity::numeric / nullif(v_voucher.buy_quantity, 0)) * v_voucher.free_quantity * x.unit_price)
      INTO v_matching, v_base, v_discount
      FROM jsonb_to_recordset(p_lines) AS x(product_id uuid, vendor_id uuid, outlet_id uuid, quantity integer, unit_price numeric, line_total numeric)
     WHERE (v_voucher.vendor_id IS NULL OR x.vendor_id = v_voucher.vendor_id)
       AND (v_voucher.outlet_id IS NULL OR x.outlet_id = v_voucher.outlet_id)
       AND (v_voucher.product_id IS NULL OR x.product_id = v_voucher.product_id);
    IF v_matching = 0 THEN RAISE EXCEPTION 'voucher_not_applicable'; END IF;
    IF v_voucher.vendor_id IS NULL THEN v_base := v_base - v_taken; END IF;
    IF v_base < coalesce(v_voucher.min_spend, 0) THEN RAISE EXCEPTION 'voucher_minimum_spend'; END IF;

    IF v_voucher.per_customer_limit IS NOT NULL AND (
      (SELECT count(*) FROM public.voucher_redemptions WHERE voucher_id = v_voucher.id AND user_id = p_user)
      + (SELECT count(*) FROM public.voucher_store_redemptions WHERE voucher_id = v_voucher.id AND user_id = p_user)
      + (SELECT count(*) FROM public.voucher_holds WHERE voucher_id = v_voucher.id AND user_id = p_user AND status = 'held')
    ) >= v_voucher.per_customer_limit THEN
      RAISE EXCEPTION 'voucher_customer_limit_reached';
    END IF;

    v_discount := round(CASE v_voucher.voucher_type
      WHEN 'bogo' THEN least(v_base, coalesce(v_discount, 0))
      WHEN 'percent' THEN least(v_base, v_base * v_voucher.discount_value / 100, v_voucher.platform_cap)
      ELSE least(v_base, v_voucher.discount_value, v_voucher.platform_cap)
    END, 2);
    IF coalesce(v_discount, 0) <= 0 THEN RAISE EXCEPTION 'voucher_not_applicable'; END IF;
    v_taken := v_taken + v_discount;
    IF v_taken >= v_subtotal THEN RAISE EXCEPTION 'voucher_covers_order'; END IF;

    v_result := v_result || jsonb_build_object(
      'voucher_id', v_voucher.id, 'vendor_id', v_voucher.vendor_id, 'outlet_id', v_voucher.outlet_id,
      'product_id', v_voucher.product_id, 'code', v_voucher.code, 'discount_sen', (v_discount * 100)::bigint);
  END LOOP;
  RETURN v_result;
END $$;

-- Reserves one use of each quoted voucher and records what it takes off.
CREATE FUNCTION app_private.hold_checkout_vouchers(p_order uuid, p_session uuid, p_user uuid, p_vouchers jsonb, p_paid_sen bigint)
RETURNS void LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  v record;
BEGIN
  FOR v IN
    SELECT * FROM jsonb_to_recordset(p_vouchers)
      AS x(voucher_id uuid, vendor_id uuid, outlet_id uuid, product_id uuid, discount_sen bigint)
  LOOP
    UPDATE public.vouchers SET reserved_uses = reserved_uses + 1 WHERE id = v.voucher_id;
    INSERT INTO public.voucher_holds(voucher_id, checkout_session_id, user_id, order_id, discount_sen, claim_id, line_discounts)
    VALUES (v.voucher_id, p_session, p_user, p_order, v.discount_sen,
      (SELECT id FROM public.customer_voucher_claims
        WHERE voucher_id = v.voucher_id AND user_id = p_user AND status = 'claimed'
          AND (expires_at IS NULL OR expires_at > now())),
      CASE WHEN v.vendor_id IS NOT NULL
        THEN app_private.split_voucher_discount(p_order, v.discount_sen, v.vendor_id, v.outlet_id, v.product_id) END);
    IF v.vendor_id IS NULL THEN
      INSERT INTO app_private.platform_subsidies(order_id, voucher_id, discount_sen, paid_sen, line_discounts)
      VALUES (p_order, v.voucher_id, v.discount_sen, p_paid_sen, app_private.platform_line_discounts(p_order, v.discount_sen));
    END IF;
  END LOOP;
END $$;

REVOKE ALL ON FUNCTION app_private.split_voucher_discount(uuid, bigint, uuid, uuid, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION app_private.quote_checkout_vouchers(uuid, text, jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION app_private.hold_checkout_vouchers(uuid, uuid, uuid, jsonb, bigint) FROM PUBLIC, anon, authenticated;

-- Preserve the deployed locking, identity, stock and wallet routines. Abort on drift.
DO $migration$
DECLARE
  source text;
  piece text[];
  -- Each step: where the replaced text starts, where it stops, what goes in between.
  core_steps text[][] := ARRAY[
    ARRAY['v_expected_discount NUMERIC := 0;', 'v_eligible_subtotal NUMERIC := 0;',
      $patch$v_expected_discount NUMERIC := 0;
  v_vouchers JSONB := '[]'::jsonb;
  v_voucher_sen BIGINT := 0;
  v_codes TEXT;
  $patch$],
    ARRAY['IF p_voucher_code IS NOT NULL AND length(trim(p_voucher_code)) > 0 THEN', 'INSERT INTO public.orders(',
      $patch$v_vouchers := app_private.quote_checkout_vouchers(v_user, p_voucher_code, p_lines);
  SELECT COALESCE(SUM((quoted.voucher ->> 'discount_sen')::BIGINT), 0), string_agg(quoted.voucher ->> 'code', ', ' ORDER BY quoted.place)
    INTO v_voucher_sen, v_codes
    FROM jsonb_array_elements(v_vouchers) WITH ORDINALITY AS quoted(voucher, place);
  IF ROUND(COALESCE(p_discount, 0) * 100) <> v_voucher_sen THEN
    IF v_codes IS NULL THEN RAISE EXCEPTION 'invalid_checkout_totals'; END IF;
    RAISE EXCEPTION 'voucher_discount_mismatch';
  END IF;

  $patch$],
    ARRAY['NULLIF(trim(p_voucher_code), '''')', ', CASE WHEN v_is_free THEN NOW() ELSE NULL END)
  RETURNING id INTO v_order_id;', 'v_codes'],
    ARRAY['IF v_voucher.id IS NOT NULL THEN', 'RETURN jsonb_build_object(
    ''checkout_session_id'', v_session.id,
    ''order_id'', v_order_id,',
      $patch$PERFORM app_private.hold_checkout_vouchers(v_order_id, v_session.id, v_user, v_vouchers, ROUND(p_total * 100)::BIGINT);

  $patch$]
  ];
  finalize_steps text[][] := ARRAY[
    ARRAY['SELECT * INTO v_hold
      FROM public.voucher_holds', 'UPDATE public.payments
       SET status = CASE WHEN lower(p_outcome)',
      $patch$FOR v_hold IN
      SELECT * FROM public.voucher_holds
       WHERE checkout_session_id = v_session.id AND status = 'held'
       ORDER BY voucher_id
       FOR UPDATE
    LOOP
      UPDATE public.vouchers
         SET reserved_uses = GREATEST(0, reserved_uses - 1)
       WHERE id = v_hold.voucher_id;
      UPDATE public.voucher_holds SET status = 'released' WHERE id = v_hold.id;
    END LOOP;
    $patch$],
    ARRAY['SELECT * INTO v_hold
    FROM public.voucher_holds', 'UPDATE public.payments
     SET status = ''succeeded'',',
      $patch$FOR v_hold IN
    SELECT * FROM public.voucher_holds
     WHERE checkout_session_id = v_session.id AND status = 'held'
     ORDER BY voucher_id
     FOR UPDATE
  LOOP
    UPDATE public.vouchers
       SET reserved_uses = GREATEST(0, reserved_uses - 1), uses_count = uses_count + 1
     WHERE id = v_hold.voucher_id;
    INSERT INTO public.voucher_redemptions(voucher_id, order_id, user_id, discount)
      SELECT v_hold.voucher_id, v_session.order_id, v_hold.user_id, COALESCE(v_hold.discount_sen / 100.0, discount_amount)
        FROM public.orders WHERE id = v_session.order_id
      ON CONFLICT (voucher_id, order_id) DO NOTHING;
    UPDATE public.voucher_holds SET status = 'committed' WHERE id = v_hold.id;
  END LOOP;

  $patch$]
  ];
BEGIN
  source := pg_get_functiondef('public.checkout_transaction_core(uuid,uuid[],text,text,text,numeric,numeric,numeric,text,jsonb,uuid,uuid,jsonb)'::regprocedure);
  FOREACH piece SLICE 1 IN ARRAY core_steps LOOP
    IF (length(source) - length(replace(source, piece[1], ''))) <> length(piece[1])
      OR (length(source) - length(replace(source, piece[2], ''))) <> length(piece[2])
      OR strpos(source, piece[1]) > strpos(source, piece[2]) THEN
      RAISE EXCEPTION 'checkout definition changed: %', piece[1];
    END IF;
    source := left(source, strpos(source, piece[1]) - 1) || piece[3] || substr(source, strpos(source, piece[2]));
  END LOOP;
  EXECUTE source;

  source := pg_get_functiondef('public.finalize_checkout(uuid,text,text,text)'::regprocedure);
  FOREACH piece SLICE 1 IN ARRAY finalize_steps LOOP
    IF (length(source) - length(replace(source, piece[1], ''))) <> length(piece[1])
      OR (length(source) - length(replace(source, piece[2], ''))) <> length(piece[2])
      OR strpos(source, piece[1]) > strpos(source, piece[2]) THEN
      RAISE EXCEPTION 'finalize definition changed: %', piece[1];
    END IF;
    source := left(source, strpos(source, piece[1]) - 1) || piece[3] || substr(source, strpos(source, piece[2]));
  END LOOP;
  EXECUTE source;
END $migration$;

-- Orders with recorded line discounts are settled from those. Older orders, and
-- any whose numbers do not add up, keep the split by the order's voucher code.
CREATE OR REPLACE FUNCTION app_private.order_line_gross_sen(p_order uuid, p_total_sen bigint)
RETURNS jsonb LANGUAGE plpgsql STABLE SET search_path TO '' AS $function$
DECLARE
  v_recorded jsonb;
BEGIN
  WITH cuts AS (
    SELECT cut.key::uuid AS id, sum(cut.value::bigint) AS sen
      FROM public.voucher_holds h CROSS JOIN LATERAL jsonb_each_text(h.line_discounts) AS cut
     WHERE h.order_id = p_order AND h.line_discounts IS NOT NULL AND h.status IN ('held', 'committed')
     GROUP BY cut.key
  ), lines AS (
    SELECT oi.id, round(coalesce(oi.line_total, 0) * 100)::bigint AS sen, coalesce(cuts.sen, 0) AS cut
      FROM public.order_items oi LEFT JOIN cuts ON cuts.id = oi.id
     WHERE oi.order_id = p_order
  )
  SELECT jsonb_object_agg(id, (sen - cut)::bigint) INTO v_recorded
    FROM lines HAVING sum(cut) > 0 AND sum(sen) - sum(cut) = p_total_sen;
  IF v_recorded IS NOT NULL THEN RETURN v_recorded; END IF;

  RETURN (
    WITH voucher AS (
      SELECT v.vendor_id, v.outlet_id, v.product_id
        FROM public.orders o
        JOIN public.vouchers v ON upper(v.code) = upper(trim(o.voucher_code))
       WHERE o.id = p_order AND v.vendor_id IS NOT NULL AND v.platform_cap IS NULL
       LIMIT 1
    ), lines AS (
      SELECT oi.id, round(coalesce(oi.line_total, 0) * 100)::bigint AS sen,
             coalesce(oi.vendor_id = v.vendor_id
               AND (v.outlet_id IS NULL OR oi.outlet_id = v.outlet_id)
               AND (v.product_id IS NULL OR oi.product_id = v.product_id), false) AS in_scope
        FROM public.order_items oi LEFT JOIN voucher v ON true
       WHERE oi.order_id = p_order
    ), totals AS (
      SELECT coalesce(sum(sen), 0) - p_total_sen AS discount_sen,
             coalesce(sum(sen) FILTER (WHERE in_scope), 0) AS scope_sen
        FROM lines
    ), shared AS (
      -- Without a usable voucher scope the discount is shared by every line.
      SELECT l.id, l.sen, t.discount_sen,
             CASE WHEN t.discount_sen > 0 AND t.scope_sen >= t.discount_sen AND NOT l.in_scope THEN 0 ELSE l.sen END AS weight
        FROM lines l CROSS JOIN totals t
    ), running AS (
      SELECT id, sen, weight, discount_sen,
             sum(weight) OVER (ORDER BY id) AS upto, sum(weight) OVER () AS total
        FROM shared
    )
    SELECT coalesce(jsonb_object_agg(id, sen - coalesce(
             round(discount_sen * upto / nullif(total, 0)) - round(discount_sen * (upto - weight) / nullif(total, 0)), 0)::bigint), '{}'::jsonb)
      FROM running
  );
END $function$;
REVOKE ALL ON FUNCTION app_private.order_line_gross_sen(uuid, bigint) FROM PUBLIC, anon, authenticated;
