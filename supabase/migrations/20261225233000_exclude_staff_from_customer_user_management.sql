-- AQ14: Dedicated staff accounts (global role 'staff') must be managed under Access Control,
-- never exposed or suspended/soft-deleted through customer User Management.
DO $patch$
DECLARE
  src text;
BEGIN
  src := pg_get_functiondef('app_private.admin_list_users(text,text,text,text,boolean,integer,integer)'::regprocedure);
  IF position($t$pr.name IN ('super_admin', 'approver', 'admin')$t$ IN src) = 0 THEN
    RAISE EXCEPTION 'admin_list_users_staff_patch_drift';
  END IF;
  EXECUTE replace(src, $t$pr.name IN ('super_admin', 'approver', 'admin')$t$, $t$pr.name IN ('super_admin', 'approver', 'admin', 'staff')$t$);

  src := pg_get_functiondef('app_private.admin_get_user(uuid)'::regprocedure);
  IF position($t$r.name IN ('super_admin', 'approver', 'admin')$t$ IN src) = 0 THEN
    RAISE EXCEPTION 'admin_get_user_staff_patch_drift';
  END IF;
  EXECUTE replace(src, $t$r.name IN ('super_admin', 'approver', 'admin')$t$, $t$r.name IN ('super_admin', 'approver', 'admin', 'staff')$t$);

  src := pg_get_functiondef('public.admin_manage_user(uuid,uuid,text,text)'::regprocedure);
  IF position($t$r.name IN ('super_admin', 'approver', 'admin')$t$ IN src) = 0 THEN
    RAISE EXCEPTION 'admin_manage_user_staff_patch_drift';
  END IF;
  EXECUTE replace(src, $t$r.name IN ('super_admin', 'approver', 'admin')$t$, $t$r.name IN ('super_admin', 'approver', 'admin', 'staff')$t$);
END;
$patch$;
