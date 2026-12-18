import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const migrationPath = resolve(
  process.cwd(),
  "supabase/migrations/20261217042547_trip_checkout_cart_add_idempotency.sql",
);
const sql = readFileSync(migrationPath, "utf8");

describe("trip checkout cart add idempotency migration", () => {
  it("keeps one private receipt per owner and request key", () => {
    expect(sql).toMatch(/CREATE TABLE\s+app_private\.trip_checkout_cart_add_receipts/i);
    expect(sql).toMatch(/UNIQUE\s*\(\s*user_id\s*,\s*request_id\s*\)/i);
    expect(sql).toMatch(/REVOKE ALL ON TABLE app_private\.trip_checkout_cart_add_receipts FROM PUBLIC, anon, authenticated, service_role/i);
  });

  it("serializes retries, binds the hash to database inputs, and calls the atomic cart core", () => {
    expect(sql).toMatch(/CREATE OR REPLACE FUNCTION public\.add_trip_checkout_cart_item/i);
    expect(sql).toMatch(/p_user_id\s+uuid/i);
    expect(sql).toMatch(/service_role_required/i);
    expect(sql).toMatch(/pg_advisory_xact_lock/i);
    expect(sql).toMatch(/idempotency_key_reused/i);
    expect(sql).toMatch(/v_request_hash\s*:=\s*encode\(extensions\.digest\([\s\S]*?jsonb_build_object\([\s\S]*?p_variant_id[\s\S]*?p_unit_price[\s\S]*?p_stay_details/i);
    expect(sql).not.toMatch(/p_request_hash/i);
    expect(sql).toMatch(/app_private\.upsert_cart_item_core\(/i);
    expect(sql).not.toMatch(/REVOKE ALL ON FUNCTION public\.upsert_authenticated_cart_item\(/i);
    expect(sql).toMatch(/GRANT EXECUTE ON FUNCTION public\.add_trip_checkout_cart_item\([^;]+\)\s+TO service_role/i);
    expect(sql).toMatch(/REVOKE ALL ON FUNCTION public\.add_trip_checkout_cart_item\([^;]+\)\s+FROM PUBLIC, anon, authenticated, service_role/i);
  });

  it("purges at most 100 receipts older than 90 days for service_role only", () => {
    expect(sql).toMatch(/CREATE OR REPLACE FUNCTION public\.purge_expired_trip_checkout_cart_adds\(p_batch_size integer DEFAULT 100\)/i);
    expect(sql).toMatch(/created_at\s*<\s*NOW\(\)\s*-\s*INTERVAL\s*'90 days'/i);
    expect(sql).toMatch(/LEAST\(COALESCE\(p_batch_size,\s*100\),\s*100\)/i);
    expect(sql).toMatch(/REVOKE ALL ON FUNCTION public\.purge_expired_trip_checkout_cart_adds\(integer\)\s+FROM PUBLIC, anon, authenticated/i);
    expect(sql).toMatch(/GRANT EXECUTE ON FUNCTION public\.purge_expired_trip_checkout_cart_adds\(integer\)\s+TO service_role/i);
  });
});
