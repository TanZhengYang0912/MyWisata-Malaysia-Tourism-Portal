-- Block direct Supabase Data API writes to cart_items so authenticated callers
-- must go through the server cart API / RPC validation and 100-row cap.
REVOKE INSERT, UPDATE, DELETE ON TABLE public.cart_items FROM PUBLIC, anon, authenticated;
