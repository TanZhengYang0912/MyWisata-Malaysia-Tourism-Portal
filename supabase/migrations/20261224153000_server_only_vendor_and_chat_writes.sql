-- These tables are written only by server routes (service role) and SECURITY DEFINER functions,
-- but signed-in users still held direct write rights. Through the REST API a vendor could change
-- the reviewed company details or review status, set outlet prices without review, and any chat
-- participant could skip the message filter or forge a product card.
-- Reading is unchanged; RLS still decides which rows each user sees.
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON
  public.vendor_onboarding_profiles,
  public.outlet_offers,
  public.vendor_event_promotions,
  public.vendor_suggestions,
  public.chat_messages,
  public.chat_threads
FROM PUBLIC, anon, authenticated;
