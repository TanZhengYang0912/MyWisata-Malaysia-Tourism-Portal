SET lock_timeout = '5s';

-- Guests are closed by default (docs/adr/032-guest-access-boundary.md).
-- A guest may read only the tables in supabase/tests/anon_access_contract.sql
-- (anon-readable) and call only its anon-callable functions. Guest checkout,
-- cart and chatbot run on the server with the service role, so they keep working.

-- 1. New objects created by postgres no longer open to anon.
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public REVOKE ALL ON TABLES FROM anon;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public REVOKE ALL ON SEQUENCES FROM anon;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public REVOKE ALL ON FUNCTIONS FROM anon;
-- PostgreSQL's built-in default lets PUBLIC (and so anon) execute every new function.
ALTER DEFAULT PRIVILEGES FOR ROLE postgres REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC;

-- 2. Private tables: RLS already hid their rows; now anon has no grant at all.
--    authenticated and service_role grants are untouched.
REVOKE ALL ON TABLE public.affiliate_attributions FROM anon;
REVOKE ALL ON TABLE public.affiliate_clicks FROM anon;
REVOKE ALL ON TABLE public.affiliate_fraud_flags FROM anon;
REVOKE ALL ON TABLE public.affiliate_links FROM anon;
REVOKE ALL ON TABLE public.audit_logs FROM anon;
REVOKE ALL ON TABLE public.bookings FROM anon;
REVOKE ALL ON TABLE public.cart_items FROM anon;
REVOKE ALL ON TABLE public.carts FROM anon;
REVOKE ALL ON TABLE public.chat_conduct_reports FROM anon;
REVOKE ALL ON TABLE public.chat_message_deliveries FROM anon;
REVOKE ALL ON TABLE public.chat_message_reads FROM anon;
REVOKE ALL ON TABLE public.chat_message_translations FROM anon;
REVOKE ALL ON TABLE public.chat_messages FROM anon;
REVOKE ALL ON TABLE public.chat_report_bans FROM anon;
REVOKE ALL ON TABLE public.chat_reports FROM anon;
REVOKE ALL ON TABLE public.chat_thread_mutes FROM anon;
REVOKE ALL ON TABLE public.chat_threads FROM anon;
REVOKE ALL ON TABLE public.chatbot_message_kb_refs FROM anon;
REVOKE ALL ON TABLE public.check_in_events FROM anon;
REVOKE ALL ON TABLE public.checkout_reservations FROM anon;
REVOKE ALL ON TABLE public.checkout_sessions FROM anon;
REVOKE ALL ON TABLE public.checkout_wallet_reservations FROM anon;
REVOKE ALL ON TABLE public.content_reviews FROM anon;
REVOKE ALL ON TABLE public.customer_saved_destinations FROM anon;
REVOKE ALL ON TABLE public.customer_saved_outlets FROM anon;
REVOKE ALL ON TABLE public.customer_voucher_claims FROM anon;
REVOKE ALL ON TABLE public.customer_wishlists FROM anon;
REVOKE ALL ON TABLE public.digital_entitlements FROM anon;
REVOKE ALL ON TABLE public.email_outbox FROM anon;
REVOKE ALL ON TABLE public.email_verifications FROM anon;
REVOKE ALL ON TABLE public.external_booking_sources FROM anon;
REVOKE ALL ON TABLE public.external_reservations FROM anon;
REVOKE ALL ON TABLE public.geocode_cache FROM anon;
REVOKE ALL ON TABLE public.hotel_profile_submissions FROM anon;
REVOKE ALL ON TABLE public.idempotency_keys FROM anon;
REVOKE ALL ON TABLE public.moderation_custom_words FROM anon;
REVOKE ALL ON TABLE public.moderation_flags FROM anon;
REVOKE ALL ON TABLE public.monthly_payout_reports FROM anon;
REVOKE ALL ON TABLE public.notifications FROM anon;
REVOKE ALL ON TABLE public.order_items FROM anon;
REVOKE ALL ON TABLE public.order_settlements FROM anon;
REVOKE ALL ON TABLE public.orders FROM anon;
REVOKE ALL ON TABLE public.outlet_manager_invitations FROM anon;
REVOKE ALL ON TABLE public.outlet_managers FROM anon;
REVOKE ALL ON TABLE public.payment_events FROM anon;
REVOKE ALL ON TABLE public.payments FROM anon;
REVOKE ALL ON TABLE public.payout_destinations FROM anon;
REVOKE ALL ON TABLE public.payout_transactions FROM anon;
REVOKE ALL ON TABLE public.phone_verifications FROM anon;
REVOKE ALL ON TABLE public.preference_survey_responses FROM anon;
REVOKE ALL ON TABLE public.product_source_evidence FROM anon;
REVOKE ALL ON TABLE public.promotion_campaign_pickup_slots FROM anon;
REVOKE ALL ON TABLE public.promotion_campaign_vendor_products FROM anon;
REVOKE ALL ON TABLE public.promotion_campaign_vendors FROM anon;
REVOKE ALL ON TABLE public.recommendation_commissions FROM anon;
REVOKE ALL ON TABLE public.recommendation_conversions FROM anon;
REVOKE ALL ON TABLE public.recommendation_images FROM anon;
REVOKE ALL ON TABLE public.recommendation_snapshots FROM anon;
REVOKE ALL ON TABLE public.refunds FROM anon;
REVOKE ALL ON TABLE public.settlement_clawback_shortfalls FROM anon;
REVOKE ALL ON TABLE public.share_events FROM anon;
REVOKE ALL ON TABLE public.sync_outbox FROM anon;
REVOKE ALL ON TABLE public.ticket_mutes FROM anon;
REVOKE ALL ON TABLE public.ticket_passes FROM anon;
REVOKE ALL ON TABLE public.user_interactions FROM anon;
REVOKE ALL ON TABLE public.user_roles FROM anon;
REVOKE ALL ON TABLE public.vendor_documents FROM anon;
REVOKE ALL ON TABLE public.vendor_event_promotions FROM anon;
REVOKE ALL ON TABLE public.vendor_onboarding_profiles FROM anon;
REVOKE ALL ON TABLE public.vendor_recommendation_claims FROM anon;
REVOKE ALL ON TABLE public.vendor_recommendation_invites FROM anon;
REVOKE ALL ON TABLE public.vendor_suggestions FROM anon;
REVOKE ALL ON TABLE public.voucher_events FROM anon;
REVOKE ALL ON TABLE public.voucher_holds FROM anon;
REVOKE ALL ON TABLE public.voucher_redemptions FROM anon;
REVOKE ALL ON TABLE public.wallet_adjustments FROM anon;
REVOKE ALL ON TABLE public.wallet_ledger FROM anon;
REVOKE ALL ON TABLE public.wallet_moderation_attempts FROM anon;
REVOKE ALL ON TABLE public.wallet_transactions FROM anon;
REVOKE ALL ON TABLE public.wallets FROM anon;
REVOKE ALL ON TABLE public.withdrawal_approvals FROM anon;
REVOKE ALL ON TABLE public.withdrawal_requests FROM anon;
REVOKE ALL ON TABLE public.withdrawal_risk_assessments FROM anon;

-- 3. anon never writes, so it never needs a sequence.
REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM anon;

-- 4. Member-only functions. Each keeps its explicit authenticated and
--    service_role grants, which the contract's member_function_lost check pins.
REVOKE EXECUTE ON FUNCTION public.admin_recommendation_facets(p_category_id uuid, p_state text, p_search text, p_reviewer_id uuid) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.get_converted_vendor_earliest_suggestions() FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.purge_expired_closed_accounts(p_limit integer) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.recalculate_wallet_balance(p_wallet_id uuid) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.record_profile_bio_violation(p_user_id uuid) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.save_moderated_profile_bio(p_user_id uuid, p_bio text) FROM PUBLIC, anon;
