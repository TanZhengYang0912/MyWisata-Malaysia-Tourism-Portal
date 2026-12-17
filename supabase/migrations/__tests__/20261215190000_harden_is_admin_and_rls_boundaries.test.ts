import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const migrationPath = resolve(
  process.cwd(),
  "supabase/migrations/20261215190000_harden_is_admin_and_rls_boundaries.sql",
);

describe("20261215190000_harden_is_admin_and_rls_boundaries", () => {
  it("narrows app_private.is_admin, is_super_admin, and is_approver to active global staff", () => {
    const sql = readFileSync(migrationPath, "utf8");

    const isAdminFn = sql.match(/CREATE OR REPLACE FUNCTION app_private\.is_admin\(uid uuid\)[\s\S]*?\$function\$;/i)?.[0] ?? "";
    expect(isAdminFn).toContain("assignment.vendor_id IS NULL");
    expect(isAdminFn).toContain("assignment.outlet_id IS NULL");
    expect(isAdminFn).toContain("user_row.status = 'active'");
    expect(isAdminFn).toContain("role_row.name = 'super_admin'");
    expect(isAdminFn).not.toMatch(/'approver'/i);
    expect(sql).toMatch(
      /CREATE OR REPLACE FUNCTION app_private\.is_approver\(uid uuid\)[\s\S]*assignment\.vendor_id IS NULL[\s\S]*assignment\.outlet_id IS NULL[\s\S]*user_row\.status = 'active'/i,
    );
  });

  it("restricts audit_logs SELECT RLS to active global Super Admin with aal2 and adds deterministic index", () => {
    const sql = readFileSync(migrationPath, "utf8");

    expect(sql).toMatch(/DROP POLICY IF EXISTS audit_admin_read ON public\.audit_logs;/i);
    expect(sql).toMatch(
      /CREATE POLICY audit_admin_read\s+ON public\.audit_logs[\s\S]*public\.is_active_global_staff_super_admin\(\(SELECT auth\.uid\(\)\)\)/i,
    );
    expect(sql).toContain(
      "CREATE INDEX IF NOT EXISTS audit_logs_created_at_id_idx\n  ON public.audit_logs (created_at DESC, id DESC);",
    );
  });

  it("replaces broad is_admin policies across domain tables, storage buckets, and wallet reconciliation", () => {
    const sql = readFileSync(migrationPath, "utf8");

    expect(sql).toContain("ON public.orders");
    expect(sql).toContain("ON public.users");
    expect(sql).toContain("ON public.wallets");
    expect(sql).toContain("ON public.chat_threads");
    expect(sql).toContain("ON public.places");
    expect(sql).toContain("ON storage.objects");
    expect(sql).toContain("has_staff_permission(auth.uid(), 'admin.reconciliation.manage')");
    expect(sql).toContain("REVOKE ALL ON TABLE public.alerts, public.readings, public.reports FROM anon, authenticated;");
    const chatbotPolicy = sql.match(/CREATE POLICY chatbot_feedback_own[\s\S]*?;\n/i)?.[0] ?? "";
    expect(chatbotPolicy).not.toMatch(/user_id IS NULL/i);
  });
});
