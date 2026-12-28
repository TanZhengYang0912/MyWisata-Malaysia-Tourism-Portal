-- Four management reports, calculated from the source rows each time one is opened.
SET lock_timeout = '5s';

-- The time a catalogue item enters the administrator queue was never kept: the
-- decision overwrites updated_at. From now on it is one 'submitted' review record.
CREATE FUNCTION app_private.record_catalogue_submission()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  -- The clock, not now(): the row lock may have waited for the decision this follows.
  INSERT INTO public.content_reviews(entity_type, entity_id, vendor_id, action, created_at)
  VALUES (TG_ARGV[0], NEW.id, NEW.vendor_id, 'submitted', clock_timestamp());
  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION app_private.record_catalogue_submission() FROM PUBLIC, anon, authenticated, service_role;

CREATE TRIGGER outlets_record_submission_insert AFTER INSERT ON public.outlets FOR EACH ROW
  WHEN (NEW.review_status = 'pending_review' AND NEW.vendor_id IS NOT NULL)
  EXECUTE FUNCTION app_private.record_catalogue_submission('outlet');
CREATE TRIGGER outlets_record_submission_update AFTER UPDATE ON public.outlets FOR EACH ROW
  WHEN (NEW.review_status = 'pending_review' AND OLD.review_status IS DISTINCT FROM 'pending_review' AND NEW.vendor_id IS NOT NULL)
  EXECUTE FUNCTION app_private.record_catalogue_submission('outlet');

CREATE TRIGGER products_record_submission_insert AFTER INSERT ON public.products FOR EACH ROW
  WHEN (NEW.review_status = 'pending_review' AND NEW.vendor_id IS NOT NULL)
  EXECUTE FUNCTION app_private.record_catalogue_submission('product');
CREATE TRIGGER products_record_submission_update AFTER UPDATE ON public.products FOR EACH ROW
  WHEN (NEW.review_status = 'pending_review' AND OLD.review_status IS DISTINCT FROM 'pending_review' AND NEW.vendor_id IS NOT NULL)
  EXECUTE FUNCTION app_private.record_catalogue_submission('product');

-- A voucher reaches administrators only after its owner approved it. Platform vouchers have no vendor.
CREATE TRIGGER vouchers_record_submission_insert AFTER INSERT ON public.vouchers FOR EACH ROW
  WHEN (NEW.review_status = 'pending_review' AND NEW.vendor_review_status = 'approved' AND NEW.vendor_id IS NOT NULL)
  EXECUTE FUNCTION app_private.record_catalogue_submission('voucher');
CREATE TRIGGER vouchers_record_submission_update AFTER UPDATE ON public.vouchers FOR EACH ROW
  WHEN (NEW.review_status = 'pending_review' AND NEW.vendor_review_status = 'approved' AND NEW.vendor_id IS NOT NULL
    AND NOT (OLD.review_status = 'pending_review' AND OLD.vendor_review_status = 'approved'))
  EXECUTE FUNCTION app_private.record_catalogue_submission('voucher');

CREATE TRIGGER hotel_profile_submissions_record_submission_insert AFTER INSERT ON public.hotel_profile_submissions FOR EACH ROW
  WHEN (NEW.status = 'pending_review' AND NEW.vendor_id IS NOT NULL)
  EXECUTE FUNCTION app_private.record_catalogue_submission('hotel_profile');
CREATE TRIGGER hotel_profile_submissions_record_submission_update AFTER UPDATE ON public.hotel_profile_submissions FOR EACH ROW
  WHEN (NEW.status = 'pending_review' AND OLD.status IS DISTINCT FROM 'pending_review' AND NEW.vendor_id IS NOT NULL)
  EXECUTE FUNCTION app_private.record_catalogue_submission('hotel_profile');

-- Updates to approved listings wait in their own table where that feature is installed.
DO $$
BEGIN
  IF to_regclass('public.product_versions') IS NOT NULL THEN
    CREATE TRIGGER product_versions_record_submission_insert AFTER INSERT ON public.product_versions FOR EACH ROW
      WHEN (NEW.status = 'pending_review')
      EXECUTE FUNCTION app_private.record_catalogue_submission('product_version');
    CREATE TRIGGER product_versions_record_submission_update AFTER UPDATE ON public.product_versions FOR EACH ROW
      WHEN (NEW.status = 'pending_review' AND OLD.status IS DISTINCT FROM 'pending_review')
      EXECUTE FUNCTION app_private.record_catalogue_submission('product_version');
  END IF;
END;
$$;

CREATE INDEX content_reviews_created_at_idx ON public.content_reviews (created_at);
CREATE INDEX audit_logs_vendor_review_history_idx ON public.audit_logs (entity_id, created_at)
  WHERE entity_type = 'vendor' AND action IN ('vendor.approved', 'vendor.rejected', 'vendor.information_requested', 'vendor.resubmitted');

-- Whole Malaysian days, both ends included.
CREATE FUNCTION app_private.management_report_window(p_from date, p_to date, OUT starts_at timestamptz, OUT ends_at timestamptz)
LANGUAGE plpgsql IMMUTABLE SET search_path = '' AS $$
BEGIN
  IF p_from IS NULL OR p_to IS NULL OR p_to < p_from OR p_to - p_from > 365 THEN
    RAISE EXCEPTION 'invalid_report_period' USING ERRCODE = '22023';
  END IF;
  starts_at := p_from::timestamp AT TIME ZONE 'Asia/Kuala_Lumpur';
  ends_at := (p_to + 1)::timestamp AT TIME ZONE 'Asia/Kuala_Lumpur';
END;
$$;
REVOKE ALL ON FUNCTION app_private.management_report_window(date, date) FROM PUBLIC, anon, authenticated, service_role;

-- in_period: applications with that decision in the period, whenever they were sent.
-- of_submitted: where the applications sent in the period stand now, the base of the rates.
CREATE FUNCTION public.get_onboarding_funnel_report(p_from date, p_to date)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_window record;
  v_result jsonb;
BEGIN
  SELECT * INTO v_window FROM app_private.management_report_window(p_from, p_to);

  WITH decisions AS (
    SELECT a.action, count(DISTINCT a.entity_id) AS total
      FROM public.audit_logs a
     WHERE a.entity_type = 'vendor'
       AND a.action IN ('vendor.approved', 'vendor.rejected', 'vendor.information_requested')
       AND a.created_at >= v_window.starts_at AND a.created_at < v_window.ends_at
       -- Information can also be requested from a business that is already approved.
       AND coalesce(a.before_data->>'vendor_status', a.before_data->>'status', 'pending') IN ('pending', 'rejected')
     GROUP BY a.action
  ), applications AS (
    SELECT v.status, EXISTS (
        SELECT 1 FROM public.audit_logs a
         WHERE a.entity_type = 'vendor' AND a.entity_id = v.id AND a.action = 'vendor.information_requested'
           AND coalesce(a.before_data->>'vendor_status', 'pending') IN ('pending', 'rejected')
      ) AS information_requested
      FROM public.vendors v
      JOIN public.vendor_onboarding_profiles p ON p.vendor_id = v.id AND p.status <> 'draft'
     WHERE v.created_at >= v_window.starts_at AND v.created_at < v_window.ends_at
  ), cohort AS (
    SELECT count(*) AS submitted,
           count(*) FILTER (WHERE information_requested) AS information_requested,
           count(*) FILTER (WHERE status IN ('approved', 'suspended')) AS approved,
           count(*) FILTER (WHERE status = 'rejected') AS rejected,
           count(*) FILTER (WHERE status = 'pending') AS waiting
      FROM applications
  )
  SELECT jsonb_build_array(
      jsonb_build_object('stage', 'submitted', 'inPeriod', c.submitted, 'ofSubmitted', c.submitted),
      jsonb_build_object('stage', 'information_requested',
        'inPeriod', coalesce((SELECT total FROM decisions WHERE action = 'vendor.information_requested'), 0), 'ofSubmitted', c.information_requested),
      jsonb_build_object('stage', 'approved',
        'inPeriod', coalesce((SELECT total FROM decisions WHERE action = 'vendor.approved'), 0), 'ofSubmitted', c.approved),
      jsonb_build_object('stage', 'rejected',
        'inPeriod', coalesce((SELECT total FROM decisions WHERE action = 'vendor.rejected'), 0), 'ofSubmitted', c.rejected),
      jsonb_build_object('stage', 'waiting', 'inPeriod', NULL, 'ofSubmitted', c.waiting)
    ) INTO v_result
    FROM cohort c;
  RETURN v_result;
END;
$$;

-- One row per queue and one per catalogue type, for the decisions made in the period.
-- Each decision is timed from the submission that directly led to it, so a resubmission
-- starts a new wait. A decision with no such submission on record is counted, not timed.
CREATE FUNCTION public.get_review_turnaround_report(p_from date, p_to date, p_vendor_queue boolean, p_catalogue_queue boolean)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_window record;
  v_result jsonb;
BEGIN
  SELECT * INTO v_window FROM app_private.management_report_window(p_from, p_to);

  WITH decisions AS (
    SELECT 'catalogue'::text AS queue, r.entity_type::text AS item, r.created_at AS decided_at,
           CASE WHEN previous.action = 'submitted' THEN previous.created_at END AS submitted_at
      FROM public.content_reviews r
      LEFT JOIN LATERAL (
        SELECT e.action, e.created_at
          FROM public.content_reviews e
         WHERE e.entity_type = r.entity_type AND e.entity_id = r.entity_id AND e.id <> r.id
           AND e.action IN ('submitted', 'approved', 'change_requested', 'rejected')
           AND e.created_at <= r.created_at
         ORDER BY e.created_at DESC, (e.action = 'submitted') DESC
         LIMIT 1
      ) previous ON true
     WHERE p_catalogue_queue
       -- 'approve' and 'reject' are the shop owner's decisions on a manager's voucher.
       AND r.action IN ('approved', 'change_requested', 'rejected')
       AND r.created_at >= v_window.starts_at AND r.created_at < v_window.ends_at
    UNION ALL
    SELECT 'vendor', 'vendor', d.created_at,
           CASE WHEN previous.created_at IS NULL THEN v.created_at ELSE least(
             (SELECT min(document.created_at) FROM public.vendor_documents document
               WHERE document.vendor_id = d.entity_id
                 AND document.created_at > previous.created_at AND document.created_at < d.created_at
                 -- A new document puts a rejected shop back in the queue, but not a rejected event vendor.
                 AND (previous.action = 'vendor.information_requested' OR v.kind <> 'event')),
             (SELECT min(sent.created_at) FROM public.audit_logs sent
               WHERE sent.entity_type = 'vendor' AND sent.entity_id = d.entity_id AND sent.action = 'vendor.resubmitted'
                 AND sent.created_at > previous.created_at AND sent.created_at < d.created_at)
           ) END
      FROM public.audit_logs d
      LEFT JOIN public.vendors v ON v.id = d.entity_id
      LEFT JOIN LATERAL (
        SELECT e.action, e.created_at
          FROM public.audit_logs e
         WHERE e.entity_type = 'vendor' AND e.entity_id = d.entity_id
           AND e.action IN ('vendor.approved', 'vendor.rejected', 'vendor.information_requested')
           AND e.created_at < d.created_at
         ORDER BY e.created_at DESC
         LIMIT 1
      ) previous ON true
     WHERE p_vendor_queue
       AND d.entity_type = 'vendor'
       AND d.action IN ('vendor.approved', 'vendor.rejected', 'vendor.information_requested')
       AND d.created_at >= v_window.starts_at AND d.created_at < v_window.ends_at
       AND coalesce(d.before_data->>'vendor_status', d.before_data->>'status', 'pending') IN ('pending', 'rejected')
  ), timed AS (
    SELECT queue, item, decided_at - submitted_at AS waited, extract(epoch FROM decided_at - submitted_at)::double precision AS seconds
      FROM decisions
  ), figures AS (
    SELECT queue, CASE WHEN GROUPING(item) = 0 THEN item END AS item,
           count(*) AS decisions, count(seconds) AS timed,
           round(percentile_cont(0.5) WITHIN GROUP (ORDER BY seconds)) AS median_seconds,
           round(percentile_cont(0.9) WITHIN GROUP (ORDER BY seconds)) AS p90_seconds,
           round(avg(seconds)) AS average_seconds,
           count(*) FILTER (WHERE waited <= interval '2 days') AS within_target,
           count(*) FILTER (WHERE waited > interval '2 days') AS over_target
      FROM timed
     GROUP BY GROUPING SETS ((queue), (queue, item))
    HAVING GROUPING(item) = 1 OR queue = 'catalogue'
  )
  SELECT coalesce(jsonb_agg(jsonb_build_object(
      'queue', queue, 'item', item, 'decisions', decisions, 'timed', timed,
      'medianSeconds', median_seconds, 'p90Seconds', p90_seconds, 'averageSeconds', average_seconds,
      'withinTarget', within_target, 'overTarget', over_target
    ) ORDER BY queue DESC, item NULLS FIRST), '[]'::jsonb) INTO v_result
    FROM figures;
  RETURN v_result;
END;
$$;

-- Only a generated draft can have an outcome. Refused requests over the rate limit are logged
-- up to a cap, so requests without a draft are a minimum.
CREATE FUNCTION public.get_ai_usage_report(p_from date, p_to date)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_window record;
  v_result jsonb;
BEGIN
  SELECT * INTO v_window FROM app_private.management_report_window(p_from, p_to);

  WITH figures AS (
    SELECT g.surface, count(*) AS requests,
           count(*) FILTER (WHERE g.status = 'generated') AS generated,
           count(*) FILTER (WHERE g.outcome = 'applied') AS applied,
           count(*) FILTER (WHERE g.outcome = 'discarded') AS discarded
      FROM public.ai_generation_logs g
     WHERE g.created_at >= v_window.starts_at AND g.created_at < v_window.ends_at
     GROUP BY g.surface
  )
  SELECT coalesce(jsonb_agg(jsonb_build_object(
      'surface', surface, 'requests', requests, 'generated', generated, 'applied', applied, 'discarded', discarded
    ) ORDER BY generated DESC, surface), '[]'::jsonb) INTO v_result
    FROM figures;
  RETURN v_result;
END;
$$;

CREATE FUNCTION public.get_rejection_reason_report(p_from date, p_to date, p_vendor_queue boolean, p_catalogue_queue boolean)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_window record;
  v_result jsonb;
BEGIN
  SELECT * INTO v_window FROM app_private.management_report_window(p_from, p_to);

  WITH decisions AS (
    SELECT r.reason_category AS category, 'catalogue_' || r.action AS outcome
      FROM public.content_reviews r
     WHERE p_catalogue_queue
       AND r.action IN ('change_requested', 'rejected')
       AND r.created_at >= v_window.starts_at AND r.created_at < v_window.ends_at
    UNION ALL
    SELECT a.after_data->>'reason_category', a.action
      FROM public.audit_logs a
     WHERE p_vendor_queue
       AND a.entity_type = 'vendor'
       AND a.action IN ('vendor.information_requested', 'vendor.rejected')
       AND a.created_at >= v_window.starts_at AND a.created_at < v_window.ends_at
  ), figures AS (
    -- Decisions made before categories existed have none.
    SELECT coalesce(category, 'not_recorded') AS category,
           count(*) FILTER (WHERE outcome = 'vendor.information_requested') AS vendor_information_requested,
           count(*) FILTER (WHERE outcome = 'vendor.rejected') AS vendor_rejected,
           count(*) FILTER (WHERE outcome = 'catalogue_change_requested') AS catalogue_change_requested,
           count(*) FILTER (WHERE outcome = 'catalogue_rejected') AS catalogue_rejected,
           count(*) AS total
      FROM decisions
     GROUP BY 1
  )
  SELECT coalesce(jsonb_agg(jsonb_build_object(
      'category', category, 'vendorInformationRequested', vendor_information_requested, 'vendorRejected', vendor_rejected,
      'catalogueChangeRequested', catalogue_change_requested, 'catalogueRejected', catalogue_rejected, 'total', total
    ) ORDER BY category = 'not_recorded', total DESC, category), '[]'::jsonb) INTO v_result
    FROM figures;
  RETURN v_result;
END;
$$;

REVOKE ALL ON FUNCTION public.get_onboarding_funnel_report(date, date) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.get_review_turnaround_report(date, date, boolean, boolean) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.get_ai_usage_report(date, date) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.get_rejection_reason_report(date, date, boolean, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_onboarding_funnel_report(date, date) TO service_role;
GRANT EXECUTE ON FUNCTION public.get_review_turnaround_report(date, date, boolean, boolean) TO service_role;
GRANT EXECUTE ON FUNCTION public.get_ai_usage_report(date, date) TO service_role;
GRANT EXECUTE ON FUNCTION public.get_rejection_reason_report(date, date, boolean, boolean) TO service_role;

-- A module hands its permissions to every role that has it, so this one carries only the
-- read permission. Each queue's figures still need that queue's own review permission.
INSERT INTO public.staff_modules (
  key, label, label_key, description, section_key, section_label,
  section_label_key, section_sort_order, href, icon_key, sort_order, is_system
) VALUES (
  'management_reports', 'Management Reports', 'navigation.Management Reports', 'Onboarding, review, AI usage and rejection reports',
  'workspace', 'Workspace', 'navigationSections.workspace', 10, '/admin/reports/management', 'file-bar-chart-2', 30, TRUE
);
INSERT INTO public.staff_module_permissions (module_id, permission_id)
SELECT m.id, p.id FROM public.staff_modules m JOIN public.staff_permissions p ON p.key = 'admin.overview.read'
 WHERE m.key = 'management_reports';
INSERT INTO public.staff_module_legacy_roles (module_id, role_name, grants_permissions)
SELECT m.id, 'admin', TRUE FROM public.staff_modules m WHERE m.key = 'management_reports';

NOTIFY pgrst, 'reload schema';
