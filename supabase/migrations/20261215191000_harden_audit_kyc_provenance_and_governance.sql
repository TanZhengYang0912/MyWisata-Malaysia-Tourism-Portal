SET lock_timeout = '5s';

-- ============================================================================
-- 1. Wallet Approver revocation completeness + orphaned assignment cleanup
-- ============================================================================
CREATE OR REPLACE FUNCTION app_private.manage_wallet_approver(
  p_target_user_id uuid,
  p_action text,
  p_reason_category text,
  p_note text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = 'public', 'pg_temp'
AS $function$
DECLARE
  v_actor_id UUID := auth.uid();
  v_approver_role_id INTEGER;
  v_super_admin_role_id INTEGER;
  v_target public.users%ROWTYPE;
  v_existing_id UUID;
  v_active_approver_count INTEGER;
  v_revoked_assignments INTEGER := 0;
  v_changed BOOLEAN := false;
  v_granted BOOLEAN;
BEGIN
  IF v_actor_id IS NULL THEN RAISE EXCEPTION 'authentication_required'; END IF;
  IF NOT public.has_staff_permission(auth.uid(), 'admin.wallet_approvers.manage') THEN RAISE EXCEPTION 'super_admin_required'; END IF;
  IF p_target_user_id = v_actor_id THEN RAISE EXCEPTION 'self_role_change'; END IF;
  IF p_action NOT IN ('grant', 'revoke') THEN RAISE EXCEPTION 'invalid_action'; END IF;
  IF p_reason_category NOT IN ('role_granted', 'role_revoked', 'coverage_change', 'other') THEN
    RAISE EXCEPTION 'invalid_reason_category';
  END IF;
  IF length(btrim(COALESCE(p_note, ''))) < 10 OR length(btrim(p_note)) > 500 THEN
    RAISE EXCEPTION 'invalid_reason';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext('wallet_approver_roles'));

  SELECT id INTO v_approver_role_id FROM public.roles WHERE name = 'approver';
  SELECT id INTO v_super_admin_role_id FROM public.roles WHERE name = 'super_admin';
  IF v_approver_role_id IS NULL OR v_super_admin_role_id IS NULL THEN
    RAISE EXCEPTION 'roles_not_configured';
  END IF;

  SELECT * INTO v_target
    FROM public.users
   WHERE id = p_target_user_id
   FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'target_not_found'; END IF;
  IF p_action = 'grant' AND v_target.status IS DISTINCT FROM 'active' THEN
    RAISE EXCEPTION 'target_not_active';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.user_roles
     WHERE user_id = p_target_user_id
       AND role_id = v_super_admin_role_id
  ) THEN
    RAISE EXCEPTION 'privileged_target';
  END IF;
  IF p_action = 'grant' AND NOT EXISTS (
    SELECT 1
      FROM public.user_roles ur
      JOIN public.roles r ON r.id = ur.role_id
     WHERE ur.user_id = p_target_user_id
       AND ur.vendor_id IS NULL
       AND ur.outlet_id IS NULL
       AND r.name IN ('staff', 'admin', 'approver', 'super_admin')
  ) THEN
    RAISE EXCEPTION 'staff_role_required';
  END IF;

  SELECT id INTO v_existing_id
    FROM public.user_roles
   WHERE user_id = p_target_user_id
     AND role_id = v_approver_role_id
     AND vendor_id IS NULL
     AND outlet_id IS NULL
   LIMIT 1;

  IF p_action = 'grant' AND v_existing_id IS NULL THEN
    INSERT INTO public.user_roles(user_id, role_id, vendor_id, outlet_id)
    VALUES (p_target_user_id, v_approver_role_id, NULL, NULL);
    v_changed := true;
  ELSIF p_action = 'revoke' THEN
    IF v_existing_id IS NOT NULL THEN
      SELECT COUNT(DISTINCT ur.user_id)
        INTO v_active_approver_count
        FROM public.user_roles ur
        JOIN public.users u ON u.id = ur.user_id
       WHERE ur.role_id = v_approver_role_id
         AND ur.vendor_id IS NULL
         AND ur.outlet_id IS NULL
         AND u.status = 'active';

      IF v_target.status = 'active' AND v_active_approver_count <= 1 THEN
        RAISE EXCEPTION 'last_approver';
      END IF;

      DELETE FROM public.user_roles
       WHERE user_id = p_target_user_id
         AND role_id = v_approver_role_id
         AND vendor_id IS NULL
         AND outlet_id IS NULL;
      v_changed := true;
    END IF;

    -- Atomically revoke system Legacy Wallet Approver staff role assignments
    -- so a later base staff role cannot resurrect withdrawal approval power.
    UPDATE public.staff_role_assignments sra
       SET revoked_at = now()
      FROM public.staff_roles sr
     WHERE sra.role_id = sr.id
       AND sra.user_id = p_target_user_id
       AND sra.revoked_at IS NULL
       AND sr.is_system = TRUE
       AND (
         sr.name = 'Legacy Wallet Approver'
         OR EXISTS (
           SELECT 1
             FROM public.staff_role_permissions srp
             JOIN public.staff_permissions sp ON sp.id = srp.permission_id
            WHERE srp.role_id = sr.id
              AND sp.key = 'admin.withdrawal.approve'
         )
       );
    GET DIAGNOSTICS v_revoked_assignments = ROW_COUNT;
    IF v_revoked_assignments > 0 THEN
      v_changed := true;
    END IF;
  END IF;

  v_granted := p_action = 'grant';
  IF v_changed THEN
    INSERT INTO public.audit_logs(
      actor_id, action, entity_type, entity_id, before_data, after_data, note
    ) VALUES (
      v_actor_id,
      'wallet.approver_' || CASE WHEN v_granted THEN 'granted' ELSE 'revoked' END,
      'user',
      p_target_user_id,
      jsonb_build_object('approver', NOT v_granted),
      jsonb_build_object('approver', v_granted, 'reason_category', p_reason_category),
      btrim(p_note)
    );

    INSERT INTO public.notifications(
      user_id, type, title, body, link, category, metadata
    ) VALUES (
      p_target_user_id,
      CASE WHEN v_granted THEN 'wallet_approver_granted' ELSE 'wallet_approver_revoked' END,
      CASE WHEN v_granted THEN 'Wallet Approver access granted' ELSE 'Wallet Approver access revoked' END,
      CASE WHEN v_granted
        THEN 'You can now review wallet withdrawals.'
        ELSE 'Your Wallet Approver access has been revoked.'
      END,
      '/admin/withdrawals',
      'wallet',
      jsonb_build_object('actor_id', v_actor_id, 'reason_category', p_reason_category)
    );
  END IF;

  RETURN jsonb_build_object(
    'userId', p_target_user_id,
    'approver', v_granted,
    'action', p_action,
    'changed', v_changed
  );
END;
$function$;

-- Reconcile any orphaned active Legacy Wallet Approver assignments whose coarse
-- global approver role was already revoked earlier.
UPDATE public.staff_role_assignments sra
   SET revoked_at = now()
  FROM public.staff_roles sr
 WHERE sra.role_id = sr.id
   AND sra.revoked_at IS NULL
   AND sr.is_system = TRUE
   AND sr.name = 'Legacy Wallet Approver'
   AND NOT EXISTS (
     SELECT 1
       FROM public.user_roles ur
       JOIN public.roles r ON r.id = ur.role_id
      WHERE ur.user_id = sra.user_id
        AND ur.vendor_id IS NULL
        AND ur.outlet_id IS NULL
        AND r.name = 'approver'
   );

-- ============================================================================
-- 2. Align require_staff_jit_admin() step-up enforcement across all staff role
--    and module governance mutations
-- ============================================================================
CREATE OR REPLACE FUNCTION app_private.create_staff_role_with_modules(
  p_name text,
  p_description text,
  p_module_keys text[],
  p_reason text
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = 'public', 'pg_temp'
AS $function$
DECLARE
  v_actor UUID;
  v_role_id UUID;
  v_module_keys TEXT[];
  v_permission_keys TEXT[];
BEGIN
  PERFORM app_private.require_staff_jit_admin();
  v_actor := public.require_active_global_staff_super_admin();
  PERFORM public.validate_staff_reason(p_reason);
  IF p_name IS NULL OR char_length(BTRIM(p_name)) NOT BETWEEN 1 AND 100 THEN
    RAISE EXCEPTION 'staff_role_name_required';
  END IF;
  IF p_description IS NOT NULL AND char_length(BTRIM(p_description)) > 1000 THEN
    RAISE EXCEPTION 'staff_role_description_too_long';
  END IF;

  v_module_keys := public.validate_staff_module_keys(p_module_keys);

  INSERT INTO public.staff_roles (name, description, is_system, is_active, created_by)
  VALUES (BTRIM(p_name), NULLIF(BTRIM(p_description), ''), FALSE, TRUE, v_actor)
  RETURNING id INTO v_role_id;

  INSERT INTO public.staff_role_modules (role_id, module_id)
  SELECT v_role_id, module_row.id
    FROM public.staff_modules AS module_row
   WHERE module_row.key = ANY(v_module_keys);

  PERFORM public.sync_staff_role_permissions(v_role_id);

  SELECT COALESCE(array_agg(permission.key ORDER BY permission.key), ARRAY[]::TEXT[])
    INTO v_permission_keys
    FROM public.staff_role_permissions AS role_permission
    JOIN public.staff_permissions AS permission ON permission.id = role_permission.permission_id
   WHERE role_permission.role_id = v_role_id;

  INSERT INTO public.audit_logs (
    actor_id, action, entity_type, entity_id, before_data, after_data, note
  ) VALUES (
    v_actor,
    'staff.role.created',
    'staff_role',
    v_role_id,
    NULL,
    jsonb_build_object(
      'roleId', v_role_id,
      'moduleKeys', v_module_keys,
      'permissionKeys', v_permission_keys,
      'isSystem', FALSE,
      'isActive', TRUE
    ),
    BTRIM(p_reason)
  );

  RETURN v_role_id;
END;
$function$;

CREATE OR REPLACE FUNCTION app_private.assign_staff_role(
  p_role_id uuid,
  p_user_id uuid,
  p_reason text
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = 'public', 'pg_temp'
AS $function$
DECLARE
  v_actor UUID;
  v_role public.staff_roles%ROWTYPE;
  v_assignment_id UUID;
BEGIN
  PERFORM app_private.require_staff_jit_admin();
  v_actor := public.require_active_global_staff_super_admin();
  PERFORM public.validate_staff_reason(p_reason);
  IF p_role_id IS NULL OR p_user_id IS NULL THEN
    RAISE EXCEPTION 'staff_assignment_target_required';
  END IF;

  SELECT *
    INTO v_role
    FROM public.staff_roles
   WHERE id = p_role_id
   FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'staff_role_not_found'; END IF;
  IF v_role.is_system THEN RAISE EXCEPTION 'system_role_protected'; END IF;
  IF NOT v_role.is_active THEN RAISE EXCEPTION 'staff_role_inactive'; END IF;

  IF NOT EXISTS (
    SELECT 1
      FROM public.users AS target_user
     WHERE target_user.id = p_user_id
       AND target_user.status = 'active'
  ) THEN
    RAISE EXCEPTION 'staff_assignment_target_not_active';
  END IF;

  IF NOT EXISTS (
    SELECT 1
      FROM public.user_roles AS legacy_assignment
      JOIN public.roles AS legacy_role
        ON legacy_role.id = legacy_assignment.role_id
     WHERE legacy_assignment.user_id = p_user_id
       AND legacy_assignment.vendor_id IS NULL
       AND legacy_assignment.outlet_id IS NULL
       AND legacy_role.name IN ('admin', 'approver', 'super_admin')
  ) THEN
    RAISE EXCEPTION 'coarse_staff_role_required';
  END IF;

  INSERT INTO public.staff_role_assignments (role_id, user_id, assigned_by)
  VALUES (p_role_id, p_user_id, v_actor)
  RETURNING id INTO v_assignment_id;

  INSERT INTO public.audit_logs (
    actor_id, action, entity_type, entity_id, before_data, after_data, note
  ) VALUES (
    v_actor,
    'staff.role.assigned',
    'staff_role_assignment',
    v_assignment_id,
    NULL,
    jsonb_build_object('assignmentId', v_assignment_id, 'roleId', p_role_id, 'userId', p_user_id),
    BTRIM(p_reason)
  );

  RETURN v_assignment_id;
END;
$function$;

CREATE OR REPLACE FUNCTION app_private.revoke_staff_role_assignment(
  p_assignment_id uuid,
  p_reason text
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = 'public', 'pg_temp'
AS $function$
DECLARE
  v_actor UUID;
  v_assignment public.staff_role_assignments%ROWTYPE;
BEGIN
  PERFORM app_private.require_staff_jit_admin();
  v_actor := public.require_active_global_staff_super_admin();
  PERFORM public.validate_staff_reason(p_reason);

  SELECT *
    INTO v_assignment
    FROM public.staff_role_assignments
   WHERE id = p_assignment_id
   FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'staff_assignment_not_found'; END IF;
  IF v_assignment.revoked_at IS NOT NULL THEN
    RAISE EXCEPTION 'staff_assignment_already_revoked';
  END IF;

  IF EXISTS (
    SELECT 1
      FROM public.staff_roles AS staff_role
     WHERE staff_role.id = v_assignment.role_id
       AND staff_role.is_system
  ) THEN
    RAISE EXCEPTION 'system_role_protected';
  END IF;

  UPDATE public.staff_role_assignments
     SET revoked_at = now()
   WHERE id = p_assignment_id;

  INSERT INTO public.audit_logs (
    actor_id, action, entity_type, entity_id, before_data, after_data, note
  ) VALUES (
    v_actor,
    'staff.role.revoked',
    'staff_role_assignment',
    p_assignment_id,
    jsonb_build_object('assignmentId', p_assignment_id, 'roleId', v_assignment.role_id, 'userId', v_assignment.user_id, 'revoked', FALSE),
    jsonb_build_object('assignmentId', p_assignment_id, 'roleId', v_assignment.role_id, 'userId', v_assignment.user_id, 'revoked', TRUE),
    BTRIM(p_reason)
  );
END;
$function$;

CREATE OR REPLACE FUNCTION app_private.create_staff_module(
  p_key text,
  p_label text,
  p_label_key text,
  p_description text,
  p_section_key text,
  p_section_label text,
  p_section_label_key text,
  p_section_sort_order integer,
  p_href text,
  p_icon_key text,
  p_sort_order integer,
  p_permission_keys text[],
  p_group_key text,
  p_reason text
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = 'public', 'pg_temp'
AS $function$
DECLARE
  v_actor UUID;
  v_module_id UUID;
  v_permission_keys TEXT[];
  v_group public.staff_module_groups%ROWTYPE;
BEGIN
  PERFORM app_private.require_staff_jit_admin();
  v_actor := public.require_active_global_staff_super_admin();
  PERFORM public.validate_staff_reason(p_reason);
  v_permission_keys := public.validate_staff_permission_keys(p_permission_keys);

  IF p_key IS NULL OR p_key !~ '^[a-z][a-z0-9_]*$'
     OR p_label IS NULL OR char_length(BTRIM(p_label)) NOT BETWEEN 1 AND 100
     OR p_section_key IS NULL OR p_section_key !~ '^[a-z][a-z0-9_]*$'
     OR p_section_label IS NULL OR char_length(BTRIM(p_section_label)) NOT BETWEEN 1 AND 100
     OR p_href IS NULL OR p_href !~ '^/admin(?:/.*)?$' OR p_href ~ '[?#]'
     OR p_icon_key IS NULL OR p_icon_key !~ '^[a-z][a-z0-9-]*$'
     OR p_section_sort_order IS NULL OR p_sort_order IS NULL THEN
    RAISE EXCEPTION 'invalid_staff_module';
  END IF;

  IF p_group_key IS NOT NULL THEN
    SELECT * INTO v_group
      FROM public.staff_module_groups
     WHERE key = p_group_key AND is_active = TRUE;
    IF NOT FOUND THEN RAISE EXCEPTION 'staff_module_group_not_found'; END IF;
    IF v_group.is_system THEN RAISE EXCEPTION 'system_module_group_protected'; END IF;
  END IF;

  INSERT INTO public.staff_modules (
    key, label, label_key, description, section_key, section_label,
    section_label_key, section_sort_order, href, icon_key, sort_order,
    is_active, is_system, created_by
  ) VALUES (
    p_key, BTRIM(p_label), NULLIF(BTRIM(p_label_key), ''), NULLIF(BTRIM(p_description), ''),
    p_section_key, BTRIM(p_section_label), NULLIF(BTRIM(p_section_label_key), ''),
    p_section_sort_order, p_href, p_icon_key, p_sort_order, TRUE, FALSE, v_actor
  ) RETURNING id INTO v_module_id;

  INSERT INTO public.staff_module_permissions (module_id, permission_id)
  SELECT v_module_id, permission.id
    FROM public.staff_permissions AS permission
   WHERE permission.key = ANY(v_permission_keys);

  IF v_group.id IS NOT NULL THEN
    INSERT INTO public.staff_module_group_members (group_id, module_id)
    VALUES (v_group.id, v_module_id);
  END IF;

  INSERT INTO public.audit_logs (
    actor_id, action, entity_type, entity_id, before_data, after_data, note
  ) VALUES (
    v_actor,
    'staff.module.created',
    'staff_module',
    v_module_id,
    NULL,
    jsonb_build_object(
      'moduleKey', p_key,
      'href', p_href,
      'permissionKeys', v_permission_keys,
      'groupKey', p_group_key,
      'isActive', TRUE
    ),
    BTRIM(p_reason)
  );

  RETURN v_module_id;
END;
$function$;

CREATE OR REPLACE FUNCTION app_private.update_staff_module(
  p_module_id uuid,
  p_label text,
  p_label_key text,
  p_description text,
  p_section_key text,
  p_section_label text,
  p_section_label_key text,
  p_section_sort_order integer,
  p_href text,
  p_icon_key text,
  p_sort_order integer,
  p_permission_keys text[],
  p_group_key text,
  p_active boolean,
  p_reason text
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = 'public', 'pg_temp'
AS $function$
DECLARE
  v_actor UUID;
  v_module public.staff_modules%ROWTYPE;
  v_permission_keys TEXT[];
  v_sorted_permission_keys TEXT[];
  v_before_permission_keys TEXT[];
  v_before_group public.staff_module_groups%ROWTYPE;
  v_group public.staff_module_groups%ROWTYPE;
  v_role_id UUID;
BEGIN
  PERFORM app_private.require_staff_jit_admin();
  v_actor := public.require_active_global_staff_super_admin();
  PERFORM public.validate_staff_reason(p_reason);
  v_permission_keys := public.validate_staff_permission_keys(p_permission_keys);

  SELECT COALESCE(array_agg(permission_key ORDER BY permission_key), ARRAY[]::TEXT[])
    INTO v_sorted_permission_keys
    FROM unnest(v_permission_keys) AS permission_key;

  SELECT * INTO v_module
    FROM public.staff_modules
   WHERE id = p_module_id
   FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'staff_module_not_found'; END IF;

  IF p_label IS NULL OR char_length(BTRIM(p_label)) NOT BETWEEN 1 AND 100
     OR p_section_key IS NULL OR p_section_key !~ '^[a-z][a-z0-9_]*$'
     OR p_section_label IS NULL OR char_length(BTRIM(p_section_label)) NOT BETWEEN 1 AND 100
     OR p_href IS NULL OR p_href !~ '^/admin(?:/.*)?$' OR p_href ~ '[?#]'
     OR p_icon_key IS NULL OR p_icon_key !~ '^[a-z][a-z0-9-]*$'
     OR p_section_sort_order IS NULL OR p_sort_order IS NULL OR p_active IS NULL THEN
    RAISE EXCEPTION 'invalid_staff_module';
  END IF;

  SELECT module_group.* INTO v_before_group
    FROM public.staff_module_group_members AS member
    JOIN public.staff_module_groups AS module_group ON module_group.id = member.group_id
   WHERE member.module_id = p_module_id;

  IF v_before_group.is_system
     AND p_group_key IS DISTINCT FROM v_before_group.key THEN
    RAISE EXCEPTION 'system_module_group_protected';
  END IF;

  IF p_group_key IS NOT NULL THEN
    SELECT * INTO v_group
      FROM public.staff_module_groups
     WHERE key = p_group_key AND is_active = TRUE;
    IF NOT FOUND THEN RAISE EXCEPTION 'staff_module_group_not_found'; END IF;
    IF v_group.is_system AND v_group.key IS DISTINCT FROM v_before_group.key THEN
      RAISE EXCEPTION 'system_module_group_protected';
    END IF;
  END IF;

  SELECT COALESCE(array_agg(permission.key ORDER BY permission.key), ARRAY[]::TEXT[])
    INTO v_before_permission_keys
    FROM public.staff_module_permissions AS module_permission
    JOIN public.staff_permissions AS permission ON permission.id = module_permission.permission_id
   WHERE module_permission.module_id = p_module_id;

  IF v_module.is_system AND (
       p_href IS DISTINCT FROM v_module.href
    OR p_active IS DISTINCT FROM v_module.is_active
    OR p_group_key IS DISTINCT FROM v_before_group.key
    OR v_sorted_permission_keys IS DISTINCT FROM v_before_permission_keys
  ) THEN
    RAISE EXCEPTION 'system_module_protected';
  END IF;

  UPDATE public.staff_modules
     SET label = BTRIM(p_label),
         label_key = NULLIF(BTRIM(p_label_key), ''),
         description = NULLIF(BTRIM(p_description), ''),
         section_key = p_section_key,
         section_label = BTRIM(p_section_label),
         section_label_key = NULLIF(BTRIM(p_section_label_key), ''),
         section_sort_order = p_section_sort_order,
         href = CASE WHEN v_module.is_system THEN v_module.href ELSE p_href END,
         icon_key = p_icon_key,
         sort_order = p_sort_order,
         is_active = CASE WHEN v_module.is_system THEN v_module.is_active ELSE p_active END,
         updated_at = now()
   WHERE id = p_module_id;

  IF NOT v_module.is_system THEN
    DELETE FROM public.staff_module_permissions WHERE module_id = p_module_id;
    INSERT INTO public.staff_module_permissions (module_id, permission_id)
    SELECT p_module_id, permission.id
      FROM public.staff_permissions AS permission
     WHERE permission.key = ANY(v_sorted_permission_keys);

    IF COALESCE(v_before_group.is_system, FALSE) = FALSE THEN
      DELETE FROM public.staff_module_group_members WHERE module_id = p_module_id;
      IF v_group.id IS NOT NULL THEN
        INSERT INTO public.staff_module_group_members (group_id, module_id)
        VALUES (v_group.id, p_module_id);
      END IF;
    END IF;

    FOR v_role_id IN
      SELECT DISTINCT role_id FROM public.staff_role_modules WHERE module_id = p_module_id
    LOOP
      PERFORM public.sync_staff_role_permissions(v_role_id);
    END LOOP;
  END IF;

  INSERT INTO public.audit_logs (
    actor_id, action, entity_type, entity_id, before_data, after_data, note
  ) VALUES (
    v_actor,
    'staff.module.updated',
    'staff_module',
    p_module_id,
    jsonb_build_object(
      'href', v_module.href,
      'permissionKeys', v_before_permission_keys,
      'groupKey', v_before_group.key,
      'isActive', v_module.is_active
    ),
    jsonb_build_object(
      'href', CASE WHEN v_module.is_system THEN v_module.href ELSE p_href END,
      'permissionKeys', CASE WHEN v_module.is_system THEN v_before_permission_keys ELSE v_sorted_permission_keys END,
      'groupKey', CASE WHEN v_module.is_system THEN v_before_group.key ELSE p_group_key END,
      'isActive', CASE WHEN v_module.is_system THEN v_module.is_active ELSE p_active END
    ),
    BTRIM(p_reason)
  );
END;
$function$;

-- ============================================================================
-- 3. Non-forgeable KYC evidence provenance (app_private.kyc_evidence_views)
-- ============================================================================
CREATE TABLE IF NOT EXISTS app_private.kyc_evidence_views (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  audit_log_id uuid NOT NULL UNIQUE REFERENCES public.audit_logs(id),
  ticket_id uuid NOT NULL UNIQUE REFERENCES app_private.kyc_service_operation_tickets(id),
  actor_id uuid NOT NULL,
  session_id uuid NOT NULL,
  submission_id uuid NOT NULL REFERENCES public.kyc_submissions(id),
  evidence_revision text NOT NULL,
  view_kind text NOT NULL CHECK (view_kind IN ('document', 'liveness')),
  side text NULL CHECK (side IN ('front', 'back')),
  challenge_id uuid NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT kyc_evidence_views_kind_fields_check CHECK (
    (view_kind = 'document' AND side IN ('front', 'back') AND challenge_id IS NULL)
    OR (view_kind = 'liveness' AND side IS NULL AND challenge_id IS NOT NULL)
  )
);

CREATE INDEX IF NOT EXISTS kyc_evidence_views_lookup_idx
  ON app_private.kyc_evidence_views (submission_id, actor_id, session_id, evidence_revision, view_kind);

REVOKE ALL ON TABLE app_private.kyc_evidence_views FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT ON TABLE app_private.kyc_evidence_views TO service_role;

CREATE OR REPLACE FUNCTION public.get_kyc_document_view_v3(
  p_submission_id uuid,
  p_side text,
  p_ticket_id uuid,
  p_review_version bigint,
  p_evidence_revision text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = 'public', 'app_private', 'pg_temp'
AS $function$
DECLARE
  v_actor uuid;
  v_session_id uuid;
  v_path text;
  v_audit_id uuid;
BEGIN
  v_actor := app_private.consume_kyc_service_operation_ticket(
    p_ticket_id, p_submission_id, 'document.view', p_review_version, p_evidence_revision, p_side, NULL
  );
  IF p_side NOT IN ('front', 'back') THEN RAISE EXCEPTION 'invalid_document_side'; END IF;

  SELECT session_id INTO v_session_id
    FROM app_private.kyc_service_operation_tickets
   WHERE id = p_ticket_id;

  SELECT storage_path INTO v_path
    FROM public.kyc_submission_documents
   WHERE submission_id = p_submission_id AND side = p_side AND purge_claimed_at IS NULL;
  IF NOT FOUND THEN RAISE EXCEPTION 'document_not_found'; END IF;

  INSERT INTO public.audit_logs(actor_id, action, entity_type, entity_id, after_data)
  VALUES (
    v_actor,
    'kyc.document_viewed',
    'kyc_submission',
    p_submission_id,
    jsonb_build_object('submission_id', p_submission_id, 'side', p_side, 'evidence_revision', p_evidence_revision)
  ) RETURNING id INTO v_audit_id;

  INSERT INTO app_private.kyc_evidence_views(
    audit_log_id, ticket_id, actor_id, session_id, submission_id, evidence_revision, view_kind, side
  ) VALUES (
    v_audit_id, p_ticket_id, v_actor, v_session_id, p_submission_id, p_evidence_revision, 'document', p_side
  );

  PERFORM app_private.check_kyc_document_access(v_actor);
  RETURN jsonb_build_object('storage_path', v_path, 'access_id', v_audit_id);
END;
$function$;

CREATE OR REPLACE FUNCTION public.get_kyc_liveness_video_view_v1(
  p_submission_id uuid,
  p_ticket_id uuid,
  p_review_version bigint,
  p_evidence_revision text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = 'public', 'app_private', 'pg_temp'
AS $function$
DECLARE
  v_actor uuid;
  v_session_id uuid;
  v_row app_private.kyc_liveness_challenges%ROWTYPE;
  v_audit_id uuid;
BEGIN
  v_actor := app_private.consume_kyc_service_operation_ticket(
    p_ticket_id, p_submission_id, 'liveness.view', p_review_version, p_evidence_revision, NULL, NULL, NULL
  );

  SELECT session_id INTO v_session_id
    FROM app_private.kyc_service_operation_tickets
   WHERE id = p_ticket_id;

  SELECT *
    INTO v_row
    FROM app_private.kyc_liveness_challenges
   WHERE submission_id = p_submission_id
     AND status = 'bound'
     AND storage_path IS NOT NULL
     AND purge_claimed_at IS NULL
     AND purged_at IS NULL;
  IF NOT FOUND THEN RAISE EXCEPTION 'liveness_video_not_found'; END IF;

  INSERT INTO public.audit_logs(actor_id, action, entity_type, entity_id, after_data)
  VALUES (
    v_actor,
    'kyc.liveness_video_viewed',
    'kyc_submission',
    p_submission_id,
    jsonb_build_object(
      'submission_id', p_submission_id,
      'challenge_id', v_row.id,
      'evidence_revision', p_evidence_revision
    )
  ) RETURNING id INTO v_audit_id;

  INSERT INTO app_private.kyc_evidence_views(
    audit_log_id, ticket_id, actor_id, session_id, submission_id, evidence_revision, view_kind, challenge_id
  ) VALUES (
    v_audit_id, p_ticket_id, v_actor, v_session_id, p_submission_id, p_evidence_revision, 'liveness', v_row.id
  );

  PERFORM app_private.check_kyc_document_access(v_actor);

  RETURN jsonb_build_object(
    'storage_path', v_row.storage_path,
    'mime_type', v_row.mime_type,
    'byte_size', v_row.byte_size,
    'challenge_id', v_row.id,
    'access_id', v_audit_id
  );
END;
$function$;

CREATE OR REPLACE FUNCTION app_private.stage_kyc_identity_confirmation_v2(
  p_expected_actor_id uuid,
  p_expected_session_id uuid,
  p_submission_id uuid,
  p_review_version bigint,
  p_evidence_revision text,
  p_actual_document_type text,
  p_issuer_country text,
  p_identifier_kind text,
  p_confirmed_holder_name text,
  p_confirmed_number_hmac text,
  p_source text,
  p_observation_id uuid,
  p_document_access_refs uuid[],
  p_reason_code text,
  p_reason_detail text,
  p_risk_level text,
  p_purpose text,
  p_ttl_seconds integer,
  p_liveness_access_ref uuid DEFAULT NULL::uuid,
  p_liveness_verified boolean DEFAULT false
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = 'public', 'app_private', 'pg_temp'
AS $function$
DECLARE
  v_id uuid;
  v_case public.kyc_submissions%ROWTYPE;
  v_ttl integer;
  v_required_count integer;
  v_viewed_count integer;
  v_liveness_challenge_id uuid := NULL;
BEGIN
  IF auth.role() <> 'service_role' THEN RAISE EXCEPTION 'service_role_required'; END IF;
  SELECT confirmation_ttl_seconds INTO v_ttl FROM app_private.kyc_identity_control WHERE singleton;
  IF v_ttl IS NULL OR p_ttl_seconds IS DISTINCT FROM v_ttl THEN RAISE EXCEPTION 'confirmation_ttl_unconfigured'; END IF;
  SELECT * INTO v_case FROM public.kyc_submissions WHERE id = p_submission_id FOR UPDATE;
  IF NOT FOUND OR v_case.status <> 'pending' OR v_case.review_version <> p_review_version THEN RAISE EXCEPTION 'kyc_case_changed'; END IF;
  IF app_private.kyc_evidence_revision(p_submission_id) IS DISTINCT FROM p_evidence_revision THEN RAISE EXCEPTION 'kyc_evidence_changed'; END IF;

  v_required_count := CASE WHEN v_case.document_type = 'passport' THEN 1 ELSE 2 END;
  SELECT count(DISTINCT v.side)
    INTO v_viewed_count
    FROM app_private.kyc_evidence_views v
    JOIN public.audit_logs a ON a.id = v.audit_log_id
   WHERE v.audit_log_id = ANY(coalesce(p_document_access_refs, '{}'))
     AND v.actor_id = p_expected_actor_id
     AND v.session_id = p_expected_session_id
     AND v.submission_id = p_submission_id
     AND v.evidence_revision = p_evidence_revision
     AND v.view_kind = 'document'
     AND v.side IN ('front', 'back')
     AND (v_case.document_type <> 'passport' OR v.side = 'front')
     AND a.actor_id = p_expected_actor_id
     AND a.action = 'kyc.document_viewed'
     AND a.entity_type = 'kyc_submission'
     AND a.entity_id = p_submission_id;
  IF cardinality(coalesce(p_document_access_refs, '{}')) <> v_required_count OR v_viewed_count <> v_required_count THEN
    RAISE EXCEPTION 'kyc_document_review_evidence_required';
  END IF;

  IF v_case.liveness_required THEN
    IF NOT coalesce(p_liveness_verified, false) OR p_liveness_access_ref IS NULL THEN
      RAISE EXCEPTION 'kyc_liveness_review_evidence_required';
    END IF;
    SELECT c.id
      INTO v_liveness_challenge_id
      FROM app_private.kyc_liveness_challenges c
     WHERE c.submission_id = p_submission_id
       AND c.status = 'bound'
       AND c.purge_claimed_at IS NULL
       AND c.purged_at IS NULL;
    IF NOT FOUND THEN RAISE EXCEPTION 'kyc_liveness_review_evidence_required'; END IF;

    IF NOT EXISTS (
      SELECT 1
        FROM app_private.kyc_evidence_views v
        JOIN public.audit_logs a ON a.id = v.audit_log_id
       WHERE v.audit_log_id = p_liveness_access_ref
         AND v.actor_id = p_expected_actor_id
         AND v.session_id = p_expected_session_id
         AND v.submission_id = p_submission_id
         AND v.evidence_revision = p_evidence_revision
         AND v.view_kind = 'liveness'
         AND v.challenge_id = v_liveness_challenge_id
         AND a.actor_id = p_expected_actor_id
         AND a.action = 'kyc.liveness_video_viewed'
         AND a.entity_type = 'kyc_submission'
         AND a.entity_id = p_submission_id
    ) THEN
      RAISE EXCEPTION 'kyc_liveness_review_evidence_required';
    END IF;
  END IF;

  IF p_purpose = 'primary'
     AND v_case.assigned_to IS DISTINCT FROM p_expected_actor_id
     AND NOT EXISTS (
       SELECT 1
       FROM public.users u
       JOIN public.user_roles ur ON ur.user_id = u.id
       JOIN public.roles r ON r.id = ur.role_id
       WHERE u.id = p_expected_actor_id
         AND u.status = 'active'
         AND r.name = 'super_admin'
         AND ur.vendor_id IS NULL
         AND ur.outlet_id IS NULL
     ) THEN
    RAISE EXCEPTION 'kyc_not_assigned';
  END IF;
  IF p_purpose = 'independent_second' AND NOT EXISTS (
    SELECT 1 FROM app_private.kyc_review_countersign_authorizations a
     WHERE a.submission_id = p_submission_id
       AND a.review_version = p_review_version
       AND a.evidence_revision = p_evidence_revision
       AND a.secondary_actor_id = p_expected_actor_id
       AND a.primary_actor_id <> p_expected_actor_id
       AND a.expires_at > clock_timestamp()
       AND (
         a.primary_actor_id = v_case.assigned_to
         OR EXISTS (
           SELECT 1
           FROM public.users u
           JOIN public.user_roles ur ON ur.user_id = u.id
           JOIN public.roles r ON r.id = ur.role_id
           WHERE u.id = a.primary_actor_id
             AND u.status = 'active'
             AND r.name = 'super_admin'
             AND ur.vendor_id IS NULL
             AND ur.outlet_id IS NULL
         )
       )
  ) THEN
    RAISE EXCEPTION 'kyc_countersign_not_authorized';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM auth.sessions s WHERE s.id = p_expected_session_id AND s.user_id = p_expected_actor_id AND (s.not_after IS NULL OR s.not_after > clock_timestamp())
  ) OR NOT public.has_staff_permission(p_expected_actor_id, 'admin.kyc.review') THEN
    RAISE EXCEPTION 'reviewer_session_unavailable';
  END IF;
  IF p_source = 'manual' AND (
    p_reason_code IS NULL OR p_reason_code NOT IN (
      'ocr_number_mismatch', 'ocr_name_mismatch', 'ocr_unavailable', 'ocr_unreadable',
      'ocr_source_unavailable', 'ocr_viz_incomplete', 'ocr_transcription_error',
      'legacy_resolution', 'identity_replacement'
    )
  ) THEN
    RAISE EXCEPTION 'kyc_manual_reason_required';
  END IF;

  INSERT INTO app_private.kyc_review_confirmations(
    expected_actor_id, expected_session_id, submission_id, review_version, evidence_revision,
    actual_document_type, issuer_country, identifier_kind, confirmed_holder_name, confirmed_number_hmac,
    hash_version, source, observation_id, document_access_refs, reason_code, reason_detail, risk_level,
    purpose, expires_at, liveness_access_ref, liveness_challenge_id, liveness_verified
  )
  VALUES (
    p_expected_actor_id, p_expected_session_id, p_submission_id, p_review_version, p_evidence_revision,
    p_actual_document_type, upper(p_issuer_country), p_identifier_kind, btrim(p_confirmed_holder_name), p_confirmed_number_hmac,
    'hmac_sha256_v1', p_source, p_observation_id, coalesce(p_document_access_refs, '{}'), p_reason_code,
    nullif(btrim(p_reason_detail), ''), p_risk_level, p_purpose, clock_timestamp() + make_interval(secs => p_ttl_seconds),
    CASE WHEN v_case.liveness_required THEN p_liveness_access_ref ELSE NULL END,
    v_liveness_challenge_id,
    CASE WHEN v_case.liveness_required THEN true ELSE false END
  )
  ON CONFLICT (submission_id, review_version, evidence_revision, purpose, expected_actor_id) WHERE purpose <> 'resolution'
  DO UPDATE SET
    expected_session_id = EXCLUDED.expected_session_id,
    actor_id = NULL,
    session_id = NULL,
    attested_aal = NULL,
    attested_at = NULL,
    consumed_at = NULL,
    consumed_xid = NULL,
    invalidated_at = NULL,
    actual_document_type = EXCLUDED.actual_document_type,
    issuer_country = EXCLUDED.issuer_country,
    identifier_kind = EXCLUDED.identifier_kind,
    confirmed_holder_name = EXCLUDED.confirmed_holder_name,
    confirmed_number_hmac = EXCLUDED.confirmed_number_hmac,
    source = EXCLUDED.source,
    observation_id = EXCLUDED.observation_id,
    document_access_refs = EXCLUDED.document_access_refs,
    reason_code = EXCLUDED.reason_code,
    reason_detail = EXCLUDED.reason_detail,
    risk_level = EXCLUDED.risk_level,
    expires_at = EXCLUDED.expires_at,
    liveness_access_ref = EXCLUDED.liveness_access_ref,
    liveness_challenge_id = EXCLUDED.liveness_challenge_id,
    liveness_verified = EXCLUDED.liveness_verified
  RETURNING id INTO v_id;

  RETURN v_id;
END;
$function$;

CREATE OR REPLACE FUNCTION app_private.stage_kyc_resolution_confirmation(
  p_expected_actor_id uuid,
  p_expected_session_id uuid,
  p_resolution_id uuid,
  p_expected_version bigint,
  p_actor_role text,
  p_document_access_refs uuid[],
  p_actual_document_type text,
  p_issuer_country text,
  p_identifier_kind text,
  p_holder_name text,
  p_number_hmac text,
  p_reason_detail text,
  p_ttl_seconds integer
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = 'public', 'app_private', 'auth', 'pg_temp'
AS $function$
DECLARE
  v_resolution app_private.kyc_identity_resolutions%ROWTYPE;
  v_case public.kyc_submissions%ROWTYPE;
  v_auth app_private.kyc_identity_resolution_authorizations%ROWTYPE;
  v_revision text;
  v_ttl integer;
  v_id uuid;
BEGIN
  IF auth.role() <> 'service_role' OR p_actor_role NOT IN ('primary', 'independent_second') THEN
    RAISE EXCEPTION 'service_role_required';
  END IF;
  SELECT * INTO v_resolution FROM app_private.kyc_identity_resolutions
   WHERE id = p_resolution_id AND version = p_expected_version AND status = 'second_review';
  IF NOT FOUND THEN RAISE EXCEPTION 'kyc_identity_resolution_changed'; END IF;
  SELECT * INTO v_case FROM public.kyc_submissions
   WHERE id = v_resolution.related_case_id AND status = 'pending' FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'kyc_case_changed'; END IF;
  SELECT * INTO v_resolution FROM app_private.kyc_identity_resolutions
   WHERE id = p_resolution_id AND version = p_expected_version AND status = 'second_review' FOR UPDATE;
  IF NOT FOUND OR v_case.review_version IS DISTINCT FROM (v_resolution.proposal->>'case_version')::bigint THEN
    RAISE EXCEPTION 'kyc_identity_resolution_changed';
  END IF;
  SELECT confirmation_ttl_seconds INTO v_ttl FROM app_private.kyc_identity_control WHERE singleton;
  IF v_ttl IS NULL OR p_ttl_seconds IS DISTINCT FROM v_ttl THEN RAISE EXCEPTION 'confirmation_ttl_unconfigured'; END IF;
  SELECT * INTO v_auth FROM app_private.kyc_identity_resolution_authorizations
   WHERE resolution_id = p_resolution_id
     AND resolution_version = p_expected_version
     AND proposal_digest = v_resolution.proposal_digest
     AND expires_at > clock_timestamp();
  IF NOT FOUND OR v_auth.primary_actor_id <> v_resolution.primary_actor_id
     OR v_auth.secondary_actor_id <> v_resolution.secondary_actor_id
     OR p_expected_actor_id = ANY(v_resolution.affected_owner_ids) THEN
    RAISE EXCEPTION 'kyc_identity_resolution_reviewer_invalid';
  END IF;
  IF (p_actor_role = 'primary' AND p_expected_actor_id <> v_resolution.primary_actor_id)
     OR (p_actor_role = 'independent_second' AND p_expected_actor_id <> v_resolution.secondary_actor_id) THEN
    RAISE EXCEPTION 'kyc_identity_resolution_reviewer_invalid';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM auth.sessions s WHERE s.id = p_expected_session_id AND s.user_id = p_expected_actor_id
      AND (s.not_after IS NULL OR s.not_after > clock_timestamp())
  ) OR NOT public.has_staff_permission(p_expected_actor_id, 'admin.kyc.review')
    OR NOT EXISTS (
      SELECT 1 FROM public.staff_role_assignments a
      JOIN public.staff_roles r ON r.id = a.role_id AND r.is_active
      JOIN public.staff_role_permissions rp ON rp.role_id = r.id
      JOIN public.staff_permissions p ON p.id = rp.permission_id
      WHERE a.user_id = p_expected_actor_id AND a.revoked_at IS NULL AND p.key = 'admin.kyc.resolve_identity'
    ) THEN
    RAISE EXCEPTION 'kyc_identity_resolution_reviewer_invalid';
  END IF;
  IF p_actor_role = 'primary' AND v_case.assigned_to IS DISTINCT FROM p_expected_actor_id THEN
    RAISE EXCEPTION 'kyc_not_assigned';
  END IF;
  v_revision := app_private.kyc_evidence_revision(v_case.id);
  IF v_revision IS DISTINCT FROM v_resolution.proposal->>'evidence_revision'
     OR v_case.review_version <> (v_resolution.proposal->>'case_version')::bigint THEN
    RAISE EXCEPTION 'kyc_evidence_changed';
  END IF;
  IF cardinality(coalesce(p_document_access_refs, '{}')) <> 2 OR (
    SELECT count(DISTINCT v.side)
      FROM app_private.kyc_evidence_views v
      JOIN public.audit_logs a ON a.id = v.audit_log_id
     WHERE v.audit_log_id = ANY(p_document_access_refs)
       AND v.actor_id = p_expected_actor_id
       AND v.session_id = p_expected_session_id
       AND v.submission_id = v_case.id
       AND v.evidence_revision = v_revision
       AND v.view_kind = 'document'
       AND v.side IN ('front', 'back')
       AND a.actor_id = p_expected_actor_id
       AND a.action = 'kyc.document_viewed'
       AND a.entity_type = 'kyc_submission'
       AND a.entity_id = v_case.id
  ) <> 2 THEN
    RAISE EXCEPTION 'kyc_document_review_evidence_required';
  END IF;
  IF p_number_hmac IS DISTINCT FROM v_case.ic_hash OR p_holder_name IS DISTINCT FROM v_case.legal_name_snapshot
     OR p_actual_document_type IS DISTINCT FROM v_case.document_type OR p_identifier_kind <> 'my_ic'
     OR upper(p_issuer_country) <> 'MY' OR p_actual_document_type NOT IN ('national_id', 'driving_license')
     OR length(btrim(coalesce(p_reason_detail, ''))) < 10 OR length(coalesce(p_reason_detail, '')) > 500 THEN
    RAISE EXCEPTION 'kyc_identity_resolution_evidence_mismatch';
  END IF;
  INSERT INTO app_private.kyc_review_confirmations(
    expected_actor_id, expected_session_id, submission_id, review_version, evidence_revision,
    actual_document_type, issuer_country, identifier_kind, confirmed_holder_name, confirmed_number_hmac,
    hash_version, source, document_access_refs, reason_code, reason_detail, risk_level, purpose,
    resolution_id, resolution_version, proposal_digest, resolution_actor_role, expires_at
  )
  VALUES (
    p_expected_actor_id, p_expected_session_id, v_case.id, v_case.review_version, v_revision,
    p_actual_document_type, 'MY', 'my_ic', btrim(p_holder_name), p_number_hmac, 'hmac_sha256_v1', 'manual',
    p_document_access_refs, v_resolution.reason_code, btrim(p_reason_detail), 'high', 'resolution',
    p_resolution_id, p_expected_version, v_resolution.proposal_digest, p_actor_role,
    least(clock_timestamp() + make_interval(secs => p_ttl_seconds), v_auth.expires_at)
  )
  ON CONFLICT (resolution_id, resolution_version, proposal_digest, resolution_actor_role, expected_actor_id) WHERE purpose = 'resolution'
  DO UPDATE SET
    expected_session_id = EXCLUDED.expected_session_id,
    actor_id = NULL,
    session_id = NULL,
    attested_aal = NULL,
    attested_at = NULL,
    actual_document_type = EXCLUDED.actual_document_type,
    issuer_country = EXCLUDED.issuer_country,
    identifier_kind = EXCLUDED.identifier_kind,
    confirmed_holder_name = EXCLUDED.confirmed_holder_name,
    confirmed_number_hmac = EXCLUDED.confirmed_number_hmac,
    document_access_refs = EXCLUDED.document_access_refs,
    reason_detail = EXCLUDED.reason_detail,
    created_at = clock_timestamp(),
    expires_at = EXCLUDED.expires_at,
    consumed_at = NULL,
    consumed_xid = NULL,
    invalidated_at = NULL
  RETURNING id INTO v_id;
  RETURN v_id;
END;
$function$;

-- ============================================================================
-- 4. Revoke generic authenticated audit/notification writers and expose
--    service_role-only validated RPCs for lib/audit.ts
-- ============================================================================
REVOKE ALL ON FUNCTION public.record_audit_and_notify(character varying, character varying, uuid, jsonb, jsonb, text, jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION app_private.record_audit_and_notify(character varying, character varying, uuid, jsonb, jsonb, text, jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.send_notification(uuid, character varying, character varying, text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION app_private.send_notification(uuid, character varying, character varying, text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.send_notification_with_metadata(uuid, character varying, character varying, text, text, jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION app_private.send_notification_with_metadata(uuid, character varying, character varying, text, text, jsonb) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.send_server_notification(
  p_actor_id uuid,
  p_user_id uuid,
  p_type character varying,
  p_title character varying,
  p_body text DEFAULT NULL,
  p_link text DEFAULT NULL,
  p_metadata jsonb DEFAULT NULL
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = 'public', 'pg_temp'
AS $function$
DECLARE
  v_link text;
  v_vendor_name text;
  v_metadata jsonb := '{}'::jsonb;
  v_new_id uuid;
BEGIN
  IF auth.role() <> 'service_role' THEN
    RAISE EXCEPTION 'service_role_required' USING ERRCODE = '42501';
  END IF;
  IF p_actor_id IS NULL OR p_user_id IS NULL OR NULLIF(btrim(p_type), '') IS NULL OR NULLIF(btrim(p_title), '') IS NULL THEN
    RAISE EXCEPTION 'notification_input_invalid' USING ERRCODE = '22023';
  END IF;
  IF length(p_type) > 100 OR length(p_title) > 255 OR (p_body IS NOT NULL AND length(p_body) > 2000) THEN
    RAISE EXCEPTION 'notification_input_too_long' USING ERRCODE = '22023';
  END IF;

  v_link := NULLIF(btrim(p_link), '');
  IF v_link IS NOT NULL AND (v_link !~ '^/(?:[^/]|$)' OR length(v_link) > 1000) THEN
    RAISE EXCEPTION 'notification_link_invalid' USING ERRCODE = '22023';
  END IF;

  IF p_metadata IS NOT NULL THEN
    IF p_type NOT IN ('vendor_approved', 'vendor_information_requested', 'vendor_rejected', 'vendor_suspended', 'vendor_unsuspended')
       OR jsonb_typeof(p_metadata) <> 'object'
       OR (p_metadata - 'vendorName') <> '{}'::jsonb
       OR jsonb_typeof(p_metadata->'vendorName') <> 'string' THEN
      RAISE EXCEPTION 'notification_metadata_invalid' USING ERRCODE = '22023';
    END IF;
    v_vendor_name := btrim(p_metadata->>'vendorName');
    IF length(v_vendor_name) NOT BETWEEN 1 AND 255 THEN
      RAISE EXCEPTION 'notification_metadata_invalid' USING ERRCODE = '22023';
    END IF;
    v_metadata := jsonb_build_object('vendorName', v_vendor_name);
  END IF;

  INSERT INTO public.notifications (user_id, type, title, body, link, metadata)
  VALUES (p_user_id, btrim(p_type), btrim(p_title), p_body, v_link, v_metadata)
  RETURNING id INTO v_new_id;

  RETURN v_new_id;
END;
$function$;

REVOKE ALL ON FUNCTION public.send_server_notification(uuid, uuid, character varying, character varying, text, text, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.send_server_notification(uuid, uuid, character varying, character varying, text, text, jsonb) TO service_role;

CREATE OR REPLACE FUNCTION public.record_server_audit_and_notify(
  p_actor_id uuid,
  p_action character varying,
  p_entity_type character varying,
  p_entity_id uuid,
  p_before_data jsonb DEFAULT NULL,
  p_after_data jsonb DEFAULT NULL,
  p_note text DEFAULT NULL,
  p_notifications jsonb DEFAULT '[]'::jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = 'public', 'pg_temp'
AS $function$
DECLARE
  v_audit_id uuid;
  v_notif jsonb;
  v_recipient uuid;
  v_notif_count integer := 0;
  v_notif_ids uuid[] := ARRAY[]::uuid[];
  v_new_id uuid;
BEGIN
  IF auth.role() <> 'service_role' THEN
    RAISE EXCEPTION 'service_role_required' USING ERRCODE = '42501';
  END IF;
  IF p_actor_id IS NULL
     OR NULLIF(btrim(p_action), '') IS NULL
     OR NULLIF(btrim(p_entity_type), '') IS NULL
     OR p_entity_id IS NULL THEN
    RAISE EXCEPTION 'audit_input_invalid' USING ERRCODE = '22023';
  END IF;
  IF length(p_action) > 120
     OR length(p_entity_type) > 120
     OR (p_note IS NOT NULL AND length(p_note) > 2000)
     OR (p_before_data IS NOT NULL AND pg_column_size(p_before_data) > 32768)
     OR (p_after_data IS NOT NULL AND pg_column_size(p_after_data) > 32768) THEN
    RAISE EXCEPTION 'audit_payload_too_large' USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.audit_logs (actor_id, action, entity_type, entity_id, before_data, after_data, note)
  VALUES (p_actor_id, btrim(p_action), btrim(p_entity_type), p_entity_id, p_before_data, p_after_data, p_note)
  RETURNING id INTO v_audit_id;

  FOR v_notif IN SELECT * FROM jsonb_array_elements(coalesce(p_notifications, '[]'::jsonb))
  LOOP
    v_recipient := (v_notif->>'user_id')::uuid;
    v_new_id := public.send_server_notification(
      p_actor_id,
      v_recipient,
      (v_notif->>'type')::character varying,
      (v_notif->>'title')::character varying,
      v_notif->>'body',
      v_notif->>'link',
      CASE WHEN v_notif ? 'metadata' AND jsonb_typeof(v_notif->'metadata') = 'object' AND (v_notif->'metadata') <> '{}'::jsonb
        THEN v_notif->'metadata'
        ELSE NULL
      END
    );
    v_notif_ids := array_append(v_notif_ids, v_new_id);
    v_notif_count := v_notif_count + 1;
  END LOOP;

  RETURN jsonb_build_object(
    'audit_id', v_audit_id,
    'notification_ids', v_notif_ids,
    'notification_count', v_notif_count
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.record_server_audit_and_notify(uuid, character varying, character varying, uuid, jsonb, jsonb, text, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_server_audit_and_notify(uuid, character varying, character varying, uuid, jsonb, jsonb, text, jsonb) TO service_role;

NOTIFY pgrst, 'reload schema';
