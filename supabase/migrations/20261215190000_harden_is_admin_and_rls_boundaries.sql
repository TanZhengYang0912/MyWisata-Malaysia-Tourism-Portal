SET lock_timeout = '5s';

-- 1. Narrow app_private.is_admin(uid), is_super_admin(uid), and is_approver(uid)
--    to active, globally scoped staff with staff_authority_assurance() + AAL2.
--    Approvers must never satisfy coarse is_admin().
CREATE OR REPLACE FUNCTION app_private.is_admin(uid uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, app_private, pg_temp
AS $function$
  SELECT app_private.staff_authority_assurance() AND CASE
    WHEN COALESCE(auth.role(), '') = 'anon' THEN false
    WHEN app_private.caller_lacks_aal2(uid) THEN false
    ELSE EXISTS (
      SELECT 1
      FROM public.user_roles AS assignment
      JOIN public.roles AS role_row ON role_row.id = assignment.role_id
      JOIN public.users AS user_row ON user_row.id = assignment.user_id
      WHERE assignment.user_id = uid
        AND assignment.vendor_id IS NULL
        AND assignment.outlet_id IS NULL
        AND user_row.status = 'active'
        AND role_row.name = 'super_admin'
    )
  END;
$function$;

CREATE OR REPLACE FUNCTION app_private.is_super_admin(uid uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, app_private, extensions, pg_temp
AS $function$
  SELECT app_private.staff_authority_assurance() AND CASE
    WHEN COALESCE(auth.role(), '') = 'anon' THEN false
    WHEN app_private.caller_lacks_aal2(uid) THEN false
    ELSE EXISTS (
      SELECT 1
      FROM public.user_roles AS assignment
      JOIN public.roles AS role_row ON role_row.id = assignment.role_id
      JOIN public.users AS user_row ON user_row.id = assignment.user_id
      WHERE assignment.user_id = uid
        AND assignment.vendor_id IS NULL
        AND assignment.outlet_id IS NULL
        AND user_row.status = 'active'
        AND role_row.name = 'super_admin'
    )
  END;
$function$;

CREATE OR REPLACE FUNCTION app_private.is_approver(uid uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, app_private, pg_temp
AS $function$
  SELECT app_private.staff_authority_assurance()
    AND COALESCE(auth.role(), '') <> 'anon'
    AND NOT app_private.caller_lacks_aal2(uid)
    AND EXISTS (
      SELECT 1
      FROM public.user_roles AS assignment
      JOIN public.roles AS role_row ON role_row.id = assignment.role_id
      JOIN public.users AS user_row ON user_row.id = assignment.user_id
      WHERE assignment.user_id = uid
        AND assignment.vendor_id IS NULL
        AND assignment.outlet_id IS NULL
        AND user_row.status = 'active'
        AND role_row.name IN ('super_admin', 'approver')
    );
$function$;

-- 2. Lock audit_logs raw SELECT RLS to active global Super Admin (matching API guard).
DROP POLICY IF EXISTS audit_admin_read ON public.audit_logs;
CREATE POLICY audit_admin_read
  ON public.audit_logs
  FOR SELECT
  TO authenticated
  USING (
    ((SELECT auth.jwt()) ->> 'aal') = 'aal2'
    AND app_private.staff_authority_assurance()
    AND public.is_active_global_staff_super_admin((SELECT auth.uid()))
  );

-- 3. Deterministic composite index for (created_at DESC, id DESC) audit queries.
CREATE INDEX IF NOT EXISTS audit_logs_created_at_id_idx
  ON public.audit_logs (created_at DESC, id DESC);

-- 4. Close public SELECT on unused legacy tables (alerts, readings, reports).
DO $$
DECLARE
  v_pol record;
BEGIN
  FOR v_pol IN
    SELECT schemaname, tablename, policyname
    FROM pg_policies
    WHERE schemaname = 'public' AND tablename IN ('alerts', 'readings', 'reports')
  LOOP
    EXECUTE format('DROP POLICY IF EXISTS %I ON %I.%I', v_pol.policyname, v_pol.schemaname, v_pol.tablename);
  END LOOP;
END $$;
REVOKE ALL ON TABLE public.alerts, public.readings, public.reports FROM anon, authenticated;

-- 5. Replace broad app_private.is_admin(...) RLS policies with explicit domain permissions
--    (or active global super_admin where no delegable permission exists).

DROP POLICY IF EXISTS affiliate_attributions_own ON public.affiliate_attributions;
CREATE POLICY affiliate_attributions_own ON public.affiliate_attributions
  FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.affiliate_clicks ac
      JOIN public.affiliate_links al ON al.id = ac.link_id
      WHERE ac.id = affiliate_attributions.click_id
        AND al.user_id = (SELECT auth.uid())
    )
    OR public.has_staff_permission((SELECT auth.uid()), 'admin.affiliate.manage')
  );

DROP POLICY IF EXISTS affiliate_clicks_own_link ON public.affiliate_clicks;
CREATE POLICY affiliate_clicks_own_link ON public.affiliate_clicks
  FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.affiliate_links al
      WHERE al.id = affiliate_clicks.link_id
        AND al.user_id = (SELECT auth.uid())
    )
    OR public.has_staff_permission((SELECT auth.uid()), 'admin.affiliate.manage')
  );

DROP POLICY IF EXISTS fraud_flags_admin_only ON public.affiliate_fraud_flags;
CREATE POLICY fraud_flags_admin_only ON public.affiliate_fraud_flags
  FOR SELECT TO authenticated
  USING (public.has_staff_permission((SELECT auth.uid()), 'admin.affiliate.manage'));

DROP POLICY IF EXISTS affiliate_own ON public.affiliate_links;
CREATE POLICY affiliate_own ON public.affiliate_links
  FOR SELECT TO authenticated
  USING (
    user_id = (SELECT auth.uid())
    OR public.has_staff_permission((SELECT auth.uid()), 'admin.affiliate.manage')
  );

DROP POLICY IF EXISTS bookings_own_or_vendor ON public.bookings;
CREATE POLICY bookings_own_or_vendor ON public.bookings
  FOR SELECT TO authenticated
  USING (
    customer_id = (SELECT auth.uid())
    OR EXISTS (
      SELECT 1 FROM public.order_items oi
      JOIN public.vendors v ON v.id = oi.vendor_id
      WHERE oi.id = bookings.order_item_id
        AND v.owner_id = (SELECT auth.uid())
    )
    OR public.has_staff_permission((SELECT auth.uid()), 'admin.orders.read')
  );

DROP POLICY IF EXISTS chat_deliveries_participant ON public.chat_message_deliveries;
CREATE POLICY chat_deliveries_participant ON public.chat_message_deliveries
  FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.chat_messages m
      JOIN public.chat_threads t ON t.id = m.thread_id
      WHERE m.id = chat_message_deliveries.message_id
        AND (
          t.customer_id = (SELECT auth.uid())
          OR public.has_staff_permission((SELECT auth.uid()), 'admin.chat_reports.manage')
          OR EXISTS (
            SELECT 1 FROM public.outlets o
            JOIN public.vendors v ON v.id = o.vendor_id
            WHERE o.id = t.outlet_id AND v.owner_id = (SELECT auth.uid())
          )
          OR EXISTS (
            SELECT 1 FROM public.outlet_managers om
            WHERE om.outlet_id = t.outlet_id AND om.user_id = (SELECT auth.uid())
          )
        )
    )
  );

DROP POLICY IF EXISTS chat_reads_participant ON public.chat_message_reads;
CREATE POLICY chat_reads_participant ON public.chat_message_reads
  FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.chat_messages m
      JOIN public.chat_threads t ON t.id = m.thread_id
      WHERE m.id = chat_message_reads.message_id
        AND (
          t.customer_id = (SELECT auth.uid())
          OR public.has_staff_permission((SELECT auth.uid()), 'admin.chat_reports.manage')
          OR EXISTS (
            SELECT 1 FROM public.outlets o
            JOIN public.vendors v ON v.id = o.vendor_id
            WHERE o.id = t.outlet_id AND v.owner_id = (SELECT auth.uid())
          )
          OR EXISTS (
            SELECT 1 FROM public.outlet_managers om
            WHERE om.outlet_id = t.outlet_id AND om.user_id = (SELECT auth.uid())
          )
        )
    )
  );

DROP POLICY IF EXISTS chat_message_translations_participant ON public.chat_message_translations;
CREATE POLICY chat_message_translations_participant ON public.chat_message_translations
  FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.chat_messages m
      JOIN public.chat_threads t ON t.id = m.thread_id
      WHERE m.id = chat_message_translations.message_id
        AND (
          t.customer_id = (SELECT auth.uid())
          OR public.has_staff_permission((SELECT auth.uid()), 'admin.chat_reports.manage')
          OR EXISTS (
            SELECT 1 FROM public.outlets o
            JOIN public.vendors v ON v.id = o.vendor_id
            WHERE o.id = t.outlet_id AND v.owner_id = (SELECT auth.uid())
          )
          OR EXISTS (
            SELECT 1 FROM public.outlet_managers om
            WHERE om.outlet_id = t.outlet_id AND om.user_id = (SELECT auth.uid())
          )
        )
    )
  );

DROP POLICY IF EXISTS chat_messages_participant ON public.chat_messages;
CREATE POLICY chat_messages_participant ON public.chat_messages
  FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.chat_threads t
      WHERE t.id = chat_messages.thread_id
        AND (
          t.customer_id = (SELECT auth.uid())
          OR public.has_staff_permission((SELECT auth.uid()), 'admin.chat_reports.manage')
          OR EXISTS (
            SELECT 1 FROM public.outlets o
            JOIN public.vendors v ON v.id = o.vendor_id
            WHERE o.id = t.outlet_id AND v.owner_id = (SELECT auth.uid())
          )
          OR EXISTS (
            SELECT 1 FROM public.outlet_managers om
            WHERE om.outlet_id = t.outlet_id AND om.user_id = (SELECT auth.uid())
          )
        )
    )
  );

DROP POLICY IF EXISTS chat_messages_participant_insert ON public.chat_messages;
CREATE POLICY chat_messages_participant_insert ON public.chat_messages
  FOR INSERT TO authenticated
  WITH CHECK (
    sender_id = (SELECT auth.uid())
    AND EXISTS (
      SELECT 1 FROM public.chat_threads t
      WHERE t.id = chat_messages.thread_id
        AND (
          t.customer_id = (SELECT auth.uid())
          OR EXISTS (
            SELECT 1 FROM public.outlets o
            JOIN public.vendors v ON v.id = o.vendor_id
            WHERE o.id = t.outlet_id AND v.owner_id = (SELECT auth.uid())
          )
          OR EXISTS (
            SELECT 1 FROM public.outlet_managers om
            WHERE om.outlet_id = t.outlet_id AND om.user_id = (SELECT auth.uid())
          )
        )
    )
  );

DROP POLICY IF EXISTS chat_threads_participant ON public.chat_threads;
CREATE POLICY chat_threads_participant ON public.chat_threads
  FOR SELECT TO authenticated
  USING (
    customer_id = (SELECT auth.uid())
    OR EXISTS (
      SELECT 1 FROM public.outlets o
      JOIN public.vendors v ON v.id = o.vendor_id
      WHERE o.id = chat_threads.outlet_id AND v.owner_id = (SELECT auth.uid())
    )
    OR EXISTS (
      SELECT 1 FROM public.outlet_managers om
      WHERE om.outlet_id = chat_threads.outlet_id AND om.user_id = (SELECT auth.uid())
    )
    OR public.has_staff_permission((SELECT auth.uid()), 'admin.chat_reports.manage')
  );

DROP POLICY IF EXISTS chat_threads_participant_update ON public.chat_threads;
CREATE POLICY chat_threads_participant_update ON public.chat_threads
  FOR UPDATE TO authenticated
  USING (
    customer_id = (SELECT auth.uid())
    OR EXISTS (
      SELECT 1 FROM public.outlets o
      JOIN public.vendors v ON v.id = o.vendor_id
      WHERE o.id = chat_threads.outlet_id AND v.owner_id = (SELECT auth.uid())
    )
    OR EXISTS (
      SELECT 1 FROM public.outlet_managers om
      WHERE om.outlet_id = chat_threads.outlet_id AND om.user_id = (SELECT auth.uid())
    )
  )
  WITH CHECK (
    customer_id = (SELECT auth.uid())
    OR EXISTS (
      SELECT 1 FROM public.outlets o
      JOIN public.vendors v ON v.id = o.vendor_id
      WHERE o.id = chat_threads.outlet_id AND v.owner_id = (SELECT auth.uid())
    )
    OR EXISTS (
      SELECT 1 FROM public.outlet_managers om
      WHERE om.outlet_id = chat_threads.outlet_id AND om.user_id = (SELECT auth.uid())
    )
  );

DROP POLICY IF EXISTS chatbot_feedback_own ON public.chatbot_feedback;
CREATE POLICY chatbot_feedback_own ON public.chatbot_feedback
  FOR SELECT TO authenticated
  USING (
    user_id = (SELECT auth.uid())
    OR public.has_staff_permission((SELECT auth.uid()), 'admin.chatbot.manage')
  );

DROP POLICY IF EXISTS chatbot_message_kb_refs_admin_only ON public.chatbot_message_kb_refs;
CREATE POLICY chatbot_message_kb_refs_admin_only ON public.chatbot_message_kb_refs
  FOR SELECT TO authenticated
  USING (public.has_staff_permission((SELECT auth.uid()), 'admin.chatbot.manage'));

DROP POLICY IF EXISTS check_in_events_vendor_select ON public.check_in_events;
CREATE POLICY check_in_events_vendor_select ON public.check_in_events
  FOR SELECT TO authenticated
  USING (
    public.has_staff_permission((SELECT auth.uid()), 'admin.orders.read')
    OR vendor_id IN (
      SELECT vendors.id FROM public.vendors WHERE vendors.owner_id = (SELECT auth.uid())
    )
  );

DROP POLICY IF EXISTS checkout_reservations_admin_select ON public.checkout_reservations;
CREATE POLICY checkout_reservations_admin_select ON public.checkout_reservations
  FOR SELECT TO authenticated
  USING (public.is_active_global_staff_super_admin((SELECT auth.uid())));

DROP POLICY IF EXISTS checkout_sessions_own_select ON public.checkout_sessions;
CREATE POLICY checkout_sessions_own_select ON public.checkout_sessions
  FOR SELECT TO authenticated
  USING (
    user_id = (SELECT auth.uid())
    OR public.has_staff_permission((SELECT auth.uid()), 'admin.orders.read')
  );

DROP POLICY IF EXISTS checkout_wallet_reservations_owner_read ON public.checkout_wallet_reservations;
CREATE POLICY checkout_wallet_reservations_owner_read ON public.checkout_wallet_reservations
  FOR SELECT TO authenticated
  USING (
    user_id = (SELECT auth.uid())
    OR public.has_staff_permission((SELECT auth.uid()), 'admin.reconciliation.manage')
  );

DROP POLICY IF EXISTS content_reviews_admin_read ON public.content_reviews;
CREATE POLICY content_reviews_admin_read ON public.content_reviews
  FOR SELECT TO authenticated
  USING (
    public.has_staff_permission((SELECT auth.uid()), 'admin.catalogue.review')
    OR public.has_staff_permission((SELECT auth.uid()), 'admin.vendor.manage')
  );

DROP POLICY IF EXISTS content_reviews_admin_insert ON public.content_reviews;
CREATE POLICY content_reviews_admin_insert ON public.content_reviews
  FOR INSERT TO authenticated
  WITH CHECK (
    public.has_staff_permission((SELECT auth.uid()), 'admin.catalogue.review')
    OR public.has_staff_permission((SELECT auth.uid()), 'admin.vendor.manage')
  );

DROP POLICY IF EXISTS digital_entitlements_owner_select ON public.digital_entitlements;
CREATE POLICY digital_entitlements_owner_select ON public.digital_entitlements
  FOR SELECT TO authenticated
  USING (
    user_id = (SELECT auth.uid())
    OR public.has_staff_permission((SELECT auth.uid()), 'admin.orders.read')
  );

DROP POLICY IF EXISTS external_booking_sources_vendor_select ON public.external_booking_sources;
CREATE POLICY external_booking_sources_vendor_select ON public.external_booking_sources
  FOR SELECT TO authenticated
  USING (
    public.has_staff_permission((SELECT auth.uid()), 'admin.orders.read')
    OR vendor_id IN (
      SELECT vendors.id FROM public.vendors WHERE vendors.owner_id = (SELECT auth.uid())
    )
  );

DROP POLICY IF EXISTS external_reservations_vendor_select ON public.external_reservations;
CREATE POLICY external_reservations_vendor_select ON public.external_reservations
  FOR SELECT TO authenticated
  USING (
    public.has_staff_permission((SELECT auth.uid()), 'admin.orders.read')
    OR source_id IN (
      SELECT external_booking_sources.id FROM public.external_booking_sources
      WHERE external_booking_sources.vendor_id IN (
        SELECT vendors.id FROM public.vendors WHERE vendors.owner_id = (SELECT auth.uid())
      )
    )
  );

DROP POLICY IF EXISTS moderation_custom_words_admin_read ON public.moderation_custom_words;
CREATE POLICY moderation_custom_words_admin_read ON public.moderation_custom_words
  FOR SELECT TO authenticated
  USING (public.has_staff_permission((SELECT auth.uid()), 'admin.moderation_words.manage'));

DROP POLICY IF EXISTS moderation_flags_admin_read ON public.moderation_flags;
CREATE POLICY moderation_flags_admin_read ON public.moderation_flags
  FOR SELECT TO authenticated
  USING (
    public.is_active_global_staff_super_admin((SELECT auth.uid()))
    OR (
      public.has_staff_permission((SELECT auth.uid()), 'admin.staff_conduct.manage')
      AND NOT app_private.is_super_admin(user_id)
    )
  );

DROP POLICY IF EXISTS order_items_own_or_vendor ON public.order_items;
CREATE POLICY order_items_own_or_vendor ON public.order_items
  FOR SELECT TO authenticated
  USING (
    app_private.order_owned_by(order_id, (SELECT auth.uid()))
    OR EXISTS (
      SELECT 1 FROM public.vendors v
      WHERE v.id = order_items.vendor_id AND v.owner_id = (SELECT auth.uid())
    )
    OR public.has_staff_permission((SELECT auth.uid()), 'admin.orders.read')
  );

DROP POLICY IF EXISTS order_settlements_read ON public.order_settlements;
CREATE POLICY order_settlements_read ON public.order_settlements
  FOR SELECT TO authenticated
  USING (
    public.has_staff_permission((SELECT auth.uid()), 'admin.payout_reports.read')
    OR public.has_staff_permission((SELECT auth.uid()), 'admin.reconciliation.manage')
    OR EXISTS (
      SELECT 1 FROM public.vendors v
      WHERE v.id = order_settlements.vendor_id AND v.owner_id = (SELECT auth.uid())
    )
  );

DROP POLICY IF EXISTS orders_own_or_admin ON public.orders;
CREATE POLICY orders_own_or_admin ON public.orders
  FOR SELECT TO authenticated
  USING (
    user_id = (SELECT auth.uid())
    OR public.has_staff_permission((SELECT auth.uid()), 'admin.orders.read')
    OR app_private.order_has_vendor_item(id, (SELECT auth.uid()))
  );

DROP POLICY IF EXISTS outlet_manager_invitations_owner_read ON public.outlet_manager_invitations;
CREATE POLICY outlet_manager_invitations_owner_read ON public.outlet_manager_invitations
  FOR SELECT TO authenticated
  USING (
    invited_by = (SELECT auth.uid())
    OR accepted_by = (SELECT auth.uid())
    OR public.has_staff_permission((SELECT auth.uid()), 'admin.vendor.manage')
  );

DROP POLICY IF EXISTS outlet_managers_scoped ON public.outlet_managers;
CREATE POLICY outlet_managers_scoped ON public.outlet_managers
  FOR SELECT TO authenticated
  USING (
    user_id = (SELECT auth.uid())
    OR public.has_staff_permission((SELECT auth.uid()), 'admin.vendor.manage')
  );

DROP POLICY IF EXISTS outlets_public_read ON public.outlets;
CREATE POLICY outlets_public_read ON public.outlets
  FOR SELECT TO public
  USING (
    (status::text = 'active' AND review_status::text = 'approved')
    OR EXISTS (
      SELECT 1 FROM public.vendors v
      WHERE v.id = outlets.vendor_id
        AND (
          v.owner_id = (SELECT auth.uid())
          OR public.has_staff_permission((SELECT auth.uid()), 'admin.vendor.manage')
          OR public.has_staff_permission((SELECT auth.uid()), 'admin.catalogue.review')
        )
    )
    OR EXISTS (
      SELECT 1 FROM public.outlet_managers om
      WHERE om.outlet_id = outlets.id AND om.user_id = (SELECT auth.uid())
    )
  );

DROP POLICY IF EXISTS payment_events_admin_select ON public.payment_events;
CREATE POLICY payment_events_admin_select ON public.payment_events
  FOR SELECT TO authenticated
  USING (public.is_active_global_staff_super_admin((SELECT auth.uid())));

DROP POLICY IF EXISTS payments_own ON public.payments;
CREATE POLICY payments_own ON public.payments
  FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.orders o
      WHERE o.id = payments.order_id
        AND (
          o.user_id = (SELECT auth.uid())
          OR public.has_staff_permission((SELECT auth.uid()), 'admin.orders.read')
          OR public.has_staff_permission((SELECT auth.uid()), 'admin.reconciliation.manage')
        )
    )
  );

DROP POLICY IF EXISTS place_accesses_admin_insert ON public.place_accesses;
CREATE POLICY place_accesses_admin_insert ON public.place_accesses
  FOR INSERT TO authenticated
  WITH CHECK (public.has_staff_permission((SELECT auth.uid()), 'admin.catalogue.review'));

DROP POLICY IF EXISTS place_accesses_admin_update ON public.place_accesses;
CREATE POLICY place_accesses_admin_update ON public.place_accesses
  FOR UPDATE TO authenticated
  USING (public.has_staff_permission((SELECT auth.uid()), 'admin.catalogue.review'))
  WITH CHECK (public.has_staff_permission((SELECT auth.uid()), 'admin.catalogue.review'));

DROP POLICY IF EXISTS place_accesses_admin_delete ON public.place_accesses;
CREATE POLICY place_accesses_admin_delete ON public.place_accesses
  FOR DELETE TO authenticated
  USING (public.has_staff_permission((SELECT auth.uid()), 'admin.catalogue.review'));

DROP POLICY IF EXISTS place_informational_activities_admin_insert ON public.place_informational_activities;
CREATE POLICY place_informational_activities_admin_insert ON public.place_informational_activities
  FOR INSERT TO authenticated
  WITH CHECK (public.has_staff_permission((SELECT auth.uid()), 'admin.catalogue.review'));

DROP POLICY IF EXISTS place_informational_activities_admin_update ON public.place_informational_activities;
CREATE POLICY place_informational_activities_admin_update ON public.place_informational_activities
  FOR UPDATE TO authenticated
  USING (public.has_staff_permission((SELECT auth.uid()), 'admin.catalogue.review'))
  WITH CHECK (public.has_staff_permission((SELECT auth.uid()), 'admin.catalogue.review'));

DROP POLICY IF EXISTS place_informational_activities_admin_delete ON public.place_informational_activities;
CREATE POLICY place_informational_activities_admin_delete ON public.place_informational_activities
  FOR DELETE TO authenticated
  USING (public.has_staff_permission((SELECT auth.uid()), 'admin.catalogue.review'));

DROP POLICY IF EXISTS places_admin_insert ON public.places;
CREATE POLICY places_admin_insert ON public.places
  FOR INSERT TO authenticated
  WITH CHECK (public.has_staff_permission((SELECT auth.uid()), 'admin.catalogue.review'));

DROP POLICY IF EXISTS places_admin_update ON public.places;
CREATE POLICY places_admin_update ON public.places
  FOR UPDATE TO authenticated
  USING (public.has_staff_permission((SELECT auth.uid()), 'admin.catalogue.review'))
  WITH CHECK (public.has_staff_permission((SELECT auth.uid()), 'admin.catalogue.review'));

DROP POLICY IF EXISTS places_admin_delete ON public.places;
CREATE POLICY places_admin_delete ON public.places
  FOR DELETE TO authenticated
  USING (public.has_staff_permission((SELECT auth.uid()), 'admin.catalogue.review'));

DROP POLICY IF EXISTS preference_survey_responses_admin_read ON public.preference_survey_responses;
DROP POLICY IF EXISTS survey_select_own ON public.preference_survey_responses;
CREATE POLICY survey_select_own ON public.preference_survey_responses
  FOR SELECT TO authenticated
  USING (
    user_id = (SELECT auth.uid())
    OR public.is_active_global_staff_super_admin((SELECT auth.uid()))
  );

DROP POLICY IF EXISTS product_places_admin_insert ON public.product_places;
CREATE POLICY product_places_admin_insert ON public.product_places
  FOR INSERT TO authenticated
  WITH CHECK (public.has_staff_permission((SELECT auth.uid()), 'admin.catalogue.review'));

DROP POLICY IF EXISTS product_places_admin_update ON public.product_places;
CREATE POLICY product_places_admin_update ON public.product_places
  FOR UPDATE TO authenticated
  USING (public.has_staff_permission((SELECT auth.uid()), 'admin.catalogue.review'))
  WITH CHECK (public.has_staff_permission((SELECT auth.uid()), 'admin.catalogue.review'));

DROP POLICY IF EXISTS product_places_admin_delete ON public.product_places;
CREATE POLICY product_places_admin_delete ON public.product_places
  FOR DELETE TO authenticated
  USING (public.has_staff_permission((SELECT auth.uid()), 'admin.catalogue.review'));

DROP POLICY IF EXISTS products_public_read ON public.products;
CREATE POLICY products_public_read ON public.products
  FOR SELECT TO public
  USING (
    (status::text = 'active' AND review_status::text = 'approved')
    OR EXISTS (
      SELECT 1 FROM public.vendors v
      WHERE v.id = products.vendor_id
        AND (
          v.owner_id = (SELECT auth.uid())
          OR public.has_staff_permission((SELECT auth.uid()), 'admin.catalogue.review')
          OR public.has_staff_permission((SELECT auth.uid()), 'admin.vendor.manage')
        )
    )
  );

DROP POLICY IF EXISTS refunds_own ON public.refunds;
CREATE POLICY refunds_own ON public.refunds
  FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.orders o
      WHERE o.id = refunds.order_id
        AND (
          o.user_id = (SELECT auth.uid())
          OR public.has_staff_permission((SELECT auth.uid()), 'admin.refunds.manage')
          OR public.has_staff_permission((SELECT auth.uid()), 'admin.orders.read')
        )
    )
  );

DROP POLICY IF EXISTS settlement_clawback_shortfalls_admin_read ON public.settlement_clawback_shortfalls;
CREATE POLICY settlement_clawback_shortfalls_admin_read ON public.settlement_clawback_shortfalls
  FOR SELECT TO authenticated
  USING (
    public.has_staff_permission((SELECT auth.uid()), 'admin.payout_reports.read')
    OR public.has_staff_permission((SELECT auth.uid()), 'admin.reconciliation.manage')
  );

DROP POLICY IF EXISTS share_events_own ON public.share_events;
CREATE POLICY share_events_own ON public.share_events
  FOR SELECT TO authenticated
  USING (
    user_id = (SELECT auth.uid())
    OR public.has_staff_permission((SELECT auth.uid()), 'admin.affiliate.manage')
  );

DROP POLICY IF EXISTS ticket_replies_own_or_admin ON public.support_ticket_replies;
CREATE POLICY ticket_replies_own_or_admin ON public.support_ticket_replies
  FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.support_tickets t
      WHERE t.id = support_ticket_replies.ticket_id AND t.user_id = (SELECT auth.uid())
    )
    OR public.has_staff_permission((SELECT auth.uid()), 'admin.support_tickets.manage')
  );

DROP POLICY IF EXISTS ticket_passes_owner_select ON public.ticket_passes;
CREATE POLICY ticket_passes_owner_select ON public.ticket_passes
  FOR SELECT TO authenticated
  USING (
    customer_id = (SELECT auth.uid())
    OR public.has_staff_permission((SELECT auth.uid()), 'admin.orders.read')
  );

DROP POLICY IF EXISTS user_roles_read_own_or_admin ON public.user_roles;
CREATE POLICY user_roles_read_own_or_admin ON public.user_roles
  FOR SELECT TO authenticated
  USING (
    user_id = (SELECT auth.uid())
    OR public.is_active_global_staff_super_admin((SELECT auth.uid()))
  );

DROP POLICY IF EXISTS users_select_own_or_admin ON public.users;
CREATE POLICY users_select_own_or_admin ON public.users
  FOR SELECT TO authenticated
  USING (
    id = (SELECT auth.uid())
    OR public.has_staff_permission((SELECT auth.uid()), 'admin.user_management.manage')
  );

DROP POLICY IF EXISTS vendor_documents_owner_select ON public.vendor_documents;
CREATE POLICY vendor_documents_owner_select ON public.vendor_documents
  FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.vendors v
      WHERE v.id = vendor_documents.vendor_id AND v.owner_id = (SELECT auth.uid())
    )
    OR public.has_staff_permission((SELECT auth.uid()), 'admin.vendor.manage')
  );

DROP POLICY IF EXISTS vendor_event_promotions_read ON public.vendor_event_promotions;
CREATE POLICY vendor_event_promotions_read ON public.vendor_event_promotions
  FOR SELECT TO authenticated
  USING (
    public.has_staff_permission((SELECT auth.uid()), 'admin.event_promotion.review')
    OR EXISTS (
      SELECT 1 FROM public.vendors v
      WHERE v.id = vendor_event_promotions.vendor_id AND v.owner_id = (SELECT auth.uid())
    )
    OR EXISTS (
      SELECT 1 FROM public.outlet_managers om
      JOIN public.outlets o ON o.id = om.outlet_id
      WHERE om.user_id = (SELECT auth.uid()) AND o.vendor_id = vendor_event_promotions.vendor_id
    )
  );

DROP POLICY IF EXISTS vendor_onboarding_owner_select ON public.vendor_onboarding_profiles;
CREATE POLICY vendor_onboarding_owner_select ON public.vendor_onboarding_profiles
  FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.vendors v
      WHERE v.id = vendor_onboarding_profiles.vendor_id AND v.owner_id = (SELECT auth.uid())
    )
    OR public.has_staff_permission((SELECT auth.uid()), 'admin.vendor.manage')
  );

DROP POLICY IF EXISTS vendor_recommendation_invites_admin_select ON public.vendor_recommendation_invites;
CREATE POLICY vendor_recommendation_invites_admin_select ON public.vendor_recommendation_invites
  FOR SELECT TO authenticated
  USING (
    public.has_staff_permission((SELECT auth.uid()), 'admin.vendor.manage')
    OR public.has_staff_permission((SELECT auth.uid()), 'admin.recommendation.review')
  );

DROP POLICY IF EXISTS voucher_events_vendor_or_admin_select ON public.voucher_events;
CREATE POLICY voucher_events_vendor_or_admin_select ON public.voucher_events
  FOR SELECT TO authenticated
  USING (
    user_id = (SELECT auth.uid())
    OR public.has_staff_permission((SELECT auth.uid()), 'admin.orders.read')
    OR public.has_staff_permission((SELECT auth.uid()), 'admin.catalogue.review')
    OR EXISTS (
      SELECT 1 FROM public.vouchers v
      JOIN public.user_roles ur ON ur.vendor_id = v.vendor_id
      JOIN public.roles r ON r.id = ur.role_id
      WHERE v.id = voucher_events.voucher_id
        AND ur.user_id = (SELECT auth.uid())
        AND r.name::text IN ('vendor_owner', 'outlet_manager')
    )
  );

DROP POLICY IF EXISTS voucher_holds_owner_select ON public.voucher_holds;
CREATE POLICY voucher_holds_owner_select ON public.voucher_holds
  FOR SELECT TO authenticated
  USING (
    user_id = (SELECT auth.uid())
    OR public.has_staff_permission((SELECT auth.uid()), 'admin.orders.read')
  );

DROP POLICY IF EXISTS voucher_redemptions_own ON public.voucher_redemptions;
CREATE POLICY voucher_redemptions_own ON public.voucher_redemptions
  FOR SELECT TO authenticated
  USING (
    user_id = (SELECT auth.uid())
    OR public.has_staff_permission((SELECT auth.uid()), 'admin.orders.read')
  );

DROP POLICY IF EXISTS ledger_read_own_or_admin ON public.wallet_ledger;
CREATE POLICY ledger_read_own_or_admin ON public.wallet_ledger
  FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.wallets w
      WHERE w.id = wallet_ledger.wallet_id AND w.user_id = (SELECT auth.uid())
    )
    OR public.has_staff_permission((SELECT auth.uid()), 'admin.reconciliation.manage')
    OR public.has_staff_permission((SELECT auth.uid()), 'admin.withdrawal.approve')
  );

DROP POLICY IF EXISTS wallet_txn_read_own_or_admin ON public.wallet_transactions;
CREATE POLICY wallet_txn_read_own_or_admin ON public.wallet_transactions
  FOR SELECT TO authenticated
  USING (
    user_id = (SELECT auth.uid())
    OR public.has_staff_permission((SELECT auth.uid()), 'admin.reconciliation.manage')
    OR public.has_staff_permission((SELECT auth.uid()), 'admin.withdrawal.approve')
  );

DROP POLICY IF EXISTS wallets_read_own_or_admin ON public.wallets;
CREATE POLICY wallets_read_own_or_admin ON public.wallets
  FOR SELECT TO authenticated
  USING (
    user_id = (SELECT auth.uid())
    OR public.has_staff_permission((SELECT auth.uid()), 'admin.reconciliation.manage')
    OR public.has_staff_permission((SELECT auth.uid()), 'admin.withdrawal.approve')
  );

-- 6. Tighten Storage bucket policies off coarse is_admin().
DROP POLICY IF EXISTS chat_attachments_insert ON storage.objects;
CREATE POLICY chat_attachments_insert ON storage.objects
  FOR INSERT TO authenticated
  WITH CHECK (
    bucket_id = 'chat-attachments'
    AND EXISTS (
      SELECT 1 FROM public.chat_threads t
      WHERE t.id::text = (storage.foldername(objects.name))[1]
        AND (
          t.customer_id = (SELECT auth.uid())
          OR EXISTS (
            SELECT 1 FROM public.outlets o
            JOIN public.vendors v ON v.id = o.vendor_id
            WHERE o.id = t.outlet_id AND v.owner_id = (SELECT auth.uid())
          )
          OR EXISTS (
            SELECT 1 FROM public.outlet_managers om
            WHERE om.outlet_id = t.outlet_id AND om.user_id = (SELECT auth.uid())
          )
        )
    )
  );

DROP POLICY IF EXISTS chat_attachments_select ON storage.objects;
CREATE POLICY chat_attachments_select ON storage.objects
  FOR SELECT TO authenticated
  USING (
    bucket_id = 'chat-attachments'
    AND EXISTS (
      SELECT 1 FROM public.chat_threads t
      WHERE t.id::text = (storage.foldername(objects.name))[1]
        AND (
          t.customer_id = (SELECT auth.uid())
          OR public.has_staff_permission((SELECT auth.uid()), 'admin.chat_reports.manage')
          OR EXISTS (
            SELECT 1 FROM public.outlets o
            JOIN public.vendors v ON v.id = o.vendor_id
            WHERE o.id = t.outlet_id AND v.owner_id = (SELECT auth.uid())
          )
          OR EXISTS (
            SELECT 1 FROM public.outlet_managers om
            WHERE om.outlet_id = t.outlet_id AND om.user_id = (SELECT auth.uid())
          )
        )
    )
  );

DROP POLICY IF EXISTS place_images_admin_insert ON storage.objects;
CREATE POLICY place_images_admin_insert ON storage.objects
  FOR INSERT TO authenticated
  WITH CHECK (bucket_id = 'place-images' AND public.has_staff_permission((SELECT auth.uid()), 'admin.catalogue.review'));

DROP POLICY IF EXISTS place_images_admin_update ON storage.objects;
CREATE POLICY place_images_admin_update ON storage.objects
  FOR UPDATE TO authenticated
  USING (bucket_id = 'place-images' AND public.has_staff_permission((SELECT auth.uid()), 'admin.catalogue.review'))
  WITH CHECK (bucket_id = 'place-images' AND public.has_staff_permission((SELECT auth.uid()), 'admin.catalogue.review'));

DROP POLICY IF EXISTS place_images_admin_delete ON storage.objects;
CREATE POLICY place_images_admin_delete ON storage.objects
  FOR DELETE TO authenticated
  USING (bucket_id = 'place-images' AND public.has_staff_permission((SELECT auth.uid()), 'admin.catalogue.review'));

DROP POLICY IF EXISTS product_images_admin_insert ON storage.objects;
CREATE POLICY product_images_admin_insert ON storage.objects
  FOR INSERT TO authenticated
  WITH CHECK (
    bucket_id = 'product-images'
    AND (
      public.has_staff_permission((SELECT auth.uid()), 'admin.catalogue.review')
      OR public.has_staff_permission((SELECT auth.uid()), 'admin.vendor.manage')
    )
  );

DROP POLICY IF EXISTS product_images_admin_update ON storage.objects;
CREATE POLICY product_images_admin_update ON storage.objects
  FOR UPDATE TO authenticated
  USING (
    bucket_id = 'product-images'
    AND (
      public.has_staff_permission((SELECT auth.uid()), 'admin.catalogue.review')
      OR public.has_staff_permission((SELECT auth.uid()), 'admin.vendor.manage')
    )
  )
  WITH CHECK (
    bucket_id = 'product-images'
    AND (
      public.has_staff_permission((SELECT auth.uid()), 'admin.catalogue.review')
      OR public.has_staff_permission((SELECT auth.uid()), 'admin.vendor.manage')
    )
  );

DROP POLICY IF EXISTS product_images_admin_delete ON storage.objects;
CREATE POLICY product_images_admin_delete ON storage.objects
  FOR DELETE TO authenticated
  USING (
    bucket_id = 'product-images'
    AND (
      public.has_staff_permission((SELECT auth.uid()), 'admin.catalogue.review')
      OR public.has_staff_permission((SELECT auth.uid()), 'admin.vendor.manage')
    )
  );

DROP POLICY IF EXISTS vendor_images_admin_insert ON storage.objects;
CREATE POLICY vendor_images_admin_insert ON storage.objects
  FOR INSERT TO authenticated
  WITH CHECK (
    bucket_id = 'vendor-images'
    AND (
      public.has_staff_permission((SELECT auth.uid()), 'admin.vendor.manage')
      OR public.has_staff_permission((SELECT auth.uid()), 'admin.catalogue.review')
    )
  );

DROP POLICY IF EXISTS vendor_images_admin_update ON storage.objects;
CREATE POLICY vendor_images_admin_update ON storage.objects
  FOR UPDATE TO authenticated
  USING (
    bucket_id = 'vendor-images'
    AND (
      public.has_staff_permission((SELECT auth.uid()), 'admin.vendor.manage')
      OR public.has_staff_permission((SELECT auth.uid()), 'admin.catalogue.review')
    )
  )
  WITH CHECK (
    bucket_id = 'vendor-images'
    AND (
      public.has_staff_permission((SELECT auth.uid()), 'admin.vendor.manage')
      OR public.has_staff_permission((SELECT auth.uid()), 'admin.catalogue.review')
    )
  );

DROP POLICY IF EXISTS vendor_images_admin_delete ON storage.objects;
CREATE POLICY vendor_images_admin_delete ON storage.objects
  FOR DELETE TO authenticated
  USING (
    bucket_id = 'vendor-images'
    AND (
      public.has_staff_permission((SELECT auth.uid()), 'admin.vendor.manage')
      OR public.has_staff_permission((SELECT auth.uid()), 'admin.catalogue.review')
    )
  );

-- 7. Narrow wallet_financial_reconciliation() to admin.reconciliation.manage.
CREATE OR REPLACE FUNCTION app_private.wallet_financial_reconciliation()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_wallets jsonb;
BEGIN
  IF NOT public.has_staff_permission(auth.uid(), 'admin.reconciliation.manage') THEN
    RAISE EXCEPTION 'admin_required' USING ERRCODE = '42501';
  END IF;

  SELECT coalesce(jsonb_agg(jsonb_build_object(
    'wallet_id', w.id,
    'user_id', w.user_id,
    'stored_available_earnings_sen', w.earnings_sen,
    'ledger_available_earnings_sen', coalesce(tx.earnings_sen, 0),
    'stored_reserved_earnings_sen', w.reserved_earnings_sen,
    'open_withdrawal_requests_sen', coalesce(withdrawals.reserved_sen, 0),
    'stored_withdrawn_earnings_sen', w.withdrawn_earnings_sen,
    'completed_withdrawals_sen', coalesce(withdrawals.completed_sen, 0),
    'legacy_ledger_rows', coalesce(legacy.row_count, 0),
    'legacy_status', CASE WHEN coalesce(legacy.row_count, 0) > 0
      THEN 'legacy_unreconciled' ELSE 'no_legacy_rows_detected_cutover_unverified' END,
    'available_ledger_comparison', CASE WHEN coalesce(legacy.row_count, 0) > 0
      THEN 'unknown_legacy_unreconciled' ELSE 'unknown_cutover_unverified' END,
    'availability_matches_ledger', NULL,
    'reserved_matches_requests', w.reserved_earnings_sen = coalesce(withdrawals.reserved_sen, 0),
    'withdrawn_matches_completed', w.withdrawn_earnings_sen = coalesce(withdrawals.completed_sen, 0)
  ) ORDER BY w.id), '[]'::jsonb)
    INTO v_wallets
  FROM public.wallets AS w
  LEFT JOIN LATERAL (
    SELECT sum(CASE
      WHEN wt.bucket = 'earnings' AND wt.direction = 'credit' THEN wt.amount_sen
      WHEN wt.bucket = 'earnings' AND wt.direction = 'debit' AND wt.type <> 'withdrawal_complete' THEN -wt.amount_sen
      ELSE 0 END)::bigint AS earnings_sen
    FROM public.wallet_transactions AS wt WHERE wt.wallet_id = w.id
  ) AS tx ON true
  LEFT JOIN LATERAL (
    SELECT
      sum(round(wr.amount * 100)::bigint) FILTER (WHERE wr.status IN
        ('pending', 'pending_second_approval', 'approved', 'processing', 'hold', 'overdue'))::bigint AS reserved_sen,
      sum(round(wr.amount * 100)::bigint) FILTER (WHERE wr.status IN ('paid', 'completed'))::bigint AS completed_sen
    FROM public.withdrawal_requests AS wr WHERE wr.wallet_id = w.id
  ) AS withdrawals ON true
  LEFT JOIN LATERAL (
    SELECT count(*)::bigint AS row_count FROM public.wallet_ledger AS wl WHERE wl.wallet_id = w.id
  ) AS legacy ON true;

  RETURN jsonb_build_object(
    'wallets', v_wallets,
    'legacy_mapping', 'unknown: wallet_ledger.reference_id has no verified event-level cutover mapping to wallet_transactions.order_id/withdrawal_id',
    'checked_at', now()
  );
END;
$function$;

NOTIFY pgrst, 'reload schema';
