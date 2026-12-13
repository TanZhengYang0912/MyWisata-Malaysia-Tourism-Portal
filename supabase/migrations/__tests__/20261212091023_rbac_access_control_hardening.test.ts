import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const sql = readFileSync(
  resolve(process.cwd(), "supabase/migrations/20261212091023_rbac_access_control_hardening.sql"),
  "utf8",
);
const reconciliationSql = readFileSync(
  resolve(process.cwd(), "supabase/migrations/20261212092823_rbac_reconciliation_filter_permission.sql"),
  "utf8",
);

describe("RBAC access control hardening migration", () => {
  it("guards is_system modules inside app_private.update_staff_module", () => {
    expect(sql).toContain("CREATE OR REPLACE FUNCTION app_private.update_staff_module(");
    expect(sql).toContain("IF v_module.is_system AND (");
    expect(sql).toContain("RAISE EXCEPTION 'system_module_protected';");
    expect(sql).toContain("GRANT EXECUTE ON FUNCTION app_private.update_staff_module(");
  });

  it("restricts manage_wallet_approver grants to active global internal staff or admin roles", () => {
    expect(sql).toContain("CREATE OR REPLACE FUNCTION app_private.manage_wallet_approver(");
    expect(sql).toContain("public.has_staff_permission(auth.uid(), 'admin.wallet_approvers.manage')");
    expect(sql).toContain("RAISE EXCEPTION 'staff_role_required';");
    expect(sql).toContain("r.name IN ('staff', 'admin', 'approver', 'super_admin')");
  });

  it("aligns save_chatbot_kb_revision and moderation/conduct RLS policies to has_staff_permission", () => {
    expect(sql).toContain("CREATE OR REPLACE FUNCTION public.save_chatbot_kb_revision(");
    expect(sql).toContain("public.has_staff_permission(p_author_id, 'admin.chatbot.manage')");
    expect(sql).toContain("public.has_staff_permission((SELECT auth.uid() AS uid), 'admin.staff_conduct.manage')");
    expect(sql).toContain("public.has_staff_permission((SELECT auth.uid() AS uid), 'admin.chat_reports.manage')");
  });

  it("aligns get_event_reservation_operations_filtered to has_staff_permission", () => {
    expect(reconciliationSql).toContain("CREATE OR REPLACE FUNCTION public.get_event_reservation_operations_filtered(");
    expect(reconciliationSql).toContain("public.has_staff_permission(p_actor, 'admin.reconciliation.manage')");
    expect(reconciliationSql).not.toContain("public.is_super_admin");
    expect(reconciliationSql).toContain("GRANT EXECUTE ON FUNCTION public.get_event_reservation_operations_filtered(uuid, jsonb) TO service_role;");
  });
});
