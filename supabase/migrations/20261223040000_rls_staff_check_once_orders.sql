SET lock_timeout = '2s';

-- The staff check ran once for every row the reader does not own, about 1 ms each.
-- Inside a scalar subquery it runs once per query. Who may read a row is unchanged:
-- supabase/tests/rls_staff_check_once.sql compares each rule with its earlier text.

ALTER POLICY orders_own_or_admin ON public.orders USING (((user_id = ( SELECT auth.uid() AS uid)) OR ( SELECT public.has_staff_permission(( SELECT auth.uid() AS uid), 'admin.orders.read'::text)) OR app_private.order_has_vendor_item(id, ( SELECT auth.uid() AS uid))));

ALTER POLICY order_items_own_or_vendor ON public.order_items USING ((app_private.order_owned_by(order_id, ( SELECT auth.uid() AS uid)) OR (EXISTS ( SELECT 1
   FROM public.vendors v
  WHERE ((v.id = order_items.vendor_id) AND (v.owner_id = ( SELECT auth.uid() AS uid))))) OR ( SELECT public.has_staff_permission(( SELECT auth.uid() AS uid), 'admin.orders.read'::text))));

ALTER POLICY bookings_own_or_vendor ON public.bookings USING (((customer_id = ( SELECT auth.uid() AS uid)) OR (EXISTS ( SELECT 1
   FROM (public.order_items oi
     JOIN public.vendors v ON ((v.id = oi.vendor_id)))
  WHERE ((oi.id = bookings.order_item_id) AND (v.owner_id = ( SELECT auth.uid() AS uid))))) OR ( SELECT public.has_staff_permission(( SELECT auth.uid() AS uid), 'admin.orders.read'::text))));

ALTER POLICY ticket_passes_owner_select ON public.ticket_passes USING (((customer_id = ( SELECT auth.uid() AS uid)) OR ( SELECT public.has_staff_permission(( SELECT auth.uid() AS uid), 'admin.orders.read'::text))));
