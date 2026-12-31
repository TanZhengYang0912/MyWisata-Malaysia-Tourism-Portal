-- Access rules contract: proof that the live functions keep their ownership rules.
-- Sections 1 and 2 cover enforce_self_dealing_and_ownership_rules, Section 3 covers
-- suspended_vendor_paid_order_fulfilment. Each section can run on its own.
-- Section 2 holds the translation queue lock for a moment, so run it at a quiet time.
-- Each section has its own transaction and rolls back. Fixtures are throwaway
-- rows with ids acce5500-0000-4000-8000-0000000000NN and .invalid addresses.
-- Queued notifications and emails are never committed, so no worker sees them.

-- Section 1: the live functions carry their rule and kept their access
BEGIN;

DO $$
DECLARE
  f record;
  live record;
BEGIN
  FOR f IN SELECT * FROM (VALUES
    -- function, rule its live body must contain, EXECUTE for authenticated, EXECUTE for service_role
    ('app_private.apply_wallet_adjustment(uuid, text, text, bigint, text, uuid, text, uuid)', $r$RAISE EXCEPTION 'self_dealing'$r$, false, false),
    ('public.claim_event_refund_review(uuid, uuid, text, text)', $r$RAISE EXCEPTION 'self_dealing'$r$, false, true),
    ('app_private.resolve_guest_affiliate_commission_review(uuid, integer, text, uuid)', $r$RAISE EXCEPTION 'self_dealing'$r$, false, true),
    ('app_private.staff_review_vendor(uuid, text, text, boolean, text)', $r$RAISE EXCEPTION 'self_dealing'$r$, true, true),
    ('app_private.staff_set_vendor_suspension(uuid, text, text)', $r$RAISE EXCEPTION 'self_dealing'$r$, true, true),
    ('public.set_vendor_fee_tier_pin(uuid, uuid, integer, boolean, integer)', $r$RAISE EXCEPTION 'self_dealing'$r$, false, true),
    ('app_private.review_catalogue_item(text, uuid, timestamp with time zone, text, text, text)', $r$RAISE EXCEPTION 'self_dealing'$r$, true, false),
    ('app_private.review_vendor_event_promotion(uuid, text, text)', $r$RAISE EXCEPTION 'self_dealing'$r$, true, true),
    ('app_private.set_vendor_event_promotion_visibility(uuid, text)', $r$RAISE EXCEPTION 'self_dealing'$r$, true, true),
    ('app_private.review_campaign_vendor_registration(uuid, text, text)', $r$RAISE EXCEPTION 'self_dealing'$r$, false, true),
    ('app_private.review_campaign_vendor_registration_with_stall(uuid, text, text, timestamp with time zone, text)', $r$RAISE EXCEPTION 'self_dealing'$r$, true, false),
    ('app_private.change_campaign_vendor_stall(uuid, timestamp with time zone, text, text)', $r$RAISE EXCEPTION 'self_dealing'$r$, true, false),
    ('app_private.claim_vendor_recommendation(text, text, text, text, uuid, text, text, text, text, double precision, double precision, text)', $r$RAISE EXCEPTION 'self_referral'$r$, true, true),
    ('app_private.resubmit_vendor_event_promotion(uuid, text, text, date, date, text)', $r$RAISE EXCEPTION 'payment_in_progress'$r$, true, true),
    ('app_private.pay_vendor_event_promotion_from_wallet(uuid)', $r$v.status = 'approved'$r$, true, true),
    ('app_private.save_event_pickup_slot(uuid, uuid, date, time without time zone, time without time zone, integer)', $r$v.status = 'approved'$r$, true, true),
    ('app_private.delete_event_pickup_slot(uuid)', $r$v.status = 'approved'$r$, true, true),
    ('app_private.submit_campaign_vendor_registration(uuid, uuid, text, text, text, jsonb)', $r$mv.status = 'approved'$r$, true, true),
    ('app_private.resubmit_campaign_vendor_registration(uuid, text, text, text, jsonb)', $r$v.status = 'approved'$r$, true, true),
    ('app_private.update_campaign_listing(uuid, integer, boolean)', $r$v.status = 'approved'$r$, true, true),
    ('public.apply_external_reservation(uuid, text, uuid, integer, text, text, text, jsonb)', $r$RAISE EXCEPTION 'slot_not_in_source'$r$, false, true)
  ) AS t(signature, rule, member_execute, service_execute)
  LOOP
    SELECT p.oid, p.prosrc, p.prosecdef, p.proconfig INTO live
      FROM pg_proc p WHERE p.oid = to_regprocedure(f.signature);
    IF live.oid IS NULL THEN RAISE EXCEPTION 'function_missing: %', f.signature; END IF;
    IF position(f.rule IN live.prosrc) = 0 THEN
      RAISE EXCEPTION 'rule_missing: % lacks %', f.signature, f.rule;
    END IF;
    IF NOT live.prosecdef OR live.proconfig IS NULL THEN
      RAISE EXCEPTION 'function_security_changed: %', f.signature;
    END IF;
    IF has_function_privilege('anon', live.oid, 'EXECUTE')
       OR has_function_privilege('authenticated', live.oid, 'EXECUTE') IS DISTINCT FROM f.member_execute
       OR has_function_privilege('service_role', live.oid, 'EXECUTE') IS DISTINCT FROM f.service_execute THEN
      RAISE EXCEPTION 'function_execute_changed: %', f.signature;
    END IF;
  END LOOP;
END $$;

ROLLBACK;

-- Section 2: the rules behave
-- NN: 01 staff, 02 another owner, 03 claimer; vendors 11 owned by staff, 12 managed
-- by staff, 13 unrelated; outlets 21 to 24; products 31 to 35; campaign 41;
-- locations 42, 43; stalls 51 to 53; listing 54; pickup slot 55; promotions 61 to 63;
-- guest 71; orders 72 to 75; payments 76 to 78; refunds 81 to 83; affiliate 91 to 96;
-- booking slots a1 to a3; booking sources b1, b2; recommendations d1, d2.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';
SET LOCAL request.jwt.claims = '{"role":"service_role","sub":"acce5500-0000-4000-8000-000000000001"}';

DO $$
DECLARE
  v_day date := (now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date + 30;
BEGIN
  INSERT INTO public.users (
    id, email, full_name, city, country, avatar_url, bio, bio_moderated_at,
    profile_completed_at, email_verified_at, phone_verified_at
  )
  SELECT u.id, u.email, u.full_name, 'Kuala Lumpur', 'Malaysia', 'https://example.invalid/a.png', 'Proof fixture', now(), now(), now(), now()
    FROM (VALUES
      ('acce5500-0000-4000-8000-000000000001'::uuid, 'access-rules-staff@example.invalid', 'Proof Staff'),
      ('acce5500-0000-4000-8000-000000000002'::uuid, 'access-rules-owner@example.invalid', 'Proof Owner'),
      ('acce5500-0000-4000-8000-000000000003'::uuid, 'access-rules-claimer@example.invalid', 'Proof Claimer')
    ) AS u(id, email, full_name);
  INSERT INTO public.user_roles (user_id, role_id)
  SELECT u.id, r.id
    FROM public.users u JOIN public.roles r ON r.name = 'customer' OR (r.name = 'super_admin' AND u.id = 'acce5500-0000-4000-8000-000000000001')
   WHERE u.id IN ('acce5500-0000-4000-8000-000000000001', 'acce5500-0000-4000-8000-000000000002', 'acce5500-0000-4000-8000-000000000003');

  INSERT INTO public.vendors (id, owner_id, name, slug, status) VALUES
    ('acce5500-0000-4000-8000-000000000011', 'acce5500-0000-4000-8000-000000000001', 'Proof Vendor Owned', 'access-rules-proof-vendor-1', 'approved'),
    ('acce5500-0000-4000-8000-000000000012', 'acce5500-0000-4000-8000-000000000002', 'Proof Vendor Managed', 'access-rules-proof-vendor-2', 'approved'),
    ('acce5500-0000-4000-8000-000000000013', 'acce5500-0000-4000-8000-000000000002', 'Proof Vendor Other', 'access-rules-proof-vendor-3', 'approved');
  INSERT INTO public.outlets (id, vendor_id, name, slug) VALUES
    ('acce5500-0000-4000-8000-000000000021', 'acce5500-0000-4000-8000-000000000011', 'Proof Outlet 1', 'access-rules-proof-outlet-1'),
    ('acce5500-0000-4000-8000-000000000022', 'acce5500-0000-4000-8000-000000000012', 'Proof Outlet 2', 'access-rules-proof-outlet-2'),
    ('acce5500-0000-4000-8000-000000000023', 'acce5500-0000-4000-8000-000000000013', 'Proof Outlet 3', 'access-rules-proof-outlet-3'),
    ('acce5500-0000-4000-8000-000000000024', 'acce5500-0000-4000-8000-000000000013', 'Proof Outlet 4', 'access-rules-proof-outlet-4');
  INSERT INTO public.outlet_managers (outlet_id, user_id) VALUES ('acce5500-0000-4000-8000-000000000022', 'acce5500-0000-4000-8000-000000000001');
  INSERT INTO public.products (id, vendor_id, outlet_id, name, slug, base_price, status, review_status) VALUES
    ('acce5500-0000-4000-8000-000000000031', 'acce5500-0000-4000-8000-000000000011', 'acce5500-0000-4000-8000-000000000021', 'Proof Product 1', 'access-rules-proof-product-1', 10, 'inactive', 'pending_review'),
    ('acce5500-0000-4000-8000-000000000032', 'acce5500-0000-4000-8000-000000000012', 'acce5500-0000-4000-8000-000000000022', 'Proof Product 2', 'access-rules-proof-product-2', 10, 'inactive', 'pending_review'),
    ('acce5500-0000-4000-8000-000000000033', 'acce5500-0000-4000-8000-000000000013', 'acce5500-0000-4000-8000-000000000023', 'Proof Product 3', 'access-rules-proof-product-3', 10, 'inactive', 'pending_review'),
    ('acce5500-0000-4000-8000-000000000034', 'acce5500-0000-4000-8000-000000000013', 'acce5500-0000-4000-8000-000000000024', 'Proof Product 4', 'access-rules-proof-product-4', 10, 'inactive', 'pending_review'),
    ('acce5500-0000-4000-8000-000000000035', 'acce5500-0000-4000-8000-000000000013', 'acce5500-0000-4000-8000-000000000023', 'Proof Product 5', 'access-rules-proof-product-5', 10, 'inactive', 'pending_review');

  INSERT INTO public.promotion_campaigns (
    id, slug, title, summary, description, starts_at, ends_at, status, created_by, updated_by
  ) VALUES (
    'acce5500-0000-4000-8000-000000000041', 'access-rules-proof-event', 'Access rules proof', 'Event used only by this proof',
    'Event used only by this proof', now() + interval '20 days', now() + interval '60 days', 'approved', 'acce5500-0000-4000-8000-000000000001', 'acce5500-0000-4000-8000-000000000001'
  );
  INSERT INTO public.promotion_campaign_locations (
    id, campaign_id, name, starts_on, ends_on, opens_at, closes_at, max_stalls,
    applications_open, applications_close_at, approvals_close_at, setup_starts_at
  )
  SELECT l.id, 'acce5500-0000-4000-8000-000000000041', l.name, v_day, v_day + 1, '09:00', '18:00', 10,
         true, now() + interval '5 days', now() + interval '6 days', now() + interval '7 days'
    FROM (VALUES ('acce5500-0000-4000-8000-000000000042'::uuid, 'Proof Hall 1'), ('acce5500-0000-4000-8000-000000000043'::uuid, 'Proof Hall 2')) AS l(id, name);
  INSERT INTO public.promotion_campaign_vendors (
    id, campaign_id, event_location_id, vendor_id, submitted_by, stall_description, stall_poster_url
  )
  SELECT s.id, 'acce5500-0000-4000-8000-000000000041', 'acce5500-0000-4000-8000-000000000042', s.vendor_id, 'acce5500-0000-4000-8000-000000000002', 'Stall used only by this proof', 'https://example.invalid/s.png'
    FROM (VALUES
      ('acce5500-0000-4000-8000-000000000051'::uuid, 'acce5500-0000-4000-8000-000000000011'::uuid), ('acce5500-0000-4000-8000-000000000052'::uuid, 'acce5500-0000-4000-8000-000000000012'::uuid), ('acce5500-0000-4000-8000-000000000053'::uuid, 'acce5500-0000-4000-8000-000000000013'::uuid)
    ) AS s(id, vendor_id);
  INSERT INTO public.promotion_campaign_vendor_products (id, registration_id, name, price, daily_quantity, position)
  VALUES ('acce5500-0000-4000-8000-000000000054', 'acce5500-0000-4000-8000-000000000053', 'Proof item', 1, 5, 0);
  INSERT INTO public.promotion_campaign_pickup_slots (id, registration_id, starts_at, ends_at, capacity)
  VALUES ('acce5500-0000-4000-8000-000000000055', 'acce5500-0000-4000-8000-000000000053', '10:00', '11:00', 5);
  INSERT INTO public.vendor_event_promotions (id, vendor_id, submitted_by, title, details, poster_url, starts_on, ends_on)
  SELECT p.id, p.vendor_id, 'acce5500-0000-4000-8000-000000000002', 'Proof event', 'Details used only by this proof', 'https://example.invalid/p.png', v_day, v_day
    FROM (VALUES
      ('acce5500-0000-4000-8000-000000000061'::uuid, 'acce5500-0000-4000-8000-000000000011'::uuid), ('acce5500-0000-4000-8000-000000000062'::uuid, 'acce5500-0000-4000-8000-000000000012'::uuid), ('acce5500-0000-4000-8000-000000000063'::uuid, 'acce5500-0000-4000-8000-000000000013'::uuid)
    ) AS p(id, vendor_id);

  -- Unpaid orders are enough here and queue no receipt.
  INSERT INTO public.guest_checkout_subjects (id, token_hash, expires_at)
  VALUES ('acce5500-0000-4000-8000-000000000071', encode(extensions.digest('access-rules-proof', 'sha256'), 'hex'), now() + interval '1 hour');
  INSERT INTO public.orders (id, user_id, guest_subject_id, contact_email, status, subtotal, total_amount, payment_method) VALUES
    ('acce5500-0000-4000-8000-000000000072', 'acce5500-0000-4000-8000-000000000001', NULL, NULL, 'pending_payment', 10, 10, 'stripe_card'),
    ('acce5500-0000-4000-8000-000000000073', 'acce5500-0000-4000-8000-000000000002', NULL, NULL, 'pending_payment', 10, 10, 'stripe_card'),
    ('acce5500-0000-4000-8000-000000000074', NULL, 'acce5500-0000-4000-8000-000000000071', 'access-rules-staff@example.invalid', 'pending_payment', 10, 10, 'stripe_card'),
    ('acce5500-0000-4000-8000-000000000075', NULL, 'acce5500-0000-4000-8000-000000000071', 'access-rules-owner@example.invalid', 'pending_payment', 10, 10, 'stripe_card');
  INSERT INTO public.payments (id, order_id, method, amount) VALUES
    ('acce5500-0000-4000-8000-000000000076', 'acce5500-0000-4000-8000-000000000072', 'stripe_card', 10), ('acce5500-0000-4000-8000-000000000077', 'acce5500-0000-4000-8000-000000000073', 'stripe_card', 10), ('acce5500-0000-4000-8000-000000000078', 'acce5500-0000-4000-8000-000000000075', 'stripe_card', 10);
  INSERT INTO public.refunds (id, payment_id, order_id, amount) VALUES
    ('acce5500-0000-4000-8000-000000000081', 'acce5500-0000-4000-8000-000000000076', 'acce5500-0000-4000-8000-000000000072', 10), ('acce5500-0000-4000-8000-000000000082', 'acce5500-0000-4000-8000-000000000077', 'acce5500-0000-4000-8000-000000000073', 10), ('acce5500-0000-4000-8000-000000000083', 'acce5500-0000-4000-8000-000000000078', 'acce5500-0000-4000-8000-000000000075', 10);

  -- A guest order with the affiliate's own address puts the commission up for review.
  INSERT INTO public.affiliate_links (id, user_id, affiliate_code) VALUES
    ('acce5500-0000-4000-8000-000000000091', 'acce5500-0000-4000-8000-000000000001', 'ACCESSPROOF1'), ('acce5500-0000-4000-8000-000000000092', 'acce5500-0000-4000-8000-000000000002', 'ACCESSPROOF2');
  INSERT INTO public.affiliate_clicks (id, link_id) VALUES ('acce5500-0000-4000-8000-000000000093', 'acce5500-0000-4000-8000-000000000091'), ('acce5500-0000-4000-8000-000000000094', 'acce5500-0000-4000-8000-000000000092');
  INSERT INTO public.affiliate_attributions (id, click_id, order_id, commission_amount) VALUES
    ('acce5500-0000-4000-8000-000000000095', 'acce5500-0000-4000-8000-000000000093', 'acce5500-0000-4000-8000-000000000074', 1), ('acce5500-0000-4000-8000-000000000096', 'acce5500-0000-4000-8000-000000000094', 'acce5500-0000-4000-8000-000000000075', 1);

  INSERT INTO public.booking_slots (id, product_id, outlet_id, starts_at, ends_at, booked) VALUES
    ('acce5500-0000-4000-8000-0000000000a1', 'acce5500-0000-4000-8000-000000000033', 'acce5500-0000-4000-8000-000000000023', now() + interval '1 day', now() + interval '25 hours', 0),
    ('acce5500-0000-4000-8000-0000000000a2', 'acce5500-0000-4000-8000-000000000034', 'acce5500-0000-4000-8000-000000000024', now() + interval '1 day', now() + interval '25 hours', 1),
    ('acce5500-0000-4000-8000-0000000000a3', 'acce5500-0000-4000-8000-000000000035', 'acce5500-0000-4000-8000-000000000023', now() + interval '1 day', now() + interval '25 hours', 0);
  INSERT INTO public.external_booking_sources (
    id, vendor_id, outlet_id, product_id, provider, external_source_identifier, webhook_secret, sync_enabled
  ) VALUES
    ('acce5500-0000-4000-8000-0000000000b1', 'acce5500-0000-4000-8000-000000000013', 'acce5500-0000-4000-8000-000000000023', NULL, 'generic_webhook', 'access-rules-proof-1', 'proof-only', false),
    ('acce5500-0000-4000-8000-0000000000b2', 'acce5500-0000-4000-8000-000000000013', 'acce5500-0000-4000-8000-000000000023', 'acce5500-0000-4000-8000-000000000033', 'generic_webhook', 'access-rules-proof-2', 'proof-only', false);
  -- An older booking on another outlet's slot must still be cancellable.
  INSERT INTO public.external_reservations (source_id, slot_id, external_booking_id, quantity)
  VALUES ('acce5500-0000-4000-8000-0000000000b1', 'acce5500-0000-4000-8000-0000000000a2', 'proof-held', 1);

  INSERT INTO public.vendor_recommendations (id, recommender_id, vendor_name, status) VALUES
    ('acce5500-0000-4000-8000-0000000000d1', 'acce5500-0000-4000-8000-000000000003', 'Proof Shop A', 'approved'), ('acce5500-0000-4000-8000-0000000000d2', 'acce5500-0000-4000-8000-000000000002', 'Proof Shop B', 'approved');
  INSERT INTO public.vendor_recommendation_invites (recommendation_id, email, token_hash) VALUES
    ('acce5500-0000-4000-8000-0000000000d1', 'access-rules-claimer@example.invalid', 'access-rules-proof-own'),
    ('acce5500-0000-4000-8000-0000000000d2', 'access-rules-claimer@example.invalid', 'access-rules-proof-other');
END $$;

DO $$
DECLARE
  v_staff_claims constant text := '{"role":"service_role","sub":"acce5500-0000-4000-8000-000000000001"}';
  c record;
  v_stage text;
  v_result text;
  v_outcome text;
  v_failures text[] := '{}';
BEGIN
  -- Setup runs as staff. "ok:" marks a call that succeeded; anything else is the exact error name.
  FOR c IN SELECT * FROM (VALUES
    ('own wallet', 'service_role', 'acce5500-0000-4000-8000-000000000001'::text, NULL::text,
     $q$SELECT r->>'topup_sen' FROM public.apply_wallet_adjustment('acce5500-0000-4000-8000-000000000001', 'topup', 'credit', 100, 'Proof of the access rules', gen_random_uuid(), 'other', 'acce5500-0000-4000-8000-000000000001') r$q$, 'self_dealing'),
    ('own wallet, actor from the session', 'service_role', 'acce5500-0000-4000-8000-000000000001', NULL::text,
     $q$SELECT r->>'topup_sen' FROM public.apply_wallet_adjustment('acce5500-0000-4000-8000-000000000001', 'topup', 'credit', 100, 'Proof of the access rules', gen_random_uuid(), 'other', NULL) r$q$, 'self_dealing'),
    ('wallet of someone else', 'service_role', 'acce5500-0000-4000-8000-000000000001', NULL::text,
     $q$SELECT r->>'topup_sen' FROM public.apply_wallet_adjustment('acce5500-0000-4000-8000-000000000002', 'topup', 'credit', 100, 'Proof of the access rules', gen_random_uuid(), 'other', 'acce5500-0000-4000-8000-000000000001') r$q$, 'ok:100'),
    ('refund of own card order', 'service_role', 'acce5500-0000-4000-8000-000000000001', NULL::text,
     $q$SELECT r->>'event' FROM public.claim_event_refund_review('acce5500-0000-4000-8000-000000000081', 'acce5500-0000-4000-8000-000000000001', NULL, NULL) r$q$, 'self_dealing'),
    ('refund of another customer', 'service_role', 'acce5500-0000-4000-8000-000000000001', NULL::text,
     $q$SELECT r->>'event' FROM public.claim_event_refund_review('acce5500-0000-4000-8000-000000000082', 'acce5500-0000-4000-8000-000000000001', NULL, NULL) r$q$, 'ok:false'),
    ('refund of a guest order', 'service_role', 'acce5500-0000-4000-8000-000000000001', NULL::text,
     $q$SELECT r->>'event' FROM public.claim_event_refund_review('acce5500-0000-4000-8000-000000000083', 'acce5500-0000-4000-8000-000000000001', NULL, NULL) r$q$, 'ok:false'),
    ('own commission', 'service_role', 'acce5500-0000-4000-8000-000000000001', NULL::text,
     $q$SELECT r->>'outcome' FROM public.resolve_guest_affiliate_commission_review('acce5500-0000-4000-8000-000000000095', 1, 'release', 'acce5500-0000-4000-8000-000000000001') r$q$, 'self_dealing'),
    ('commission of someone else', 'service_role', 'acce5500-0000-4000-8000-000000000001', NULL::text,
     $q$SELECT r->>'outcome' FROM public.resolve_guest_affiliate_commission_review('acce5500-0000-4000-8000-000000000096', 1, 'release', 'acce5500-0000-4000-8000-000000000001') r$q$, 'ok:resolved'),
    ('owned vendor: approve', 'service_role', 'acce5500-0000-4000-8000-000000000001', NULL::text,
     $q$SELECT r->>'status' FROM public.staff_review_vendor('acce5500-0000-4000-8000-000000000011', 'approve', NULL) r$q$, 'self_dealing'),
    ('owned vendor: request information', 'service_role', 'acce5500-0000-4000-8000-000000000001', NULL::text,
     $q$SELECT r->>'onboarding_status' FROM public.staff_review_vendor('acce5500-0000-4000-8000-000000000011', 'request_information', 'Proof note') r$q$, 'self_dealing'),
    ('owned vendor: suspend', 'service_role', 'acce5500-0000-4000-8000-000000000001', NULL::text,
     $q$SELECT r->>'status' FROM public.staff_set_vendor_suspension('acce5500-0000-4000-8000-000000000011', 'suspend', 'Proof note') r$q$, 'self_dealing'),
    ('owned vendor: fee tier', 'service_role', 'acce5500-0000-4000-8000-000000000001', NULL::text,
     $q$SELECT r->>'pinnedRank' FROM public.set_vendor_fee_tier_pin('acce5500-0000-4000-8000-000000000011', 'acce5500-0000-4000-8000-000000000001', 2) r$q$, 'self_dealing'),
    ('managed vendor: approve', 'service_role', 'acce5500-0000-4000-8000-000000000001', NULL::text,
     $q$SELECT r->>'status' FROM public.staff_review_vendor('acce5500-0000-4000-8000-000000000012', 'approve', NULL) r$q$, 'self_dealing'),
    ('managed vendor: request information', 'service_role', 'acce5500-0000-4000-8000-000000000001', NULL::text,
     $q$SELECT r->>'onboarding_status' FROM public.staff_review_vendor('acce5500-0000-4000-8000-000000000012', 'request_information', 'Proof note') r$q$, 'self_dealing'),
    ('managed vendor: suspend', 'service_role', 'acce5500-0000-4000-8000-000000000001', NULL::text,
     $q$SELECT r->>'status' FROM public.staff_set_vendor_suspension('acce5500-0000-4000-8000-000000000012', 'suspend', 'Proof note') r$q$, 'self_dealing'),
    ('managed vendor: fee tier', 'service_role', 'acce5500-0000-4000-8000-000000000001', NULL::text,
     $q$SELECT r->>'pinnedRank' FROM public.set_vendor_fee_tier_pin('acce5500-0000-4000-8000-000000000012', 'acce5500-0000-4000-8000-000000000001', 2) r$q$, 'self_dealing'),
    ('other vendor: request information', 'service_role', 'acce5500-0000-4000-8000-000000000001', NULL::text,
     $q$SELECT r->>'onboarding_status' FROM public.staff_review_vendor('acce5500-0000-4000-8000-000000000013', 'request_information', 'Proof note') r$q$, 'ok:needs_information'),
    ('other vendor: suspend', 'service_role', 'acce5500-0000-4000-8000-000000000001', NULL::text,
     $q$SELECT r->>'status' FROM public.staff_set_vendor_suspension('acce5500-0000-4000-8000-000000000013', 'suspend', 'Proof note') r$q$, 'ok:suspended'),
    ('other vendor: fee tier', 'service_role', 'acce5500-0000-4000-8000-000000000001', NULL::text,
     $q$SELECT r->>'pinnedRank' FROM public.set_vendor_fee_tier_pin('acce5500-0000-4000-8000-000000000013', 'acce5500-0000-4000-8000-000000000001', 2) r$q$, 'ok:2'),
    ('owned vendor: catalogue item', 'service_role', 'acce5500-0000-4000-8000-000000000001', NULL::text,
     $q$SELECT r->>'status' FROM public.products p, LATERAL public.review_catalogue_item('product', p.id, p.updated_at, 'approve', NULL) r WHERE p.id = 'acce5500-0000-4000-8000-000000000031'$q$, 'self_dealing'),
    ('owned vendor: event promotion review', 'service_role', 'acce5500-0000-4000-8000-000000000001', NULL::text,
     $q$SELECT 'done' FROM public.review_vendor_event_promotion('acce5500-0000-4000-8000-000000000061', 'request_changes', 'Proof note, long enough')$q$, 'self_dealing'),
    ('owned vendor: event promotion pause', 'service_role', 'acce5500-0000-4000-8000-000000000001', $q$UPDATE public.vendor_event_promotions SET status = 'paid' WHERE id = 'acce5500-0000-4000-8000-000000000061'$q$,
     $q$SELECT 'done' FROM public.set_vendor_event_promotion_visibility('acce5500-0000-4000-8000-000000000061', 'pause')$q$, 'self_dealing'),
    ('owned vendor: stall registration review', 'service_role', 'acce5500-0000-4000-8000-000000000001', NULL::text,
     $q$SELECT 'done' FROM public.review_campaign_vendor_registration('acce5500-0000-4000-8000-000000000051', 'reject', 'Proof note, long enough')$q$, 'self_dealing'),
    ('owned vendor: stall registration approval', 'service_role', 'acce5500-0000-4000-8000-000000000001', NULL::text,
     $q$SELECT r->>'ok' FROM public.promotion_campaign_vendors v, LATERAL public.review_campaign_vendor_registration_with_stall(v.id, 'approve', NULL, v.updated_at, 'A1') r WHERE v.id = 'acce5500-0000-4000-8000-000000000051'$q$, 'self_dealing'),
    ('owned vendor: stall change', 'service_role', 'acce5500-0000-4000-8000-000000000001', $q$UPDATE public.promotion_campaign_vendors SET status = 'approved', stall_number = 'A1' WHERE id = 'acce5500-0000-4000-8000-000000000051'$q$,
     $q$SELECT r->>'stallNumber' FROM public.promotion_campaign_vendors v, LATERAL public.change_campaign_vendor_stall(v.id, v.updated_at, 'B2', 'Proof of the rules') r WHERE v.id = 'acce5500-0000-4000-8000-000000000051'$q$, 'self_dealing'),
    ('managed vendor: catalogue item', 'service_role', 'acce5500-0000-4000-8000-000000000001', NULL::text,
     $q$SELECT r->>'status' FROM public.products p, LATERAL public.review_catalogue_item('product', p.id, p.updated_at, 'approve', NULL) r WHERE p.id = 'acce5500-0000-4000-8000-000000000032'$q$, 'self_dealing'),
    ('managed vendor: event promotion review', 'service_role', 'acce5500-0000-4000-8000-000000000001', NULL::text,
     $q$SELECT 'done' FROM public.review_vendor_event_promotion('acce5500-0000-4000-8000-000000000062', 'request_changes', 'Proof note, long enough')$q$, 'self_dealing'),
    ('managed vendor: event promotion pause', 'service_role', 'acce5500-0000-4000-8000-000000000001', $q$UPDATE public.vendor_event_promotions SET status = 'paid' WHERE id = 'acce5500-0000-4000-8000-000000000062'$q$,
     $q$SELECT 'done' FROM public.set_vendor_event_promotion_visibility('acce5500-0000-4000-8000-000000000062', 'pause')$q$, 'self_dealing'),
    ('managed vendor: stall registration review', 'service_role', 'acce5500-0000-4000-8000-000000000001', NULL::text,
     $q$SELECT 'done' FROM public.review_campaign_vendor_registration('acce5500-0000-4000-8000-000000000052', 'reject', 'Proof note, long enough')$q$, 'self_dealing'),
    ('managed vendor: stall registration approval', 'service_role', 'acce5500-0000-4000-8000-000000000001', NULL::text,
     $q$SELECT r->>'ok' FROM public.promotion_campaign_vendors v, LATERAL public.review_campaign_vendor_registration_with_stall(v.id, 'approve', NULL, v.updated_at, 'A1') r WHERE v.id = 'acce5500-0000-4000-8000-000000000052'$q$, 'self_dealing'),
    ('managed vendor: stall change', 'service_role', 'acce5500-0000-4000-8000-000000000001', $q$UPDATE public.promotion_campaign_vendors SET status = 'approved', stall_number = 'A1' WHERE id = 'acce5500-0000-4000-8000-000000000052'$q$,
     $q$SELECT r->>'stallNumber' FROM public.promotion_campaign_vendors v, LATERAL public.change_campaign_vendor_stall(v.id, v.updated_at, 'B2', 'Proof of the rules') r WHERE v.id = 'acce5500-0000-4000-8000-000000000052'$q$, 'self_dealing'),
    ('other vendor: catalogue item', 'service_role', 'acce5500-0000-4000-8000-000000000001', NULL::text,
     $q$SELECT r->>'status' FROM public.products p, LATERAL public.review_catalogue_item('product', p.id, p.updated_at, 'approve', NULL) r WHERE p.id = 'acce5500-0000-4000-8000-000000000033'$q$, 'ok:approved'),
    ('other vendor: event promotion review', 'service_role', 'acce5500-0000-4000-8000-000000000001', NULL::text,
     $q$SELECT 'done' FROM public.review_vendor_event_promotion('acce5500-0000-4000-8000-000000000063', 'request_changes', 'Proof note, long enough')$q$, 'ok:done'),
    ('other vendor: event promotion pause', 'service_role', 'acce5500-0000-4000-8000-000000000001', $q$UPDATE public.vendor_event_promotions SET status = 'paid' WHERE id = 'acce5500-0000-4000-8000-000000000063'$q$,
     $q$SELECT 'done' FROM public.set_vendor_event_promotion_visibility('acce5500-0000-4000-8000-000000000063', 'pause')$q$, 'ok:done'),
    ('other vendor: stall registration review', 'service_role', 'acce5500-0000-4000-8000-000000000001', NULL::text,
     $q$SELECT 'done' FROM public.review_campaign_vendor_registration('acce5500-0000-4000-8000-000000000053', 'reject', 'Proof note, long enough')$q$, 'ok:done'),
    ('other vendor: stall registration approval', 'service_role', 'acce5500-0000-4000-8000-000000000001', NULL::text,
     $q$SELECT r->>'ok' FROM public.promotion_campaign_vendors v, LATERAL public.review_campaign_vendor_registration_with_stall(v.id, 'approve', NULL, v.updated_at, 'A1') r WHERE v.id = 'acce5500-0000-4000-8000-000000000053'$q$, 'ok:true'),
    ('other vendor: stall change', 'service_role', 'acce5500-0000-4000-8000-000000000001', $q$UPDATE public.promotion_campaign_vendors SET status = 'approved', stall_number = 'A1' WHERE id = 'acce5500-0000-4000-8000-000000000053'$q$,
     $q$SELECT r->>'stallNumber' FROM public.promotion_campaign_vendors v, LATERAL public.change_campaign_vendor_stall(v.id, v.updated_at, 'B2', 'Proof of the rules') r WHERE v.id = 'acce5500-0000-4000-8000-000000000053'$q$, 'ok:B2'),
    ('claim of own recommendation', 'authenticated', 'acce5500-0000-4000-8000-000000000003', NULL::text,
     $q$SELECT r->>'status' FROM public.claim_vendor_recommendation('access-rules-proof-own', 'Access Rules Proof Shop', 'Access Rules Proof Sdn Bhd', 'A shop used only by this proof', (SELECT id FROM public.categories WHERE slug = 'food'), 'Access Rules Proof Outlet', 'access-rules-claimer@example.invalid', NULL, '1 Jalan Proof, Kuala Lumpur', 3.1, 101.6) r$q$, 'self_referral'),
    ('claim of someone else''s recommendation', 'authenticated', 'acce5500-0000-4000-8000-000000000003', NULL::text,
     $q$SELECT r->>'status' FROM public.claim_vendor_recommendation('access-rules-proof-other', 'Access Rules Proof Shop', 'Access Rules Proof Sdn Bhd', 'A shop used only by this proof', (SELECT id FROM public.categories WHERE slug = 'food'), 'Access Rules Proof Outlet', 'access-rules-claimer@example.invalid', NULL, '1 Jalan Proof, Kuala Lumpur', 3.1, 101.6) r$q$, 'ok:onboarding'),
    ('promotion resubmit', 'authenticated', 'acce5500-0000-4000-8000-000000000002', $q$UPDATE public.vendor_event_promotions SET status = 'approved' WHERE id = 'acce5500-0000-4000-8000-000000000063'$q$,
     $q$SELECT 'done' FROM public.resubmit_vendor_event_promotion('acce5500-0000-4000-8000-000000000063', 'Proof event', 'Details used only by this proof', current_date + 40, current_date + 41, 'https://example.invalid/p.png')$q$, 'ok:done'),
    ('promotion resubmit with an open payment', 'authenticated', 'acce5500-0000-4000-8000-000000000002', $q$UPDATE public.vendor_event_promotions SET status = 'approved', pending_checkout_session_id = 'cs_proof', pending_checkout_amount_sen = 100 WHERE id = 'acce5500-0000-4000-8000-000000000063'$q$,
     $q$SELECT 'done' FROM public.resubmit_vendor_event_promotion('acce5500-0000-4000-8000-000000000063', 'Proof event', 'Details used only by this proof', current_date + 40, current_date + 41, 'https://example.invalid/p.png')$q$, 'payment_in_progress'),
    ('promotion resubmit, suspended', 'authenticated', 'acce5500-0000-4000-8000-000000000002', $q$UPDATE public.vendor_event_promotions SET status = 'approved' WHERE id = 'acce5500-0000-4000-8000-000000000063'; UPDATE public.vendors SET status = 'suspended' WHERE id = 'acce5500-0000-4000-8000-000000000013'$q$,
     $q$SELECT 'done' FROM public.resubmit_vendor_event_promotion('acce5500-0000-4000-8000-000000000063', 'Proof event', 'Details used only by this proof', current_date + 40, current_date + 41, 'https://example.invalid/p.png')$q$, 'forbidden'),
    ('promotion resubmit by an outlet manager', 'authenticated', 'acce5500-0000-4000-8000-000000000001', $q$UPDATE public.vendor_event_promotions SET status = 'approved' WHERE id = 'acce5500-0000-4000-8000-000000000062'$q$,
     $q$SELECT 'done' FROM public.resubmit_vendor_event_promotion('acce5500-0000-4000-8000-000000000062', 'Proof event', 'Details used only by this proof', current_date + 40, current_date + 41, 'https://example.invalid/p.png')$q$, 'forbidden'),
    ('promotion wallet payment', 'authenticated', 'acce5500-0000-4000-8000-000000000002', $q$UPDATE public.vendor_event_promotions SET status = 'approved' WHERE id = 'acce5500-0000-4000-8000-000000000063'$q$,
     $q$SELECT r::text FROM public.pay_vendor_event_promotion_from_wallet('acce5500-0000-4000-8000-000000000063') r$q$, 'insufficient_earnings'),
    ('promotion wallet payment, suspended', 'authenticated', 'acce5500-0000-4000-8000-000000000002', $q$UPDATE public.vendor_event_promotions SET status = 'approved' WHERE id = 'acce5500-0000-4000-8000-000000000063'; UPDATE public.vendors SET status = 'suspended' WHERE id = 'acce5500-0000-4000-8000-000000000013'$q$,
     $q$SELECT r::text FROM public.pay_vendor_event_promotion_from_wallet('acce5500-0000-4000-8000-000000000063') r$q$, 'forbidden'),
    ('promotion wallet payment by an outlet manager', 'authenticated', 'acce5500-0000-4000-8000-000000000001', $q$UPDATE public.vendor_event_promotions SET status = 'approved' WHERE id = 'acce5500-0000-4000-8000-000000000062'$q$,
     $q$SELECT r::text FROM public.pay_vendor_event_promotion_from_wallet('acce5500-0000-4000-8000-000000000062') r$q$, 'forbidden'),
    ('pickup slot save', 'authenticated', 'acce5500-0000-4000-8000-000000000002', NULL::text,
     $q$SELECT r->>'capacity' FROM public.save_event_pickup_slot('acce5500-0000-4000-8000-000000000053', NULL, NULL, '12:00', '13:00', 5) r$q$, 'ok:5'),
    ('pickup slot save, suspended', 'authenticated', 'acce5500-0000-4000-8000-000000000002', $q$UPDATE public.vendors SET status = 'suspended' WHERE id = 'acce5500-0000-4000-8000-000000000013'$q$,
     $q$SELECT r->>'capacity' FROM public.save_event_pickup_slot('acce5500-0000-4000-8000-000000000053', NULL, NULL, '12:00', '13:00', 5) r$q$, 'forbidden'),
    ('pickup slot delete', 'authenticated', 'acce5500-0000-4000-8000-000000000002', NULL::text,
     $q$SELECT 'done' FROM public.delete_event_pickup_slot('acce5500-0000-4000-8000-000000000055')$q$, 'ok:done'),
    ('pickup slot delete, suspended', 'authenticated', 'acce5500-0000-4000-8000-000000000002', $q$UPDATE public.vendors SET status = 'suspended' WHERE id = 'acce5500-0000-4000-8000-000000000013'$q$,
     $q$SELECT 'done' FROM public.delete_event_pickup_slot('acce5500-0000-4000-8000-000000000055')$q$, 'forbidden'),
    ('stall application by an outlet manager', 'authenticated', 'acce5500-0000-4000-8000-000000000001', NULL::text,
     $q$SELECT 'done' FROM public.submit_campaign_vendor_registration('acce5500-0000-4000-8000-000000000043', 'acce5500-0000-4000-8000-000000000012', '', 'Stall used only by this proof', 'https://example.invalid/s.png', '[{"name": "Proof item", "price": 1, "dailyQuantity": 1}]')$q$, 'ok:done'),
    ('stall application by an outlet manager, suspended', 'authenticated', 'acce5500-0000-4000-8000-000000000001', $q$UPDATE public.vendors SET status = 'suspended' WHERE id = 'acce5500-0000-4000-8000-000000000012'$q$,
     $q$SELECT 'done' FROM public.submit_campaign_vendor_registration('acce5500-0000-4000-8000-000000000043', 'acce5500-0000-4000-8000-000000000012', '', 'Stall used only by this proof', 'https://example.invalid/s.png', '[{"name": "Proof item", "price": 1, "dailyQuantity": 1}]')$q$, 'forbidden'),
    ('stall resubmit', 'authenticated', 'acce5500-0000-4000-8000-000000000002', $q$UPDATE public.promotion_campaign_vendors SET status = 'changes_requested' WHERE id = 'acce5500-0000-4000-8000-000000000053'$q$,
     $q$SELECT 'done' FROM public.resubmit_campaign_vendor_registration('acce5500-0000-4000-8000-000000000053', '', 'Stall used only by this proof', 'https://example.invalid/s.png', '[{"name": "Proof item", "price": 1, "dailyQuantity": 1}]')$q$, 'ok:done'),
    ('stall resubmit, suspended', 'authenticated', 'acce5500-0000-4000-8000-000000000002', $q$UPDATE public.promotion_campaign_vendors SET status = 'changes_requested' WHERE id = 'acce5500-0000-4000-8000-000000000053'; UPDATE public.vendors SET status = 'suspended' WHERE id = 'acce5500-0000-4000-8000-000000000013'$q$,
     $q$SELECT 'done' FROM public.resubmit_campaign_vendor_registration('acce5500-0000-4000-8000-000000000053', '', 'Stall used only by this proof', 'https://example.invalid/s.png', '[{"name": "Proof item", "price": 1, "dailyQuantity": 1}]')$q$, 'forbidden'),
    ('listing update', 'authenticated', 'acce5500-0000-4000-8000-000000000002', NULL::text,
     $q$SELECT r->>'daily_quantity' FROM public.update_campaign_listing('acce5500-0000-4000-8000-000000000054', 7, true) r$q$, 'ok:7'),
    ('listing update, suspended', 'authenticated', 'acce5500-0000-4000-8000-000000000002', $q$UPDATE public.vendors SET status = 'suspended' WHERE id = 'acce5500-0000-4000-8000-000000000013'$q$,
     $q$SELECT r->>'daily_quantity' FROM public.update_campaign_listing('acce5500-0000-4000-8000-000000000054', 7, true) r$q$, 'forbidden'),
    ('stall withdrawal, suspended', 'authenticated', 'acce5500-0000-4000-8000-000000000002', $q$UPDATE public.vendors SET status = 'suspended' WHERE id = 'acce5500-0000-4000-8000-000000000013'$q$,
     $q$SELECT r->>'status' FROM public.close_campaign_registration('acce5500-0000-4000-8000-000000000053', 'withdraw', 'Proof of withdrawal') r$q$, 'ok:withdrawn'),
    ('external booking on its own outlet', 'service_role', NULL::text, NULL::text,
     $q$SELECT r->>'action' FROM public.apply_external_reservation('acce5500-0000-4000-8000-0000000000b1', 'proof-new', 'acce5500-0000-4000-8000-0000000000a1', 1, 'book') r$q$, 'ok:confirmed'),
    ('external booking on another outlet', 'service_role', NULL::text, NULL::text,
     $q$SELECT r->>'action' FROM public.apply_external_reservation('acce5500-0000-4000-8000-0000000000b1', 'proof-new', 'acce5500-0000-4000-8000-0000000000a2', 1, 'book') r$q$, 'slot_not_in_source'),
    ('external booking on its own product', 'service_role', NULL::text, NULL::text,
     $q$SELECT r->>'action' FROM public.apply_external_reservation('acce5500-0000-4000-8000-0000000000b2', 'proof-new', 'acce5500-0000-4000-8000-0000000000a1', 1, 'book') r$q$, 'ok:confirmed'),
    ('external booking on another product', 'service_role', NULL::text, NULL::text,
     $q$SELECT r->>'action' FROM public.apply_external_reservation('acce5500-0000-4000-8000-0000000000b2', 'proof-new', 'acce5500-0000-4000-8000-0000000000a3', 1, 'book') r$q$, 'slot_not_in_source'),
    ('external cancellation', 'service_role', NULL::text, NULL::text,
     $q$SELECT r->>'action' FROM public.apply_external_reservation('acce5500-0000-4000-8000-0000000000b1', 'proof-held', 'acce5500-0000-4000-8000-0000000000a2', 1, 'cancel') r$q$, 'ok:cancelled')
  ) AS t(label, jwt_role, actor, setup_sql, call_sql, expected)
  LOOP
    v_stage := 'setup';
    BEGIN
      PERFORM set_config('request.jwt.claims', v_staff_claims, true);
      IF c.setup_sql IS NOT NULL THEN EXECUTE c.setup_sql; END IF;
      PERFORM set_config('request.jwt.claims', json_build_object('role', c.jwt_role, 'sub', c.actor)::text, true);
      v_stage := 'call';
      EXECUTE c.call_sql INTO v_result;
      -- Raised on purpose: it undoes the case, so no case sees another one's changes.
      RAISE EXCEPTION USING MESSAGE = 'ok:' || coalesce(v_result, 'null');
    EXCEPTION WHEN OTHERS THEN
      v_outcome := CASE WHEN v_stage = 'setup' THEN 'setup failed: ' ELSE '' END || SQLERRM;
    END;
    IF v_outcome IS DISTINCT FROM c.expected THEN
      v_failures := v_failures || format('%s: expected %s, got %s', c.label, c.expected, v_outcome);
    END IF;
  END LOOP;
  IF cardinality(v_failures) > 0 THEN
    RAISE EXCEPTION 'access_rules_failed: %', array_to_string(v_failures, ' | ');
  END IF;
END $$;

ROLLBACK;

-- Section 3: a suspended vendor can complete orders that are already paid
-- NN: 02 owner; vendor 13; outlet 23; products 33 retail, 34 food; campaign 41;
-- location 42; order 72; items 73 event, 74 food, 75 retail.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';
SET LOCAL request.jwt.claims = '{"role":"service_role"}';

DO $$
DECLARE
  f record;
  live record;
BEGIN
  FOR f IN SELECT * FROM (VALUES
    -- function, rule its live body must contain, EXECUTE for authenticated, EXECUTE for service_role
    ('public.fulfil_event_pickup(uuid, uuid, uuid, date, uuid, uuid)', $r$NOT IN ('approved', 'suspended')$r$, false, true),
    ('public.fulfil_food_order_group(uuid, uuid, uuid, uuid)', $r$NOT IN ('approved', 'suspended')$r$, false, true),
    ('public.fulfil_retail_pickup(uuid, uuid, uuid, uuid, uuid)', $r$NOT IN ('approved', 'suspended')$r$, false, true)
  ) AS t(signature, rule, member_execute, service_execute)
  LOOP
    SELECT p.oid, p.prosrc, p.prosecdef, p.proconfig INTO live
      FROM pg_proc p WHERE p.oid = to_regprocedure(f.signature);
    IF live.oid IS NULL THEN RAISE EXCEPTION 'function_missing: %', f.signature; END IF;
    IF position(f.rule IN live.prosrc) = 0 THEN
      RAISE EXCEPTION 'rule_missing: % lacks %', f.signature, f.rule;
    END IF;
    IF NOT live.prosecdef OR live.proconfig IS NULL THEN
      RAISE EXCEPTION 'function_security_changed: %', f.signature;
    END IF;
    IF has_function_privilege('anon', live.oid, 'EXECUTE')
       OR has_function_privilege('authenticated', live.oid, 'EXECUTE') IS DISTINCT FROM f.member_execute
       OR has_function_privilege('service_role', live.oid, 'EXECUTE') IS DISTINCT FROM f.service_execute THEN
      RAISE EXCEPTION 'function_execute_changed: %', f.signature;
    END IF;
  END LOOP;
END $$;

DO $$
DECLARE
  v_today date := (now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date;
BEGIN
  INSERT INTO public.users (
    id, email, full_name, city, country, avatar_url, bio, bio_moderated_at,
    profile_completed_at, email_verified_at, phone_verified_at
  )
  SELECT u.id, u.email, u.full_name, 'Kuala Lumpur', 'Malaysia', 'https://example.invalid/a.png', 'Proof fixture', now(), now(), now(), now()
    FROM (VALUES
      ('acce5500-0000-4000-8000-000000000002'::uuid, 'access-rules-owner@example.invalid', 'Proof Owner')
    ) AS u(id, email, full_name);
  INSERT INTO public.vendors (id, owner_id, name, slug, status)
  VALUES ('acce5500-0000-4000-8000-000000000013', 'acce5500-0000-4000-8000-000000000002', 'Proof Vendor', 'access-rules-proof-vendor-3', 'approved');
  INSERT INTO public.outlets (id, vendor_id, name, slug)
  VALUES ('acce5500-0000-4000-8000-000000000023', 'acce5500-0000-4000-8000-000000000013', 'Proof Outlet', 'access-rules-proof-outlet-3');
  INSERT INTO public.products (
    id, vendor_id, outlet_id, category_id, product_type, name, slug, base_price, status, review_status
  )
  SELECT p.id, 'acce5500-0000-4000-8000-000000000013', 'acce5500-0000-4000-8000-000000000023', k.id, p.product_type, p.name, p.slug, 10, 'inactive', 'pending_review'
    FROM (VALUES
      ('acce5500-0000-4000-8000-000000000033'::uuid, 'retail', 'product', 'Proof Retail', 'access-rules-proof-product-3'),
      ('acce5500-0000-4000-8000-000000000034'::uuid, 'food', 'food', 'Proof Food', 'access-rules-proof-product-4')
    ) AS p(id, category, product_type, name, slug)
    JOIN public.categories k ON k.slug = p.category;
  INSERT INTO public.promotion_campaigns (
    id, slug, title, summary, description, starts_at, ends_at, created_by, updated_by
  ) VALUES (
    'acce5500-0000-4000-8000-000000000041', 'access-rules-proof-event', 'Access rules proof', 'Event used only by this proof',
    'Event used only by this proof', now() - interval '1 day', now() + interval '1 day', 'acce5500-0000-4000-8000-000000000002', 'acce5500-0000-4000-8000-000000000002'
  );
  INSERT INTO public.promotion_campaign_locations (id, campaign_id, name, starts_on, ends_on, opens_at, closes_at)
  VALUES ('acce5500-0000-4000-8000-000000000042', 'acce5500-0000-4000-8000-000000000041', 'Proof Hall', v_today, v_today, '00:00', '23:59');
  INSERT INTO public.orders (id, user_id, status, subtotal, total_amount, payment_method, paid_at)
  VALUES ('acce5500-0000-4000-8000-000000000072', 'acce5500-0000-4000-8000-000000000002', 'paid', 30, 30, 'stripe_card', now());
  INSERT INTO public.order_items (
    id, order_id, vendor_id, outlet_id, product_id, product_name, unit_price, line_total,
    food_fulfilment_mode, event_location_id, pickup_date, slot_starts_at
  ) VALUES
    ('acce5500-0000-4000-8000-000000000073', 'acce5500-0000-4000-8000-000000000072', 'acce5500-0000-4000-8000-000000000013', NULL, NULL, 'Proof Event Item', 10, 10, NULL, 'acce5500-0000-4000-8000-000000000042', v_today, now() - interval '1 minute'),
    ('acce5500-0000-4000-8000-000000000074', 'acce5500-0000-4000-8000-000000000072', 'acce5500-0000-4000-8000-000000000013', 'acce5500-0000-4000-8000-000000000023', 'acce5500-0000-4000-8000-000000000034', 'Proof Food', 10, 10, 'dine_in', NULL, NULL, NULL),
    ('acce5500-0000-4000-8000-000000000075', 'acce5500-0000-4000-8000-000000000072', 'acce5500-0000-4000-8000-000000000013', 'acce5500-0000-4000-8000-000000000023', 'acce5500-0000-4000-8000-000000000033', 'Proof Retail', 10, 10, NULL, NULL, NULL, NULL);
END $$;

DO $$
DECLARE
  v_staff_claims constant text := '{"role":"service_role"}';
  c record;
  v_stage text;
  v_result text;
  v_outcome text;
  v_failures text[] := '{}';
BEGIN
  FOR c IN
    SELECT f.label || ', ' || s.status AS label, 'service_role' AS jwt_role, NULL::text AS actor,
           format('UPDATE public.vendors SET status = %L WHERE id = %L', s.status, 'acce5500-0000-4000-8000-000000000013') AS setup_sql,
           f.call_sql,
           CASE WHEN s.status IN ('approved', 'suspended') THEN 'ok:fulfilled' ELSE f.refusal END AS expected
      FROM (VALUES
        ('event pickup', 'event_pickup_vendor_unavailable',
         $q$SELECT r->>'status' FROM public.fulfil_event_pickup('acce5500-0000-4000-8000-000000000072', 'acce5500-0000-4000-8000-000000000013', 'acce5500-0000-4000-8000-000000000042', (now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date, NULL, 'acce5500-0000-4000-8000-000000000002') r$q$),
        ('food order', 'food_vendor_unavailable',
         $q$SELECT r->>'status' FROM public.fulfil_food_order_group('acce5500-0000-4000-8000-000000000072', 'acce5500-0000-4000-8000-000000000023', 'acce5500-0000-4000-8000-000000000013', 'acce5500-0000-4000-8000-000000000002') r$q$),
        ('retail pickup', 'retail_vendor_unavailable',
         $q$SELECT r->>'status' FROM public.fulfil_retail_pickup('acce5500-0000-4000-8000-000000000072', 'acce5500-0000-4000-8000-000000000075', 'acce5500-0000-4000-8000-000000000013', 'acce5500-0000-4000-8000-000000000023', 'acce5500-0000-4000-8000-000000000002') r$q$)
      ) AS f(label, refusal, call_sql)
      CROSS JOIN (VALUES ('approved'), ('suspended'), ('pending'), ('rejected')) AS s(status)
  LOOP
    v_stage := 'setup';
    BEGIN
      PERFORM set_config('request.jwt.claims', v_staff_claims, true);
      IF c.setup_sql IS NOT NULL THEN EXECUTE c.setup_sql; END IF;
      PERFORM set_config('request.jwt.claims', json_build_object('role', c.jwt_role, 'sub', c.actor)::text, true);
      v_stage := 'call';
      EXECUTE c.call_sql INTO v_result;
      -- Raised on purpose: it undoes the case, so no case sees another one's changes.
      RAISE EXCEPTION USING MESSAGE = 'ok:' || coalesce(v_result, 'null');
    EXCEPTION WHEN OTHERS THEN
      v_outcome := CASE WHEN v_stage = 'setup' THEN 'setup failed: ' ELSE '' END || SQLERRM;
    END;
    IF v_outcome IS DISTINCT FROM c.expected THEN
      v_failures := v_failures || format('%s: expected %s, got %s', c.label, c.expected, v_outcome);
    END IF;
  END LOOP;
  IF cardinality(v_failures) > 0 THEN
    RAISE EXCEPTION 'suspended_vendor_fulfilment_failed: %', array_to_string(v_failures, ' | ');
  END IF;
END $$;

ROLLBACK;
SELECT 'access_rules_contract_passed' AS result;
