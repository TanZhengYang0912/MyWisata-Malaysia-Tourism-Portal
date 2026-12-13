-- Add explicit module capabilities for staff-role delegation. Access Control
-- intentionally remains outside custom roles because it can grant access.
INSERT INTO public.staff_permissions (key, module, action, description, is_system)
VALUES
  ('admin.overview.read', 'overview', 'read', 'Read permission-filtered admin overview data', TRUE),
  ('admin.refunds.manage', 'refunds', 'manage', 'Review refund requests', TRUE),
  ('admin.wallet_settings.manage', 'wallet_settings', 'manage', 'Manage wallet governance settings', TRUE),
  ('admin.wallet_approvers.manage', 'wallet_approvers', 'manage', 'Manage wallet approver assignments', TRUE),
  ('admin.payout_reports.read', 'payout_reports', 'read', 'Read payout reports', TRUE),
  ('admin.reconciliation.manage', 'reconciliation', 'manage', 'Review payment reconciliation', TRUE),
  ('admin.support_tickets.manage', 'support_tickets', 'manage', 'Manage support tickets', TRUE),
  ('admin.chat_reports.manage', 'chat_reports', 'manage', 'Review reported conversations', TRUE),
  ('admin.affiliate.manage', 'affiliate', 'manage', 'Manage affiliate governance', TRUE),
  ('admin.chatbot.manage', 'chatbot', 'manage', 'Manage chatbot knowledge', TRUE),
  ('admin.user_management.manage', 'user_management', 'manage', 'Manage platform users', TRUE),
  ('admin.ai_assistant.manage', 'ai_assistant', 'manage', 'Use the Admin AI assistant', TRUE),
  ('admin.staff_conduct.manage', 'staff_conduct', 'manage', 'Review staff conduct reports', TRUE),
  ('admin.moderation_words.manage', 'moderation_words', 'manage', 'Manage blocked moderation terms', TRUE),
  ('admin.system_settings.manage', 'system_settings', 'manage', 'Manage platform settings', TRUE)
ON CONFLICT (key) DO UPDATE SET
  module = EXCLUDED.module,
  action = EXCLUDED.action,
  description = EXCLUDED.description,
  is_system = TRUE;

INSERT INTO public.staff_module_permissions (module_id, permission_id)
SELECT module_row.id, permission.id
  FROM (VALUES
    ('overview', 'admin.overview.read'),
    ('refunds', 'admin.refunds.manage'),
    ('wallet_settings', 'admin.wallet_settings.manage'),
    ('wallet_approvers', 'admin.wallet_approvers.manage'),
    ('payout_reports', 'admin.payout_reports.read'),
    ('reconciliation', 'admin.reconciliation.manage'),
    ('support_tickets', 'admin.support_tickets.manage'),
    ('chat_reports', 'admin.chat_reports.manage'),
    ('affiliate', 'admin.affiliate.manage'),
    ('chatbot', 'admin.chatbot.manage'),
    ('user_management', 'admin.user_management.manage'),
    ('ai_assistant', 'admin.ai_assistant.manage'),
    ('staff_conduct', 'admin.staff_conduct.manage'),
    ('moderation_words', 'admin.moderation_words.manage'),
    ('system_settings', 'admin.system_settings.manage')
  ) AS mapping(module_key, permission_key)
  JOIN public.staff_modules AS module_row ON module_row.key = mapping.module_key
  JOIN public.staff_permissions AS permission ON permission.key = mapping.permission_key
ON CONFLICT (module_id, permission_id) DO NOTHING;

-- Keep role writes and the UI in sync: only active modules with a registered
-- permission can be delegated, and Access Control is explicitly reserved.
CREATE OR REPLACE FUNCTION public.validate_staff_module_keys(p_module_keys TEXT[])
RETURNS TEXT[]
LANGUAGE plpgsql
SECURITY DEFINER
STABLE
SET search_path = public, pg_temp
AS $$
DECLARE
  v_keys TEXT[];
BEGIN
  IF p_module_keys IS NULL OR EXISTS (
    SELECT 1
      FROM unnest(p_module_keys) AS requested(module_key)
     WHERE requested.module_key IS NULL
        OR requested.module_key <> BTRIM(requested.module_key)
        OR requested.module_key = 'access_control'
        OR NOT EXISTS (
          SELECT 1
            FROM public.staff_modules AS module_row
           WHERE module_row.key = requested.module_key
             AND module_row.is_active = TRUE
             AND EXISTS (
               SELECT 1 FROM public.staff_module_permissions AS module_permission
                WHERE module_permission.module_id = module_row.id
             )
        )
  ) THEN
    RAISE EXCEPTION 'staff_module_not_delegable';
  END IF;

  IF EXISTS (
    SELECT requested.module_key
      FROM unnest(p_module_keys) AS requested(module_key)
     GROUP BY requested.module_key
    HAVING COUNT(*) > 1
  ) THEN
    RAISE EXCEPTION 'duplicate_module_key';
  END IF;

  WITH requested_modules AS (
    SELECT module_row.id
      FROM public.staff_modules AS module_row
     WHERE module_row.key = ANY(p_module_keys)
       AND module_row.is_active = TRUE
  ), expanded_modules AS (
    SELECT requested.id AS module_id
      FROM requested_modules AS requested
    UNION
    SELECT grouped_peer.module_id
      FROM requested_modules AS requested
      JOIN public.staff_module_group_members AS selected_group
        ON selected_group.module_id = requested.id
      JOIN public.staff_module_groups AS module_group
        ON module_group.id = selected_group.group_id
       AND module_group.is_active = TRUE
      JOIN public.staff_module_group_members AS grouped_peer
        ON grouped_peer.group_id = selected_group.group_id
      JOIN public.staff_modules AS peer_module
        ON peer_module.id = grouped_peer.module_id
       AND peer_module.key <> 'access_control'
  )
  SELECT COALESCE(array_agg(module_row.key ORDER BY module_row.key), ARRAY[]::TEXT[])
    INTO v_keys
    FROM expanded_modules AS expanded
    JOIN public.staff_modules AS module_row ON module_row.id = expanded.module_id;

  RETURN v_keys;
END;
$$;

-- Several protected RPCs are called directly from the app after the API guard.
-- Keep the same database-side authority check so service clients and direct RPC
-- callers cannot bypass the module grant.
DO $$
DECLARE
  v_function record;
  v_permission text;
  v_source text;
  v_definition text;
BEGIN
  FOR v_function IN
    SELECT procedure.oid, procedure.prosrc, namespace.nspname, procedure.proname
      FROM pg_proc AS procedure
      JOIN pg_namespace AS namespace ON namespace.oid = procedure.pronamespace
     WHERE (namespace.nspname, procedure.proname) IN (
       ('app_private', 'manage_wallet_approver'),
       ('app_private', 'get_platform_funds'),
       ('app_private', 'record_platform_transfer'),
       ('app_private', 'void_platform_transfer'),
       ('app_private', 'update_wallet_settings_with_audit'),
       ('app_private', 'get_admin_support_queue'),
       ('app_private', 'admin_update_support_ticket'),
       ('public', 'commit_support_ticket_reply'),
       ('public', 'commit_support_ticket_attachment'),
       ('public', 'reserve_support_attachment'),
       ('public', 'mark_support_attachment_started'),
       ('public', 'mark_support_attachment_uploaded'),
       ('public', 'abandon_support_attachment'),
       ('public', 'retry_support_attachment'),
       ('public', 'get_admin_conduct_queue'),
       ('public', 'save_chatbot_kb_revision'),
       ('public', 'publish_chatbot_kb_revision'),
       ('public', 'reserve_support_kb_draft'),
       ('public', 'complete_support_kb_draft'),
       ('public', 'finish_support_kb_draft_failure')
       ,('public', 'set_platform_operations_settings')
       ,('public', 'process_wallet_refund')
       ,('public', 'record_order_refund_provider_outcome')
       ,('public', 'complete_manual_order_refund')
       ,('public', 'claim_event_refund_review')
       ,('public', 'reject_order_refund_review')
       ,('public', 'assert_event_refund_review')
       ,('public', 'update_event_order_exception')
       ,('app_private', 'admin_get_user')
       ,('app_private', 'admin_list_users')
       ,('public', 'admin_manage_user')
     )
      AND (procedure.proname <> 'admin_manage_user'
        OR 'p_actor_id' = ANY(COALESCE(procedure.proargnames, ARRAY[]::TEXT[])))
  LOOP
    v_permission := CASE v_function.proname
      WHEN 'manage_wallet_approver' THEN 'admin.wallet_approvers.manage'
      WHEN 'get_platform_funds' THEN 'admin.reconciliation.manage'
      WHEN 'record_platform_transfer' THEN 'admin.reconciliation.manage'
      WHEN 'void_platform_transfer' THEN 'admin.reconciliation.manage'
      WHEN 'update_wallet_settings_with_audit' THEN 'admin.wallet_settings.manage'
      WHEN 'get_admin_support_queue' THEN 'admin.support_tickets.manage'
      WHEN 'admin_update_support_ticket' THEN 'admin.support_tickets.manage'
      WHEN 'commit_support_ticket_reply' THEN 'admin.support_tickets.manage'
      WHEN 'commit_support_ticket_attachment' THEN 'admin.support_tickets.manage'
      WHEN 'reserve_support_attachment' THEN 'admin.support_tickets.manage'
      WHEN 'mark_support_attachment_started' THEN 'admin.support_tickets.manage'
      WHEN 'mark_support_attachment_uploaded' THEN 'admin.support_tickets.manage'
      WHEN 'abandon_support_attachment' THEN 'admin.support_tickets.manage'
      WHEN 'retry_support_attachment' THEN 'admin.support_tickets.manage'
      WHEN 'get_admin_conduct_queue' THEN 'admin.staff_conduct.manage'
      WHEN 'set_platform_operations_settings' THEN 'admin.system_settings.manage'
      WHEN 'process_wallet_refund' THEN 'admin.refunds.manage'
      WHEN 'record_order_refund_provider_outcome' THEN 'admin.refunds.manage'
      WHEN 'complete_manual_order_refund' THEN 'admin.refunds.manage'
      WHEN 'claim_event_refund_review' THEN 'admin.refunds.manage'
      WHEN 'reject_order_refund_review' THEN 'admin.refunds.manage'
      WHEN 'assert_event_refund_review' THEN 'admin.refunds.manage'
      WHEN 'update_event_order_exception' THEN 'admin.reconciliation.manage'
      WHEN 'admin_get_user' THEN 'admin.user_management.manage'
      WHEN 'admin_list_users' THEN 'admin.user_management.manage'
      WHEN 'admin_manage_user' THEN 'admin.user_management.manage'
      ELSE 'admin.chatbot.manage'
    END;
    v_source := v_function.prosrc;
    v_source := replace(v_source, 'public.is_super_admin(auth.uid())',
      format('public.has_staff_permission(auth.uid(), %L)', v_permission));
    v_source := replace(v_source, 'app_private.is_super_admin(auth.uid())',
      format('public.has_staff_permission(auth.uid(), %L)', v_permission));
    v_source := replace(v_source, 'public.is_super_admin(v_actor)',
      format('public.has_staff_permission(v_actor, %L)', v_permission));
    v_source := replace(v_source, 'app_private.is_super_admin(v_actor)',
      format('public.has_staff_permission(v_actor, %L)', v_permission));
    v_source := replace(v_source, 'app_private.is_super_admin(v_actor_id)',
      format('public.has_staff_permission(v_actor_id, %L)', v_permission));
    v_source := replace(v_source, 'public.is_super_admin(p_user_id)',
      format('public.has_staff_permission(p_user_id, %L)', v_permission));
    v_source := replace(v_source, 'app_private.is_super_admin(p_user_id)',
      format('public.has_staff_permission(p_user_id, %L)', v_permission));
    v_source := replace(v_source, 'public.is_super_admin(p_actor)',
      format('public.has_staff_permission(p_actor, %L)', v_permission));
    v_source := replace(v_source, 'public.is_super_admin(p_actor_id)',
      format('public.has_staff_permission(p_actor_id, %L)', v_permission));
    v_source := replace(v_source, 'app_private.is_super_admin(p_actor_id)',
      format('public.has_staff_permission(p_actor_id, %L)', v_permission));
    IF v_function.proname IN ('admin_get_user', 'admin_list_users') THEN
      v_source := replace(v_source, 'is_super_admin(auth.uid())',
        format('public.has_staff_permission(auth.uid(), %L)', v_permission));
    ELSIF v_function.proname = 'admin_manage_user' THEN
      v_source := replace(v_source, 'is_super_admin(p_actor_id)',
        format('public.has_staff_permission(p_actor_id, %L)', v_permission));
    END IF;
    v_source := replace(v_source, 'app_private.is_super_admin(p_author_id)',
      format('public.has_staff_permission(p_author_id, %L)', v_permission));
    v_source := replace(v_source, 'app_private.is_super_admin(p_reviewer_id)',
      format('public.has_staff_permission(p_reviewer_id, %L)', v_permission));
    v_source := replace(v_source, 'app_private.is_super_admin(p_owner_user_id)',
      format('public.has_staff_permission(p_owner_user_id, %L)', v_permission));
    IF v_function.proname = 'set_platform_operations_settings' THEN
      v_source := regexp_replace(
        v_source,
        'IF NOT EXISTS \([\s\S]*assigned_role\.name = ''super_admin''[\s\S]*?END IF;',
        format('IF NOT public.has_staff_permission(p_actor_id, %L) THEN RAISE EXCEPTION ''active_global_super_admin_required''; END IF;', v_permission),
        'n'
      );
      IF v_source = v_function.prosrc THEN
        RAISE EXCEPTION 'staff_permission_guard_not_found: %', v_function.proname;
      END IF;
    END IF;
    IF v_source IS DISTINCT FROM v_function.prosrc THEN
      v_definition := pg_get_functiondef(v_function.oid);
      EXECUTE replace(v_definition, v_function.prosrc, v_source);
    END IF;
  END LOOP;
END;
$$;
;
