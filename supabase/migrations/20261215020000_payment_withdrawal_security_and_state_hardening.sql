-- Hardens Payment, Refund, and Withdrawal state transitions, bounds admin reads,
-- persists Stripe Connect recovery events, and closes ACL drift on service-only RPCs.

-- 1. Schema extensions for provider finality, refund sub-status, and nudge concurrency leases.
ALTER TABLE public.payout_provider_events
  ADD COLUMN IF NOT EXISTS transfer_reversed boolean NOT NULL DEFAULT false;

ALTER TABLE public.payout_provider_events
  DROP CONSTRAINT IF EXISTS payout_provider_events_verification_method_check;
ALTER TABLE public.payout_provider_events
  ADD CONSTRAINT payout_provider_events_verification_method_check
  CHECK (verification_method = ANY (ARRAY[
    'hmac_sha256'::text,
    'stripe_signature'::text,
    'stripe_api_retrieve'::text,
    'legacy_unverified'::text,
    'unverified'::text
  ]));

ALTER TABLE public.payout_provider_events
  DROP CONSTRAINT IF EXISTS payout_provider_events_ingestion_source_check;
ALTER TABLE public.payout_provider_events
  ADD CONSTRAINT payout_provider_events_ingestion_source_check
  CHECK (ingestion_source = ANY (ARRAY[
    'tng_mock_webhook'::text,
    'stripe_connect_webhook'::text,
    'stripe_reconcile_api'::text,
    'stripe_connect_cron'::text,
    'migration_backfill'::text,
    'unknown'::text
  ]));

ALTER TABLE public.refunds
  ADD COLUMN IF NOT EXISTS provider_status text;

ALTER TABLE public.withdrawal_requests
  ADD COLUMN IF NOT EXISTS payout_setup_nudge_inflight_until timestamptz;

CREATE TABLE IF NOT EXISTS app_private.connect_payout_recovery_queue (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind text NOT NULL CHECK (kind IN ('unmatched_payout_event', 'paid_transfer_reversed')),
  provider_event_id text NOT NULL,
  provider_payout_id text,
  stripe_transfer_id text,
  stripe_account_id text,
  withdrawal_id uuid REFERENCES public.withdrawal_requests(id) ON DELETE SET NULL,
  amount_sen bigint,
  currency text,
  payload_sha256 text,
  details jsonb NOT NULL DEFAULT '{}'::jsonb,
  attempts integer NOT NULL DEFAULT 0,
  next_retry_at timestamptz NOT NULL DEFAULT now(),
  lease_until timestamptz,
  resolved_at timestamptz,
  resolution_note text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT connect_payout_recovery_queue_kind_event_key UNIQUE (kind, provider_event_id)
);

CREATE INDEX IF NOT EXISTS connect_payout_recovery_open_idx
  ON app_private.connect_payout_recovery_queue (kind, next_retry_at)
  WHERE resolved_at IS NULL;

ALTER TABLE app_private.connect_payout_recovery_queue ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE app_private.connect_payout_recovery_queue FROM PUBLIC, anon, authenticated;

-- 2. Extend record_stripe_connect_payout_event (drop exact 11-arg overload to avoid ambiguity/open ACL).
DROP FUNCTION IF EXISTS public.record_stripe_connect_payout_event(
  uuid, text, text, text, text, text, boolean, text, bigint, text, timestamptz
);

CREATE OR REPLACE FUNCTION public.record_stripe_connect_payout_event(
  p_withdrawal_id uuid,
  p_event_id text,
  p_provider_payout_id text,
  p_status text,
  p_failure_code text,
  p_failure_category text,
  p_failure_retryable boolean,
  p_payload_sha256 text,
  p_amount_sen bigint,
  p_currency text,
  p_provider_occurred_at timestamptz,
  p_verification_method text DEFAULT 'stripe_signature',
  p_ingestion_source text DEFAULT 'stripe_connect_webhook',
  p_transfer_reversed boolean DEFAULT false
) RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_verification_method text;
  v_ingestion_source text;
BEGIN
  IF COALESCE(auth.role(), '') <> 'service_role' THEN
    RAISE EXCEPTION 'service_role_required';
  END IF;

  v_verification_method := COALESCE(NULLIF(BTRIM(p_verification_method), ''), 'stripe_signature');
  IF v_verification_method NOT IN ('stripe_signature', 'stripe_api_retrieve') THEN
    RAISE EXCEPTION 'invalid_verification_method';
  END IF;

  v_ingestion_source := COALESCE(NULLIF(BTRIM(p_ingestion_source), ''), 'stripe_connect_webhook');
  IF v_ingestion_source NOT IN ('stripe_connect_webhook', 'stripe_reconcile_api', 'stripe_connect_cron') THEN
    RAISE EXCEPTION 'invalid_ingestion_source';
  END IF;

  INSERT INTO public.payout_provider_events(
    withdrawal_id, provider, event_id, provider_payout_id, status,
    failure_code, failure_category, failure_retryable, payload_sha256,
    amount_sen, currency, provider_occurred_at, signature_verified,
    verification_method, ingestion_source, transfer_reversed
  ) VALUES (
    p_withdrawal_id, 'stripe_connect', LEFT(p_event_id, 255), LEFT(p_provider_payout_id, 255), p_status,
    LEFT(p_failure_code, 120), p_failure_category, COALESCE(p_failure_retryable, false), p_payload_sha256,
    p_amount_sen, UPPER(COALESCE(p_currency, 'MYR')), COALESCE(p_provider_occurred_at, NOW()), true,
    v_verification_method, v_ingestion_source, COALESCE(p_transfer_reversed, false)
  ) ON CONFLICT (provider, event_id) DO NOTHING;
END;
$function$;

-- 3. Require verifiable provider finality in manual withdrawal reconciliation.
CREATE OR REPLACE FUNCTION public.reconcile_stuck_withdrawal_payout(
  p_withdrawal_id uuid,
  p_actor_id uuid,
  p_outcome text,
  p_note text,
  p_ip inet DEFAULT NULL::inet,
  p_reason_category text DEFAULT 'other'::text
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_request public.withdrawal_requests%ROWTYPE;
  v_wallet public.wallets%ROWTYPE;
  v_amount_sen bigint;
  v_note text;
  v_provider text;
  v_has_verified_paid boolean := false;
  v_has_verified_failed boolean := false;
  v_has_transfer_reversal boolean := false;
BEGIN
  IF COALESCE(auth.role(), '') <> 'service_role' THEN
    RAISE EXCEPTION 'service_role_required';
  END IF;
  IF p_actor_id IS NULL OR NOT public.is_super_admin(p_actor_id) THEN
    RAISE EXCEPTION 'super_admin_required';
  END IF;
  IF p_outcome NOT IN ('unlock', 'paid', 'failed') THEN
    RAISE EXCEPTION 'invalid_reconciliation_outcome';
  END IF;
  v_note := BTRIM(COALESCE(p_note, ''));
  IF char_length(v_note) < 10 OR char_length(v_note) > 500 THEN
    RAISE EXCEPTION 'withdrawal_reason_invalid';
  END IF;

  SELECT * INTO v_request
    FROM public.withdrawal_requests
   WHERE id = p_withdrawal_id
   FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'withdrawal_not_found'; END IF;
  IF v_request.user_id = p_actor_id THEN RAISE EXCEPTION 'self_dealing'; END IF;
  IF NOT (
    v_request.status = 'processing'
    OR (v_request.status = 'approved' AND v_request.payout_execution_claim_token IS NOT NULL)
  ) THEN
    RAISE EXCEPTION 'withdrawal_not_reconcilable';
  END IF;

  v_amount_sen := ROUND(v_request.amount * 100)::bigint;
  v_provider := COALESCE(v_request.payout_provider, 'stripe_connect');

  SELECT
    EXISTS (
      SELECT 1 FROM public.payout_provider_events e
       WHERE e.withdrawal_id = p_withdrawal_id
         AND e.provider = v_provider
         AND e.status = 'paid'
         AND e.amount_sen = v_amount_sen
         AND e.verification_method IN ('stripe_signature', 'stripe_api_retrieve', 'hmac_sha256')
    ),
    EXISTS (
      SELECT 1 FROM public.payout_provider_events e
       WHERE e.withdrawal_id = p_withdrawal_id
         AND e.provider = v_provider
         AND e.status = 'failed'
         AND e.amount_sen = v_amount_sen
         AND e.verification_method IN ('stripe_signature', 'stripe_api_retrieve', 'hmac_sha256')
         AND (
           v_provider <> 'stripe_connect'
           OR v_request.stripe_transfer_id IS NULL
           OR e.transfer_reversed = true
         )
    ),
    EXISTS (
      SELECT 1 FROM public.payout_provider_events e
       WHERE e.withdrawal_id = p_withdrawal_id
         AND e.provider = 'stripe_connect'
         AND e.verification_method IN ('stripe_signature', 'stripe_api_retrieve')
         AND e.transfer_reversed = true
    )
    INTO v_has_verified_paid, v_has_verified_failed, v_has_transfer_reversal;

  IF p_outcome = 'unlock' THEN
    IF v_request.status <> 'approved' OR v_request.stripe_payout_id IS NOT NULL THEN
      RAISE EXCEPTION 'withdrawal_not_unlockable';
    END IF;
    IF v_provider = 'stripe_connect' AND v_request.stripe_transfer_id IS NOT NULL AND NOT v_has_transfer_reversal THEN
      RAISE EXCEPTION 'withdrawal_not_unlockable';
    END IF;
    IF v_provider = 'tng_direct_credit' AND (v_request.payout_provider_event_id IS NOT NULL OR v_has_verified_paid) THEN
      RAISE EXCEPTION 'withdrawal_not_unlockable';
    END IF;

    UPDATE public.withdrawal_requests
       SET payout_execution_claim_token = NULL,
           payout_execution_claimed_at = NULL,
           payout_failure_code = 'reconciled_unlocked',
           payout_failure_message = 'Reconciliation cleared execution lock for supervised retry.',
           payout_failure_category = 'reconciled',
           payout_failure_at = NOW(),
           payout_failure_retryable = true,
           updated_at = NOW()
     WHERE id = p_withdrawal_id;

    INSERT INTO public.audit_logs(actor_id, action, entity_type, entity_id, before_data, after_data, ip_address, note)
    VALUES (
      p_actor_id, 'withdrawal.reconcile_unlock', 'withdrawal', p_withdrawal_id,
      jsonb_build_object('status', v_request.status, 'claim_token', v_request.payout_execution_claim_token),
      jsonb_build_object('status', 'approved', 'reasonCategory', p_reason_category),
      p_ip, v_note
    );

    RETURN jsonb_build_object('request_id', p_withdrawal_id, 'status', 'approved', 'outcome', 'unlock', 'user_id', v_request.user_id, 'amount_rm', v_request.amount);
  END IF;

  SELECT * INTO v_wallet FROM public.wallets WHERE id = v_request.wallet_id FOR UPDATE;
  IF NOT FOUND OR v_wallet.reserved_earnings_sen < v_amount_sen THEN
    RAISE EXCEPTION 'withdrawal_reserve_missing';
  END IF;

  IF p_outcome = 'paid' THEN
    IF NOT v_has_verified_paid THEN
      RAISE EXCEPTION 'provider_finality_required';
    END IF;
    IF (v_provider = 'stripe_connect' AND (v_request.stripe_transfer_id IS NULL OR v_request.stripe_payout_id IS NULL))
       OR (v_provider = 'tng_direct_credit' AND v_request.payout_provider_event_id IS NULL) THEN
      RAISE EXCEPTION 'provider_finality_required';
    END IF;

    UPDATE public.wallets
       SET reserved_earnings_sen = reserved_earnings_sen - v_amount_sen,
           withdrawn_earnings_sen = withdrawn_earnings_sen + v_amount_sen,
           updated_at = NOW()
     WHERE id = v_wallet.id;

    INSERT INTO public.wallet_transactions(user_id, wallet_id, type, amount_sen, bucket, direction, withdrawal_id, idempotency_key, note)
    VALUES (
      v_request.user_id, v_wallet.id, 'withdrawal_complete', v_amount_sen, 'earnings', 'debit',
      p_withdrawal_id, 'withdrawal_complete:' || p_withdrawal_id, 'Reconciled payout as paid'
    ) ON CONFLICT (user_id, idempotency_key) WHERE idempotency_key IS NOT NULL DO NOTHING;

    UPDATE public.withdrawal_requests
       SET status = 'paid',
           payout_execution_claim_token = NULL,
           payout_execution_claimed_at = NULL,
           payout_failure_code = NULL,
           payout_failure_message = NULL,
           payout_failure_category = NULL,
           payout_failure_at = NULL,
           payout_failure_retryable = NULL,
           updated_at = NOW()
     WHERE id = p_withdrawal_id;

    INSERT INTO public.audit_logs(actor_id, action, entity_type, entity_id, before_data, after_data, ip_address, note)
    VALUES (
      p_actor_id, 'withdrawal.reconcile_paid', 'withdrawal', p_withdrawal_id,
      jsonb_build_object('status', v_request.status),
      jsonb_build_object('status', 'paid', 'amount_sen', v_amount_sen, 'reasonCategory', p_reason_category),
      p_ip, v_note
    );

    INSERT INTO public.notifications(user_id, type, title, body, link)
    VALUES (v_request.user_id, 'withdrawal_paid', 'Payout sent to your account', 'Your withdrawal payout has been reconciled as completed.', '/customer/wallet');

    RETURN jsonb_build_object('request_id', p_withdrawal_id, 'status', 'paid', 'outcome', 'paid', 'user_id', v_request.user_id, 'amount_rm', v_request.amount);
  END IF;

  IF NOT (
    (v_request.stripe_transfer_id IS NULL AND v_request.stripe_payout_id IS NULL AND v_request.payout_provider_event_id IS NULL)
    OR v_has_verified_failed
  ) THEN
    RAISE EXCEPTION 'provider_finality_required';
  END IF;

  UPDATE public.wallets
     SET earnings_sen = earnings_sen + v_amount_sen,
         reserved_earnings_sen = reserved_earnings_sen - v_amount_sen,
         updated_at = NOW()
   WHERE id = v_wallet.id;

  INSERT INTO public.wallet_transactions(user_id, wallet_id, type, amount_sen, bucket, direction, withdrawal_id, idempotency_key, note)
  VALUES (
    v_request.user_id, v_wallet.id, 'withdrawal_cancel', v_amount_sen, 'earnings', 'credit',
    p_withdrawal_id, 'withdrawal_cancel:' || p_withdrawal_id, 'Reconciled payout as failed — earnings returned'
  ) ON CONFLICT (user_id, idempotency_key) WHERE idempotency_key IS NOT NULL DO NOTHING;

  UPDATE public.withdrawal_requests
     SET status = 'failed',
         payout_execution_claim_token = NULL,
         payout_execution_claimed_at = NULL,
         payout_failure_code = 'reconciled_failed',
         payout_failure_message = 'Payout reconciled as failed; funds returned to available earnings.',
         payout_failure_category = 'reconciled',
         payout_failure_at = NOW(),
         payout_failure_retryable = false,
         updated_at = NOW()
   WHERE id = p_withdrawal_id;

  INSERT INTO public.audit_logs(actor_id, action, entity_type, entity_id, before_data, after_data, ip_address, note)
  VALUES (
    p_actor_id, 'withdrawal.reconcile_failed', 'withdrawal', p_withdrawal_id,
    jsonb_build_object('status', v_request.status),
    jsonb_build_object('status', 'failed', 'amount_sen', v_amount_sen, 'reasonCategory', p_reason_category),
    p_ip, v_note
  );

  INSERT INTO public.notifications(user_id, type, title, body, link)
  VALUES (v_request.user_id, 'withdrawal_failed', 'Withdrawal payout failed', 'Your withdrawal payout could not complete and funds were returned to your earnings balance.', '/customer/wallet');

  RETURN jsonb_build_object('request_id', p_withdrawal_id, 'status', 'failed', 'outcome', 'failed', 'user_id', v_request.user_id, 'amount_rm', v_request.amount);
END;
$function$;

-- 4. Track non-terminal provider refund sub-status (such as requires_action) without failing early.
DROP FUNCTION IF EXISTS public.record_order_refund_provider_outcome(
  uuid, text, text, bigint, text, text, text, uuid, text, text
);

CREATE OR REPLACE FUNCTION public.record_order_refund_provider_outcome(
  p_refund_id uuid,
  p_provider_refund_id text,
  p_outcome text,
  p_amount_sen bigint,
  p_currency text DEFAULT 'MYR'::text,
  p_failure_code text DEFAULT NULL::text,
  p_failure_message text DEFAULT NULL::text,
  p_actor_id uuid DEFAULT NULL::uuid,
  p_note text DEFAULT NULL::text,
  p_event_id text DEFAULT NULL::text,
  p_provider_status text DEFAULT NULL::text
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_refund public.refunds%ROWTYPE;
  v_payment public.payments%ROWTYPE;
  v_order public.orders%ROWTYPE;
  v_result jsonb;
  v_provider_status text;
BEGIN
  IF COALESCE(auth.role(), '') <> 'service_role'
     AND COALESCE(auth.jwt() ->> 'role', '') <> 'service_role' THEN
    RAISE EXCEPTION 'service_role_required';
  END IF;
  IF p_actor_id IS NOT NULL AND NOT public.has_staff_permission(p_actor_id, 'admin.refunds.manage') THEN RAISE EXCEPTION 'super_admin_required'; END IF;
  IF p_outcome NOT IN ('pending','succeeded','failed') THEN RAISE EXCEPTION 'refund_outcome_invalid'; END IF;
  IF NULLIF(BTRIM(p_provider_refund_id),'') IS NULL OR LENGTH(p_provider_refund_id)>255 THEN RAISE EXCEPTION 'provider_refund_id_invalid'; END IF;
  IF p_amount_sen IS NULL OR p_amount_sen<=0 OR UPPER(COALESCE(p_currency,''))<>'MYR' THEN RAISE EXCEPTION 'refund_amount_invalid'; END IF;

  v_provider_status := LEFT(COALESCE(NULLIF(LOWER(BTRIM(p_provider_status)), ''), p_outcome), 64);

  SELECT * INTO v_refund FROM public.refunds WHERE id=p_refund_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'refund_not_found'; END IF;
  IF v_refund.funding_snapshot_at IS NULL THEN PERFORM public.snapshot_order_refund_funding(v_refund.id); END IF;
  SELECT * INTO v_refund FROM public.refunds WHERE id=p_refund_id FOR UPDATE;
  SELECT * INTO v_order FROM public.orders WHERE id=v_refund.order_id FOR UPDATE;
  SELECT * INTO v_payment FROM public.payments WHERE id=v_refund.payment_id FOR UPDATE;
  IF v_payment.provider<>'stripe' THEN RAISE EXCEPTION 'stripe_refund_payment_invalid'; END IF;
  IF p_amount_sen<>v_refund.external_amount_sen THEN RAISE EXCEPTION 'refund_amount_mismatch'; END IF;
  IF v_refund.provider_refund_id IS NOT NULL AND v_refund.provider_refund_id IS DISTINCT FROM p_provider_refund_id THEN
    RAISE EXCEPTION 'provider_refund_id_mismatch';
  END IF;
  IF v_refund.status='processed' THEN RETURN jsonb_build_object('refund_id',v_refund.id,'status','processed','idempotent',TRUE); END IF;
  IF (v_payment.status<>'succeeded' AND NOT app_private.valid_event_compensation(v_refund.id)) THEN RAISE EXCEPTION 'stripe_refund_payment_invalid'; END IF;
  IF v_refund.status='rejected' AND p_outcome='failed' THEN
    RETURN jsonb_build_object('refund_id',v_refund.id,'status','rejected','idempotent',TRUE);
  END IF;
  IF v_refund.status='rejected' THEN RAISE EXCEPTION 'refund_provider_outcome_terminal'; END IF;
  IF v_refund.status NOT IN ('pending','approved') THEN RAISE EXCEPTION 'refund_not_awaiting_provider'; END IF;
  IF v_refund.status='approved' AND p_outcome='pending' THEN
    IF v_refund.provider_status IS DISTINCT FROM v_provider_status THEN
      UPDATE public.refunds
         SET provider_status = v_provider_status,
             provider_refund_event_id = COALESCE(p_event_id, provider_refund_event_id),
             updated_at = NOW()
       WHERE id = v_refund.id;
    END IF;
    RETURN jsonb_build_object('refund_id',v_refund.id,'status','approved','provider_status',v_provider_status,'idempotent',TRUE);
  END IF;

  UPDATE public.refunds SET provider_refund_id=p_provider_refund_id,
    provider_refund_event_id=COALESCE(p_event_id,provider_refund_event_id),
    provider_status=v_provider_status,
    status=CASE WHEN p_outcome='pending' THEN 'approved' WHEN p_outcome='failed' THEN 'rejected' ELSE 'approved' END,
    provider_failure_code=CASE WHEN p_outcome='failed' THEN LEFT(NULLIF(BTRIM(p_failure_code),''),120) ELSE NULL END,
    provider_failure_message=CASE WHEN p_outcome='failed' THEN LEFT(NULLIF(BTRIM(p_failure_message),''),500) ELSE NULL END,
    review_note=COALESCE(NULLIF(BTRIM(p_note),''),review_note),updated_at=NOW()
   WHERE id=v_refund.id;

  IF p_outcome='succeeded' THEN
    SELECT public.process_wallet_refund(v_refund.id,p_note,p_actor_id) INTO v_result;
    RETURN v_result || jsonb_build_object('provider_refund_id',p_provider_refund_id);
  END IF;
  RETURN jsonb_build_object('refund_id',v_refund.id,'status',CASE WHEN p_outcome='pending' THEN 'approved' ELSE 'rejected' END,
    'provider_refund_id',p_provider_refund_id,'provider_status',v_provider_status,'idempotent',FALSE);
END;
$function$;

-- 5. Connect payout metadata recovery, recovery queue, and bounded cron reconciliation.
CREATE OR REPLACE FUNCTION public.attach_missing_stripe_connect_payout_id(
  p_withdrawal_id uuid,
  p_payout_id text,
  p_transfer_id text DEFAULT NULL
) RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_updated integer;
BEGIN
  IF COALESCE(auth.role(), '') <> 'service_role' THEN
    RAISE EXCEPTION 'service_role_required';
  END IF;
  IF NULLIF(BTRIM(p_payout_id), '') IS NULL THEN
    RETURN false;
  END IF;

  UPDATE public.withdrawal_requests
     SET stripe_payout_id = LEFT(BTRIM(p_payout_id), 255),
         stripe_transfer_id = COALESCE(stripe_transfer_id, NULLIF(BTRIM(p_transfer_id), '')),
         updated_at = NOW()
   WHERE id = p_withdrawal_id
     AND COALESCE(payout_provider, 'stripe_connect') = 'stripe_connect'
     AND stripe_payout_id IS NULL
     AND status IN ('approved', 'processing');

  GET DIAGNOSTICS v_updated = ROW_COUNT;
  RETURN v_updated > 0;
END;
$function$;

CREATE OR REPLACE FUNCTION public.enqueue_connect_payout_recovery_event(
  p_kind text,
  p_provider_event_id text,
  p_provider_payout_id text DEFAULT NULL,
  p_stripe_transfer_id text DEFAULT NULL,
  p_stripe_account_id text DEFAULT NULL,
  p_withdrawal_id uuid DEFAULT NULL,
  p_amount_sen bigint DEFAULT NULL,
  p_currency text DEFAULT NULL,
  p_payload_sha256 text DEFAULT NULL,
  p_details jsonb DEFAULT '{}'::jsonb
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_id uuid;
  v_inserted boolean := false;
BEGIN
  IF COALESCE(auth.role(), '') <> 'service_role' THEN
    RAISE EXCEPTION 'service_role_required';
  END IF;
  IF p_kind NOT IN ('unmatched_payout_event', 'paid_transfer_reversed') THEN
    RAISE EXCEPTION 'invalid_recovery_kind';
  END IF;
  IF NULLIF(BTRIM(p_provider_event_id), '') IS NULL THEN
    RAISE EXCEPTION 'provider_event_id_required';
  END IF;

  INSERT INTO app_private.connect_payout_recovery_queue(
    kind, provider_event_id, provider_payout_id, stripe_transfer_id, stripe_account_id,
    withdrawal_id, amount_sen, currency, payload_sha256, details
  ) VALUES (
    p_kind,
    LEFT(BTRIM(p_provider_event_id), 255),
    NULLIF(LEFT(BTRIM(COALESCE(p_provider_payout_id, '')), 255), ''),
    NULLIF(LEFT(BTRIM(COALESCE(p_stripe_transfer_id, '')), 255), ''),
    NULLIF(LEFT(BTRIM(COALESCE(p_stripe_account_id, '')), 255), ''),
    p_withdrawal_id,
    p_amount_sen,
    NULLIF(UPPER(BTRIM(COALESCE(p_currency, ''))), ''),
    p_payload_sha256,
    COALESCE(p_details, '{}'::jsonb)
  )
  ON CONFLICT (kind, provider_event_id) DO NOTHING
  RETURNING id INTO v_id;

  IF v_id IS NOT NULL THEN
    v_inserted := true;
    INSERT INTO public.audit_logs(actor_id, action, entity_type, entity_id, before_data, after_data, note)
    VALUES (
      NULL,
      CASE WHEN p_kind = 'paid_transfer_reversed' THEN 'withdrawal.paid_transfer_reversed' ELSE 'withdrawal.unmatched_connect_event' END,
      CASE WHEN p_withdrawal_id IS NOT NULL THEN 'withdrawal' ELSE 'payout_recovery' END,
      COALESCE(p_withdrawal_id, v_id),
      NULL,
      jsonb_build_object(
        'kind', p_kind,
        'provider_event_id', p_provider_event_id,
        'provider_payout_id', p_provider_payout_id,
        'stripe_transfer_id', p_stripe_transfer_id,
        'stripe_account_id', p_stripe_account_id,
        'amount_sen', p_amount_sen
      ),
      CASE WHEN p_kind = 'paid_transfer_reversed'
        THEN 'External Stripe transfer reversal received on paid withdrawal'
        ELSE 'Unmatched Stripe Connect payout webhook queued for reconciliation' END
    );

    INSERT INTO public.notifications(user_id, type, title, body, link, category, event_key, metadata)
    SELECT users.id,
           'connect_payout_recovery',
           CASE WHEN p_kind = 'paid_transfer_reversed'
             THEN 'Paid withdrawal transfer reversed in Stripe'
             ELSE 'Unmatched Stripe Connect payout event requires reconciliation' END,
           CASE WHEN p_kind = 'paid_transfer_reversed'
             THEN 'Stripe reported a transfer reversal on an already paid withdrawal. Review the ledger before settling.'
             ELSE 'A Stripe Connect payout webhook could not match a local withdrawal and was queued for reconciliation.' END,
           '/admin/withdrawals',
           'wallet',
           'connect-recovery:' || p_kind || ':' || LEFT(BTRIM(p_provider_event_id), 120) || ':' || users.id::text,
           jsonb_build_object('queue_id', v_id, 'withdrawal_id', p_withdrawal_id, 'kind', p_kind)
      FROM public.users
     WHERE users.status = 'active'
       AND public.is_super_admin(users.id)
    ON CONFLICT (event_key) DO NOTHING;
  ELSE
    SELECT id INTO v_id
      FROM app_private.connect_payout_recovery_queue
     WHERE kind = p_kind
       AND provider_event_id = LEFT(BTRIM(p_provider_event_id), 255);
  END IF;

  RETURN jsonb_build_object('id', v_id, 'inserted', v_inserted);
END;
$function$;

CREATE OR REPLACE FUNCTION public.claim_connect_payout_reconciliation(
  p_limit integer DEFAULT 10,
  p_lease_seconds integer DEFAULT 300
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_limit integer := LEAST(GREATEST(COALESCE(p_limit, 10), 1), 25);
  v_lease integer := LEAST(GREATEST(COALESCE(p_lease_seconds, 300), 30), 1800);
  v_now timestamptz := now();
  v_withdrawals jsonb;
  v_recovery_events jsonb;
BEGIN
  IF COALESCE(auth.role(), '') <> 'service_role' THEN
    RAISE EXCEPTION 'service_role_required';
  END IF;

  WITH candidates AS (
    SELECT wr.id
      FROM public.withdrawal_requests wr
     WHERE wr.status = 'processing'
       AND COALESCE(wr.payout_provider, 'stripe_connect') = 'stripe_connect'
       AND wr.stripe_payout_id IS NOT NULL
       AND wr.updated_at <= v_now - interval '5 minutes'
       AND (wr.payout_execution_claimed_at IS NULL OR wr.payout_execution_claimed_at <= v_now - make_interval(secs => v_lease))
     ORDER BY wr.updated_at ASC
     LIMIT v_limit
     FOR UPDATE SKIP LOCKED
  ), claimed AS (
    UPDATE public.withdrawal_requests wr
       SET payout_execution_claimed_at = v_now
      FROM candidates
     WHERE wr.id = candidates.id
    RETURNING wr.id, wr.user_id, wr.amount, wr.stripe_transfer_id, wr.stripe_payout_id, wr.destination_provider_reference
  )
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'id', id,
    'userId', user_id,
    'amountSen', ROUND(amount * 100)::bigint,
    'stripeTransferId', stripe_transfer_id,
    'stripePayoutId', stripe_payout_id,
    'stripeAccountId', destination_provider_reference
  )), '[]'::jsonb)
    INTO v_withdrawals
    FROM claimed;

  WITH queue_candidates AS (
    SELECT q.id
      FROM app_private.connect_payout_recovery_queue q
     WHERE q.kind = 'unmatched_payout_event'
       AND q.resolved_at IS NULL
       AND q.attempts < 20
       AND q.next_retry_at <= v_now
       AND (q.lease_until IS NULL OR q.lease_until <= v_now)
     ORDER BY q.next_retry_at ASC, q.created_at ASC
     LIMIT v_limit
     FOR UPDATE SKIP LOCKED
  ), queue_claimed AS (
    UPDATE app_private.connect_payout_recovery_queue q
       SET lease_until = v_now + make_interval(secs => v_lease),
           attempts = q.attempts + 1,
           next_retry_at = v_now + interval '10 minutes',
           updated_at = v_now
      FROM queue_candidates
     WHERE q.id = queue_candidates.id
    RETURNING q.id, q.provider_event_id, q.provider_payout_id, q.stripe_transfer_id, q.stripe_account_id, q.withdrawal_id, q.amount_sen, q.currency, q.details
  )
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'id', id,
    'providerEventId', provider_event_id,
    'providerPayoutId', provider_payout_id,
    'stripeTransferId', stripe_transfer_id,
    'stripeAccountId', stripe_account_id,
    'withdrawalId', withdrawal_id,
    'amountSen', amount_sen,
    'currency', currency,
    'details', details
  )), '[]'::jsonb)
    INTO v_recovery_events
    FROM queue_claimed;

  RETURN jsonb_build_object(
    'withdrawals', v_withdrawals,
    'recoveryEvents', v_recovery_events
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.resolve_connect_payout_recovery_event(
  p_queue_id uuid,
  p_withdrawal_id uuid DEFAULT NULL,
  p_note text DEFAULT NULL
) RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  IF COALESCE(auth.role(), '') <> 'service_role' THEN
    RAISE EXCEPTION 'service_role_required';
  END IF;

  UPDATE app_private.connect_payout_recovery_queue
     SET resolved_at = now(),
         lease_until = NULL,
         withdrawal_id = COALESCE(p_withdrawal_id, withdrawal_id),
         resolution_note = LEFT(NULLIF(BTRIM(COALESCE(p_note, '')), ''), 500),
         updated_at = now()
   WHERE id = p_queue_id;
END;
$function$;

-- 6. Atomic payout setup nudge claim/completion compatible with append-only audit_logs.
CREATE OR REPLACE FUNCTION public.claim_payout_setup_nudge_slot(
  p_withdrawal_id uuid,
  p_cooldown_seconds integer DEFAULT 900
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_now timestamptz := now();
  v_cooldown integer := LEAST(GREATEST(COALESCE(p_cooldown_seconds, 900), 60), 86400);
  v_request public.withdrawal_requests%ROWTYPE;
  v_last_nudge timestamptz;
  v_retry_after integer;
BEGIN
  IF COALESCE(auth.role(), '') <> 'service_role' THEN
    RAISE EXCEPTION 'service_role_required';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext('payout_setup_nudge:' || p_withdrawal_id::text));

  SELECT * INTO v_request
    FROM public.withdrawal_requests
   WHERE id = p_withdrawal_id
   FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('claimed', false, 'reason', 'not_found');
  END IF;

  IF v_request.payout_setup_nudge_inflight_until IS NOT NULL AND v_request.payout_setup_nudge_inflight_until > v_now THEN
    v_retry_after := GREATEST(1, CEIL(EXTRACT(EPOCH FROM (v_request.payout_setup_nudge_inflight_until - v_now)))::integer);
    RETURN jsonb_build_object('claimed', false, 'reason', 'rate_limited', 'retryAfterSeconds', v_retry_after);
  END IF;

  SELECT MAX(al.created_at)
    INTO v_last_nudge
    FROM public.audit_logs al
   WHERE al.entity_type IN ('withdrawal', 'withdrawal_requests')
     AND al.entity_id = p_withdrawal_id
     AND al.action IN ('withdrawal.payout_setup_nudge', 'withdrawal.payout_setup_alert_sent')
     AND al.created_at >= v_now - make_interval(secs => v_cooldown);

  IF v_last_nudge IS NOT NULL THEN
    v_retry_after := GREATEST(1, CEIL(EXTRACT(EPOCH FROM ((v_last_nudge + make_interval(secs => v_cooldown)) - v_now)))::integer);
    RETURN jsonb_build_object('claimed', false, 'reason', 'rate_limited', 'retryAfterSeconds', v_retry_after);
  END IF;

  UPDATE public.withdrawal_requests
     SET payout_setup_nudge_inflight_until = v_now + interval '60 seconds'
   WHERE id = p_withdrawal_id;

  RETURN jsonb_build_object('claimed', true);
END;
$function$;

CREATE OR REPLACE FUNCTION public.complete_payout_setup_nudge_slot(
  p_withdrawal_id uuid,
  p_actor_id uuid,
  p_delivered boolean,
  p_channels jsonb DEFAULT '{}'::jsonb
) RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  IF COALESCE(auth.role(), '') <> 'service_role' THEN
    RAISE EXCEPTION 'service_role_required';
  END IF;

  UPDATE public.withdrawal_requests
     SET payout_setup_nudge_inflight_until = NULL
   WHERE id = p_withdrawal_id;

  IF p_delivered THEN
    INSERT INTO public.audit_logs(actor_id, action, entity_type, entity_id, after_data, note)
    VALUES (
      p_actor_id,
      'withdrawal.payout_setup_alert_sent',
      'withdrawal',
      p_withdrawal_id,
      COALESCE(p_channels, '{}'::jsonb),
      'Sent Connect onboarding setup nudge to user'
    );
  END IF;
END;
$function$;

-- 7. Bounded admin withdrawal summary and review source projections, plus health snapshot visibility.
CREATE OR REPLACE FUNCTION public.get_admin_withdrawal_list_summary(
  p_status text DEFAULT NULL,
  p_risk text DEFAULT NULL,
  p_search text DEFAULT NULL
) RETURNS jsonb
LANGUAGE sql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
  WITH normalized AS (
    SELECT NULLIF(BTRIM(p_status), '') AS status_filter,
           NULLIF(BTRIM(p_risk), '') AS risk_filter,
           NULLIF(BTRIM(p_search), '') AS search_filter
  ), filtered AS (
    SELECT wr.amount,
           wr.status,
           wra.risk_level
      FROM public.withdrawal_requests wr
      JOIN public.users u ON u.id = wr.user_id
      LEFT JOIN public.withdrawal_risk_assessments wra ON wra.withdrawal_id = wr.id
      CROSS JOIN normalized n
     WHERE (
       n.status_filter IS NULL
       OR (
         n.status_filter = 'review'
         AND (
           wr.status IN ('pending', 'pending_second_approval', 'hold', 'overdue')
           OR (wr.status = 'approved' AND wr.payout_failure_at IS NOT NULL)
         )
       )
       OR (n.status_filter <> 'review' AND wr.status = n.status_filter)
     )
       AND (n.risk_filter IS NULL OR wra.risk_level = n.risk_filter)
       AND (
         n.search_filter IS NULL
         OR u.full_name ILIKE '%' || REPLACE(REPLACE(REPLACE(n.search_filter, '\', '\\'), '%', '\%'), '_', '\_') || '%' ESCAPE '\'
         OR u.email ILIKE '%' || REPLACE(REPLACE(REPLACE(n.search_filter, '\', '\\'), '%', '\%'), '_', '\_') || '%' ESCAPE '\'
       )
  )
  SELECT jsonb_build_object(
    'totalMatching', COUNT(*)::bigint,
    'totalAmountSen', COALESCE(SUM(ROUND(amount * 100)::bigint), 0)::bigint,
    'highRiskCount', COUNT(*) FILTER (WHERE risk_level = 'high')::bigint,
    'overdueCount', COUNT(*) FILTER (WHERE status = 'overdue')::bigint
  )
  FROM filtered;
$function$;

CREATE OR REPLACE FUNCTION app_private.get_withdrawal_review_sources(
  p_withdrawal_id uuid,
  p_limit integer DEFAULT 50,
  p_offset integer DEFAULT 0
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_user_id uuid;
  v_risk jsonb;
  v_limit integer := LEAST(GREATEST(COALESCE(p_limit, 100), 1), 200);
BEGIN
  IF NOT public.has_staff_permission(auth.uid(), 'admin.withdrawal.approve') THEN RAISE EXCEPTION 'approver_required'; END IF;
  SELECT user_id INTO v_user_id FROM public.withdrawal_requests WHERE id = p_withdrawal_id;
  IF v_user_id IS NULL THEN RAISE EXCEPTION 'withdrawal_not_found'; END IF;

  SELECT snapshot INTO v_risk
    FROM public.withdrawal_risk_assessments
   WHERE withdrawal_id = p_withdrawal_id
   ORDER BY assessed_at DESC
   LIMIT 1;

  RETURN jsonb_build_object(
    'rewardSources', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'id', src.id, 'type', src.type, 'amountSen', src.amount_sen,
        'direction', src.direction, 'bucket', src.bucket,
        'referenceId', COALESCE(src.order_id, src.withdrawal_id),
        'orderId', src.order_id, 'createdAt', src.created_at, 'note', src.note
      ) ORDER BY src.created_at DESC)
      FROM (
        SELECT wt.*
          FROM public.wallet_transactions wt
         WHERE wt.user_id = v_user_id AND wt.direction = 'credit'
           AND wt.type IN ('earnings_pending','earnings_confirm','earnings_reverse')
         ORDER BY wt.created_at DESC
         LIMIT v_limit
      ) src
    ), '[]'::jsonb),
    'affiliateSources', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'id', src.id, 'type', src.type, 'amountSen', src.amount_sen,
        'direction', src.direction, 'bucket', src.bucket,
        'referenceId', COALESCE(src.order_id, src.withdrawal_id),
        'orderId', src.order_id, 'createdAt', src.created_at, 'note', src.note
      ) ORDER BY src.created_at DESC)
      FROM (
        SELECT wt.*
          FROM public.wallet_transactions wt
         WHERE wt.user_id = v_user_id AND wt.direction = 'credit'
           AND wt.type = 'earnings'
           AND (wt.note ILIKE '%affiliate%' OR wt.idempotency_key ILIKE 'affiliate:%')
         ORDER BY wt.created_at DESC
         LIMIT v_limit
      ) src
    ), '[]'::jsonb),
    'walletTransactions', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'id', source.id, 'type', source.type, 'amountSen', source.amount_sen,
        'direction', source.direction, 'bucket', source.bucket,
        'referenceId', COALESCE(source.order_id, source.withdrawal_id),
        'orderId', source.order_id, 'withdrawalId', source.withdrawal_id,
        'createdAt', source.created_at, 'note', source.note
      ) ORDER BY source.created_at DESC)
      FROM (
        SELECT wt.*
          FROM public.wallet_transactions wt
         WHERE wt.user_id = v_user_id
         ORDER BY wt.created_at DESC
         OFFSET GREATEST(p_offset, 0)
         LIMIT LEAST(GREATEST(p_limit, 1), 100)
      ) source
    ), '[]'::jsonb),
    'fraudFlags', COALESCE(v_risk->'fraud_flags', v_risk->'risk_factors', '[]'::jsonb)
  );
END;
$function$;

CREATE OR REPLACE FUNCTION app_private.compute_financial_operations_health()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
 SET statement_timeout TO '4s'
AS $function$
DECLARE
  v_now timestamptz := now();
  v_cached app_private.financial_health_snapshot%ROWTYPE;
  v_result jsonb;
  v_queues jsonb;
  v_withdrawal_queues jsonb;
  v_liabilities jsonb;
  v_economics jsonb;
  v_review jsonb;
  v_totals jsonb;
  v_recovery_open bigint := 0;
  v_recovery_oldest_secs numeric := 0;
  v_recovery_entered_hour bigint := 0;
BEGIN
  IF COALESCE(auth.role(), '') <> 'service_role' THEN
    RAISE EXCEPTION 'service_role_required' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_cached FROM app_private.financial_health_snapshot WHERE singleton;
  IF FOUND AND v_cached.computed_at > v_now - interval '60 seconds' THEN
    RETURN v_cached.snapshot;
  END IF;

  IF NOT pg_try_advisory_xact_lock(70251001) THEN
    IF FOUND THEN RETURN jsonb_set(v_cached.snapshot, '{availability}', '"stale"'::jsonb); END IF;
    RETURN jsonb_build_object('computedAt', NULL, 'windowStart', v_now - interval '1 hour',
      'windowEnd', v_now, 'availability', 'unavailable', 'unavailableReasons', jsonb_build_array('refresh_in_progress'),
      'queues', jsonb_build_object(
        'paidEffects',jsonb_build_object('availability','unavailable','pending',NULL,'oldestPendingSeconds',NULL,'enteredLastHour',NULL,'reenteredLastHour',NULL,'retriesLastHour',NULL,'completedLastHour',NULL,'reviewRequired',NULL,'sampleCount',0,'unavailableReason','refresh_in_progress'),
        'affiliateClearing',jsonb_build_object('availability','unavailable','pending',NULL,'oldestPendingSeconds',NULL,'enteredLastHour',NULL,'reenteredLastHour',NULL,'retriesLastHour',NULL,'completedLastHour',NULL,'reviewRequired',NULL,'sampleCount',0,'unavailableReason','refresh_in_progress'),
        'guestReview',jsonb_build_object('availability','unavailable','pending',NULL,'oldestPendingSeconds',NULL,'enteredLastHour',NULL,'reenteredLastHour',NULL,'retriesLastHour',NULL,'completedLastHour',NULL,'reviewRequired',NULL,'sampleCount',0,'unavailableReason','refresh_in_progress'),
        'withdrawalReview',jsonb_build_object('availability','unavailable','pending',NULL,'oldestPendingSeconds',NULL,'enteredLastHour',NULL,'reenteredLastHour',NULL,'retriesLastHour',NULL,'completedLastHour',NULL,'reviewRequired',NULL,'sampleCount',0,'unavailableReason','refresh_in_progress'),
        'payoutUnknown',jsonb_build_object('availability','unavailable','pending',NULL,'oldestPendingSeconds',NULL,'enteredLastHour',NULL,'reenteredLastHour',NULL,'retriesLastHour',NULL,'completedLastHour',NULL,'reviewRequired',NULL,'sampleCount',0,'unavailableReason','refresh_in_progress'),
        'refundPending',jsonb_build_object('availability','unavailable','pending',NULL,'oldestPendingSeconds',NULL,'enteredLastHour',NULL,'reenteredLastHour',NULL,'retriesLastHour',NULL,'completedLastHour',NULL,'reviewRequired',NULL,'sampleCount',0,'unavailableReason','refresh_in_progress')
      ), 'liabilitiesSen', NULL, 'economicsSen', NULL, 'fraudReviewSample', NULL,
      'cashAvailableSen', NULL);
  END IF;

  SELECT jsonb_build_object(
    'paidEffects', jsonb_build_object(
      'availability','available',
      'pending',count(*) FILTER (WHERE status IN ('pending','retry','processing')),
      'oldestPendingSeconds',coalesce(extract(epoch FROM v_now - min(created_at) FILTER (WHERE status IN ('pending','retry','processing'))),0),
      'enteredLastHour',count(*) FILTER (WHERE created_at >= v_now - interval '1 hour'),
      'reenteredLastHour',NULL,'retriesLastHour',NULL,
      'completedLastHour',count(*) FILTER (WHERE status='completed' AND updated_at >= v_now - interval '1 hour'),
      'reviewRequired',count(*) FILTER (WHERE status='review_required'),
      'sampleCount',count(*),'unavailableReason',NULL
    )
  ) INTO v_queues FROM app_private.paid_order_effects_retry_progress
    WHERE status IN ('pending','retry','processing','review_required')
      OR (status='completed' AND updated_at >= v_now - interval '1 hour');

  v_queues := v_queues || jsonb_build_object(
    'affiliateClearing', (SELECT jsonb_build_object('availability','available',
      'pending',count(*) FILTER (WHERE attribution.status='pending' AND attribution.created_at <= v_now - interval '7 days'),
      'oldestPendingSeconds',coalesce(extract(epoch FROM v_now - min(attribution.created_at) FILTER (WHERE attribution.status='pending' AND attribution.created_at <= v_now - interval '7 days')),0),
      'enteredLastHour',count(*) FILTER (WHERE attribution.created_at >= v_now - interval '1 hour'),
      'reenteredLastHour',NULL,'retriesLastHour',NULL,
      'completedLastHour',count(*) FILTER (WHERE attribution.status='confirmed' AND attribution.cleared_at >= v_now - interval '1 hour'),
      'reviewRequired',0,'sampleCount',count(*),'unavailableReason',NULL)
      FROM public.affiliate_attributions attribution
      WHERE (attribution.status='pending' AND (attribution.created_at <= v_now - interval '7 days' OR attribution.created_at >= v_now - interval '1 hour'))
        OR (attribution.status='confirmed' AND attribution.cleared_at >= v_now - interval '1 hour')),
    'guestReview', (SELECT jsonb_build_object('availability','available',
      'pending',count(*) FILTER (WHERE status='pending'),
      'oldestPendingSeconds',coalesce(extract(epoch FROM v_now - min(created_at) FILTER (WHERE status='pending')),0),
      'enteredLastHour',count(*) FILTER (WHERE created_at >= v_now - interval '1 hour'),
      'reenteredLastHour',NULL,'retriesLastHour',NULL,
      'completedLastHour',count(*) FILTER (WHERE decided_at >= v_now - interval '1 hour'),
      'reviewRequired',count(*) FILTER (WHERE status='pending'),'sampleCount',count(*),'unavailableReason',NULL)
      FROM public.affiliate_guest_commission_reviews
      WHERE status='pending' OR decided_at >= v_now - interval '1 hour'),
    'refundPending', (SELECT jsonb_build_object('availability','available',
      'pending',count(*) FILTER (WHERE status IN ('pending','approved')),
      'oldestPendingSeconds',coalesce(extract(epoch FROM v_now - min(created_at) FILTER (WHERE status IN ('pending','approved'))),0),
      'enteredLastHour',count(*) FILTER (WHERE created_at >= v_now - interval '1 hour'),
      'reenteredLastHour',NULL,'retriesLastHour',NULL,
      'completedLastHour',count(*) FILTER (WHERE status='processed' AND processed_at >= v_now - interval '1 hour'),
      'reviewRequired',count(*) FILTER (WHERE status IN ('pending','approved') AND provider_status='requires_action'),
      'sampleCount',count(*),'unavailableReason',NULL)
      FROM public.refunds WHERE status IN ('pending','approved') OR processed_at >= v_now - interval '1 hour')
  );

  SELECT
    count(*) FILTER (WHERE resolved_at IS NULL),
    coalesce(extract(epoch FROM v_now - min(created_at) FILTER (WHERE resolved_at IS NULL)), 0),
    count(*) FILTER (WHERE created_at >= v_now - interval '1 hour')
    INTO v_recovery_open, v_recovery_oldest_secs, v_recovery_entered_hour
    FROM app_private.connect_payout_recovery_queue
   WHERE resolved_at IS NULL OR created_at >= v_now - interval '1 hour';

  SELECT jsonb_build_object(
    'withdrawalReview',jsonb_build_object('availability','available',
      'pending',count(*) FILTER (WHERE status IN ('pending','pending_second_approval','hold','overdue')),
      'oldestPendingSeconds',coalesce(extract(epoch FROM v_now - min(created_at) FILTER (WHERE status IN ('pending','pending_second_approval','hold','overdue'))),0),
      'enteredLastHour',count(*) FILTER (WHERE created_at >= v_now - interval '1 hour'),
      'reenteredLastHour',NULL,'retriesLastHour',NULL,
      'completedLastHour',count(*) FILTER (WHERE status IN ('paid','completed') AND updated_at >= v_now - interval '1 hour'),
      'reviewRequired',count(*) FILTER (WHERE status IN ('hold','overdue')),'sampleCount',count(*),'unavailableReason',NULL),
    'payoutUnknown',jsonb_build_object('availability','available',
      'pending',count(*) FILTER (WHERE status='processing') + v_recovery_open,
      'oldestPendingSeconds',GREATEST(coalesce(extract(epoch FROM v_now - min(updated_at) FILTER (WHERE status='processing')),0), v_recovery_oldest_secs),
      'enteredLastHour',count(*) FILTER (WHERE created_at >= v_now - interval '1 hour') + v_recovery_entered_hour,
      'reenteredLastHour',NULL,'retriesLastHour',NULL,
      'completedLastHour',count(*) FILTER (WHERE status IN ('paid','completed') AND updated_at >= v_now - interval '1 hour'),
      'reviewRequired',count(*) FILTER (WHERE status='processing') + v_recovery_open,
      'sampleCount',count(*) + v_recovery_open,'unavailableReason',NULL)
  ) INTO v_withdrawal_queues
  FROM public.withdrawal_requests
  WHERE status IN ('pending','pending_second_approval','hold','overdue','processing')
    OR updated_at >= v_now - interval '1 hour';
  v_queues := v_queues || v_withdrawal_queues;

  WITH wallet_totals AS (
    SELECT
      coalesce(sum(pending_earnings_sen),0)::numeric AS wallet_pending_sen,
      coalesce(sum(earnings_sen),0)::numeric AS available_sen,
      coalesce(sum(reserved_earnings_sen),0)::numeric AS reserved_sen
    FROM public.wallets
  ), attribution_totals AS (
    SELECT
      coalesce(sum(round(commission_amount * 100)) FILTER (WHERE status='pending' AND hold_until IS NULL),0)::numeric AS affiliate_pending_sen,
      coalesce(sum(round(commission_amount * 100)) FILTER (WHERE status='confirmed'),0)::numeric AS affiliate_reward_cost_sen
    FROM public.affiliate_attributions
  ), post_maturity AS (
    SELECT coalesce(sum(round(attribution.commission_amount * 100)),0)::numeric AS exposure_sen
    FROM public.affiliate_attributions attribution
    JOIN public.orders order_row ON order_row.id=attribution.order_id
    WHERE attribution.status='confirmed' AND lower(order_row.status)='refunded'
  ), recommendation_totals AS (
    SELECT coalesce(sum(round(amount * 100)),0)::numeric AS reward_cost_sen
    FROM public.recommendation_commissions WHERE status='confirmed'
  ), payout_totals AS (
    SELECT coalesce(sum(round(payout_fee * 100)),0)::numeric AS fees_sen
    FROM public.withdrawal_requests WHERE status IN ('paid','completed')
  ), refund_totals AS (
    SELECT coalesce(sum(shortfall_sen),0)::numeric AS clawback_shortfall_sen
    FROM public.settlement_clawback_shortfalls
  )
  SELECT jsonb_build_object(
    'liabilities',jsonb_build_object(
      'pendingEarnings',wallet.wallet_pending_sen + attribution.affiliate_pending_sen,
      'availableEarnings',wallet.available_sen,
      'reservedEarnings',wallet.reserved_sen
    ),
    'economics',jsonb_build_object(
      'refundClawbackShortfall',refund.clawback_shortfall_sen,
      'postMaturityExposure',maturity.exposure_sen,
      'stackedRewardCost',attribution.affiliate_reward_cost_sen + recommendation.reward_cost_sen,
      'payoutFees',payout.fees_sen,
      'netMargin',NULL
    )
  ) INTO v_totals
  FROM wallet_totals wallet CROSS JOIN attribution_totals attribution
  CROSS JOIN post_maturity maturity CROSS JOIN recommendation_totals recommendation
  CROSS JOIN payout_totals payout CROSS JOIN refund_totals refund;
  v_liabilities := v_totals->'liabilities';
  v_economics := v_totals->'economics';

  SELECT jsonb_build_object(
    'resolved',count(*) FILTER (WHERE action IN ('released','rejected')),
    'released',count(*) FILTER (WHERE action='released'),
    'rejected',count(*) FILTER (WHERE action='rejected')
  ) INTO v_review FROM public.affiliate_guest_commission_review_events
    WHERE created_at >= v_now - interval '1 hour';

  v_result := jsonb_build_object('computedAt',v_now,'windowStart',v_now - interval '1 hour','windowEnd',v_now,
    'availability','partial','unavailableReasons',jsonb_build_array('cash_and_net_margin_sources_unavailable'),'queues',v_queues,
    'liabilitiesSen',v_liabilities,'economicsSen',v_economics,'fraudReviewSample',v_review,'cashAvailableSen',NULL);
  INSERT INTO app_private.financial_health_snapshot(singleton,snapshot,computed_at)
    VALUES(true,v_result,v_now)
    ON CONFLICT(singleton) DO UPDATE SET snapshot=EXCLUDED.snapshot,computed_at=EXCLUDED.computed_at;
  RETURN v_result;
END;
$function$;

-- 8. Explicitly close ACL drift across all service-only functions (REVOKE FROM PUBLIC, anon, authenticated).
REVOKE ALL ON FUNCTION public.release_event_refund_review_claim(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.release_event_refund_review_claim(uuid, uuid) TO service_role;

REVOKE ALL ON FUNCTION public.reconcile_stuck_withdrawal_payout(uuid, uuid, text, text, inet, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.reconcile_stuck_withdrawal_payout(uuid, uuid, text, text, inet, text) TO service_role;

REVOKE ALL ON FUNCTION public.record_stripe_connect_payout_event(
  uuid, text, text, text, text, text, boolean, text, bigint, text, timestamptz, text, text, boolean
) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_stripe_connect_payout_event(
  uuid, text, text, text, text, text, boolean, text, bigint, text, timestamptz, text, text, boolean
) TO service_role;

REVOKE ALL ON FUNCTION public.apply_wallet_adjustment(uuid, text, text, bigint, text, uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.apply_wallet_adjustment(uuid, text, text, bigint, text, uuid, text) TO service_role;

REVOKE ALL ON FUNCTION public.set_default_payout_destination(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.set_default_payout_destination(uuid, uuid) TO service_role;

REVOKE ALL ON FUNCTION public.remove_payout_destination(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.remove_payout_destination(uuid, uuid) TO service_role;

REVOKE ALL ON FUNCTION public.request_withdrawal(uuid, numeric, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.request_withdrawal(uuid, numeric, text) TO service_role;

REVOKE ALL ON FUNCTION app_private.request_withdrawal(uuid, numeric, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION app_private.request_withdrawal(uuid, numeric, text) TO service_role;

REVOKE ALL ON FUNCTION public.record_order_refund_provider_outcome(
  uuid, text, text, bigint, text, text, text, uuid, text, text, text
) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_order_refund_provider_outcome(
  uuid, text, text, bigint, text, text, text, uuid, text, text, text
) TO service_role;

REVOKE ALL ON FUNCTION public.attach_missing_stripe_connect_payout_id(uuid, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.attach_missing_stripe_connect_payout_id(uuid, text, text) TO service_role;

REVOKE ALL ON FUNCTION public.enqueue_connect_payout_recovery_event(
  text, text, text, text, text, uuid, bigint, text, text, jsonb
) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.enqueue_connect_payout_recovery_event(
  text, text, text, text, text, uuid, bigint, text, text, jsonb
) TO service_role;

REVOKE ALL ON FUNCTION public.claim_connect_payout_reconciliation(integer, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_connect_payout_reconciliation(integer, integer) TO service_role;

REVOKE ALL ON FUNCTION public.resolve_connect_payout_recovery_event(uuid, uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.resolve_connect_payout_recovery_event(uuid, uuid, text) TO service_role;

REVOKE ALL ON FUNCTION public.claim_payout_setup_nudge_slot(uuid, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_payout_setup_nudge_slot(uuid, integer) TO service_role;

REVOKE ALL ON FUNCTION public.complete_payout_setup_nudge_slot(uuid, uuid, boolean, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.complete_payout_setup_nudge_slot(uuid, uuid, boolean, jsonb) TO service_role;

REVOKE ALL ON FUNCTION public.get_admin_withdrawal_list_summary(text, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_admin_withdrawal_list_summary(text, text, text) TO service_role;

NOTIFY pgrst, 'reload schema';
