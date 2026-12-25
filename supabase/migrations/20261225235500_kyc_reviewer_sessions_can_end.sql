-- A reviewer who had opened any identity document could no longer sign out, change the password or have
-- the session revoked: removing the session cascades to the operation ticket, which the evidence view
-- record still points at. The ticket is part of the audit trail and must outlive the session. A ticket
-- cannot be used without its session: consume_kyc_service_operation_ticket checks is_live_kyc_session.
ALTER TABLE app_private.kyc_service_operation_tickets
  DROP CONSTRAINT IF EXISTS kyc_service_operation_tickets_session_id_fkey;
