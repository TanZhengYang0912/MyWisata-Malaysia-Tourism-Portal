-- A price rule with a multiplier can give a price below one sen (RM12.55 x 1.1 = 13.805).
-- The cart rounds the unit price and then multiplies by the quantity; checkout rounded only the
-- line, so three of them differed by one sen and the payment was refused. Round the unit here too.
-- Rules with equal priority had no fixed order, so the cart and checkout could pick different ones.
DO $patch$
DECLARE
  src TEXT;
  old_price CONSTANT TEXT := 'v_authoritative_price := v_authoritative_price * v_price_rule.multiplier;';
  new_price CONSTANT TEXT := 'v_authoritative_price := ROUND(v_authoritative_price * v_price_rule.multiplier, 2);';
  old_order CONSTANT TEXT := 'ORDER BY pr.priority DESC
       LIMIT 1;';
  new_order CONSTANT TEXT := 'ORDER BY pr.priority DESC, pr.min_quantity DESC NULLS LAST, pr.created_at DESC, pr.id
       LIMIT 1;';
BEGIN
  src := pg_get_functiondef('public.checkout_transaction_core(uuid,uuid[],text,text,text,numeric,numeric,numeric,text,jsonb,uuid,uuid,jsonb)'::regprocedure);
  IF position(old_price IN src) = 0 OR position(old_order IN src) = 0 THEN
    RAISE EXCEPTION 'checkout_transaction_core_price_rule_patch_drift';
  END IF;
  EXECUTE replace(replace(src, old_price, new_price), old_order, new_order);
END;
$patch$;
