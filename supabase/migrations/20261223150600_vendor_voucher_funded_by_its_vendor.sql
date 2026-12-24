-- A merchant's own voucher is funded by that merchant. Settlement used to spread
-- every discount over all vendors on the order, so one vendor's voucher lowered
-- another vendor's payout. Platform vouchers are unchanged: their discount is
-- added back before the split, so no vendor pays for them.

-- What each order line was settled for, so every vendor page shows the same sen.
ALTER TABLE public.order_settlements
  ADD COLUMN IF NOT EXISTS line_gross_sen JSONB NOT NULL DEFAULT '{}'::jsonb;
COMMENT ON COLUMN public.order_settlements.line_gross_sen IS
  'Settled sen per order_items.id for this vendor; the values add up to gross_sen.';

-- Splits an order total over its lines. A vendor voucher only lowers the lines it
-- applies to (same vendor, outlet and product scope as checkout). The running
-- total keeps the sen exact: the lines always add up to p_total_sen.
CREATE OR REPLACE FUNCTION app_private.order_line_gross_sen(p_order uuid, p_total_sen bigint)
RETURNS jsonb LANGUAGE sql STABLE SET search_path TO '' AS $function$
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
$function$;
REVOKE ALL ON FUNCTION app_private.order_line_gross_sen(uuid, bigint) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.settle_order_vendor_earnings(p_order_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_order         public.orders%ROWTYPE;
  v_total_sen     BIGINT;
  v_subtotal      NUMERIC;
  v_hold_days     INT;
  v_global_rate   NUMERIC;
  v_event_default BIGINT;
  v_line_gross_map JSONB;
  v_vendor_lines  JSONB;
  v_settled       INT := 0;
  v_simulated     BOOLEAN;
  v_owner_id      UUID;
  v_wallet_id     UUID;
  v_rate          NUMERIC;
  v_gross_sen     BIGINT;
  v_fee_sen       BIGINT;
  v_net_sen       BIGINT;
  v_txn_id        UUID;
  v_settlement_id UUID;
  v_tier_rank     SMALLINT;
  v_tier_type     TEXT;
  v_tier_rate     NUMERIC;
  v_tier_per_item BIGINT;
  v_line_gross    BIGINT;
  v_line_qty      INT;
  v_per_item      BIGINT;
  v_pct_gross     BIGINT;
  v_fixed_fee     BIGINT;
  v_items         INT;
  v_snap_per_item BIGINT;
  v_per_item_mix  BOOLEAN;
  v_has_event     BOOLEAN;
  v_has_tier      BOOLEAN;
  v_has_fixed     BOOLEAN;
  r               RECORD;
  li              RECORD;
BEGIN
  SELECT * INTO v_order FROM public.orders WHERE id = p_order_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('settled', 0, 'reason', 'order_not_found'); END IF;
  IF LOWER(v_order.status) NOT IN ('paid', 'completed') THEN
    RETURN jsonb_build_object('settled', 0, 'reason', 'order_not_paid');
  END IF;

  IF NOT EXISTS (SELECT 1 FROM public.payments WHERE order_id = p_order_id AND status = 'succeeded') THEN
    RETURN jsonb_build_object('settled', 0, 'reason', 'successful_payment_missing');
  END IF;
  v_simulated := NOT EXISTS (SELECT 1 FROM public.payments WHERE order_id = p_order_id AND status = 'succeeded' AND is_live);
  v_total_sen := ROUND(v_order.total_amount * 100)::BIGINT
      + coalesce((select discount_sen from app_private.platform_subsidies where order_id=p_order_id),0);
  v_subtotal  := NULLIF(v_order.subtotal, 0);

  SELECT COALESCE(
    (SELECT NULLIF(value, '')::INT FROM public.platform_settings WHERE key = 'wallet.clearance_days'),
    (SELECT NULLIF(value, '')::INT FROM public.platform_settings WHERE key = 'earnings.hold_days'),
    7
  ) INTO v_hold_days;
  IF v_hold_days IS NULL OR v_hold_days < 1 OR v_hold_days > 30 THEN v_hold_days := 7; END IF;

  SELECT NULLIF(value, '')::NUMERIC INTO v_global_rate
    FROM public.platform_settings WHERE key = 'commission.platform_rate';
  IF v_global_rate IS NULL OR v_global_rate < 0 OR v_global_rate >= 1 THEN v_global_rate := 0.15; END IF;

  SELECT CASE WHEN value ~ '^[0-9]{1,6}$' THEN value::BIGINT END INTO v_event_default
    FROM public.platform_settings WHERE key = 'platform_fee.event_per_item_sen';
  IF v_event_default > 100000 THEN v_event_default := NULL; END IF;

  v_line_gross_map := CASE WHEN v_total_sen <= 0 OR v_subtotal IS NULL THEN '{}'::jsonb
    ELSE app_private.order_line_gross_sen(p_order_id, v_total_sen) END;

  FOR r IN
    SELECT oi.vendor_id,
           SUM(COALESCE((v_line_gross_map->>oi.id::text)::bigint, 0))::bigint AS gross_sen,
           jsonb_object_agg(oi.id, COALESCE((v_line_gross_map->>oi.id::text)::bigint, 0)) AS line_gross
    FROM public.order_items oi
    WHERE oi.order_id = p_order_id AND oi.vendor_id IS NOT NULL
    GROUP BY oi.vendor_id
    ORDER BY oi.vendor_id -- one wallet lock order, so orders sharing vendors never deadlock
  LOOP
    v_gross_sen := r.gross_sen;
    v_vendor_lines := r.line_gross;

    -- The vendor's tier: admin pin first, else the nightly sales placement.
    SELECT COALESCE(v.fee_tier_pinned, v.fee_tier_rank) INTO v_tier_rank
      FROM public.vendors v WHERE v.id = r.vendor_id;
    SELECT t.fee_type, t.percent_rate, t.fixed_per_item_sen INTO v_tier_type, v_tier_rate, v_tier_per_item
      FROM public.vendor_fee_tiers t WHERE t.rank = v_tier_rank;
    IF NOT FOUND THEN
      v_tier_rank := NULL; v_tier_type := 'percent'; v_tier_rate := v_global_rate; v_tier_per_item := NULL;
    END IF;

    -- Per line: event lines pay the event fee per item, the rest the tier fee.
    -- Percent lines are pooled and rounded once, so a single-rate vendor pays
    -- exactly ROUND(gross × rate) as before.
    v_pct_gross := 0; v_fixed_fee := 0; v_items := 0;
    v_snap_per_item := NULL; v_per_item_mix := FALSE;
    v_has_event := FALSE; v_has_tier := FALSE; v_has_fixed := FALSE;
    FOR li IN
      SELECT oi.id, oi.quantity,
             oi.event_location_id IS NOT NULL AS is_event,
             c.platform_fee_per_item_sen AS campaign_fee
      FROM public.order_items oi
      LEFT JOIN public.promotion_campaign_locations l ON l.id = oi.event_location_id
      LEFT JOIN public.promotion_campaigns c ON c.id = l.campaign_id
      WHERE oi.order_id = p_order_id AND oi.vendor_id = r.vendor_id
    LOOP
      v_line_gross := COALESCE((v_vendor_lines->>li.id::text)::bigint, 0);
      v_line_qty := GREATEST(COALESCE(li.quantity, 1), 0);
      v_items := v_items + v_line_qty;

      v_per_item := CASE WHEN li.is_event THEN COALESCE(li.campaign_fee, v_event_default) END;
      IF v_per_item IS NOT NULL THEN
        v_has_event := TRUE;
      ELSE
        v_has_tier := TRUE;
        v_per_item := CASE WHEN v_tier_type = 'fixed' THEN v_tier_per_item END;
      END IF;

      IF v_per_item IS NULL THEN
        v_pct_gross := v_pct_gross + v_line_gross;
      ELSE
        v_has_fixed := TRUE;
        v_fixed_fee := v_fixed_fee + LEAST(v_per_item * v_line_qty, v_line_gross);
        IF v_snap_per_item IS NULL THEN v_snap_per_item := v_per_item;
        ELSIF v_snap_per_item <> v_per_item THEN v_per_item_mix := TRUE;
        END IF;
      END IF;
    END LOOP;

    v_rate := CASE WHEN v_pct_gross > 0 OR NOT v_has_fixed THEN v_tier_rate ELSE 0 END;
    IF v_rate IS NULL OR v_rate < 0 OR v_rate >= 1 THEN v_rate := v_global_rate; END IF;
    v_fee_sen := LEAST(v_gross_sen, v_fixed_fee + ROUND(v_pct_gross * v_rate)::BIGINT);
    v_net_sen := GREATEST(0, v_gross_sen - v_fee_sen);

    INSERT INTO public.order_settlements
      (order_id, vendor_id, gross_sen, platform_rate, platform_fee_sen, vendor_net_sen,
       status, hold_until, is_simulated,
       fee_type, fee_source, fee_per_item_sen, fee_tier_rank, item_count, base_fee_sen, line_gross_sen)
    VALUES
      (p_order_id, r.vendor_id, v_gross_sen, v_rate, v_fee_sen, v_net_sen,
       'pending', now() + (v_hold_days || ' days')::INTERVAL, v_simulated,
       CASE WHEN NOT v_has_fixed THEN 'percent' WHEN v_pct_gross > 0 THEN 'mixed' ELSE 'fixed' END,
       CASE WHEN v_has_event AND v_has_tier THEN 'mixed' WHEN v_has_event THEN 'event' ELSE 'tier' END,
       CASE WHEN v_per_item_mix THEN NULL ELSE v_snap_per_item END,
       CASE WHEN v_has_tier THEN v_tier_rank END,
       v_items, v_fee_sen, v_vendor_lines)
    ON CONFLICT (order_id, vendor_id) DO NOTHING
    RETURNING id INTO v_settlement_id;

    IF v_settlement_id IS NULL THEN
      CONTINUE; -- already settled (idempotent)
    END IF;
    v_settled := v_settled + 1;

    IF v_simulated OR v_net_sen <= 0 THEN
      CONTINUE; -- nothing to move (free reservation / fully-discounted line)
    END IF;

    SELECT owner_id INTO v_owner_id FROM public.vendors WHERE id = r.vendor_id;
    IF v_owner_id IS NULL THEN CONTINUE; END IF;

    SELECT id INTO v_wallet_id FROM public.wallets WHERE user_id = v_owner_id FOR UPDATE;
    IF v_wallet_id IS NULL THEN
      INSERT INTO public.wallets (user_id) VALUES (v_owner_id)
      ON CONFLICT (user_id) DO NOTHING;
      SELECT id INTO v_wallet_id FROM public.wallets WHERE user_id = v_owner_id FOR UPDATE;
    END IF;

    UPDATE public.wallets
       SET pending_earnings_sen = pending_earnings_sen + v_net_sen,
           updated_at = now()
     WHERE id = v_wallet_id;

    INSERT INTO public.wallet_transactions
      (user_id, wallet_id, order_id, idempotency_key, type, amount_sen, bucket, direction, note)
    VALUES
      (v_owner_id, v_wallet_id, p_order_id,
       'vendor-settlement:pending:' || p_order_id::TEXT || ':' || r.vendor_id::TEXT,
       'earnings_pending', v_net_sen, 'pending_earnings', 'credit',
       'Vendor order settlement (held)')
    ON CONFLICT (user_id, idempotency_key) WHERE idempotency_key IS NOT NULL DO NOTHING
    RETURNING id INTO v_txn_id;

    UPDATE public.order_settlements SET wallet_txn_id = v_txn_id WHERE id = v_settlement_id;
  END LOOP;

  -- Payouts attributed before settlement are covered here; ones attributed
  -- after call the floor again from /api/checkout/attribute.
  -- This runs inside the paid-order trigger: a floor failure must never block
  -- the payment, and the nightly maintenance pass re-applies it.
  IF v_settled > 0 THEN
    BEGIN
      PERFORM public.apply_order_platform_fee_floor(p_order_id);
    EXCEPTION WHEN OTHERS THEN
      RAISE WARNING 'platform fee floor deferred for order %: %', p_order_id, SQLERRM;
    END;
  END IF;

  RETURN jsonb_build_object('settled', v_settled, 'order_id', p_order_id);
END;
$function$;

REVOKE ALL ON FUNCTION public.settle_order_vendor_earnings(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.settle_order_vendor_earnings(uuid) TO service_role;

-- Settled amounts are records and stay as they are. Only their line split is
-- filled in, from each vendor's own recorded gross.
WITH lines AS (
  SELECT s.id AS settlement_id, s.gross_sen, oi.id,
         sum(oi.line_total) OVER (PARTITION BY s.id ORDER BY oi.id) AS upto,
         oi.line_total, sum(oi.line_total) OVER (PARTITION BY s.id) AS total
    FROM public.order_settlements s
    JOIN public.order_items oi ON oi.order_id = s.order_id AND oi.vendor_id = s.vendor_id
   WHERE s.line_gross_sen = '{}'::jsonb
), split AS (
  SELECT settlement_id, jsonb_object_agg(id,
    coalesce(round(gross_sen * upto / nullif(total, 0)) - round(gross_sen * (upto - line_total) / nullif(total, 0)), 0)::bigint) AS line_gross
    FROM lines GROUP BY settlement_id
)
UPDATE public.order_settlements s SET line_gross_sen = split.line_gross
  FROM split WHERE s.id = split.settlement_id;
