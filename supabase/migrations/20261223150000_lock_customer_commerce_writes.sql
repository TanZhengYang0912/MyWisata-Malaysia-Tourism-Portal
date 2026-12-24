-- Orders, their items and bookings are only created by the checkout functions.
-- The ownership-only INSERT policies let any signed-in customer write an order
-- that already says "paid" straight through the REST API and collect the goods.
DROP POLICY IF EXISTS orders_insert_own ON public.orders;
DROP POLICY IF EXISTS order_items_insert_own ON public.order_items;
DROP POLICY IF EXISTS bookings_insert_own ON public.bookings;

REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.orders, public.order_items, public.bookings FROM PUBLIC, anon, authenticated;

-- Voucher use is counted inside finalize_checkout. A direct call could use up
-- every remaining redemption of a limited voucher without buying anything.
REVOKE ALL ON FUNCTION public.redeem_voucher(uuid, uuid, uuid, numeric) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION app_private.redeem_voucher(uuid, uuid, uuid, numeric) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.redeem_voucher(uuid, uuid, uuid, numeric) TO service_role;
GRANT EXECUTE ON FUNCTION app_private.redeem_voucher(uuid, uuid, uuid, numeric) TO service_role;
