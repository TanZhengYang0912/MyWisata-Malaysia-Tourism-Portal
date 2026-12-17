-- Platform sales for the admin dashboard's performance card. Read-only.
--
-- Counting mirrors classifyDashboardSale with mode 'all' in
-- lib/vendor/dashboard-metrics.ts: a paid or completed order with at least one
-- succeeded payment, where every succeeded payment is live, or every one is a demo
-- or test payment. Unknown or mixed payment sources are not counted. Ranges and the
-- growth rule copy lib/vendor-dashboard.ts (7d, 30d, 12m month-aligned; previous
-- period = same duration right before; growth to one decimal, null without a base).
-- Dates use orders.created_at in Malaysia time.
--
-- Guarded like get_platform_funds since 20261115162601: staff holding
-- admin.reconciliation.manage (super admins hold every permission).

CREATE OR REPLACE FUNCTION app_private.platform_sales_growth(p_current numeric, p_previous numeric)
RETURNS numeric
LANGUAGE sql IMMUTABLE SET search_path = ''
AS $$
  SELECT CASE
    WHEN coalesce(p_previous, 0) = 0 THEN CASE WHEN coalesce(p_current, 0) = 0 THEN 0 ELSE NULL END
    ELSE round((p_current - p_previous) / p_previous * 100, 1)
  END
$$;

CREATE OR REPLACE FUNCTION app_private.get_admin_platform_sales(p_range text)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  v_now timestamptz := now();
  v_today date := (now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date;
  v_start_day date;
  v_step interval;
  v_start timestamptz;
  v_previous_start timestamptz;
  v_result jsonb;
BEGIN
  IF NOT public.has_staff_permission(auth.uid(), 'admin.reconciliation.manage') THEN
    RAISE EXCEPTION 'platform_sales_permission_required';
  END IF;

  IF p_range = '7d' THEN
    v_start_day := v_today - 6;
    v_step := interval '1 day';
  ELSIF p_range = '30d' THEN
    v_start_day := v_today - 29;
    v_step := interval '1 day';
  ELSIF p_range = '12m' THEN
    v_start_day := (date_trunc('month', v_today) - interval '11 months')::date;
    v_step := interval '1 month';
  ELSE
    RAISE EXCEPTION 'platform_sales_invalid_range';
  END IF;

  v_start := v_start_day::timestamp AT TIME ZONE 'Asia/Kuala_Lumpur';
  v_previous_start := v_start - (v_now - v_start);

  -- Payments are aggregated once and hash-joined: a per-order lateral lookup
  -- scanned payments for every order (payments has no order_id index; measured
  -- 724 ms vs 30 ms on the shared database, 2026-12-15).
  WITH paid AS (
    SELECT p.order_id,
           count(*) AS succeeded,
           bool_and(m.mode = 'live') AS all_live,
           bool_and(m.mode IN ('demo', 'test')) AS all_simulated
      FROM public.payments p
      CROSS JOIN LATERAL (
        SELECT CASE
          WHEN nullif(lower(btrim(p.provider)), '') IS NULL THEN 'unknown'
          WHEN lower(btrim(p.provider)) = 'demo' THEN 'demo'
          WHEN p.is_live IS TRUE THEN 'live'
          WHEN p.is_live IS FALSE THEN 'test'
          ELSE 'unknown'
        END AS mode
      ) m
     WHERE p.status = 'succeeded'
     GROUP BY p.order_id
  ),
  counted AS (
    SELECT o.id, o.total_amount, o.created_at, o.created_at >= v_start AS is_current
      FROM public.orders o
      JOIN paid s ON s.order_id = o.id
     WHERE o.status IN ('paid', 'completed')
       AND o.created_at >= v_previous_start
       AND o.created_at <= v_now
       AND s.succeeded > 0 AND (s.all_live OR s.all_simulated)
  ),
  totals AS (
    SELECT coalesce(sum(c.total_amount) FILTER (WHERE c.is_current), 0) AS sales,
           count(*) FILTER (WHERE c.is_current) AS orders,
           coalesce(sum(c.total_amount) FILTER (WHERE NOT c.is_current), 0) AS previous_sales,
           count(*) FILTER (WHERE NOT c.is_current) AS previous_orders
      FROM counted c
  ),
  vendors AS (
    SELECT count(DISTINCT outlet.vendor_id) FILTER (WHERE c.is_current) AS active,
           count(DISTINCT outlet.vendor_id) FILTER (WHERE NOT c.is_current) AS previous_active
      FROM counted c
      JOIN public.order_items item ON item.order_id = c.id
      JOIN public.outlets outlet ON outlet.id = item.outlet_id
  ),
  buckets AS (
    SELECT bucket_start::date AS start
      FROM generate_series(v_start_day::timestamp, v_today::timestamp, v_step) AS bucket_start
  ),
  bucketed AS (
    SELECT b.start,
           coalesce(sum(c.total_amount), 0) AS sales,
           count(c.id) AS orders
      FROM buckets b
      LEFT JOIN counted c
        ON c.is_current
       AND (CASE WHEN p_range = '12m'
              THEN date_trunc('month', c.created_at AT TIME ZONE 'Asia/Kuala_Lumpur')::date
              ELSE (c.created_at AT TIME ZONE 'Asia/Kuala_Lumpur')::date
            END) = b.start
     GROUP BY b.start
  )
  SELECT jsonb_build_object(
           'range', p_range,
           'from', v_start,
           'to', v_now,
           'totalSales', round(t.sales, 2),
           'totalOrders', t.orders,
           'activeVendors', v.active,
           'growth', jsonb_build_object(
             'sales', app_private.platform_sales_growth(t.sales, t.previous_sales),
             'orders', app_private.platform_sales_growth(t.orders, t.previous_orders),
             'activeVendors', app_private.platform_sales_growth(v.active, v.previous_active)
           ),
           'buckets', coalesce((
             SELECT jsonb_agg(jsonb_build_object('start', to_char(bk.start, 'YYYY-MM-DD'), 'sales', round(bk.sales, 2), 'orders', bk.orders) ORDER BY bk.start)
               FROM bucketed bk
           ), '[]'::jsonb)
         )
    INTO v_result
    FROM totals t, vendors v;

  RETURN v_result;
END;
$$;

CREATE OR REPLACE FUNCTION public.get_admin_platform_sales(p_range text)
RETURNS jsonb
LANGUAGE sql SECURITY INVOKER SET search_path = '' AS $$ SELECT app_private.get_admin_platform_sales(p_range) $$;

-- The growth helper stays private; only the checked entry points are callable, and only when signed in.
REVOKE ALL ON FUNCTION app_private.platform_sales_growth(numeric, numeric)
  FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION app_private.get_admin_platform_sales(text), public.get_admin_platform_sales(text)
  FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION app_private.get_admin_platform_sales(text), public.get_admin_platform_sales(text)
  TO authenticated;
