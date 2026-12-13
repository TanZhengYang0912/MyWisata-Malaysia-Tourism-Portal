import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const sql = readFileSync(
  resolve(process.cwd(), "supabase/migrations/20261212181641_harden_wallet_adjustment_and_financial_outcome_audit.sql"),
  "utf8",
);

describe("wallet adjustment idempotency and financial outcome audit migration", () => {
  it("adds request_id idempotency storage and advisory-locked deduplication to apply_wallet_adjustment", () => {
    expect(sql).toContain("wallet_adjustments_actor_request_uidx");
    expect(sql).toContain("ON public.wallet_adjustments (actor_id, request_id)");
    expect(sql).toContain("p_request_id uuid DEFAULT NULL");
    expect(sql).toContain("pg_advisory_xact_lock");
    expect(sql).toContain("AND status = 'active'");
  });

  it("persists p_reason inside mark_order_financial_outcome audit logs while preserving grants", () => {
    expect(sql).toContain("CREATE OR REPLACE FUNCTION app_private.mark_order_financial_outcome(");
    expect(sql).toContain("p_reason text DEFAULT NULL");
    expect(sql).toContain("'reason', v_clean_reason");
    expect(sql).toContain("COALESCE(v_clean_reason, 'Pending recommendation rewards reversed')");
    expect(sql).toContain("REVOKE ALL ON FUNCTION public.apply_wallet_adjustment(uuid, text, text, bigint, text, uuid) FROM PUBLIC, anon;");
    expect(sql).toContain("REVOKE ALL ON FUNCTION public.mark_order_financial_outcome(uuid, text, uuid, text, text) FROM PUBLIC, anon;");
  });
});
