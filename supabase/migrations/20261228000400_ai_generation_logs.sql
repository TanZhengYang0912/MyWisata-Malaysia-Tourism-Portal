-- One row per writing-assistant draft request, for the usage report. The prompt
-- and the draft are never stored. Rows are kept like the other decision records.
SET lock_timeout = '5s';

CREATE TABLE public.ai_generation_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid REFERENCES public.users(id) ON DELETE SET NULL,
  vendor_id uuid NOT NULL REFERENCES public.vendors(id) ON DELETE CASCADE,
  surface text NOT NULL CHECK (surface IN ('listing', 'business_profile', 'outlet_page', 'inbox_reply')),
  model text NOT NULL CHECK (char_length(model) BETWEEN 1 AND 100),
  status text NOT NULL CHECK (status IN ('generated', 'blocked', 'rate_limited', 'failed')),
  latency_ms integer NOT NULL CHECK (latency_ms >= 0),
  outcome text CHECK (outcome IN ('applied', 'discarded')),
  created_at timestamptz NOT NULL DEFAULT now(),
  decided_at timestamptz,
  -- Only a draft the user received can be applied or discarded.
  CONSTRAINT ai_generation_logs_outcome_needs_draft CHECK (outcome IS NULL OR status = 'generated'),
  CONSTRAINT ai_generation_logs_outcome_has_time CHECK ((outcome IS NULL) = (decided_at IS NULL))
);
CREATE INDEX ai_generation_logs_created_at_idx ON public.ai_generation_logs (created_at);
CREATE INDEX ai_generation_logs_vendor_id_idx ON public.ai_generation_logs (vendor_id);
CREATE INDEX ai_generation_logs_user_id_idx ON public.ai_generation_logs (user_id);

ALTER TABLE public.ai_generation_logs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.ai_generation_logs FROM PUBLIC, anon, authenticated, service_role;
-- The server adds a row and records the decision; it cannot rewrite the request itself.
GRANT SELECT, INSERT, UPDATE (outcome, decided_at) ON TABLE public.ai_generation_logs TO service_role;

NOTIFY pgrst, 'reload schema';
