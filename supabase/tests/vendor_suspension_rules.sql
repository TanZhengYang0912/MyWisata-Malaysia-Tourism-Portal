-- Local stack or branch only; everything is rolled back. Proves the ban rules of
-- 20261228190000_vendor_suspension_rules.sql and the invitation rule of 20261228191000.
BEGIN;

CREATE FUNCTION pg_temp.act_as(p_user uuid) RETURNS void LANGUAGE sql AS $$
  SELECT set_config('request.jwt.claim.sub', coalesce(p_user::text, ''), true),
         set_config('request.jwt.claim.role', CASE WHEN p_user IS NULL THEN 'service_role' ELSE 'authenticated' END, true),
         set_config('request.jwt.claims', CASE WHEN p_user IS NULL THEN '{"role":"service_role"}'
           ELSE jsonb_build_object('sub', p_user, 'role', 'authenticated', 'aal', 'aal2', 'session_id', '5a5e0000-0000-4000-8000-000000000001')::text END, true);
$$;
CREATE FUNCTION pg_temp.expect_error(statement text, expected text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE actual text;
BEGIN
  BEGIN EXECUTE statement; EXCEPTION WHEN OTHERS THEN actual := SQLERRM; END;
  IF actual IS NULL OR position(expected IN actual) = 0 THEN RAISE EXCEPTION 'expected %, got %', expected, coalesce(actual, 'success'); END IF;
END;
$$;
CREATE FUNCTION pg_temp.expect(p_ok boolean, p_what text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN IF p_ok IS NOT TRUE THEN RAISE EXCEPTION 'failed: %', p_what; END IF; END;
$$;

-- 1. The deadline: 5 days after the ban, no later than 1 day before the event, at once below that.
DO $$
DECLARE
  v_ban timestamptz := '2027-01-01 10:00+08';
  v_case record;
BEGIN
  FOR v_case IN SELECT * FROM (VALUES
    ('2027-01-19 10:00+08'::timestamptz, '2027-01-06 10:00+08'::timestamptz),
    ('2027-01-07 10:00+08', '2027-01-06 10:00+08'),
    ('2027-01-06 10:00+08', '2027-01-05 10:00+08'),
    ('2027-01-04 10:01+08', '2027-01-03 10:01+08'),
    ('2027-01-04 10:00+08', '2027-01-03 10:00+08'),
    ('2027-01-02 10:00+08', '2027-01-01 10:00+08'),
    ('2027-01-01 20:00+08', '2027-01-01 10:00+08'),
    ('2026-12-30 10:00+08', '2027-01-01 10:00+08')) AS c(event_start, expected)
  LOOP
    PERFORM pg_temp.expect(app_private.stall_release_at(v_ban, v_case.event_start) = v_case.expected, 'deadline for ' || v_case.event_start);
  END LOOP;
END $$;

-- 2. People, a shop and events: one in 18 days, one in 12 hours, one that runs.
DO $$
DECLARE
  v_admin uuid;
BEGIN
  PERFORM pg_temp.act_as(NULL);
  SELECT id INTO v_admin FROM public.users WHERE status = 'active' AND public.is_super_admin(id) LIMIT 1;
  IF v_admin IS NULL THEN RAISE EXCEPTION 'this proof needs a super admin in the seed'; END IF;
  PERFORM set_config('proof.admin', v_admin::text, true);
  -- Staff functions answer only a session with a password and a fresh code.
  INSERT INTO auth.sessions (id, user_id, created_at, updated_at, aal) VALUES ('5a5e0000-0000-4000-8000-000000000001', v_admin, now(), now(), 'aal2');
  INSERT INTO auth.mfa_amr_claims (id, session_id, created_at, updated_at, authentication_method)
  SELECT gen_random_uuid(), '5a5e0000-0000-4000-8000-000000000001', now(), now(), method FROM unnest(ARRAY['password', 'totp']) AS method;
  INSERT INTO app_private.staff_session_activity (session_id, user_id) VALUES ('5a5e0000-0000-4000-8000-000000000001', v_admin);

  INSERT INTO auth.users (id, email, email_confirmed_at)
  SELECT id, email, now() FROM (VALUES
    ('5a5e0000-0000-4000-8000-000000000002'::uuid, 'ban-owner@example.invalid'),
    ('5a5e0000-0000-4000-8000-000000000003'::uuid, 'ban-buyer@example.invalid')) AS u(id, email);
  INSERT INTO public.users (id, email, full_name, status, email_verified_at, phone_verified_at)
  SELECT id, email, 'Ban proof', 'active', now(), now() FROM (VALUES
    ('5a5e0000-0000-4000-8000-000000000002'::uuid, 'ban-owner@example.invalid'),
    ('5a5e0000-0000-4000-8000-000000000003'::uuid, 'ban-buyer@example.invalid')) AS u(id, email)
  ON CONFLICT (id) DO UPDATE SET status = 'active';
  INSERT INTO public.vendors (id, owner_id, name, slug, status, kind) VALUES
    ('5a5e0000-0000-4000-8000-000000000011', '5a5e0000-0000-4000-8000-000000000002', 'Ban Proof Shop', 'ban-proof-shop', 'approved', 'shop'),
    ('5a5e0000-0000-4000-8000-000000000012', '5a5e0000-0000-4000-8000-000000000002', 'Ban Proof Stall', 'ban-proof-stall', 'approved', 'event');

  INSERT INTO public.promotion_campaigns (id, slug, title, summary, description, starts_at, ends_at, status, created_by, updated_by)
  SELECT c.id, c.slug, c.slug, 'Event used only by this proof', 'Event used only by this proof', c.starts_at, now() + interval '60 days', 'approved', v_admin, v_admin
    FROM (VALUES
      ('5a5e0000-0000-4000-8000-000000000021'::uuid, 'ban-proof-far', now() + interval '18 days'),
      ('5a5e0000-0000-4000-8000-000000000022'::uuid, 'ban-proof-near', now() + interval '12 hours'),
      ('5a5e0000-0000-4000-8000-000000000023'::uuid, 'ban-proof-running', now() - interval '1 day')) AS c(id, slug, starts_at);
  INSERT INTO public.promotion_campaign_locations (id, campaign_id, name, starts_on, ends_on, opens_at, closes_at, max_stalls, applications_open, applications_close_at, approvals_close_at, setup_starts_at)
  SELECT l.id, l.campaign_id, 'Ban proof hall', (now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date + l.days, (now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date + 30,
         '09:00', '18:00', 10, true, now() + l.step, now() + l.step * 2, now() + l.step * 3
    FROM (VALUES
      ('5a5e0000-0000-4000-8000-000000000031'::uuid, '5a5e0000-0000-4000-8000-000000000021'::uuid, 18, interval '2 days'),
      ('5a5e0000-0000-4000-8000-000000000032'::uuid, '5a5e0000-0000-4000-8000-000000000022'::uuid, 1, interval '1 hour'),
      ('5a5e0000-0000-4000-8000-000000000033'::uuid, '5a5e0000-0000-4000-8000-000000000023'::uuid, 8, interval '2 days')) AS l(id, campaign_id, days, step);
  INSERT INTO public.promotion_campaign_vendors (id, campaign_id, event_location_id, vendor_id, submitted_by, stall_description, stall_poster_url)
  SELECT r.id, r.campaign_id, r.location_id, '5a5e0000-0000-4000-8000-000000000011', '5a5e0000-0000-4000-8000-000000000002', 'Stall used only by this proof', 'https://example.invalid/s.png'
    FROM (VALUES
      ('5a5e0000-0000-4000-8000-000000000041'::uuid, '5a5e0000-0000-4000-8000-000000000021'::uuid, '5a5e0000-0000-4000-8000-000000000031'::uuid),
      ('5a5e0000-0000-4000-8000-000000000042'::uuid, '5a5e0000-0000-4000-8000-000000000022'::uuid, '5a5e0000-0000-4000-8000-000000000032'::uuid),
      ('5a5e0000-0000-4000-8000-000000000043'::uuid, '5a5e0000-0000-4000-8000-000000000023'::uuid, '5a5e0000-0000-4000-8000-000000000033'::uuid)) AS r(id, campaign_id, location_id);

  PERFORM pg_temp.act_as(v_admin);
  UPDATE public.promotion_campaign_vendors SET status = 'approved', stall_number = 'P-1' WHERE vendor_id = '5a5e0000-0000-4000-8000-000000000011';

  -- One paid order per event.
  PERFORM pg_temp.act_as(NULL);
  INSERT INTO public.orders (id, user_id, status, subtotal, total_amount, paid_at)
  SELECT o.id, '5a5e0000-0000-4000-8000-000000000003', 'paid', 12, 12, now()
    FROM (VALUES ('5a5e0000-0000-4000-8000-000000000051'::uuid), ('5a5e0000-0000-4000-8000-000000000052'::uuid), ('5a5e0000-0000-4000-8000-000000000053'::uuid)) AS o(id);
  INSERT INTO public.payments (order_id, method, provider, amount, status, is_live)
  SELECT id, 'wallet', 'platform_wallet', 12, 'succeeded', false FROM public.orders WHERE user_id = '5a5e0000-0000-4000-8000-000000000003';
  INSERT INTO public.order_items (order_id, vendor_id, event_location_id, product_name, unit_price, quantity, line_total, fulfil_status, pickup_date)
  SELECT i.order_id, '5a5e0000-0000-4000-8000-000000000011', i.location_id, 'Proof drink', 12, 1, 12, 'pending', (now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date + 20
    FROM (VALUES
      ('5a5e0000-0000-4000-8000-000000000051'::uuid, '5a5e0000-0000-4000-8000-000000000031'::uuid),
      ('5a5e0000-0000-4000-8000-000000000052'::uuid, '5a5e0000-0000-4000-8000-000000000032'::uuid),
      ('5a5e0000-0000-4000-8000-000000000053'::uuid, '5a5e0000-0000-4000-8000-000000000033'::uuid)) AS i(order_id, location_id);
END $$;

-- 3. The ban: a reason is needed; the far stall stays, the near and the running one go at once.
DO $$
DECLARE
  v_shop constant uuid := '5a5e0000-0000-4000-8000-000000000011';
  v_result jsonb;
BEGIN
  PERFORM pg_temp.act_as(current_setting('proof.admin')::uuid);
  PERFORM pg_temp.expect_error(format('SELECT public.staff_set_vendor_suspension(%L, ''suspend'', ''bad'')', v_shop), 'vendor_suspension_reason_required');
  v_result := public.staff_set_vendor_suspension(v_shop, 'suspend', 'Unsafe food at the counter');
  PERFORM pg_temp.expect((v_result->>'released_stalls')::integer = 2, 'two stalls released at once');
  PERFORM pg_temp.expect((SELECT status FROM public.promotion_campaign_vendors WHERE id = '5a5e0000-0000-4000-8000-000000000041') = 'approved', 'far stall is frozen, not removed');
  PERFORM pg_temp.expect((SELECT status FROM public.orders WHERE id = '5a5e0000-0000-4000-8000-000000000051') = 'paid', 'far order untouched');
  PERFORM pg_temp.expect(NOT EXISTS (SELECT 1 FROM public.refunds WHERE order_id = '5a5e0000-0000-4000-8000-000000000051'), 'far order not refunded');
  PERFORM pg_temp.expect((SELECT auto_process FROM public.refunds WHERE order_id = '5a5e0000-0000-4000-8000-000000000052'), 'before the start the refund is automatic');
  PERFORM pg_temp.expect((SELECT NOT auto_process FROM public.refunds WHERE order_id = '5a5e0000-0000-4000-8000-000000000053'), 'after the start staff decide');

  -- A frozen shop gets no new stall, and cannot apply.
  PERFORM pg_temp.act_as('5a5e0000-0000-4000-8000-000000000002');
  PERFORM pg_temp.expect_error(format('SELECT public.submit_campaign_vendor_registration(%L, %L, '''', ''Stall used only by this proof'', ''https://example.invalid/s.png'', ''[]'')',
    '5a5e0000-0000-4000-8000-000000000032', v_shop), 'forbidden');
END $$;

-- 4. Appeals: one ticket, no longer deadline.
DO $$
DECLARE
  v_shop constant uuid := '5a5e0000-0000-4000-8000-000000000011';
  v_before jsonb;
  v_first jsonb;
  v_second jsonb;
BEGIN
  PERFORM pg_temp.act_as(NULL);
  v_before := public.get_vendor_suspension(v_shop);
  PERFORM pg_temp.expect(v_before->>'reason' = 'Unsafe food at the counter', 'the owner sees the reason');
  v_first := public.create_vendor_suspension_appeal('5a5e0000-0000-4000-8000-000000000002', v_shop, gen_random_uuid(), repeat('a', 64), 'We have replaced the counter.');
  v_second := public.create_vendor_suspension_appeal('5a5e0000-0000-4000-8000-000000000002', v_shop, gen_random_uuid(), repeat('b', 64), 'Please look at it again soon.');
  PERFORM pg_temp.expect((v_first->>'created')::boolean AND NOT (v_second->>'created')::boolean AND v_first->>'id' = v_second->>'id', 'one open appeal');
  PERFORM pg_temp.expect(public.get_vendor_suspension(v_shop)->>'deadline' = v_before->>'deadline', 'an appeal does not move the deadline');
  PERFORM pg_temp.expect(EXISTS (SELECT 1 FROM public.notifications WHERE event_key = 'vendor-appeal:' || (v_first->>'id') || ':' || current_setting('proof.admin')), 'staff are told');
  PERFORM pg_temp.expect_error(format('SELECT public.create_vendor_suspension_appeal(%L, %L, gen_random_uuid(), repeat(''c'', 64), ''Not my shop at all.'')', '5a5e0000-0000-4000-8000-000000000003', v_shop), 'vendor_not_found');
  PERFORM pg_temp.expect_error(format('SELECT public.create_vendor_suspension_appeal(%L, %L, gen_random_uuid(), repeat(''d'', 64), ''This one is not banned.'')', '5a5e0000-0000-4000-8000-000000000002', '5a5e0000-0000-4000-8000-000000000012'), 'vendor_not_suspended');
END $$;

-- 5. The job: a reminder a day before, removal on time, nothing twice; moving the event moves the deadline.
DO $$
DECLARE
  v_shop constant uuid := '5a5e0000-0000-4000-8000-000000000011';
  v_run jsonb;
  v_deadline timestamptz;
BEGIN
  PERFORM pg_temp.act_as(NULL);
  v_run := public.run_vendor_suspension_deadlines();
  PERFORM pg_temp.expect(v_run->'failed' = '[]'::jsonb, 'nothing failed');
  PERFORM pg_temp.expect(jsonb_array_length(v_run->'released') = 2 AND jsonb_array_length(v_run->'suspended') = 1, 'notices that are not mailed yet are listed');
  PERFORM pg_temp.expect(NOT EXISTS (SELECT 1 FROM public.notifications WHERE event_key LIKE 'vendor-suspension-deadline:' || v_shop || ':%'), 'no reminder 5 days ahead');

  UPDATE public.vendors SET suspended_at = now() - interval '4 days 12 hours' WHERE id = v_shop;
  PERFORM public.run_vendor_suspension_deadlines();
  PERFORM public.run_vendor_suspension_deadlines();
  PERFORM pg_temp.expect((SELECT count(*) FROM public.notifications WHERE event_key LIKE 'vendor-suspension-deadline:' || v_shop || ':%:' || current_setting('proof.admin')) = 1, 'one reminder a day before');

  UPDATE public.vendors SET suspended_at = now() - interval '2 days' WHERE id = v_shop;
  UPDATE public.promotion_campaigns SET starts_at = now() + interval '3 days' WHERE id = '5a5e0000-0000-4000-8000-000000000021';
  v_deadline := (public.get_vendor_suspension(v_shop)->>'deadline')::timestamptz;
  PERFORM pg_temp.expect(v_deadline = now() + interval '2 days', 'an earlier event brings the deadline forward');
  UPDATE public.promotion_campaigns SET starts_at = now() + interval '18 days' WHERE id = '5a5e0000-0000-4000-8000-000000000021';
  PERFORM pg_temp.expect((public.get_vendor_suspension(v_shop)->>'deadline')::timestamptz = now() + interval '3 days', 'a later event moves it back');

  UPDATE public.vendors SET suspended_at = now() - interval '6 days' WHERE id = v_shop;
  PERFORM public.run_vendor_suspension_deadlines();
  PERFORM pg_temp.expect(EXISTS (SELECT 1 FROM public.promotion_campaign_vendors WHERE id = '5a5e0000-0000-4000-8000-000000000041' AND status = 'removed' AND released_by_suspension), 'the stall goes after 5 days');
  PERFORM pg_temp.expect((SELECT count(*) FROM public.refunds WHERE order_id = '5a5e0000-0000-4000-8000-000000000051' AND auto_process) = 1, 'its customer is refunded');
  PERFORM pg_temp.expect(app_private.release_suspended_stalls(v_shop) = 0, 'nothing is removed twice');
END $$;

-- 6. Lifting the ban: the shop may apply to the same place again, once; an organiser's removal is final.
DO $$
DECLARE
  v_shop constant uuid := '5a5e0000-0000-4000-8000-000000000011';
  v_new uuid;
  v_apply text := format('SELECT public.submit_campaign_vendor_registration(%L, %L, '''', ''Stall used only by this proof'', ''https://example.invalid/s.png'', ''[{"name":"Proof drink","price":12,"dailyQuantity":5,"itemKind":"product"}]'')',
    '5a5e0000-0000-4000-8000-000000000031', '5a5e0000-0000-4000-8000-000000000011');
BEGIN
  PERFORM pg_temp.act_as(current_setting('proof.admin')::uuid);
  PERFORM public.staff_set_vendor_suspension(v_shop, 'unsuspend', NULL);
  PERFORM pg_temp.expect((SELECT status = 'approved' AND suspended_at IS NULL FROM public.vendors WHERE id = v_shop), 'the ban is lifted');
  PERFORM pg_temp.act_as('5a5e0000-0000-4000-8000-000000000002');
  EXECUTE v_apply INTO v_new;
  PERFORM pg_temp.expect((SELECT status FROM public.promotion_campaign_vendors WHERE id = v_new) = 'pending', 'a second application');
  PERFORM pg_temp.expect_error(v_apply, 'already_registered');
  PERFORM pg_temp.act_as(NULL);
  UPDATE public.promotion_campaign_vendors SET status = 'removed', closed_at = now(), closed_reason = 'Removed by the organiser' WHERE id = v_new;
  PERFORM pg_temp.act_as('5a5e0000-0000-4000-8000-000000000002');
  PERFORM pg_temp.expect_error(v_apply, 'already_registered');
END $$;

-- 7. Documents within 7 days.
DO $$
DECLARE
  v_shop constant uuid := '5a5e0000-0000-4000-8000-000000000011';
  v_admin constant uuid := current_setting('proof.admin')::uuid;
  v_ask text := format('SELECT public.staff_review_vendor(%L, ''request_information'', ''Your SSM certificate expired'', false, ''incomplete_information'')', '5a5e0000-0000-4000-8000-000000000011');
BEGIN
  PERFORM pg_temp.act_as(v_admin);
  PERFORM pg_temp.expect_error(format('SELECT public.staff_review_vendor(%L, ''request_information'', ''Your SSM certificate expired'')', '5a5e0000-0000-4000-8000-000000000012'), 'vendor_information_not_supported');
  PERFORM pg_temp.expect_error(format('SELECT public.staff_review_vendor(%L, ''accept_information'', NULL)', v_shop), 'vendor_invalid_state');
  EXECUTE v_ask;
  PERFORM pg_temp.expect((SELECT v.status = 'approved' AND p.status = 'needs_information' AND p.information_due_at = now() + interval '7 days'
    FROM public.vendors v JOIN public.vendor_onboarding_profiles p ON p.vendor_id = v.id WHERE v.id = v_shop), 'the shop stays open for 7 days');

  -- Sent in time: never banned, even when staff are late.
  UPDATE public.vendor_onboarding_profiles SET status = 'submitted', information_due_at = now() - interval '1 day' WHERE vendor_id = v_shop;
  PERFORM pg_temp.act_as(NULL);
  PERFORM public.run_vendor_suspension_deadlines();
  PERFORM pg_temp.expect((SELECT status FROM public.vendors WHERE id = v_shop) = 'approved', 'submitted documents stop the ban');
  PERFORM pg_temp.act_as(v_admin);
  PERFORM public.staff_review_vendor(v_shop, 'accept_information', NULL);
  PERFORM pg_temp.expect((SELECT status = 'approved' AND information_due_at IS NULL FROM public.vendor_onboarding_profiles WHERE vendor_id = v_shop), 'accepted');

  -- Not sent: banned by the system, with a reason.
  EXECUTE v_ask;
  UPDATE public.vendor_onboarding_profiles SET information_due_at = now() - interval '1 minute' WHERE vendor_id = v_shop;
  PERFORM pg_temp.act_as(NULL);
  PERFORM public.run_vendor_suspension_deadlines();
  PERFORM pg_temp.expect((SELECT status FROM public.vendors WHERE id = v_shop) = 'suspended', 'overdue documents ban the shop');
  -- Both bans of this proof share one timestamp, so read the record instead of the latest reason.
  PERFORM pg_temp.expect(EXISTS (SELECT 1 FROM public.audit_logs WHERE entity_id = v_shop AND action = 'vendor.suspended' AND actor_id IS NULL AND note = 'Requested documents were not sent within 7 days.'), 'the system says why');

  -- Lifting settles the overdue request; the next run must not ban again.
  PERFORM pg_temp.act_as(v_admin);
  PERFORM public.staff_set_vendor_suspension(v_shop, 'unsuspend', NULL);
  PERFORM pg_temp.act_as(NULL);
  PERFORM public.run_vendor_suspension_deadlines();
  PERFORM pg_temp.expect((SELECT status FROM public.vendors WHERE id = v_shop) = 'approved', 'a lifted ban stays lifted');
END $$;

-- 8. Withdrawals stop with the ban, keep the money reserved, and staff hear when they can go on.
DO $$
DECLARE
  v_shop constant uuid := '5a5e0000-0000-4000-8000-000000000011';
  v_owner constant uuid := '5a5e0000-0000-4000-8000-000000000002';
  v_request constant uuid := '5a5e0000-0000-4000-8000-000000000061';
  v_submit text := format('SELECT public.submit_wallet_withdrawal_server(%L, %%L, 5000, %L, ''+60100000000'', ''+60100000000'')',
    '5a5e0000-0000-4000-8000-000000000002', '5a5e0000-0000-4000-8000-000000000071');
  v_result jsonb;
BEGIN
  PERFORM pg_temp.act_as(NULL);
  PERFORM set_config('app.allow_verification_write', 'on', true);
  UPDATE public.users SET full_name = 'Ban proof', kyc_status = 'approved', phone = '+60100000000', phone_verified_at = now(), profile_completed_at = now(), city = 'George Town', country = 'Malaysia',
         avatar_url = 'https://example.invalid/me.png', bio = 'Sells drinks', bio_moderated_at = now() WHERE id = v_owner;
  UPDATE public.wallets SET earnings_sen = 20000 WHERE user_id = v_owner;
  INSERT INTO public.payout_destinations (id, user_id, dest_type, label, provider, provider_reference, masked_ref, verification_status)
  VALUES ('5a5e0000-0000-4000-8000-000000000071', v_owner, 'ewallet', 'TNG eWallet', 'tng_direct_credit', '+60100000000', '****0000', 'verified');
  EXECUTE format(v_submit, v_request) INTO v_result;
  UPDATE public.withdrawal_requests SET status = 'approved' WHERE id = v_request;

  PERFORM pg_temp.act_as(current_setting('proof.admin')::uuid);
  PERFORM public.staff_set_vendor_suspension(v_shop, 'suspend', 'Unsafe food at the counter');
  PERFORM pg_temp.act_as(NULL);
  v_result := public.start_withdrawal_payout_attempt(v_request);
  PERFORM pg_temp.expect(v_result->>'reason_code' = 'vendor_suspended' AND v_result->>'status' = 'hold', 'an approved payout stops before the provider');
  PERFORM pg_temp.expect((SELECT reserved_earnings_sen FROM public.wallets WHERE user_id = v_owner) = 5000, 'the money stays reserved');
  PERFORM pg_temp.expect_error(format(v_submit, gen_random_uuid()), 'vendor_suspended');
  PERFORM public.run_vendor_suspension_deadlines();
  PERFORM pg_temp.expect(NOT EXISTS (SELECT 1 FROM public.notifications WHERE event_key LIKE 'vendor-withdrawal-hold:' || v_request || ':%'), 'nothing to resume during the ban');

  PERFORM pg_temp.act_as(current_setting('proof.admin')::uuid);
  PERFORM public.staff_set_vendor_suspension(v_shop, 'unsuspend', NULL);
  PERFORM pg_temp.act_as(NULL);
  PERFORM public.run_vendor_suspension_deadlines();
  PERFORM public.run_vendor_suspension_deadlines();
  PERFORM pg_temp.expect((SELECT count(*) FROM public.notifications WHERE event_key LIKE 'vendor-withdrawal-hold:' || v_request || ':%' AND user_id = current_setting('proof.admin')::uuid) = 1, 'staff are told once that it can continue');
  PERFORM pg_temp.expect(app_private.withdrawal_execution_failure(v_request) IS DISTINCT FROM 'vendor_suspended', 'the ban no longer blocks it');
END $$;

-- 9. Members can call none of the new internals.
DO $$
DECLARE v_open text;
BEGIN
  SELECT string_agg(f, ', ') INTO v_open FROM unnest(ARRAY[
    'app_private.stall_release_at(timestamptz, timestamptz)', 'app_private.stall_event_start(uuid)', 'app_private.lock_vendor_campaigns(uuid)',
    'app_private.release_suspended_stalls(uuid)', 'app_private.apply_vendor_suspension(uuid, uuid, text)', 'app_private.notify_staff(text, text, text, text, text, text, jsonb)',
    'public.run_vendor_suspension_deadlines()', 'public.get_vendor_suspension(uuid)', 'public.notify_vendor_documents_received(uuid)',
    'public.create_vendor_suspension_appeal(uuid, uuid, uuid, text, text)']) AS f
   WHERE has_function_privilege('anon', f, 'EXECUTE') OR has_function_privilege('authenticated', f, 'EXECUTE');
  IF v_open IS NOT NULL THEN RAISE EXCEPTION 'open to members: %', v_open; END IF;
END $$;

ROLLBACK;
