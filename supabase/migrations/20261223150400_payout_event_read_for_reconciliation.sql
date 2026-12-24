-- The admin payout reconciliation route checks the provider's own receipts before a
-- stuck vendor payout may be marked paid or returned. It reads them with the service
-- role, which 096 had left without SELECT, so every reconciliation answered 503.
-- Writing stays limited to the settlement functions; receipts remain append-only.
GRANT SELECT ON TABLE public.payout_provider_events TO service_role;
