SET lock_timeout = '5s';

-- Functions that no signed-in caller uses are closed to authenticated
-- (docs/adr/033-member-access-boundary.md). Their remaining callers are SECURITY DEFINER
-- functions owned by postgres, or the server. service_role is unchanged.
-- Apply only after the code that writes payout status through the server is live.
REVOKE EXECUTE ON FUNCTION public.admin_recommendation_facets(uuid, text, text, uuid) FROM authenticated;
REVOKE EXECUTE ON FUNCTION app_private.admin_reject_withdrawal(uuid, text) FROM authenticated;
REVOKE EXECUTE ON FUNCTION public.admin_reject_withdrawal(uuid, text) FROM authenticated;
REVOKE EXECUTE ON FUNCTION public.admin_review_recommendation(uuid, text, text, text) FROM authenticated;
REVOKE EXECUTE ON FUNCTION app_private.admin_set_processing(uuid, text, text) FROM authenticated;
REVOKE EXECUTE ON FUNCTION public.admin_set_processing(uuid, text, text) FROM authenticated;
REVOKE EXECUTE ON FUNCTION app_private.assess_withdrawal_risk(uuid) FROM authenticated;
REVOKE EXECUTE ON FUNCTION public.assess_withdrawal_risk(uuid) FROM authenticated;
REVOKE EXECUTE ON FUNCTION app_private.can_review_kyc(uuid) FROM authenticated;
REVOKE EXECUTE ON FUNCTION public.can_review_kyc(uuid) FROM authenticated;
REVOKE EXECUTE ON FUNCTION app_private.clear_phone_verification(uuid) FROM authenticated;
REVOKE EXECUTE ON FUNCTION public.clear_phone_verification(uuid) FROM authenticated;
REVOKE EXECUTE ON FUNCTION app_private.collaborative_recommendations(uuid, integer) FROM authenticated;
REVOKE EXECUTE ON FUNCTION public.collaborative_recommendations(uuid, integer) FROM authenticated;
REVOKE EXECUTE ON FUNCTION app_private.convert_recommendation(uuid, uuid, uuid, numeric) FROM authenticated;
REVOKE EXECUTE ON FUNCTION public.convert_recommendation(uuid, uuid, uuid, numeric) FROM authenticated;
REVOKE EXECUTE ON FUNCTION app_private.customer_is_active_email_verified(uuid) FROM authenticated;
REVOKE EXECUTE ON FUNCTION public.customer_is_active_email_verified(uuid) FROM authenticated;
REVOKE EXECUTE ON FUNCTION app_private.gen_affiliate_code(uuid) FROM authenticated;
REVOKE EXECUTE ON FUNCTION public.gen_affiliate_code(uuid) FROM authenticated;
REVOKE EXECUTE ON FUNCTION public.normalize_vendor_name(text) FROM authenticated;
REVOKE EXECUTE ON FUNCTION app_private.prepare_checkout(uuid, uuid[], text, text, text, numeric, numeric, numeric, text, uuid, jsonb) FROM authenticated;
REVOKE EXECUTE ON FUNCTION app_private.prepare_checkout(uuid, uuid[], text, text, text, numeric, numeric, numeric, text, jsonb) FROM authenticated;
REVOKE EXECUTE ON FUNCTION public.prepare_checkout(uuid, uuid[], text, text, text, numeric, numeric, numeric, text, uuid, jsonb) FROM authenticated;
REVOKE EXECUTE ON FUNCTION public.prepare_checkout(uuid, uuid[], text, text, text, numeric, numeric, numeric, text, jsonb) FROM authenticated;
REVOKE EXECUTE ON FUNCTION app_private.prepare_checkout_with_food_service_modes(uuid, uuid[], text, text, text, numeric, numeric, numeric, text, uuid, jsonb, jsonb) FROM authenticated;
REVOKE EXECUTE ON FUNCTION public.prepare_checkout_with_food_service_modes(uuid, uuid[], text, text, text, numeric, numeric, numeric, text, uuid, jsonb, jsonb) FROM authenticated;
REVOKE EXECUTE ON FUNCTION app_private.prepare_event_checkout(uuid, date, uuid, integer, text, text, text) FROM authenticated;
REVOKE EXECUTE ON FUNCTION public.prepare_event_checkout(uuid, date, uuid, integer, text, text, text) FROM authenticated;
REVOKE EXECUTE ON FUNCTION public.recalculate_wallet_balance(uuid) FROM authenticated;
REVOKE EXECUTE ON FUNCTION app_private.reconcile_booking_capacity() FROM authenticated;
REVOKE EXECUTE ON FUNCTION public.reconcile_booking_capacity() FROM authenticated;
REVOKE EXECUTE ON FUNCTION app_private.review_campaign_vendor_registration(uuid, text, text) FROM authenticated;
REVOKE EXECUTE ON FUNCTION public.review_campaign_vendor_registration(uuid, text, text) FROM authenticated;
REVOKE EXECUTE ON FUNCTION app_private.review_kyc_case(uuid, uuid, bigint, text, text, text) FROM authenticated;
REVOKE EXECUTE ON FUNCTION public.review_kyc_case(uuid, uuid, bigint, text, text, text) FROM authenticated;
REVOKE EXECUTE ON FUNCTION app_private.review_vendor_recommendation(uuid, text, uuid) FROM authenticated;
REVOKE EXECUTE ON FUNCTION public.review_vendor_recommendation(uuid, text, uuid) FROM authenticated;
REVOKE EXECUTE ON FUNCTION app_private.save_promotion_campaign_location(uuid, uuid, text, text, double precision, double precision, date, date, time without time zone, time without time zone) FROM authenticated;
REVOKE EXECUTE ON FUNCTION public.save_promotion_campaign_location(uuid, uuid, text, text, double precision, double precision, date, date, time without time zone, time without time zone) FROM authenticated;
REVOKE EXECUTE ON FUNCTION app_private.set_vendor_gallery(uuid, jsonb) FROM authenticated;
REVOKE EXECUTE ON FUNCTION public.set_vendor_gallery(uuid, jsonb) FROM authenticated;
REVOKE EXECUTE ON FUNCTION app_private.submit_recommendation(text, text, text, uuid, text) FROM authenticated;
REVOKE EXECUTE ON FUNCTION public.submit_recommendation(text, text, text, uuid, text) FROM authenticated;
REVOKE EXECUTE ON FUNCTION app_private.update_connect_status(text, boolean) FROM authenticated;
REVOKE EXECUTE ON FUNCTION public.update_connect_status(text, boolean) FROM authenticated;
REVOKE EXECUTE ON FUNCTION app_private.update_staff_role_with_modules(uuid, text, text, text[], boolean, timestamp with time zone, text) FROM authenticated;
REVOKE EXECUTE ON FUNCTION public.update_staff_role_with_modules(uuid, text, text, text[], boolean, timestamp with time zone, text) FROM authenticated;
