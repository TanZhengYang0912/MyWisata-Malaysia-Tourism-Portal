-- Expression indexes for JSONB filters in GET /api/admin/access-control/audit-log.
CREATE INDEX IF NOT EXISTS idx_audit_logs_before_capability_key
  ON public.audit_logs ((before_data->>'capabilityKey'))
  WHERE before_data ? 'capabilityKey';

CREATE INDEX IF NOT EXISTS idx_audit_logs_after_capability_key
  ON public.audit_logs ((after_data->>'capabilityKey'))
  WHERE after_data ? 'capabilityKey';

CREATE INDEX IF NOT EXISTS idx_audit_logs_before_policy_id
  ON public.audit_logs ((before_data->>'policyId'))
  WHERE before_data ? 'policyId';

CREATE INDEX IF NOT EXISTS idx_audit_logs_after_policy_id
  ON public.audit_logs ((after_data->>'policyId'))
  WHERE after_data ? 'policyId';

CREATE INDEX IF NOT EXISTS idx_audit_logs_before_trace_reference
  ON public.audit_logs ((before_data->>'traceReference'))
  WHERE before_data ? 'traceReference';

CREATE INDEX IF NOT EXISTS idx_audit_logs_after_trace_reference
  ON public.audit_logs ((after_data->>'traceReference'))
  WHERE after_data ? 'traceReference';
