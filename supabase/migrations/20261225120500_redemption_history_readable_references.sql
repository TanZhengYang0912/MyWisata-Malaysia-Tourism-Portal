-- Recent scans named an order by the first characters of its database id. Staff and customers know it as
-- ORD-1041. Also "1 entries admitted", and every "buy X get Y" voucher was listed as "Buy 1 Free 1".
-- Ticket scans also show who admitted the guests, and "1 items scanned" is now singular.
DO $patch$
DECLARE
  v_oid oid := 'public.list_vendor_redemption_history'::regproc;
  v_sql text := pg_get_functiondef(v_oid);
  v_change text[];
  v_changes constant text[][] := ARRAY[
    ['upper(left(a.entity_id::TEXT, 8))', 'coalesce(ord.display_id, upper(left(a.entity_id::TEXT, 8)))', '2'],
    ['upper(left(oi.order_id::TEXT, 8))', 'coalesce(ord.display_id, upper(left(oi.order_id::TEXT, 8)))', '1'],
    ['coalesce(e.entries_admitted, 0)::TEXT || '' entries admitted''',
     'coalesce(e.entries_admitted, 0)::TEXT || CASE WHEN e.entries_admitted = 1 THEN '' entry admitted'' ELSE '' entries admitted'' END', '1'],
    ['coalesce(tp.entries_used, oi.quantity, 1)::TEXT || '' entries admitted''',
     'coalesce(tp.entries_used, oi.quantity, 1)::TEXT || CASE WHEN coalesce(tp.entries_used, oi.quantity, 1) = 1 THEN '' entry admitted'' ELSE '' entries admitted'' END', '1'],
    ['ELSE ''Buy 1 Free 1'' END', 'ELSE ''Buy '' || coalesce(v.buy_quantity, 1) || '' Free '' || coalesce(v.free_quantity, 1) END', '1'],
    ['coalesce(a.after_data->>''items_scanned'', ''0'') || '' items scanned''',
     'coalesce(a.after_data->>''items_scanned'', ''0'') || CASE WHEN a.after_data->>''items_scanned'' = ''1'' THEN '' item scanned'' ELSE '' items scanned'' END', '1'],
    -- The door scan keeps who admitted the guests; the list said "Not recorded".
    ['NULL::TEXT, NULL::TEXT, 0::NUMERIC, greatest(coalesce(e.entries_admitted, 0), 0)::INTEGER',
     'operator.full_name, operator.email, 0::NUMERIC, greatest(coalesce(e.entries_admitted, 0), 0)::INTEGER', '1'],
    ['JOIN public.bookings b ON b.id = e.booking_id',
     'JOIN public.bookings b ON b.id = e.booking_id LEFT JOIN public.users operator ON operator.id = e.operator_user_id', '1']
  ];
BEGIN
  FOREACH v_change SLICE 1 IN ARRAY v_changes LOOP
    IF (length(v_sql) - length(replace(v_sql, v_change[1], ''))) / length(v_change[1]) <> v_change[3]::int THEN
      RAISE EXCEPTION 'list_vendor_redemption_history_drift: %', v_change[1];
    END IF;
    v_sql := replace(v_sql, v_change[1], v_change[2]);
  END LOOP;
  EXECUTE v_sql;
END
$patch$;
