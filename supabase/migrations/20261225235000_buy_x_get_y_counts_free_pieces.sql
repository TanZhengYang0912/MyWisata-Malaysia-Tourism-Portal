-- "Buy 2 get 1" gave a free piece for every two pieces in the cart, and "buy 1 get 1" made the whole
-- line free. The free pieces are part of the quantity, so one set is buy + free pieces, as in the cart.
-- The calculation is in quote_checkout_vouchers once 20261225110000_checkout_multiple_vouchers is applied,
-- and in checkout_transaction_core before that.
DO $patch$
DECLARE
  v_oid oid := to_regprocedure('app_private.quote_checkout_vouchers(uuid,text,jsonb)');
  v_definition text;
  v_old text := 'nullif(v_voucher.buy_quantity, 0)';
  v_new text := 'nullif(v_voucher.buy_quantity + v_voucher.free_quantity, 0)';
BEGIN
  IF v_oid IS NULL THEN
    v_oid := 'public.checkout_transaction_core'::regproc;
    v_old := 'FLOOR(x.quantity::NUMERIC / NULLIF(v_voucher.buy_quantity, 0))';
    v_new := 'FLOOR(x.quantity::NUMERIC / NULLIF(v_voucher.buy_quantity + v_voucher.free_quantity, 0))';
  END IF;
  SELECT pg_get_functiondef(v_oid) INTO v_definition;
  IF (length(v_definition) - length(replace(v_definition, v_old, ''))) / length(v_old) <> 1 THEN
    RAISE EXCEPTION 'buy_x_get_y_patch_drift';
  END IF;
  EXECUTE replace(v_definition, v_old, v_new);
END
$patch$;
