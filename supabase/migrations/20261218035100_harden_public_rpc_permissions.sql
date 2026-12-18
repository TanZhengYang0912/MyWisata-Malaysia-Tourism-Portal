-- Apply only after the customer cart route has been deployed with
-- add_trip_checkout_cart_item. This is the final legacy-RPC cutover stage.
REVOKE ALL ON FUNCTION public.upsert_authenticated_cart_item(uuid, uuid, uuid, integer, integer, numeric, jsonb)
  FROM PUBLIC, anon, authenticated, service_role;

REVOKE ALL ON FUNCTION public.admin_recommendation_facets(uuid, text, text, uuid)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_recommendation_facets(uuid, text, text, uuid)
  TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.purge_expired_closed_accounts(integer)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.purge_expired_closed_accounts(integer)
  TO service_role;

REVOKE ALL ON FUNCTION public.record_profile_bio_violation(uuid)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_profile_bio_violation(uuid)
  TO service_role;

REVOKE ALL ON FUNCTION public.save_moderated_profile_bio(uuid, text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.save_moderated_profile_bio(uuid, text)
  TO service_role;

REVOKE ALL ON TABLE public.public_vendor_recommendations
  FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON TABLE public.public_vendor_recommendations
  TO anon, authenticated, service_role;

NOTIFY pgrst, 'reload schema';
