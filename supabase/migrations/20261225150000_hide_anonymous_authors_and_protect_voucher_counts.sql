-- An anonymous local note still handed out its author's id to anyone reading the table directly, and
-- public_users turns that id into a name. The app reads notes on the server, so nobody else needs it.
REVOKE SELECT ON public.place_comments FROM anon, authenticated;
GRANT SELECT (id, place_id, body, status, created_at, updated_at, is_anonymous) ON public.place_comments TO anon, authenticated;

-- Signed-in users could write "redeemed" events for any shop's voucher and falsify its figures.
-- The server records these events now.
DROP POLICY IF EXISTS voucher_events_user_insert ON public.voucher_events;
REVOKE INSERT, UPDATE, DELETE ON public.voucher_events FROM anon, authenticated;
