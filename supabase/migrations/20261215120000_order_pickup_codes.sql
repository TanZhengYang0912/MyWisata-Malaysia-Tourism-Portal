-- One short pickup code per order (O + 10 chars). Shown as the single order QR
-- on the customer's order page; the scanner resolves it to that outlet's open
-- retail and food pickups in the order. Server-only, like the other pickup codes.
CREATE TABLE IF NOT EXISTS public.order_pickup_codes (
  order_id UUID PRIMARY KEY REFERENCES public.orders(id) ON DELETE CASCADE,
  code TEXT NOT NULL UNIQUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT order_pickup_codes_code_format CHECK (
    code ~ '^O[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{10}$'
  )
);

ALTER TABLE public.order_pickup_codes ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.order_pickup_codes FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT, INSERT ON TABLE public.order_pickup_codes TO service_role;

NOTIFY pgrst, 'reload schema';
