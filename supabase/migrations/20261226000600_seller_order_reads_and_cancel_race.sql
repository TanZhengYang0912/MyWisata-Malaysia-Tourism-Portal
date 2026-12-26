-- Two launch fixes.

-- 1. A shop owner could read whole customer order rows (email, phone, guest names,
--    other shops' totals) straight from the API. Seller screens read orders on the
--    server, scoped to the shop, so the browser role needs no seller access here.
ALTER POLICY orders_own_or_admin ON public.orders
  USING (
    user_id = (SELECT auth.uid())
    OR (SELECT public.has_staff_permission((SELECT auth.uid()), 'admin.orders.read'))
  );

-- 2. A scan can collect a reservation while its cancellation waits for the order
--    lock. Nothing is left to cancel then, so no refund or notice may follow.
DO $patch$
DECLARE
  v_source text := replace(pg_get_functiondef('public.cancel_event_reservations(uuid,uuid,uuid,text)'::regprocedure), E'\r\n', E'\n');
  v_target text := $old$WHERE order_id = v_order.id AND event_location_id IS NOT NULL AND fulfil_status IN ('pending', 'ready');$old$;
BEGIN
  IF position(v_target IN v_source) = 0 THEN
    RAISE EXCEPTION 'cancel_event_reservations definition changed; inspect migration';
  END IF;
  EXECUTE replace(v_source, v_target, v_target || E'\n    IF NOT FOUND THEN CONTINUE; END IF;');
END;
$patch$;
