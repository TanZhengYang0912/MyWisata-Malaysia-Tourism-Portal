import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const migrationPath = resolve(
  process.cwd(),
  "supabase/migrations/20261215192000_atomic_audit_rpcs_idle_and_receipts.sql",
);

describe("20261215192000_atomic_audit_rpcs_idle_and_receipts", () => {
  it("provides atomic event-staff, vendor fee-tier, affiliate, and recommendation audit RPCs", () => {
    const sql = readFileSync(migrationPath, "utf8");

    expect(sql).toContain("CREATE OR REPLACE FUNCTION public.event_staff_set_member_status(");
    expect(sql).toContain("CREATE OR REPLACE FUNCTION public.event_staff_remove_member(");
    expect(sql).toContain("CREATE OR REPLACE FUNCTION public.event_staff_join_member(");
    expect(sql).toContain("CREATE OR REPLACE FUNCTION public.event_staff_upsert_link(");
    expect(sql).toContain("CREATE OR REPLACE FUNCTION public.save_vendor_platform_fee_settings(");
    expect(sql).toContain("CREATE OR REPLACE FUNCTION public.set_affiliate_link_active_state(");
    expect(sql).toMatch(/CREATE OR REPLACE FUNCTION app_private\.admin_link_vendor_recommendation[\s\S]*INSERT INTO public\.audit_logs/i);
    expect(sql).toMatch(/CREATE OR REPLACE FUNCTION app_private\.convert_claimed_vendor_recommendation[\s\S]*INSERT INTO public\.audit_logs/i);
  });

  it("enforces server-side 15-minute idle activity in staff_session_verified and hardens guest order ticket check", () => {
    const sql = readFileSync(migrationPath, "utf8");

    expect(sql).toContain("CREATE TABLE IF NOT EXISTS app_private.staff_session_activity");
    expect(sql).toContain("CREATE OR REPLACE FUNCTION public.touch_staff_session_activity(");
    expect(sql).toMatch(/CREATE OR REPLACE FUNCTION app_private\.staff_session_verified[\s\S]*app_private\.staff_session_activity[\s\S]*INTERVAL '15 minutes'/i);
    expect(sql).toMatch(/CREATE OR REPLACE FUNCTION public\.correct_guest_order_contact[\s\S]*ticket\.status <> 'closed'/i);
    expect(sql).toMatch(/CREATE OR REPLACE FUNCTION public\.correct_guest_order_contact[\s\S]*nullif\(btrim\(v_order\.display_id\), ''\) IS NOT NULL/i);
  });

  it("captures transaction-exact auditEventId via trigger and exposes *_with_receipt wrappers", () => {
    const sql = readFileSync(migrationPath, "utf8");

    expect(sql).toContain("CREATE OR REPLACE FUNCTION app_private.capture_tx_audit_event_id()");
    expect(sql).toContain("CREATE TRIGGER audit_logs_capture_tx_event_id");
    for (const wrapper of [
      "create_staff_role_with_modules_with_receipt",
      "update_staff_role_with_modules_and_jit_with_receipt",
      "assign_staff_role_with_receipt",
      "revoke_staff_role_assignment_with_receipt",
      "create_staff_module_with_receipt",
      "update_staff_module_with_receipt",
      "prepare_staff_invitation_with_receipt",
      "prepare_staff_invitation_resend_with_receipt",
      "revoke_staff_invitation_with_receipt",
      "create_entitlement_policy_version_with_receipt",
      "approve_entitlement_policy_version_with_receipt",
      "activate_entitlement_policy_version_with_receipt",
      "rollback_entitlement_policy_with_receipt",
      "set_entitlement_assignment_with_receipt",
      "revoke_entitlement_assignment_with_receipt",
      "update_entitlement_capability_with_receipt",
    ]) {
      expect(sql).toContain(`CREATE OR REPLACE FUNCTION public.${wrapper}(`);
    }
  });
});
