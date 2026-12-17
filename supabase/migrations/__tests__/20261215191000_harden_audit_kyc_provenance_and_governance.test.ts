import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const migrationPath = resolve(
  process.cwd(),
  "supabase/migrations/20261215191000_harden_audit_kyc_provenance_and_governance.sql",
);

describe("20261215191000_harden_audit_kyc_provenance_and_governance", () => {
  it("atomically revokes Legacy Wallet Approver staff_role_assignments and aligns require_staff_jit_admin", () => {
    const sql = readFileSync(migrationPath, "utf8");

    expect(sql).toMatch(
      /CREATE OR REPLACE FUNCTION app_private\.manage_wallet_approver[\s\S]*UPDATE public\.staff_role_assignments[\s\S]*SET revoked_at = now\(\)/i,
    );
    expect(sql).toContain("Legacy Wallet Approver");
    for (const fn of [
      "create_staff_role_with_modules",
      "assign_staff_role",
      "revoke_staff_role_assignment",
      "create_staff_module",
      "update_staff_module",
    ]) {
      expect(sql).toMatch(
        new RegExp(`CREATE OR REPLACE FUNCTION app_private\\.${fn}[\\s\\S]*?PERFORM app_private\\.require_staff_jit_admin\\(\\);`, "i"),
      );
    }
  });

  it("enforces non-forgeable app_private.kyc_evidence_views provenance for KYC views and confirmations", () => {
    const sql = readFileSync(migrationPath, "utf8");

    expect(sql).toContain("CREATE TABLE IF NOT EXISTS app_private.kyc_evidence_views");
    expect(sql).toContain("REVOKE ALL ON TABLE app_private.kyc_evidence_views FROM PUBLIC, anon, authenticated;");
    expect(sql).toMatch(/CREATE OR REPLACE FUNCTION public\.get_kyc_document_view_v3[\s\S]*INSERT INTO app_private\.kyc_evidence_views/i);
    expect(sql).toMatch(/CREATE OR REPLACE FUNCTION public\.get_kyc_liveness_video_view_v1[\s\S]*INSERT INTO app_private\.kyc_evidence_views/i);
    expect(sql).toMatch(/CREATE OR REPLACE FUNCTION app_private\.stage_kyc_identity_confirmation_v2[\s\S]*FROM app_private\.kyc_evidence_views/i);
    expect(sql).toMatch(/CREATE OR REPLACE FUNCTION app_private\.stage_kyc_resolution_confirmation[\s\S]*FROM app_private\.kyc_evidence_views/i);
  });

  it("revokes client execution of record_audit_and_notify and send_notification* and adds service_role RPCs", () => {
    const sql = readFileSync(migrationPath, "utf8");

    expect(sql).toContain("REVOKE ALL ON FUNCTION public.record_audit_and_notify");
    expect(sql).toContain("REVOKE ALL ON FUNCTION app_private.record_audit_and_notify");
    expect(sql).toContain("REVOKE ALL ON FUNCTION public.send_notification(");
    expect(sql).toContain("REVOKE ALL ON FUNCTION public.send_notification_with_metadata(");
    expect(sql).toContain("CREATE OR REPLACE FUNCTION public.record_server_audit_and_notify(");
    expect(sql).toContain("CREATE OR REPLACE FUNCTION public.send_server_notification(");
    expect(sql).toContain("GRANT EXECUTE ON FUNCTION public.record_server_audit_and_notify(");
    expect(sql).toContain("GRANT EXECUTE ON FUNCTION public.send_server_notification(");
  });
});
