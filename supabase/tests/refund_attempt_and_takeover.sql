-- Runtime proof for 20270101190022_refund_attempt_and_takeover.sql.
-- Plain SQL for an EMPTY throwaway Postgres, never for a Supabase database: the first CREATE
-- fails where the schemas exist. Run all three parts in this order on one connection:
--   1. this file up to the marker between the two "=====" lines
--   2. the migration file
--   3. the rest of this file
-- BEGIN and ROLLBACK are in parts 1 and 3, so nothing stays behind, roles included.
-- A failed case raises "case <number>: <what failed>".
BEGIN;

-- ---------------------------------------------------------------- fixture
CREATE SCHEMA auth;
CREATE SCHEMA app_private;

DO $$
DECLARE
  role_name text;
BEGIN
  FOREACH role_name IN ARRAY ARRAY['anon', 'authenticated', 'service_role'] LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = role_name) THEN
      EXECUTE format('CREATE ROLE %I NOLOGIN', role_name);
    END IF;
  END LOOP;
END $$;

CREATE TABLE public.users (id uuid PRIMARY KEY, email text NOT NULL, full_name text);
CREATE TABLE public.orders (id uuid PRIMARY KEY, user_id uuid REFERENCES public.users(id), display_id text);
CREATE TABLE public.refunds (
  id uuid PRIMARY KEY,
  order_id uuid NOT NULL REFERENCES public.orders(id),
  status varchar NOT NULL DEFAULT 'pending',
  refund_scope text,
  provider_refund_id text,
  provider_failure_code text,
  provider_failure_message text,
  auto_process_lease_until timestamptz,
  review_claimed_at timestamptz,
  review_claimed_by uuid REFERENCES public.users(id),
  review_note text,
  processed_by uuid,
  processed_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT '2020-01-01 00:00:00+00'
);
CREATE TABLE public.notifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid, type text, title text, body text, link text, metadata jsonb
);
CREATE TABLE public.audit_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_id uuid, action varchar NOT NULL, entity_type varchar NOT NULL, entity_id uuid NOT NULL,
  before_data jsonb, after_data jsonb, ip_address inet, note text,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- Stubs for the helpers that the functions call.
CREATE TABLE app_private.fixture_staff (user_id uuid PRIMARY KEY, is_super boolean NOT NULL);
CREATE TABLE app_private.fixture_refund_mail (refund_id uuid NOT NULL);

CREATE FUNCTION auth.role() RETURNS text LANGUAGE sql STABLE AS
$$ SELECT nullif(current_setting('request.jwt.claim.role', true), '') $$;
CREATE FUNCTION public.is_super_admin(uid uuid) RETURNS boolean LANGUAGE sql STABLE AS
$$ SELECT EXISTS (SELECT 1 FROM app_private.fixture_staff s WHERE s.user_id = uid AND s.is_super) $$;
CREATE FUNCTION public.has_staff_permission(uid uuid, permission text) RETURNS boolean LANGUAGE sql STABLE AS
$$ SELECT permission = 'admin.refunds.manage' AND EXISTS (SELECT 1 FROM app_private.fixture_staff s WHERE s.user_id = uid) $$;
CREATE FUNCTION app_private.queue_refund_outcome_mail(p_refund uuid) RETURNS void LANGUAGE sql AS
$$ INSERT INTO app_private.fixture_refund_mail(refund_id) VALUES (p_refund) $$;

-- a1 super admin, a2 second super admin, b1 and b2 staff with admin.refunds.manage, c1 customer.
INSERT INTO public.users(id, email, full_name) VALUES
  ('00000000-0000-4000-8000-0000000000a1', 'super-one@example.invalid', 'Super One'),
  ('00000000-0000-4000-8000-0000000000a2', 'super-two@example.invalid', 'Super Two'),
  ('00000000-0000-4000-8000-0000000000b1', 'staff-one@example.invalid', 'Staff One'),
  ('00000000-0000-4000-8000-0000000000b2', 'staff-two@example.invalid', 'Staff Two'),
  ('00000000-0000-4000-8000-0000000000c1', 'customer@example.invalid', 'Customer');
INSERT INTO app_private.fixture_staff(user_id, is_super) VALUES
  ('00000000-0000-4000-8000-0000000000a1', true),
  ('00000000-0000-4000-8000-0000000000a2', true),
  ('00000000-0000-4000-8000-0000000000b1', false),
  ('00000000-0000-4000-8000-0000000000b2', false);
-- d1 belongs to the customer, d2 to super admin a1, d3 to a guest.
INSERT INTO public.orders(id, user_id, display_id) VALUES
  ('00000000-0000-4000-8000-0000000000d1', '00000000-0000-4000-8000-0000000000c1', 'TEST-1'),
  ('00000000-0000-4000-8000-0000000000d2', '00000000-0000-4000-8000-0000000000a1', 'TEST-2'),
  ('00000000-0000-4000-8000-0000000000d3', NULL, 'TEST-3');

-- =================================================================
-- MIGRATION IS LOADED HERE: 20270101190022_refund_attempt_and_takeover.sql
-- =================================================================

-- ---------------------------------------------------------------- assertions
CREATE FUNCTION pg_temp.expect(ok boolean, label text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF ok IS NOT TRUE THEN RAISE EXCEPTION '%', label; END IF;
END $$;

-- The error of a call, or null when it succeeded.
CREATE FUNCTION pg_temp.error_of(statement text) RETURNS text LANGUAGE plpgsql AS $$
BEGIN
  EXECUTE statement;
  RETURN NULL;
EXCEPTION WHEN OTHERS THEN
  RETURN SQLERRM;
END $$;

CREATE FUNCTION pg_temp.row_of(p_refund uuid) RETURNS jsonb LANGUAGE sql AS
$$ SELECT to_jsonb(r) FROM public.refunds r WHERE r.id = p_refund $$;

-- Adds a pending refund; the claim time is fixed so that a change would show.
CREATE FUNCTION pg_temp.add_refund(p_order uuid, p_holder uuid, p_attempt uuid) RETURNS uuid LANGUAGE sql AS $$
  INSERT INTO public.refunds(id, order_id, review_claimed_by, review_claimed_at, provider_attempt_id)
  VALUES (gen_random_uuid(), p_order, p_holder, CASE WHEN p_holder IS NOT NULL THEN timestamptz '2020-01-02 00:00:00+00' END, p_attempt)
  RETURNING id
$$;

CREATE FUNCTION pg_temp.take_over(p_refund uuid, p_actor uuid, p_note text) RETURNS text LANGUAGE sql AS
$$ SELECT pg_temp.error_of(format('SELECT public.take_over_refund_review(%L::uuid, %L::uuid, %L)', p_refund, p_actor, p_note)) $$;
CREATE FUNCTION pg_temp.reject(p_refund uuid, p_actor uuid) RETURNS text LANGUAGE sql AS
$$ SELECT pg_temp.error_of(format('SELECT public.reject_order_refund_review(%L::uuid, %L::uuid, %L)', p_refund, p_actor, 'Rejected in the test')) $$;
CREATE FUNCTION pg_temp.release(p_refund uuid, p_actor uuid) RETURNS text LANGUAGE sql AS
$$ SELECT pg_temp.error_of(format('SELECT public.release_event_refund_review_claim(%L::uuid, %L::uuid)', p_refund, p_actor)) $$;

SELECT set_config('request.jwt.claim.role', 'service_role', true);

-- Grants: only service_role may execute the three functions.
DO $$
DECLARE
  f text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'public.take_over_refund_review(uuid,uuid,text)',
    'public.reject_order_refund_review(uuid,uuid,text)',
    'public.release_event_refund_review_claim(uuid,uuid)'
  ] LOOP
    PERFORM pg_temp.expect(has_function_privilege('service_role', f, 'EXECUTE'), 'grants: service_role cannot execute ' || f);
    PERFORM pg_temp.expect(NOT has_function_privilege('anon', f, 'EXECUTE'), 'grants: anon can execute ' || f);
    PERFORM pg_temp.expect(NOT has_function_privilege('authenticated', f, 'EXECUTE'), 'grants: authenticated can execute ' || f);
  END LOOP;
END $$;

-- Case 1: takeover changes the holder and writes one audit row with the old holder and the note.
DO $$
DECLARE
  a1 constant uuid := '00000000-0000-4000-8000-0000000000a1';
  b1 constant uuid := '00000000-0000-4000-8000-0000000000b1';
  attempt constant uuid := '00000000-0000-4000-8000-0000000000e1';
  refund uuid := pg_temp.add_refund('00000000-0000-4000-8000-0000000000d1', b1, attempt);
  guest_refund uuid := pg_temp.add_refund('00000000-0000-4000-8000-0000000000d3', b1, NULL);
  before jsonb := pg_temp.row_of(refund);
  answer jsonb;
  entry public.audit_logs%ROWTYPE;
BEGIN
  answer := public.take_over_refund_review(refund, a1, '  Staff One is away today  ');
  PERFORM pg_temp.expect(answer = jsonb_build_object('refundId', refund), 'case 1: wrong answer');
  PERFORM pg_temp.expect(pg_temp.row_of(refund) ->> 'review_claimed_by' = a1::text, 'case 1: the holder did not change');
  PERFORM pg_temp.expect((pg_temp.row_of(refund) ->> 'updated_at')::timestamptz = now(), 'case 1: updated_at did not change');
  PERFORM pg_temp.expect(
    pg_temp.row_of(refund) - 'review_claimed_by' - 'updated_at' = before - 'review_claimed_by' - 'updated_at',
    'case 1: something besides the holder changed');
  PERFORM pg_temp.expect((SELECT count(*) FROM public.audit_logs WHERE entity_id = refund) = 1, 'case 1: not exactly one audit row');
  SELECT * INTO entry FROM public.audit_logs WHERE entity_id = refund;
  PERFORM pg_temp.expect(
    entry.actor_id = a1 AND entry.action = 'refund.review_taken_over' AND entry.entity_type = 'refund',
    'case 1: wrong audit actor, action or entity');
  PERFORM pg_temp.expect(
    entry.before_data = jsonb_build_object('claimedBy', b1, 'claimedAt', timestamptz '2020-01-02 00:00:00+00'),
    'case 1: the old holder is not in the audit row');
  PERFORM pg_temp.expect(entry.after_data = jsonb_build_object('claimedBy', a1), 'case 1: the new holder is not in the audit row');
  PERFORM pg_temp.expect(entry.note = 'Staff One is away today', 'case 1: the note is missing or not trimmed');
  PERFORM pg_temp.expect(pg_temp.take_over(guest_refund, a1, 'Guest order reason') IS NULL, 'case 1: a guest order was refused');
END $$;

-- Case 2: staff without super admin is refused, and so is any caller that is not service_role.
DO $$
DECLARE
  a1 constant uuid := '00000000-0000-4000-8000-0000000000a1';
  b1 constant uuid := '00000000-0000-4000-8000-0000000000b1';
  b2 constant uuid := '00000000-0000-4000-8000-0000000000b2';
  refund uuid := pg_temp.add_refund('00000000-0000-4000-8000-0000000000d1', b1, NULL);
  before jsonb := pg_temp.row_of(refund);
BEGIN
  PERFORM pg_temp.expect(public.has_staff_permission(b2, 'admin.refunds.manage'), 'case 2: the fixture staff lacks the permission');
  PERFORM pg_temp.expect(pg_temp.take_over(refund, b2, 'A valid long reason') IS NOT DISTINCT FROM 'super_admin_required', 'case 2: staff could take over');
  PERFORM pg_temp.expect(pg_temp.take_over(refund, b2, 'short') IS NOT DISTINCT FROM 'super_admin_required', 'case 2: the role is not checked first');
  PERFORM pg_temp.expect(pg_temp.take_over(refund, NULL, 'A valid long reason') IS NOT DISTINCT FROM 'super_admin_required', 'case 2: no actor was accepted');
  PERFORM set_config('request.jwt.claim.role', 'authenticated', true);
  PERFORM pg_temp.expect(pg_temp.take_over(refund, a1, 'A valid long reason') IS NOT DISTINCT FROM 'super_admin_required', 'case 2: a caller without service_role was accepted');
  PERFORM set_config('request.jwt.claim.role', 'service_role', true);
  PERFORM pg_temp.expect(pg_temp.row_of(refund) = before, 'case 2: the refund changed');
  PERFORM pg_temp.expect(NOT EXISTS (SELECT 1 FROM public.audit_logs WHERE entity_id = refund), 'case 2: an audit row was written');
END $$;

-- Case 3: each wrong takeover has its own error and changes nothing.
DO $$
DECLARE
  a1 constant uuid := '00000000-0000-4000-8000-0000000000a1';
  a2 constant uuid := '00000000-0000-4000-8000-0000000000a2';
  b1 constant uuid := '00000000-0000-4000-8000-0000000000b1';
  reason constant text := 'A valid long reason';
  own_order uuid := pg_temp.add_refund('00000000-0000-4000-8000-0000000000d2', b1, NULL);
  held uuid := pg_temp.add_refund('00000000-0000-4000-8000-0000000000d1', b1, NULL);
  no_holder uuid := pg_temp.add_refund('00000000-0000-4000-8000-0000000000d1', NULL, '00000000-0000-4000-8000-0000000000e3');
  held_by_actor uuid := pg_temp.add_refund('00000000-0000-4000-8000-0000000000d1', a1, NULL);
  finished uuid := pg_temp.add_refund('00000000-0000-4000-8000-0000000000d1', b1, NULL);
  before jsonb;
BEGIN
  UPDATE public.refunds SET status = 'processed' WHERE id = finished;
  SELECT jsonb_agg(to_jsonb(r) ORDER BY r.id) INTO before FROM public.refunds r;
  PERFORM pg_temp.expect(pg_temp.take_over(own_order, a1, reason) IS NOT DISTINCT FROM 'self_dealing', 'case 3: own order was accepted');
  PERFORM pg_temp.expect(pg_temp.take_over(held, a1, '123456789') IS NOT DISTINCT FROM 'refund_reason_invalid', 'case 3: a 9-character reason was accepted');
  PERFORM pg_temp.expect(pg_temp.take_over(held, a1, '  123456789  ') IS NOT DISTINCT FROM 'refund_reason_invalid', 'case 3: spaces count as a reason');
  PERFORM pg_temp.expect(pg_temp.take_over(held, a1, NULL) IS NOT DISTINCT FROM 'refund_reason_invalid', 'case 3: no reason was accepted');
  PERFORM pg_temp.expect(pg_temp.take_over(held, a1, repeat('x', 501)) IS NOT DISTINCT FROM 'refund_reason_invalid', 'case 3: a 501-character reason was accepted');
  PERFORM pg_temp.expect(pg_temp.take_over(no_holder, a1, reason) IS NOT DISTINCT FROM 'refund_not_locked', 'case 3: a refund without a holder was accepted');
  PERFORM pg_temp.expect(pg_temp.take_over(held_by_actor, a1, reason) IS NOT DISTINCT FROM 'refund_not_locked', 'case 3: the holder took over from themselves');
  PERFORM pg_temp.expect(pg_temp.take_over(finished, a1, reason) IS NOT DISTINCT FROM 'refund_not_pending', 'case 3: a processed refund was accepted');
  PERFORM pg_temp.expect(pg_temp.take_over(gen_random_uuid(), a1, reason) IS NOT DISTINCT FROM 'refund_not_pending', 'case 3: an unknown refund was accepted');
  PERFORM pg_temp.expect(before = (SELECT jsonb_agg(to_jsonb(r) ORDER BY r.id) FROM public.refunds r), 'case 3: a refused takeover changed a refund');
  -- Both limits are allowed, and another super admin may take over the refund of a1.
  PERFORM pg_temp.expect(pg_temp.take_over(held, a1, '1234567890') IS NULL, 'case 3: a 10-character reason was refused');
  PERFORM pg_temp.expect(pg_temp.take_over(own_order, a2, repeat('x', 500)) IS NULL, 'case 3: a 500-character reason was refused');
END $$;

-- Case 4: Reject is refused with an open attempt and no claim, allowed without both, and clears the failure.
DO $$
DECLARE
  b1 constant uuid := '00000000-0000-4000-8000-0000000000b1';
  b2 constant uuid := '00000000-0000-4000-8000-0000000000b2';
  c1 constant uuid := '00000000-0000-4000-8000-0000000000c1';
  d1 constant uuid := '00000000-0000-4000-8000-0000000000d1';
  refund uuid := pg_temp.add_refund(d1, NULL, '00000000-0000-4000-8000-0000000000e4');
  claimed uuid := pg_temp.add_refund(d1, b2, NULL);
  leased uuid := pg_temp.add_refund(d1, NULL, NULL);
  at_provider uuid := pg_temp.add_refund(d1, NULL, NULL);
  compensation uuid := pg_temp.add_refund(d1, NULL, NULL);
  blocked uuid;
  before jsonb;
  after jsonb;
BEGIN
  UPDATE public.refunds SET provider_failure_code = 'REFUND_REFUSED', provider_failure_message = 'Refused' WHERE id = refund;
  UPDATE public.refunds SET auto_process_lease_until = now() + interval '1 minute' WHERE id = leased;
  UPDATE public.refunds SET provider_refund_id = 're_test' WHERE id = at_provider;
  UPDATE public.refunds SET refund_scope = 'event_payment_compensation' WHERE id = compensation;
  FOREACH blocked IN ARRAY ARRAY[refund, claimed, leased, at_provider, compensation] LOOP
    before := pg_temp.row_of(blocked);
    PERFORM pg_temp.expect(pg_temp.reject(blocked, b1) IS NOT DISTINCT FROM 'refund_review_in_flight', 'case 4: Reject was allowed for ' || before::text);
    PERFORM pg_temp.expect(pg_temp.row_of(blocked) = before, 'case 4: a refused Reject changed ' || before::text);
  END LOOP;
  PERFORM pg_temp.expect(NOT EXISTS (SELECT 1 FROM public.notifications), 'case 4: a refused Reject told the customer');

  UPDATE public.refunds SET provider_attempt_id = NULL WHERE id = refund;
  PERFORM pg_temp.expect(pg_temp.reject(refund, b1) IS NULL, 'case 4: Reject was refused without a claim and an attempt');
  after := pg_temp.row_of(refund);
  PERFORM pg_temp.expect(
    after ->> 'status' = 'rejected' AND after ->> 'processed_by' = b1::text AND after ->> 'review_note' = 'Rejected in the test',
    'case 4: the rejection was not saved');
  PERFORM pg_temp.expect(
    after ->> 'provider_failure_code' IS NULL AND after ->> 'provider_failure_message' IS NULL,
    'case 4: the old failure was not cleared');
  PERFORM pg_temp.expect(
    (SELECT count(*) FROM public.notifications WHERE user_id = c1 AND type = 'order_refund_rejected') = 1,
    'case 4: the customer did not get exactly one notice');
  PERFORM pg_temp.expect(
    (SELECT count(*) FROM app_private.fixture_refund_mail WHERE refund_id = refund) = 1,
    'case 4: the mail was not queued exactly once');
END $$;

-- Case 5: release does nothing with an open attempt, for a former holder, and for a super admin who is not the holder.
DO $$
DECLARE
  a1 constant uuid := '00000000-0000-4000-8000-0000000000a1';
  a2 constant uuid := '00000000-0000-4000-8000-0000000000a2';
  b1 constant uuid := '00000000-0000-4000-8000-0000000000b1';
  d1 constant uuid := '00000000-0000-4000-8000-0000000000d1';
  with_attempt uuid := pg_temp.add_refund(d1, b1, '00000000-0000-4000-8000-0000000000e5');
  at_provider uuid := pg_temp.add_refund(d1, b1, NULL);
  taken_over uuid := pg_temp.add_refund(d1, b1, NULL);
  before jsonb;
BEGIN
  before := pg_temp.row_of(with_attempt);
  PERFORM pg_temp.expect(pg_temp.release(with_attempt, b1) IS NULL, 'case 5: release with an open attempt raised an error');
  PERFORM pg_temp.expect(pg_temp.row_of(with_attempt) = before, 'case 5: release worked with an open attempt');

  UPDATE public.refunds SET provider_refund_id = 're_test' WHERE id = at_provider;
  before := pg_temp.row_of(at_provider);
  PERFORM pg_temp.expect(pg_temp.release(at_provider, b1) IS NULL, 'case 5: release with a provider refund raised an error');
  PERFORM pg_temp.expect(pg_temp.row_of(at_provider) = before, 'case 5: release worked with a provider refund');

  PERFORM pg_temp.expect(pg_temp.take_over(taken_over, a1, 'A valid long reason') IS NULL, 'case 5: the takeover failed');
  before := pg_temp.row_of(taken_over);
  PERFORM pg_temp.expect(pg_temp.release(taken_over, b1) IS NULL, 'case 5: release by the former holder raised an error');
  PERFORM pg_temp.expect(pg_temp.row_of(taken_over) = before, 'case 5: the former holder released the claim');
  PERFORM pg_temp.expect(pg_temp.release(taken_over, a2) IS NULL, 'case 5: release by another super admin raised an error');
  PERFORM pg_temp.expect(pg_temp.row_of(taken_over) = before, 'case 5: a super admin who is not the holder released the claim');
END $$;

-- Case 6: release works for the holder without an attempt, event compensation included.
DO $$
DECLARE
  b1 constant uuid := '00000000-0000-4000-8000-0000000000b1';
  d1 constant uuid := '00000000-0000-4000-8000-0000000000d1';
  ordinary uuid := pg_temp.add_refund(d1, b1, NULL);
  compensation uuid := pg_temp.add_refund(d1, b1, NULL);
  released uuid;
BEGIN
  UPDATE public.refunds SET refund_scope = 'event_payment_compensation' WHERE id = compensation;
  FOREACH released IN ARRAY ARRAY[ordinary, compensation] LOOP
    PERFORM pg_temp.expect(pg_temp.release(released, b1) IS NULL, 'case 6: release raised an error for ' || pg_temp.row_of(released)::text);
    PERFORM pg_temp.expect(
      EXISTS (SELECT 1 FROM public.refunds WHERE id = released AND status = 'pending' AND review_claimed_at IS NULL AND review_claimed_by IS NULL),
      'case 6: the claim was not released for ' || pg_temp.row_of(released)::text);
  END LOOP;
END $$;

SELECT 'refund_attempt_and_takeover: all cases passed' AS result;

ROLLBACK;
