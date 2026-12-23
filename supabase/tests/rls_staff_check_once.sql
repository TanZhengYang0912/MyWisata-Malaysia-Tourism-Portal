-- Staff check runs once per query on the hot customer tables. Read only; safe on the linked project.
-- Baseline hashes are md5(qual) of each policy before the change, taken 2026-12-23 with search_path = public.
-- A policy passes when it is wrapped and, once unwrapped, equals its baseline: the access rule did not change.
BEGIN;
SET LOCAL search_path = public;

DO $$
DECLARE
  not_wrapped text;
  rule_changed text;
BEGIN
  WITH baseline(tablename, policyname, hash) AS (VALUES
    ('orders', 'orders_own_or_admin', '5247abf9ee3d4fe2ba6a939e6222674a'),
    ('order_items', 'order_items_own_or_vendor', 'fa9b28276021a8ff893f0350f1cc0d0c'),
    ('bookings', 'bookings_own_or_vendor', '2bc625fa11033b3d47fc97bae7480779'),
    ('payments', 'payments_own', '6587b7e0dece2a97a5fd8df197db5e4c'),
    ('refunds', 'refunds_own', '1d956f2f7af2b6ca7bc51bc6aff094e1'),
    ('checkout_sessions', 'checkout_sessions_own_select', '8d5e850d65bc476014dc3830f1aa55d4'),
    ('ticket_passes', 'ticket_passes_owner_select', '1add270b292695beeb30fe86d22d7c1d'),
    ('voucher_redemptions', 'voucher_redemptions_own', '8d5e850d65bc476014dc3830f1aa55d4'),
    ('wallets', 'wallets_read_own_or_admin', '51428c766a43c26157909a018568ab9e'),
    ('wallet_transactions', 'wallet_txn_read_own_or_admin', '51428c766a43c26157909a018568ab9e'),
    ('chat_threads', 'chat_threads_participant', '754bd20ac464c95138910a3a079f7d3d'),
    ('chat_messages', 'chat_messages_participant', '56d665041ae5a2eecef497eb4fa67d9c'),
    ('chat_message_reads', 'chat_reads_participant', 'b7666b53fe4e90d79ee96cf36e2b3a8e'),
    ('chat_message_deliveries', 'chat_deliveries_participant', '62316e17d527ca94bb2af299d2bc2501'),
    ('chat_message_translations', 'chat_message_translations_participant', '1e4f7742098e04afe37bc4814d2fe064'),
    ('vendors', 'vendors_authenticated_read', '28fdb6d1d279bc9818b9ee521039f0aa'),
    ('outlets', 'outlets_authenticated_read', 'c056f6cc418bdd55dd398efbb0ac8e62'),
    ('outlet_managers', 'outlet_managers_scoped', '88007ed7dbfadf8b61a74692d95508f5'),
    ('products', 'products_authenticated_read', '2a050137aee47799de140ce1088a4bd4')
  ), current AS (
    SELECT b.tablename, b.hash, p.cmd, p.roles::text AS roles, p.with_check,
      regexp_replace(p.qual, '\( SELECT ((?:app_private\.)?has_staff_permission\(\( SELECT auth\.uid\(\) AS uid\), ''[a-z_.]+''::text\)) AS has_staff_permission\)', '\1', 'g') AS unwrapped,
      regexp_replace(p.qual, '\( SELECT (?:app_private\.)?has_staff_permission\(\( SELECT auth\.uid\(\) AS uid\), ''[a-z_.]+''::text\) AS has_staff_permission\)', '', 'g') AS leftover
    FROM baseline b
    LEFT JOIN pg_policies p ON p.schemaname = 'public' AND p.tablename = b.tablename AND p.policyname = b.policyname
  )
  SELECT
    string_agg(tablename, ', ' ORDER BY tablename) FILTER (WHERE leftover LIKE '%has_staff_permission(%'),
    string_agg(tablename, ', ' ORDER BY tablename) FILTER (WHERE md5(unwrapped) IS DISTINCT FROM hash
      OR cmd IS DISTINCT FROM 'SELECT' OR roles IS DISTINCT FROM '{authenticated}' OR with_check IS NOT NULL)
  INTO not_wrapped, rule_changed
  FROM current;

  IF rule_changed IS NOT NULL THEN
    RAISE EXCEPTION 'policy_rule_changed: %', rule_changed;
  END IF;
  IF not_wrapped IS NOT NULL THEN
    RAISE EXCEPTION 'staff_check_per_row: %', not_wrapped;
  END IF;
END $$;

ROLLBACK;
