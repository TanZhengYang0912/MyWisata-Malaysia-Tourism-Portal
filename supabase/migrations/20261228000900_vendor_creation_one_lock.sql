-- An application and an invitation claim from the same account must wait for each
-- other, so the one-vendor check of the second always sees the vendor of the first.
SET lock_timeout = '5s';

DO $$
DECLARE
  v_name text;
  v_function regprocedure;
  v_definition text;
  v_old constant text := 'pg_advisory_xact_lock(hashtext(''claim_vendor_recommendation''), hashtext(v_user_id::TEXT))';
  v_new constant text := 'pg_advisory_xact_lock(hashtext(''register_vendor''), hashtext(v_user_id::TEXT))';
BEGIN
  FOREACH v_name IN ARRAY ARRAY['claim_vendor_recommendation', 'claim_event_vendor_invite'] LOOP
    SELECT p.oid::regprocedure INTO STRICT v_function
      FROM pg_proc p
     WHERE p.pronamespace = 'app_private'::regnamespace AND p.proname = v_name;
    v_definition := pg_get_functiondef(v_function);
    IF (length(v_definition) - length(replace(v_definition, v_old, ''))) <> length(v_old) THEN
      RAISE EXCEPTION 'unexpected lock in %', v_function;
    END IF;
    EXECUTE replace(v_definition, v_old, v_new);
  END LOOP;
END;
$$;
