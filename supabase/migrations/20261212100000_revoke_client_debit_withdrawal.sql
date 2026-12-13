-- Revoke direct authenticated/client execution of legacy debit_withdrawal RPCs.
-- All withdrawals must go through POST /api/wallet/withdrawals (server-side KYC,
-- payout destination verification, Stripe Connect / TNG checks, and requestId idempotency).
-- Uses pg_proc lookup so all overloads in public/app_private are revoked idempotently
-- without aborting if app_private or a specific overload does not exist.

DO $$
DECLARE
  fn RECORD;
BEGIN
  FOR fn IN
    SELECT n.nspname AS schema_name,
           p.proname AS func_name,
           pg_get_function_identity_arguments(p.oid) AS arg_sig
      FROM pg_proc p
      JOIN pg_namespace n ON n.oid = p.pronamespace
     WHERE n.nspname IN ('public', 'app_private')
       AND p.proname = 'debit_withdrawal'
  LOOP
    EXECUTE format(
      'REVOKE ALL ON FUNCTION %I.%I(%s) FROM PUBLIC, anon, authenticated',
      fn.schema_name, fn.func_name, fn.arg_sig
    );
    EXECUTE format(
      'GRANT EXECUTE ON FUNCTION %I.%I(%s) TO service_role',
      fn.schema_name, fn.func_name, fn.arg_sig
    );
  END LOOP;
END;
$$;

NOTIFY pgrst, 'reload schema';
