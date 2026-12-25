-- People who joined by staff invitation hold the global role "staff". assign_staff_role only knew
-- the older roles, so nobody could give them a second role or give back one that was revoked.
DO $patch$
DECLARE
  v_definition text := pg_get_functiondef('app_private.assign_staff_role(uuid,uuid,text)'::regprocedure);
  v_from constant text := $t$AND legacy_role.name IN ('admin', 'approver', 'super_admin')$t$;
BEGIN
  IF md5(v_definition) <> 'bf2c5ff30e71c125b64a7cc24d0236dd' OR position(v_from IN v_definition) = 0 THEN
    RAISE EXCEPTION 'assign_staff_role_drift: %', md5(v_definition);
  END IF;
  EXECUTE replace(v_definition, v_from, $t$AND legacy_role.name IN ('admin', 'approver', 'staff', 'super_admin')$t$);
END;
$patch$;
