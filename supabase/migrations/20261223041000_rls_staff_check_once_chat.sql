SET lock_timeout = '2s';

-- The staff check ran once for every row the reader does not own, about 1 ms each.
-- Inside a scalar subquery it runs once per query. Who may read a row is unchanged:
-- supabase/tests/rls_staff_check_once.sql compares each rule with its earlier text.

ALTER POLICY chat_threads_participant ON public.chat_threads USING (((customer_id = ( SELECT auth.uid() AS uid)) OR (EXISTS ( SELECT 1
   FROM (public.outlets o
     JOIN public.vendors v ON ((v.id = o.vendor_id)))
  WHERE ((o.id = chat_threads.outlet_id) AND (v.owner_id = ( SELECT auth.uid() AS uid))))) OR (EXISTS ( SELECT 1
   FROM public.outlet_managers om
  WHERE ((om.outlet_id = chat_threads.outlet_id) AND (om.user_id = ( SELECT auth.uid() AS uid))))) OR ( SELECT public.has_staff_permission(( SELECT auth.uid() AS uid), 'admin.chat_reports.manage'::text))));

ALTER POLICY chat_messages_participant ON public.chat_messages USING ((EXISTS ( SELECT 1
   FROM public.chat_threads t
  WHERE ((t.id = chat_messages.thread_id) AND ((t.customer_id = ( SELECT auth.uid() AS uid)) OR ( SELECT public.has_staff_permission(( SELECT auth.uid() AS uid), 'admin.chat_reports.manage'::text)) OR (EXISTS ( SELECT 1
           FROM (public.outlets o
             JOIN public.vendors v ON ((v.id = o.vendor_id)))
          WHERE ((o.id = t.outlet_id) AND (v.owner_id = ( SELECT auth.uid() AS uid))))) OR (EXISTS ( SELECT 1
           FROM public.outlet_managers om
          WHERE ((om.outlet_id = t.outlet_id) AND (om.user_id = ( SELECT auth.uid() AS uid))))))))));

ALTER POLICY chat_reads_participant ON public.chat_message_reads USING ((EXISTS ( SELECT 1
   FROM (public.chat_messages m
     JOIN public.chat_threads t ON ((t.id = m.thread_id)))
  WHERE ((m.id = chat_message_reads.message_id) AND ((t.customer_id = ( SELECT auth.uid() AS uid)) OR ( SELECT public.has_staff_permission(( SELECT auth.uid() AS uid), 'admin.chat_reports.manage'::text)) OR (EXISTS ( SELECT 1
           FROM (public.outlets o
             JOIN public.vendors v ON ((v.id = o.vendor_id)))
          WHERE ((o.id = t.outlet_id) AND (v.owner_id = ( SELECT auth.uid() AS uid))))) OR (EXISTS ( SELECT 1
           FROM public.outlet_managers om
          WHERE ((om.outlet_id = t.outlet_id) AND (om.user_id = ( SELECT auth.uid() AS uid))))))))));

ALTER POLICY chat_deliveries_participant ON public.chat_message_deliveries USING ((EXISTS ( SELECT 1
   FROM (public.chat_messages m
     JOIN public.chat_threads t ON ((t.id = m.thread_id)))
  WHERE ((m.id = chat_message_deliveries.message_id) AND ((t.customer_id = ( SELECT auth.uid() AS uid)) OR ( SELECT public.has_staff_permission(( SELECT auth.uid() AS uid), 'admin.chat_reports.manage'::text)) OR (EXISTS ( SELECT 1
           FROM (public.outlets o
             JOIN public.vendors v ON ((v.id = o.vendor_id)))
          WHERE ((o.id = t.outlet_id) AND (v.owner_id = ( SELECT auth.uid() AS uid))))) OR (EXISTS ( SELECT 1
           FROM public.outlet_managers om
          WHERE ((om.outlet_id = t.outlet_id) AND (om.user_id = ( SELECT auth.uid() AS uid))))))))));

ALTER POLICY chat_message_translations_participant ON public.chat_message_translations USING ((EXISTS ( SELECT 1
   FROM (public.chat_messages m
     JOIN public.chat_threads t ON ((t.id = m.thread_id)))
  WHERE ((m.id = chat_message_translations.message_id) AND ((t.customer_id = ( SELECT auth.uid() AS uid)) OR ( SELECT public.has_staff_permission(( SELECT auth.uid() AS uid), 'admin.chat_reports.manage'::text)) OR (EXISTS ( SELECT 1
           FROM (public.outlets o
             JOIN public.vendors v ON ((v.id = o.vendor_id)))
          WHERE ((o.id = t.outlet_id) AND (v.owner_id = ( SELECT auth.uid() AS uid))))) OR (EXISTS ( SELECT 1
           FROM public.outlet_managers om
          WHERE ((om.outlet_id = t.outlet_id) AND (om.user_id = ( SELECT auth.uid() AS uid))))))))));
