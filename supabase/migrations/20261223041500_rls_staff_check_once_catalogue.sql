SET lock_timeout = '2s';

-- The staff check ran once for every row the reader does not own, about 1 ms each.
-- Inside a scalar subquery it runs once per query. Who may read a row is unchanged:
-- supabase/tests/rls_staff_check_once.sql compares each rule with its earlier text.

ALTER POLICY vendors_authenticated_read ON public.vendors USING ((((status)::text = 'approved'::text) OR (owner_id = ( SELECT auth.uid() AS uid)) OR ( SELECT app_private.has_staff_permission(( SELECT auth.uid() AS uid), 'admin.vendor.manage'::text))));

ALTER POLICY outlets_authenticated_read ON public.outlets USING (((((status)::text = 'active'::text) AND ((review_status)::text = 'approved'::text)) OR (EXISTS ( SELECT 1
   FROM public.vendors v
  WHERE ((v.id = outlets.vendor_id) AND ((v.owner_id = ( SELECT auth.uid() AS uid)) OR ( SELECT public.has_staff_permission(( SELECT auth.uid() AS uid), 'admin.vendor.manage'::text)) OR ( SELECT public.has_staff_permission(( SELECT auth.uid() AS uid), 'admin.catalogue.review'::text)))))) OR (EXISTS ( SELECT 1
   FROM public.outlet_managers om
  WHERE ((om.outlet_id = outlets.id) AND (om.user_id = ( SELECT auth.uid() AS uid)))))));

ALTER POLICY outlet_managers_scoped ON public.outlet_managers USING (((user_id = ( SELECT auth.uid() AS uid)) OR ( SELECT public.has_staff_permission(( SELECT auth.uid() AS uid), 'admin.vendor.manage'::text))));

ALTER POLICY products_authenticated_read ON public.products USING (((((status)::text = 'active'::text) AND ((review_status)::text = 'approved'::text)) OR (EXISTS ( SELECT 1
   FROM public.vendors v
  WHERE ((v.id = products.vendor_id) AND ((v.owner_id = ( SELECT auth.uid() AS uid)) OR ( SELECT public.has_staff_permission(( SELECT auth.uid() AS uid), 'admin.catalogue.review'::text)) OR ( SELECT public.has_staff_permission(( SELECT auth.uid() AS uid), 'admin.vendor.manage'::text))))))));
