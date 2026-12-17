import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const migrationPath = resolve(
  process.cwd(),
  "supabase/migrations/20261215221500_harden_toyyibpay_and_wallet_adjustment.sql",
);
const sql = readFileSync(migrationPath, "utf8");

describe("20261215221500_harden_toyyibpay_and_wallet_adjustment.sql contracts", () => {
  it("keeps ToyyibPay creating lock indeterminate rather than creating a duplicate bill after 30 seconds", () => {
    expect(sql).toContain("pg_get_functiondef('public.begin_toyyibpay_checkout(uuid)'::regprocedure)");
    expect(sql).toContain("RETURN jsonb_build_object('state', 'indeterminate');");
    expect(sql).toContain("REVOKE ALL ON FUNCTION public.begin_toyyibpay_checkout(UUID) FROM PUBLIC, anon, authenticated;");
    expect(sql).toContain("GRANT EXECUTE ON FUNCTION public.begin_toyyibpay_checkout(UUID) TO service_role;");
  });

  it("enforces mandatory requestId and payload fingerprint idempotency on wallet adjustments", () => {
    expect(sql).toContain("ADD COLUMN IF NOT EXISTS request_fingerprint TEXT");
    expect(sql).toContain("RAISE EXCEPTION 'wallet_adjustment_request_id_required'");
    expect(sql).toContain("IF NOT COALESCE(v_matches_payload, FALSE) THEN");
    expect(sql).toContain("RAISE EXCEPTION 'wallet_adjustment_idempotency_conflict'");
    expect(sql).toContain("RAISE EXCEPTION 'refund_review_claimed'");
    expect(sql).toContain("REVOKE ALL ON FUNCTION public.claim_event_refund_review(uuid, uuid, text, text) FROM PUBLIC, anon, authenticated;");
    expect(sql).toContain("REVOKE ALL ON FUNCTION public.release_event_refund_review_claim(uuid, uuid) FROM PUBLIC, anon, authenticated;");
    expect(sql).toContain("DROP FUNCTION IF EXISTS public.apply_wallet_adjustment(uuid, text, text, bigint, text, uuid, text);");
    expect(sql).toContain("DROP FUNCTION IF EXISTS app_private.apply_wallet_adjustment(uuid, text, text, bigint, text, uuid, text);");
    expect(sql).toContain("REVOKE ALL ON FUNCTION app_private.apply_wallet_adjustment(uuid, text, text, bigint, text, uuid, text, uuid) FROM PUBLIC, anon, authenticated;");
    expect(sql).toContain("GRANT EXECUTE ON FUNCTION app_private.apply_wallet_adjustment(uuid, text, text, bigint, text, uuid, text, uuid) TO service_role;");
    expect(sql).toContain("REVOKE ALL ON FUNCTION public.apply_wallet_adjustment(uuid, text, text, bigint, text, uuid, text, uuid) FROM PUBLIC, anon, authenticated;");
    expect(sql).toContain("GRANT EXECUTE ON FUNCTION public.apply_wallet_adjustment(uuid, text, text, bigint, text, uuid, text, uuid) TO service_role;");
  });
});
