-- A listing can be sold at several outlets, each with its own price and manager, but a price rule
-- belonged to the listing only: one manager's "half price from 2 pieces" also applied at every other
-- outlet. A rule now names its outlet. NULL still means "every outlet", for rules made before this.
ALTER TABLE public.price_rules
  ADD COLUMN IF NOT EXISTS outlet_id uuid REFERENCES public.outlets(id) ON DELETE CASCADE;

-- Rules of listings that belong to one outlet move to that outlet.
UPDATE public.price_rules pr
   SET outlet_id = p.outlet_id
  FROM public.products p
 WHERE p.id = pr.product_id AND pr.outlet_id IS NULL AND p.outlet_id IS NOT NULL;

-- Rules of shared listings applied everywhere, so each selling outlet keeps its own copy.
INSERT INTO public.price_rules
  (product_id, variant_id, rule_type, label, multiplier, fixed_amount, valid_from, valid_until,
   min_quantity, is_active, created_at, bundle_product_ids, priority, outlet_id)
SELECT pr.product_id, pr.variant_id, pr.rule_type, pr.label, pr.multiplier, pr.fixed_amount, pr.valid_from, pr.valid_until,
       pr.min_quantity, pr.is_active, pr.created_at, pr.bundle_product_ids, pr.priority, offer.outlet_id
  FROM public.price_rules pr
  JOIN public.outlet_offers offer ON offer.product_id = pr.product_id
 WHERE pr.outlet_id IS NULL;

DELETE FROM public.price_rules pr
 WHERE pr.outlet_id IS NULL
   AND EXISTS (SELECT 1 FROM public.outlet_offers offer WHERE offer.product_id = pr.product_id);

CREATE INDEX IF NOT EXISTS idx_price_rules_outlet ON public.price_rules (outlet_id);

DO $patch$
DECLARE
  v_oid oid := 'public.checkout_transaction_core'::regproc;
  v_definition text;
  v_old constant text := 'WHERE pr.product_id = v_product.id
         AND pr.is_active';
  v_new constant text := 'WHERE pr.product_id = v_product.id
         AND (pr.outlet_id IS NULL OR pr.outlet_id = v_line.outlet_id)
         AND pr.is_active';
BEGIN
  SELECT pg_get_functiondef(v_oid) INTO v_definition;
  IF (length(v_definition) - length(replace(v_definition, v_old, ''))) / length(v_old) <> 1 THEN
    RAISE EXCEPTION 'checkout_transaction_core_drift';
  END IF;
  EXECUTE replace(v_definition, v_old, v_new);
END
$patch$;

-- Only the server writes price rules; there is no policy that would let anyone else.
REVOKE INSERT, UPDATE, DELETE ON public.price_rules FROM anon, authenticated;
