-- Align delegated withdrawal approver checks in risk assessment and
-- settlement-proof helpers with resume_wallet_withdrawal, which accepts
-- dynamic staff permission `admin.withdrawal.approve`.
--
-- Using pg_get_functiondef() preserves every other line of each deployed
-- function while replacing only the coarse approver-only guard.

DO $$
DECLARE
  v_def TEXT;
  v_updated TEXT;
BEGIN
  v_def := pg_get_functiondef('app_private.assess_withdrawal_risk(uuid)'::regprocedure);
  v_updated := replace(
    v_def,
    'IF v_actor IS NOT NULL AND NOT public.is_approver(v_actor) THEN',
    'IF v_actor IS NOT NULL AND NOT public.is_approver(v_actor) AND NOT public.has_staff_permission(v_actor, ''admin.withdrawal.approve'') THEN'
  );
  IF v_updated = v_def THEN
    RAISE EXCEPTION 'expected approver guard not found in app_private.assess_withdrawal_risk(uuid)';
  END IF;
  EXECUTE v_updated;

  IF to_regprocedure('app_private.get_withdrawal_settlement_proof(uuid)') IS NOT NULL THEN
    v_def := pg_get_functiondef('app_private.get_withdrawal_settlement_proof(uuid)'::regprocedure);
  ELSE
    v_def := pg_get_functiondef('public.get_withdrawal_settlement_proof(uuid)'::regprocedure);
  END IF;
  v_updated := replace(
    v_def,
    'v_is_approver := public.is_approver(v_actor);',
    'v_is_approver := public.is_approver(v_actor) OR public.has_staff_permission(v_actor, ''admin.withdrawal.approve'');'
  );
  IF v_updated = v_def THEN
    RAISE EXCEPTION 'expected approver check not found in get_withdrawal_settlement_proof(uuid)';
  END IF;
  EXECUTE v_updated;
END;
$$;
