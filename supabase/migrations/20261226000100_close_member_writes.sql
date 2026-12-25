SET lock_timeout = '5s';

-- Signed-in users write only what this file grants (docs/adr/033-member-access-boundary.md).
-- Every other write goes through the server or a SECURITY DEFINER function.
-- Apply the whole file as one query, so the revoke and the grants take effect together.
-- The same list is checked by supabase/tests/member_access_contract.sql (member-writable).

-- 1. Close every table and view. A table-level REVOKE also removes the column grants.
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON ALL TABLES IN SCHEMA public FROM authenticated;

-- 2. Open exactly the writes that run as the signed-in user. RLS still decides which rows.
GRANT INSERT (user_id, affiliate_code) ON public.affiliate_links TO authenticated;
GRANT INSERT (user_id, content_type, content_id, platform, affiliate_id, device) ON public.share_events TO authenticated;
GRANT INSERT (thread_id, reporter_id, reason, details) ON public.chat_reports TO authenticated;
GRANT INSERT, DELETE ON public.chat_thread_mutes TO authenticated;
GRANT INSERT, DELETE ON public.ticket_mutes TO authenticated;
GRANT INSERT, DELETE ON public.customer_saved_destinations TO authenticated;
GRANT INSERT, DELETE ON public.customer_saved_outlets TO authenticated;
GRANT INSERT, DELETE ON public.customer_wishlists TO authenticated;
GRANT INSERT, DELETE ON public.promotion_campaign_reminders TO authenticated;
GRANT UPDATE (read_at) ON public.notifications TO authenticated;
GRANT INSERT ON public.user_interactions TO authenticated;

-- Written by SECURITY INVOKER functions: save_preference_survey_if_changed,
-- save_personal_travel_details_if_changed, save_saved_traveller_if_changed and
-- save_profile_identity_if_changed.
GRANT UPDATE (interests, travel_style, budget_range, mobility_needs, pet_friendly, preferred_radius_km, notes, updated_at)
  ON public.preference_survey_responses TO authenticated;
GRANT DELETE,
  INSERT (user_id, legal_name, date_of_birth, gender, nationality_code, emergency_contact_name, emergency_contact_relationship, emergency_contact_phone),
  UPDATE (legal_name, date_of_birth, gender, nationality_code, emergency_contact_name, emergency_contact_relationship, emergency_contact_phone)
  ON public.profile_personal_details TO authenticated;
GRANT DELETE,
  INSERT (user_id, contact_phone, relationship, legal_name, date_of_birth, gender, nationality_code, emergency_contact_name, emergency_contact_relationship, emergency_contact_phone),
  UPDATE (contact_phone, relationship, legal_name, date_of_birth, gender, nationality_code, emergency_contact_name, emergency_contact_relationship, emergency_contact_phone)
  ON public.saved_travellers TO authenticated;
GRANT UPDATE (full_name, city, country, updated_at, city_id, country_code, city_source) ON public.users TO authenticated;

-- 3. Files are uploaded, replaced and removed by the server only. Read policies and
--    the two restrictive KYC policies stay.
DROP POLICY IF EXISTS avatar_delete_own ON storage.objects;
DROP POLICY IF EXISTS avatar_insert_own ON storage.objects;
DROP POLICY IF EXISTS avatar_update_own ON storage.objects;
DROP POLICY IF EXISTS chat_attachments_insert ON storage.objects;
DROP POLICY IF EXISTS event_posters_insert_authorized ON storage.objects;
DROP POLICY IF EXISTS place_images_admin_delete ON storage.objects;
DROP POLICY IF EXISTS place_images_admin_insert ON storage.objects;
DROP POLICY IF EXISTS place_images_admin_update ON storage.objects;
DROP POLICY IF EXISTS product_images_admin_delete ON storage.objects;
DROP POLICY IF EXISTS product_images_admin_insert ON storage.objects;
DROP POLICY IF EXISTS product_images_admin_update ON storage.objects;
DROP POLICY IF EXISTS vendor_images_admin_delete ON storage.objects;
DROP POLICY IF EXISTS vendor_images_admin_insert ON storage.objects;
DROP POLICY IF EXISTS vendor_images_admin_update ON storage.objects;
DROP POLICY IF EXISTS vendor_products_delete_authorized ON storage.objects;
DROP POLICY IF EXISTS vendor_products_insert_authorized ON storage.objects;
DROP POLICY IF EXISTS vendor_products_update_authorized ON storage.objects;

-- 4. The booking source secret is for the server. A read policy on
--    external_reservations reads the other columns as the caller, so they stay open.
REVOKE SELECT ON public.external_booking_sources FROM authenticated;
GRANT SELECT (id, vendor_id, outlet_id, product_id, provider, external_source_identifier, sync_enabled, last_synced_at, created_at, updated_at)
  ON public.external_booking_sources TO authenticated;
