-- Lookups by order, vendor, outlet and manager had no usable index and read the whole table.
CREATE INDEX IF NOT EXISTS idx_payments_order_id ON public.payments (order_id);
CREATE INDEX IF NOT EXISTS idx_reviews_vendor_id ON public.reviews (vendor_id);
CREATE INDEX IF NOT EXISTS idx_reviews_outlet_id ON public.reviews (outlet_id);
CREATE INDEX IF NOT EXISTS idx_outlet_managers_user_id ON public.outlet_managers (user_id);

-- As SECURITY INVOKER this count repeated the nested chat policies for every row and
-- could take seconds. It already limits rows to the caller, so it can run as definer:
-- no arguments, caller taken from auth.uid(), fixed search_path, no dynamic SQL, one
-- integer returned. The chat policies let a super admin read other people's threads only
-- through has_staff_permission(), which requires two-factor sign-in; that check is kept here.
CREATE OR REPLACE FUNCTION public.get_chat_unread_count()
RETURNS integer
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
DECLARE
  v_user_id UUID := auth.uid();
  v_is_super_admin BOOLEAN;
  v_count INTEGER;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'authentication_required';
  END IF;

  SELECT EXISTS (
    SELECT 1
      FROM public.user_roles AS ur
      JOIN public.roles AS r ON r.id = ur.role_id
     WHERE ur.user_id = v_user_id
       AND r.name = 'super_admin'
  ) AND public.has_staff_permission(v_user_id, 'admin.chat_reports.manage')
  INTO v_is_super_admin;

  SELECT COUNT(*)::INTEGER
    INTO v_count
    FROM public.chat_messages AS chat_message
    JOIN public.chat_threads AS chat_thread ON chat_thread.id = chat_message.thread_id
   WHERE chat_message.sender_id <> v_user_id
     AND (
       chat_thread.customer_id = v_user_id
       OR v_is_super_admin
       OR EXISTS (
         SELECT 1
           FROM public.outlets AS outlet
           JOIN public.vendors AS vendor ON vendor.id = outlet.vendor_id
          WHERE outlet.id = chat_thread.outlet_id
            AND vendor.owner_id = v_user_id
       )
       OR EXISTS (
         SELECT 1
           FROM public.outlet_managers AS manager
          WHERE manager.outlet_id = chat_thread.outlet_id
            AND manager.user_id = v_user_id
       )
     )
     AND NOT EXISTS (
       SELECT 1
         FROM public.chat_thread_mutes AS mute
        WHERE mute.thread_id = chat_thread.id
          AND mute.user_id = v_user_id
     )
     AND NOT EXISTS (
       SELECT 1
         FROM public.chat_message_reads AS message_read
        WHERE message_read.message_id = chat_message.id
          AND message_read.user_id = v_user_id
     );

  RETURN COALESCE(v_count, 0);
END;
$function$;

REVOKE ALL ON FUNCTION public.get_chat_unread_count() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_chat_unread_count() TO authenticated, service_role;
