-- Guest (anon) access contract. Safe to run against the linked project:
-- every section runs in its own transaction and rolls back.
-- See docs/adr/032-guest-access-boundary.md. Section 5 also proves that new objects start
-- closed to signed-in users (docs/adr/033-member-access-boundary.md).
--
-- The two lists below are the single source of truth for what a guest may
-- read and call. supabase/migrations/__tests__/anon-access-contract.test.ts
-- parses them, so keep each list as one ARRAY literal between its markers.

-- Section 1: anon can read the public catalogue
BEGIN;
SET LOCAL ROLE anon;
SET LOCAL request.jwt.claims = '{"role":"anon"}';

DO $$
DECLARE
  relation_name text;
  approved_outlets integer;
BEGIN
  FOREACH relation_name IN ARRAY
  -- anon-readable:start
  ARRAY[
    'booking_slots', 'categories', 'chatbot_kb_documents', 'hotel_amenities',
    'inventory', 'media_assets', 'outlet_offers', 'outlet_pages', 'outlets',
    'place_accesses', 'place_comments', 'place_informational_activities',
    'places', 'price_rules', 'product_places', 'product_variants', 'products',
    'reviews', 'roles', 'vendors', 'vouchers', 'product_review_metrics',
    'public_outlet_pages', 'public_users', 'public_vendor_recommendations',
    'vendor_recommendations'
  ]
  -- anon-readable:end
  LOOP
    BEGIN
      EXECUTE format('SELECT 1 FROM public.%I LIMIT 1', relation_name);
    EXCEPTION WHEN OTHERS THEN
      RAISE EXCEPTION 'anon_catalogue_read_failed: %: %', relation_name, SQLERRM;
    END;
  END LOOP;

  SELECT count(*) INTO approved_outlets
  FROM public.outlets
  WHERE status = 'active' AND review_status = 'approved';
  IF approved_outlets = 0 THEN
    RAISE EXCEPTION 'anon_sees_no_outlets';
  END IF;
END $$;

ROLLBACK;

-- Section 1b: signed-in owners and outlet managers still see their outlets
BEGIN;

DO $$
DECLARE
  target_owner uuid;
  target_manager uuid;
  expected_owner integer;
  expected_manager integer;
  seen integer;
BEGIN
  SELECT v.owner_id INTO target_owner
  FROM public.vendors v
  WHERE v.status = 'approved' AND v.owner_id IS NOT NULL
    AND EXISTS (SELECT 1 FROM public.outlets o WHERE o.vendor_id = v.id)
  ORDER BY v.id LIMIT 1;
  SELECT m.user_id INTO target_manager FROM public.outlet_managers m ORDER BY m.outlet_id LIMIT 1;

  SELECT count(*) INTO expected_owner
  FROM public.outlets o JOIN public.vendors v ON v.id = o.vendor_id
  WHERE v.owner_id = target_owner;
  SELECT count(*) INTO expected_manager
  FROM public.outlets o JOIN public.outlet_managers m ON m.outlet_id = o.id
  WHERE m.user_id = target_manager;

  SET LOCAL ROLE authenticated;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', target_owner, 'role', 'authenticated')::text, true);
  SELECT count(*) INTO seen
  FROM public.outlets o JOIN public.vendors v ON v.id = o.vendor_id
  WHERE v.owner_id = target_owner;
  IF target_owner IS NULL OR seen <> expected_owner THEN
    RAISE EXCEPTION 'owner_outlet_access_lost: expected %, saw %', expected_owner, seen;
  END IF;

  IF target_manager IS NULL THEN
    RAISE NOTICE 'no outlet manager rows; manager check skipped';
  ELSE
    PERFORM set_config('request.jwt.claims', json_build_object('sub', target_manager, 'role', 'authenticated')::text, true);
    SELECT count(*) INTO seen
    FROM public.outlets o
    WHERE EXISTS (SELECT 1 FROM public.outlet_managers m WHERE m.outlet_id = o.id AND m.user_id = target_manager);
    IF seen <> expected_manager THEN
      RAISE EXCEPTION 'manager_outlet_access_lost: expected %, saw %', expected_manager, seen;
    END IF;
  END IF;
END $$;

ROLLBACK;

-- Section 2: no policy in public uses TO public
BEGIN;

DO $$
DECLARE
  offender text;
BEGIN
  SELECT tablename || '.' || policyname INTO offender
  FROM pg_policies
  WHERE schemaname = 'public' AND roles = '{public}'
  ORDER BY tablename, policyname
  LIMIT 1;
  IF offender IS NOT NULL THEN
    RAISE EXCEPTION 'policy_uses_to_public: %', offender;
  END IF;
END $$;

ROLLBACK;

-- Section 3: anon has no table access outside the allowlist
BEGIN;

DO $$
DECLARE
  allowed text[] := ARRAY[
    'booking_slots', 'categories', 'chatbot_kb_documents', 'hotel_amenities',
    'inventory', 'media_assets', 'outlet_offers', 'outlet_pages', 'outlets',
    'place_accesses', 'place_comments', 'place_informational_activities',
    'places', 'price_rules', 'product_places', 'product_variants', 'products',
    'reviews', 'roles', 'vendors', 'vouchers', 'product_review_metrics',
    'public_outlet_pages', 'public_users', 'public_vendor_recommendations',
    'vendor_recommendations'
  ];
  offender text;
BEGIN
  SELECT c.relname INTO offender
  FROM pg_class c
  WHERE c.relnamespace = 'public'::regnamespace
    AND c.relkind IN ('r', 'p', 'v', 'm')
    AND has_any_column_privilege('anon', c.oid, 'SELECT')
    AND NOT c.relname = ANY (allowed)
  ORDER BY c.relname LIMIT 1;
  IF offender IS NOT NULL THEN
    RAISE EXCEPTION 'anon_extra_table: %', offender;
  END IF;

  -- Guests read this table only through the columns that public_vendor_recommendations shows.
  SELECT string_agg(a.attname, ',' ORDER BY a.attname) INTO offender
  FROM pg_attribute a
  WHERE a.attrelid = 'public.vendor_recommendations'::regclass AND a.attnum > 0 AND NOT a.attisdropped
    AND has_column_privilege('anon', a.attrelid, a.attnum, 'SELECT');
  IF offender IS DISTINCT FROM 'category_id,created_at,id,recommender_id,state,status,vendor_name' THEN
    RAISE EXCEPTION 'anon_vendor_recommendation_columns: %', offender;
  END IF;

  SELECT c.relname INTO offender
  FROM pg_class c
  WHERE c.relnamespace = 'public'::regnamespace
    AND c.relkind IN ('r', 'p', 'v', 'm')
    AND (
      has_table_privilege('anon', c.oid, 'INSERT')
      OR has_table_privilege('anon', c.oid, 'UPDATE')
      OR has_table_privilege('anon', c.oid, 'DELETE')
      OR has_table_privilege('anon', c.oid, 'TRUNCATE')
      OR has_table_privilege('anon', c.oid, 'REFERENCES')
      OR has_table_privilege('anon', c.oid, 'TRIGGER')
    )
  ORDER BY c.relname LIMIT 1;
  IF offender IS NOT NULL THEN
    RAISE EXCEPTION 'anon_write: %', offender;
  END IF;

  SELECT s.relname INTO offender
  FROM (
    SELECT c.oid, c.relname FROM pg_class c
    WHERE c.relnamespace = 'public'::regnamespace AND c.relkind = 'S'
    OFFSET 0
  ) s
  WHERE has_sequence_privilege('anon', s.oid, 'USAGE')
  ORDER BY s.relname LIMIT 1;
  IF offender IS NOT NULL THEN
    RAISE EXCEPTION 'anon_sequence: %', offender;
  END IF;
END $$;

ROLLBACK;

-- Section 4: anon can call only allowlisted public functions
BEGIN;

DO $$
DECLARE
  allowed text[] :=
  -- anon-callable:start
  ARRAY[
    'get_event_pickup_availability', 'get_public_promotion_campaigns',
    'list_active_sponsored_discovery_placements', 'list_support_faq_categories',
    'match_kb_documents', 'match_kb_documents_with_version',
    'record_sponsored_discovery_event', 'round_sen', 'tier_rank', 'whoami'
  ]
  -- anon-callable:end
  ;
  member_only text[] := ARRAY['get_converted_vendor_earliest_suggestions'];
  offender text;
BEGIN
  SELECT p.proname INTO offender
  FROM pg_proc p
  WHERE p.pronamespace = 'public'::regnamespace
    AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.objid = p.oid AND d.deptype = 'e')
    AND has_function_privilege('anon', p.oid, 'EXECUTE')
    AND NOT p.proname = ANY (allowed)
  ORDER BY p.proname LIMIT 1;
  IF offender IS NOT NULL THEN
    RAISE EXCEPTION 'anon_extra_function: %', offender;
  END IF;

  SELECT name INTO offender
  FROM unnest(allowed) AS name
  WHERE NOT EXISTS (
    SELECT 1 FROM pg_proc p
    WHERE p.pronamespace = 'public'::regnamespace AND p.proname = name
      AND has_function_privilege('anon', p.oid, 'EXECUTE')
  )
  ORDER BY name LIMIT 1;
  IF offender IS NOT NULL THEN
    RAISE EXCEPTION 'anon_callable_missing: %', offender;
  END IF;

  SELECT p.proname INTO offender
  FROM pg_proc p
  WHERE p.pronamespace = 'public'::regnamespace
    AND p.proname = ANY (member_only)
    AND NOT (
      has_function_privilege('authenticated', p.oid, 'EXECUTE')
      AND has_function_privilege('service_role', p.oid, 'EXECUTE')
    )
  ORDER BY p.proname LIMIT 1;
  IF offender IS NOT NULL THEN
    RAISE EXCEPTION 'member_function_lost: %', offender;
  END IF;
END $$;

ROLLBACK;

-- Section 5: new objects start closed to guests and signed-in users
BEGIN;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_default_acl a
    WHERE a.defaclrole = 'postgres'::regrole
      AND a.defaclnamespace = 'public'::regnamespace
      AND a.defaclacl::text LIKE '%anon=%'
  ) THEN
    RAISE EXCEPTION 'default_acl_opens_anon';
  END IF;
  IF EXISTS (
    SELECT 1 FROM pg_default_acl a
    WHERE a.defaclrole = 'postgres'::regrole
      AND a.defaclnamespace = 'public'::regnamespace
      AND a.defaclacl::text LIKE '%authenticated=%'
  ) THEN
    RAISE EXCEPTION 'default_acl_opens_members';
  END IF;

  CREATE TABLE public.__anon_contract_probe (id integer);
  CREATE SEQUENCE public.__anon_contract_probe_seq;
  CREATE FUNCTION public.__anon_contract_probe_fn() RETURNS integer LANGUAGE sql AS 'SELECT 1';

  IF has_table_privilege('anon', 'public.__anon_contract_probe', 'SELECT') THEN
    RAISE EXCEPTION 'default_table_opens_anon';
  END IF;
  IF has_sequence_privilege('anon', 'public.__anon_contract_probe_seq', 'USAGE') THEN
    RAISE EXCEPTION 'default_sequence_opens_anon';
  END IF;
  IF has_function_privilege('anon', 'public.__anon_contract_probe_fn()', 'EXECUTE') THEN
    RAISE EXCEPTION 'default_function_acl_opens_public';
  END IF;
  IF has_table_privilege('authenticated', 'public.__anon_contract_probe', 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE') THEN
    RAISE EXCEPTION 'default_table_opens_members';
  END IF;
  IF has_sequence_privilege('authenticated', 'public.__anon_contract_probe_seq', 'USAGE, SELECT, UPDATE') THEN
    RAISE EXCEPTION 'default_sequence_opens_members';
  END IF;
  IF has_function_privilege('authenticated', 'public.__anon_contract_probe_fn()', 'EXECUTE') THEN
    RAISE EXCEPTION 'default_function_opens_members';
  END IF;
  IF NOT (
    has_table_privilege('service_role', 'public.__anon_contract_probe', 'SELECT')
    AND has_function_privilege('service_role', 'public.__anon_contract_probe_fn()', 'EXECUTE')
  ) THEN
    RAISE EXCEPTION 'default_closed_to_service_role';
  END IF;
END $$;

ROLLBACK;
