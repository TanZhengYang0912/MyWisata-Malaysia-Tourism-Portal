-- One account owns one vendor, whatever its status. A rejected owner sends new
-- documents for the same application instead of starting a second one.
SET lock_timeout = '5s';

DO $$
DECLARE
  v_name text;
  v_function regprocedure;
  v_definition text;
  v_rule constant text := '(owner_id = v_user(?:_id)?)\s+AND\s+(?:v\.)?status IN \(''pending'', ''approved''\)';
BEGIN
  FOREACH v_name IN ARRAY ARRAY[
    'register_vendor_with_outlet', 'register_event_vendor_application',
    'claim_vendor_recommendation', 'claim_event_vendor_invite'
  ] LOOP
    SELECT p.oid::regprocedure INTO STRICT v_function
      FROM pg_proc p
     WHERE p.pronamespace = 'app_private'::regnamespace AND p.proname = v_name;
    v_definition := pg_get_functiondef(v_function);
    IF regexp_count(v_definition, v_rule) <> 1 THEN
      RAISE EXCEPTION 'unexpected owner check in %', v_function;
    END IF;
    EXECUTE regexp_replace(v_definition, v_rule, '\1');
  END LOOP;
END;
$$;
