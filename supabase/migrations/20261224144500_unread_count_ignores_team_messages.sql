-- The automatic welcome message is sent in the vendor owner's name, so an outlet manager's
-- unread badge counted it although the inbox, which counts only customer messages, showed
-- nothing to read. For vendor staff the badge now counts customer messages only, matching
-- get_chat_thread_summaries(). Customers and super admins are counted as before.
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
       OR chat_message.sender_id = chat_thread.customer_id
     )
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
