-- Signed-in user (authenticated) access contract. Safe to run against the linked project:
-- every section runs in its own transaction and rolls back.
-- See docs/adr/033-member-access-boundary.md.
--
-- The member-writable list is the single source of truth for what a signed-in user may write.
-- supabase/migrations/__tests__/anon-access-contract.test.ts parses it, so keep it as one ARRAY
-- literal between its markers, one entry per privilege: 'table|PRIVILEGE|columns'.
-- Use * for a grant on the whole table.

-- Section 1: signed-in users write exactly the listed tables and columns
BEGIN;

DO $$
DECLARE
  writable text[] :=
  -- member-writable:start
  ARRAY[
    'affiliate_links|INSERT|user_id,affiliate_code',
    'share_events|INSERT|user_id,content_type,content_id,platform,affiliate_id,device',
    'chat_reports|INSERT|thread_id,reporter_id,reason,details',
    'chat_thread_mutes|INSERT|*',
    'chat_thread_mutes|DELETE|*',
    'ticket_mutes|INSERT|*',
    'ticket_mutes|DELETE|*',
    'customer_saved_destinations|INSERT|*',
    'customer_saved_destinations|DELETE|*',
    'customer_saved_outlets|INSERT|*',
    'customer_saved_outlets|DELETE|*',
    'customer_wishlists|INSERT|*',
    'customer_wishlists|DELETE|*',
    'promotion_campaign_reminders|INSERT|*',
    'promotion_campaign_reminders|DELETE|*',
    'notifications|UPDATE|read_at',
    'user_interactions|INSERT|*',
    'preference_survey_responses|UPDATE|interests,travel_style,budget_range,mobility_needs,pet_friendly,preferred_radius_km,notes,updated_at',
    'profile_personal_details|INSERT|user_id,legal_name,date_of_birth,gender,nationality_code,emergency_contact_name,emergency_contact_relationship,emergency_contact_phone',
    'profile_personal_details|UPDATE|legal_name,date_of_birth,gender,nationality_code,emergency_contact_name,emergency_contact_relationship,emergency_contact_phone',
    'profile_personal_details|DELETE|*',
    'saved_travellers|INSERT|user_id,contact_phone,relationship,legal_name,date_of_birth,gender,nationality_code,emergency_contact_name,emergency_contact_relationship,emergency_contact_phone',
    'saved_travellers|UPDATE|contact_phone,relationship,legal_name,date_of_birth,gender,nationality_code,emergency_contact_name,emergency_contact_relationship,emergency_contact_phone',
    'saved_travellers|DELETE|*',
    'users|UPDATE|full_name,city,country,updated_at,city_id,country_code,city_source'
  ]
  -- member-writable:end
  ;
  extra text;
  missing text;
BEGIN
  WITH expected AS (
    SELECT split_part(entry, '|', 1) || ' ' || split_part(entry, '|', 2) || ' ' || col AS item
    FROM unnest(writable) AS entry
    CROSS JOIN LATERAL unnest(string_to_array(split_part(entry, '|', 3), ',')) AS col
  ), actual AS (
    SELECT c.relname || ' ' || acl.privilege_type || ' *' AS item
    FROM pg_class c CROSS JOIN LATERAL aclexplode(c.relacl) AS acl
    WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r', 'p', 'v', 'm', 'f')
      AND acl.grantee IN (0, 'authenticated'::regrole) AND acl.privilege_type <> 'SELECT'
    UNION
    SELECT c.relname || ' ' || acl.privilege_type || ' ' || a.attname
    FROM pg_class c JOIN pg_attribute a ON a.attrelid = c.oid
    CROSS JOIN LATERAL aclexplode(a.attacl) AS acl
    WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r', 'p', 'v', 'm', 'f')
      AND NOT a.attisdropped
      AND acl.grantee IN (0, 'authenticated'::regrole) AND acl.privilege_type <> 'SELECT'
  )
  SELECT
    (SELECT string_agg(item, '; ' ORDER BY item) FROM (SELECT item FROM actual EXCEPT SELECT item FROM expected) AS e),
    (SELECT string_agg(item, '; ' ORDER BY item) FROM (SELECT item FROM expected EXCEPT SELECT item FROM actual) AS m)
  INTO extra, missing;

  IF missing IS NOT NULL THEN
    RAISE EXCEPTION 'member_write_missing: %', missing;
  END IF;
  IF extra IS NOT NULL THEN
    RAISE EXCEPTION 'member_write_extra: %', extra;
  END IF;
  -- A role membership would add privileges that the grants above do not show.
  IF EXISTS (SELECT 1 FROM pg_auth_members WHERE member = 'authenticated'::regrole) THEN
    RAISE EXCEPTION 'member_role_inherits_another_role';
  END IF;
END $$;

ROLLBACK;

-- Section 2: client roles have no storage write policy
BEGIN;

DO $$
DECLARE
  offender text;
BEGIN
  SELECT tablename || '.' || policyname INTO offender
  FROM pg_policies
  WHERE schemaname = 'storage' AND cmd <> 'SELECT'
    AND roles && ARRAY['public', 'anon', 'authenticated']::name[]
    AND NOT (permissive = 'RESTRICTIVE'
      AND policyname IN ('kyc_documents_server_only', 'kyc_liveness_videos_server_only'))
  ORDER BY tablename, policyname LIMIT 1;
  IF offender IS NOT NULL THEN
    RAISE EXCEPTION 'member_storage_write_policy: %', offender;
  END IF;

  IF (
    SELECT count(*) FROM pg_policies
    WHERE schemaname = 'storage' AND permissive = 'RESTRICTIVE' AND cmd = 'ALL'
      AND policyname IN ('kyc_documents_server_only', 'kyc_liveness_videos_server_only')
      AND roles @> ARRAY['anon', 'authenticated']::name[]
  ) <> 2 THEN
    RAISE EXCEPTION 'kyc_storage_policy_lost';
  END IF;
END $$;

ROLLBACK;

-- Section 3: the booking source secret is closed, its other columns stay readable
BEGIN;

DO $$
DECLARE
  offender text;
BEGIN
  IF has_column_privilege('authenticated', 'public.external_booking_sources', 'webhook_secret', 'SELECT') THEN
    RAISE EXCEPTION 'member_reads_webhook_secret';
  END IF;
  SELECT attname INTO offender
  FROM pg_attribute
  WHERE attrelid = 'public.external_booking_sources'::regclass AND attnum > 0 AND NOT attisdropped
    AND attname <> 'webhook_secret'
    AND NOT has_column_privilege('authenticated', attrelid, attnum, 'SELECT')
  ORDER BY attnum LIMIT 1;
  IF offender IS NOT NULL THEN
    RAISE EXCEPTION 'member_booking_source_column_lost: %', offender;
  END IF;
END $$;

ROLLBACK;

-- Section 4: functions that signed-in users, policies or the server still need stay open
BEGIN;

DO $$
DECLARE
  needed text[] := ARRAY[
    'public.account_prepare_checkout', 'public.account_prepare_checkout_with_food_service_modes',
    'public.can_manage_vendor_events', 'app_private.can_manage_vendor_events',
    'public.check_data_integrity', 'app_private.check_data_integrity',
    'public.customer_affiliate_mode', 'app_private.customer_affiliate_mode',
    'public.customer_can_submit_recommendation', 'app_private.customer_can_submit_recommendation',
    'public.has_staff_permission', 'app_private.has_staff_permission',
    'public.is_admin', 'app_private.is_admin',
    'public.is_approver', 'app_private.is_approver',
    'public.order_has_vendor_item', 'app_private.order_has_vendor_item',
    'public.order_owned_by', 'app_private.order_owned_by',
    'public.set_kyc_preview_capacity'
  ];
  server_needed text[] := ARRAY[
    'public.admin_recommendation_facets',
    'public.update_connect_status', 'app_private.update_connect_status'
  ];
  offender text;
BEGIN
  SELECT name INTO offender
  FROM unnest(needed) AS name
  WHERE NOT COALESCE((
    SELECT bool_and(has_function_privilege('authenticated', p.oid, 'EXECUTE'))
    FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname || '.' || p.proname = name
  ), false)
  ORDER BY name LIMIT 1;
  IF offender IS NOT NULL THEN
    RAISE EXCEPTION 'member_needed_function_lost: %', offender;
  END IF;

  SELECT p.proname INTO offender
  FROM pg_proc p
  WHERE p.pronamespace = 'public'::regnamespace AND p.proname LIKE '%\_with\_receipt'
    AND NOT has_function_privilege('authenticated', p.oid, 'EXECUTE')
  ORDER BY p.proname LIMIT 1;
  IF offender IS NOT NULL THEN
    RAISE EXCEPTION 'member_needed_function_lost: %', offender;
  END IF;

  SELECT name INTO offender
  FROM unnest(server_needed) AS name
  WHERE NOT COALESCE((
    SELECT bool_and(has_function_privilege('service_role', p.oid, 'EXECUTE'))
    FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname || '.' || p.proname = name
  ), false)
  ORDER BY name LIMIT 1;
  IF offender IS NOT NULL THEN
    RAISE EXCEPTION 'server_needed_function_lost: %', offender;
  END IF;
END $$;

ROLLBACK;

-- Section 5: functions that no signed-in caller uses are closed
BEGIN;

DO $$
DECLARE
  closed text[] :=
  -- member-closed:start
  ARRAY[
    'admin_recommendation_facets', 'admin_reject_withdrawal', 'admin_review_recommendation',
    'admin_set_processing', 'assess_withdrawal_risk', 'can_review_kyc', 'clear_phone_verification',
    'collaborative_recommendations', 'convert_recommendation', 'customer_is_active_email_verified',
    'gen_affiliate_code', 'normalize_vendor_name', 'prepare_checkout',
    'prepare_checkout_with_food_service_modes', 'prepare_event_checkout', 'recalculate_wallet_balance',
    'reconcile_booking_capacity', 'review_campaign_vendor_registration', 'review_kyc_case',
    'review_vendor_recommendation', 'save_promotion_campaign_location', 'set_vendor_gallery', 'submit_recommendation',
    'update_connect_status', 'update_staff_role_with_modules'
  ]
  -- member-closed:end
  ;
  offender text;
BEGIN
  SELECT string_agg(p.oid::regprocedure::text, '; ' ORDER BY p.oid::regprocedure::text) INTO offender
  FROM pg_proc p
  WHERE p.pronamespace IN ('public'::regnamespace, 'app_private'::regnamespace)
    AND p.proname = ANY (closed)
    AND has_function_privilege('authenticated', p.oid, 'EXECUTE');
  IF offender IS NOT NULL THEN
    RAISE EXCEPTION 'member_closed_function_open: %', offender;
  END IF;
END $$;

ROLLBACK;
