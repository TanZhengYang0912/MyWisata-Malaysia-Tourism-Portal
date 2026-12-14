-- Harden RBAC governance boundaries:
-- 1. Protect built-in is_system staff modules from route, permission, group, or active-flag changes.
-- 2. Restrict wallet approver grants to existing active global internal staff/admin accounts.
-- 3. Restore has_staff_permission('admin.chatbot.manage') in save_chatbot_kb_revision after 20261116125637.
-- 4. Align admin_conduct_flags, chat_reports, and chat_report_bans RLS policies with has_staff_permission.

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
) RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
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

REVOKE ALL ON FUNCTION app_private.update_staff_module(uuid, text, text, text, text, text, text, integer, text, text, integer, text[], text, boolean, text) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION app_private.update_staff_module(uuid, text, text, text, text, text, text, integer, text, text, integer, text[], text, boolean, text) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION app_private.manage_wallet_approver(
  p_target_user_id uuid,
  p_action text,
  p_reason_category text,
  p_note text
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_actor_id UUID := auth.uid();
  v_approver_role_id INTEGER;
  v_super_admin_role_id INTEGER;
  v_target public.users%ROWTYPE;
  v_existing_id UUID;
  v_active_approver_count INTEGER;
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

  -- One transaction-wide governance lock covers different target rows too.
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
  ELSIF p_action = 'revoke' AND v_existing_id IS NOT NULL THEN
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

REVOKE ALL ON FUNCTION app_private.manage_wallet_approver(uuid, text, text, text) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION app_private.manage_wallet_approver(uuid, text, text, text) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.save_chatbot_kb_revision(
  p_document_id uuid,
  p_author_id uuid,
  p_title text,
  p_body text,
  p_keywords text[],
  p_category text,
  p_source_refs jsonb,
  p_expected_content_version bigint,
  p_operation_id uuid
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
DECLARE
  v_document public.chatbot_kb_documents%ROWTYPE;
  v_revision public.chatbot_kb_revisions%ROWTYPE;
  v_document_id uuid := p_document_id;
  v_document_keywords text[];
  v_revision_keywords text[];
  v_input_keywords text[];
  v_hash text;
BEGIN
  IF auth.role() <> 'service_role' THEN RAISE EXCEPTION 'service_role_required'; END IF;
  IF p_author_id IS NULL OR NOT coalesce(public.has_staff_permission(p_author_id, 'admin.chatbot.manage'), false) THEN
    RAISE EXCEPTION 'chatbot_kb_author_super_admin_required';
  END IF;
  IF p_title IS NULL OR btrim(p_title) = '' OR p_body IS NULL OR btrim(p_body) = ''
     OR p_expected_content_version IS NULL OR p_expected_content_version < 0
     OR p_source_refs IS NULL OR jsonb_typeof(p_source_refs) <> 'array' THEN
    RAISE EXCEPTION 'chatbot_kb_revision_invalid';
  END IF;

  SELECT ARRAY(
    SELECT lower(btrim(keyword.value))
      FROM unnest(coalesce(p_keywords, ARRAY[]::text[])) AS keyword(value)
     ORDER BY lower(btrim(keyword.value))
  ) INTO v_input_keywords;

  v_hash := encode(extensions.digest(
    convert_to(btrim(p_title) || E'\n' || btrim(p_body) || E'\n' || array_to_string(coalesce(p_keywords, '{}'), E'\n') || E'\n' || coalesce(p_category, '') || E'\n' || p_source_refs::text, 'UTF8'),
    'sha256'
  ), 'hex');

  IF v_document_id IS NULL THEN
    IF p_operation_id IS NULL THEN RAISE EXCEPTION 'chatbot_kb_operation_required'; END IF;
    SELECT * INTO v_revision FROM public.chatbot_kb_revisions WHERE creation_operation_id = p_operation_id;
    IF FOUND THEN
      IF v_revision.revision_hash <> v_hash OR v_revision.author_id <> p_author_id THEN RAISE EXCEPTION 'chatbot_kb_revision_conflict'; END IF;
      RETURN jsonb_build_object('documentId', v_revision.document_id, 'revisionId', v_revision.id, 'changed', false, 'contentVersion', v_revision.base_content_version);
    END IF;
  END IF;

  IF v_document_id IS NULL THEN
    IF p_expected_content_version <> 0 THEN RAISE EXCEPTION 'chatbot_kb_revision_conflict'; END IF;
    INSERT INTO public.chatbot_kb_documents(title, body, keywords, category, is_active, content_version, embedding_version)
    VALUES (p_title, p_body, coalesce(p_keywords, '{}'), p_category, false, 0, NULL)
    RETURNING * INTO v_document;
    v_document_id := v_document.id;
  ELSE
    SELECT * INTO v_document FROM public.chatbot_kb_documents WHERE id = v_document_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'chatbot_kb_document_not_found'; END IF;
    IF v_document.content_version <> p_expected_content_version THEN RAISE EXCEPTION 'chatbot_kb_revision_conflict'; END IF;
  END IF;

  SELECT ARRAY(
    SELECT lower(btrim(keyword.value))
      FROM unnest(coalesce(v_document.keywords, ARRAY[]::text[])) AS keyword(value)
     ORDER BY lower(btrim(keyword.value))
  ) INTO v_document_keywords;
  SELECT * INTO v_revision FROM public.chatbot_kb_revisions
    WHERE document_id = v_document_id AND state = 'draft' FOR UPDATE;
  IF NOT FOUND AND v_document.is_active
     AND v_document.title = btrim(p_title) AND v_document.body = btrim(p_body)
     AND v_document_keywords = v_input_keywords
     AND coalesce(nullif(btrim(v_document.category), ''), 'general') = coalesce(nullif(btrim(p_category), ''), 'general')
     AND p_source_refs = v_document.published_source_refs THEN
    RETURN jsonb_build_object('documentId', v_document_id, 'revisionId', NULL, 'changed', false, 'contentVersion', v_document.content_version);
  END IF;
  IF FOUND THEN
    IF v_revision.base_content_version <> v_document.content_version THEN RAISE EXCEPTION 'chatbot_kb_revision_conflict'; END IF;
    SELECT ARRAY(
      SELECT lower(btrim(keyword.value))
        FROM unnest(coalesce(v_revision.keywords, ARRAY[]::text[])) AS keyword(value)
       ORDER BY lower(btrim(keyword.value))
    ) INTO v_revision_keywords;
    IF v_revision.title = btrim(p_title) AND v_revision.body = btrim(p_body)
       AND v_revision_keywords = v_input_keywords
       AND coalesce(nullif(btrim(v_revision.category), ''), 'general') = coalesce(nullif(btrim(p_category), ''), 'general')
       AND v_revision.source_refs = p_source_refs THEN
      RETURN jsonb_build_object('documentId', v_document_id, 'revisionId', v_revision.id, 'changed', false, 'contentVersion', v_document.content_version);
    END IF;
    UPDATE public.chatbot_kb_revisions
       SET title = btrim(p_title), body = btrim(p_body), keywords = coalesce(p_keywords, '{}'), category = p_category,
           source_refs = p_source_refs, revision_hash = v_hash, updated_at = now()
     WHERE id = v_revision.id RETURNING * INTO v_revision;
  ELSE
    INSERT INTO public.chatbot_kb_revisions(document_id, author_id, title, body, keywords, category, source_refs, revision_hash, base_content_version, creation_operation_id)
    VALUES (v_document_id, p_author_id, btrim(p_title), btrim(p_body), coalesce(p_keywords, '{}'), p_category, p_source_refs, v_hash, v_document.content_version, CASE WHEN p_document_id IS NULL THEN p_operation_id ELSE NULL END)
    RETURNING * INTO v_revision;
  END IF;
  RETURN jsonb_build_object('documentId', v_document_id, 'revisionId', v_revision.id, 'changed', true, 'contentVersion', v_document.content_version);
END;
$function$;

REVOKE ALL ON FUNCTION public.save_chatbot_kb_revision(uuid, uuid, text, text, text[], text, jsonb, bigint, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.save_chatbot_kb_revision(uuid, uuid, text, text, text[], text, jsonb, bigint, uuid) TO service_role;

DROP POLICY IF EXISTS admin_conduct_flags_super_admin_insert ON public.admin_conduct_flags;
CREATE POLICY admin_conduct_flags_super_admin_insert
  ON public.admin_conduct_flags FOR INSERT TO authenticated
  WITH CHECK (public.has_staff_permission((SELECT auth.uid() AS uid), 'admin.staff_conduct.manage') AND flagged_admin_id = (SELECT auth.uid() AS uid));

DROP POLICY IF EXISTS admin_conduct_flags_super_admin_read ON public.admin_conduct_flags;
CREATE POLICY admin_conduct_flags_super_admin_read
  ON public.admin_conduct_flags FOR SELECT TO authenticated
  USING (public.has_staff_permission((SELECT auth.uid() AS uid), 'admin.staff_conduct.manage'));

DROP POLICY IF EXISTS admin_conduct_flags_super_admin_review ON public.admin_conduct_flags;
CREATE POLICY admin_conduct_flags_super_admin_review
  ON public.admin_conduct_flags FOR UPDATE TO authenticated
  USING (public.has_staff_permission((SELECT auth.uid() AS uid), 'admin.staff_conduct.manage'))
  WITH CHECK (public.has_staff_permission((SELECT auth.uid() AS uid), 'admin.staff_conduct.manage'));

DROP POLICY IF EXISTS chat_reports_admin_select ON public.chat_reports;
CREATE POLICY chat_reports_admin_select
  ON public.chat_reports FOR SELECT TO authenticated
  USING (public.has_staff_permission((SELECT auth.uid() AS uid), 'admin.chat_reports.manage'));

DROP POLICY IF EXISTS chat_reports_admin_update ON public.chat_reports;
CREATE POLICY chat_reports_admin_update
  ON public.chat_reports FOR UPDATE TO authenticated
  USING (public.has_staff_permission((SELECT auth.uid() AS uid), 'admin.chat_reports.manage'))
  WITH CHECK (public.has_staff_permission((SELECT auth.uid() AS uid), 'admin.chat_reports.manage'));

DROP POLICY IF EXISTS chat_report_bans_admin_all ON public.chat_report_bans;
CREATE POLICY chat_report_bans_admin_all
  ON public.chat_report_bans FOR ALL TO authenticated
  USING (public.has_staff_permission((SELECT auth.uid() AS uid), 'admin.chat_reports.manage'))
  WITH CHECK (public.has_staff_permission((SELECT auth.uid() AS uid), 'admin.chat_reports.manage'));

NOTIFY pgrst, 'reload schema';
