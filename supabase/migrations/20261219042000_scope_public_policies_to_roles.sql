SET lock_timeout = '5s';

-- Every policy names its role (docs/adr/032-guest-access-boundary.md).
-- TO public mixed guests and signed-in users in one condition, which is how
-- staff checks broke guest reads twice. Conditions are unchanged.

-- Public catalogue: guests and signed-in users.
ALTER POLICY slots_public_read ON public.booking_slots TO anon, authenticated;
ALTER POLICY categories_public_read ON public.categories TO anon, authenticated;
ALTER POLICY chatbot_kb_public_read ON public.chatbot_kb_documents TO anon, authenticated;
ALTER POLICY inventory_public_read ON public.inventory TO anon, authenticated;
ALTER POLICY media_public_read ON public.media_assets TO anon, authenticated;
ALTER POLICY price_rules_public_read ON public.price_rules TO anon, authenticated;
ALTER POLICY variants_public_read ON public.product_variants TO anon, authenticated;
ALTER POLICY reviews_public_read ON public.reviews TO anon, authenticated;
ALTER POLICY roles_read_all ON public.roles TO anon, authenticated;

-- Own rows, staff and back-office data: signed-in users only.
ALTER POLICY cart_items_own ON public.cart_items TO authenticated;
ALTER POLICY carts_own ON public.carts TO authenticated;
ALTER POLICY interactions_own ON public.user_interactions TO authenticated;
ALTER POLICY chat_thread_mutes_own_delete ON public.chat_thread_mutes TO authenticated;
ALTER POLICY ticket_mutes_own_delete ON public.ticket_mutes TO authenticated;
ALTER POLICY user_roles_super_admin_delete ON public.user_roles TO authenticated;
ALTER POLICY bookings_insert_own ON public.bookings TO authenticated;
ALTER POLICY chat_reports_insert ON public.chat_reports TO authenticated;
ALTER POLICY chat_thread_mutes_own_insert ON public.chat_thread_mutes TO authenticated;
ALTER POLICY chat_threads_customer_insert ON public.chat_threads TO authenticated;
ALTER POLICY idempotency_insert_own ON public.idempotency_keys TO authenticated;
ALTER POLICY order_items_insert_own ON public.order_items TO authenticated;
ALTER POLICY orders_insert_own ON public.orders TO authenticated;
ALTER POLICY share_events_insert_own ON public.share_events TO authenticated;
ALTER POLICY ticket_mutes_own_insert ON public.ticket_mutes TO authenticated;
ALTER POLICY user_roles_super_admin_insert ON public.user_roles TO authenticated;
ALTER POLICY chat_thread_mutes_own_select ON public.chat_thread_mutes TO authenticated;
ALTER POLICY email_verif_own ON public.email_verifications TO authenticated;
ALTER POLICY idempotency_own ON public.idempotency_keys TO authenticated;
ALTER POLICY monthly_payout_reports_super_admin_read ON public.monthly_payout_reports TO authenticated;
ALTER POLICY notif_read_own ON public.notifications TO authenticated;
ALTER POLICY phone_verif_own ON public.phone_verifications TO authenticated;
ALTER POLICY rec_commissions_read_own ON public.recommendation_commissions TO authenticated;
ALTER POLICY rec_conv_read ON public.recommendation_conversions TO authenticated;
ALTER POLICY recommendation_images_owner_read ON public.recommendation_images TO authenticated;
ALTER POLICY ticket_mutes_own_select ON public.ticket_mutes TO authenticated;
ALTER POLICY wallet_adjustments_admin_read ON public.wallet_adjustments TO authenticated;
ALTER POLICY withdrawal_approvals_admin ON public.withdrawal_approvals TO authenticated;
ALTER POLICY withdrawal_read_own_or_admin ON public.withdrawal_requests TO authenticated;
ALTER POLICY withdrawal_risk_assessments_approver_read ON public.withdrawal_risk_assessments TO authenticated;
ALTER POLICY notif_update_own_read ON public.notifications TO authenticated;
ALTER POLICY user_roles_super_admin_update ON public.user_roles TO authenticated;
ALTER POLICY users_update_own ON public.users TO authenticated;
