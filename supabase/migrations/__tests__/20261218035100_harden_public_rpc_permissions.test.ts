import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const migrationPath = resolve(
  process.cwd(),
  "supabase/migrations/20261218035100_harden_public_rpc_permissions.sql",
);
const sql = readFileSync(migrationPath, "utf8");
const cartMigration = readFileSync(
  resolve(process.cwd(), "supabase/migrations/20261217042547_trip_checkout_cart_add_idempotency.sql"),
  "utf8",
);

describe("public RPC permission hardening migration", () => {
  it("revokes the legacy cart RPC after the service-only replacement is deployed", () => {
    expect(sql).toMatch(/REVOKE ALL ON FUNCTION public\.upsert_authenticated_cart_item\(uuid, uuid, uuid, integer, integer, numeric, jsonb\)\s+FROM PUBLIC, anon, authenticated, service_role/i);
    expect(cartMigration).toMatch(/REVOKE ALL ON FUNCTION public\.add_trip_checkout_cart_item\([^;]+\)\s+FROM PUBLIC, anon, authenticated, service_role/i);
    expect(cartMigration).toMatch(/GRANT EXECUTE ON FUNCTION public\.add_trip_checkout_cart_item\([^;]+\)\s+TO service_role/i);
  });

  it("keeps recommendation facets available only to authorized staff roles", () => {
    expect(sql).toMatch(/REVOKE ALL ON FUNCTION public\.admin_recommendation_facets\(uuid, text, text, uuid\)\s+FROM PUBLIC, anon/i);
    expect(sql).toMatch(/GRANT EXECUTE ON FUNCTION public\.admin_recommendation_facets\(uuid, text, text, uuid\)\s+TO authenticated, service_role/i);
  });

  it("limits the three service-only functions to service_role", () => {
    for (const signature of [
      "public.purge_expired_closed_accounts(integer)",
      "public.record_profile_bio_violation(uuid)",
      "public.save_moderated_profile_bio(uuid, text)",
    ]) {
      const escaped = signature.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      expect(sql).toMatch(new RegExp(`REVOKE ALL ON FUNCTION ${escaped}\\s+FROM PUBLIC, anon, authenticated`, "i"));
      expect(sql).toMatch(new RegExp(`GRANT EXECUTE ON FUNCTION ${escaped}\\s+TO service_role`, "i"));
    }
  });

  it("preserves the public recommendation read projection without DML grants", () => {
    expect(sql).toMatch(/REVOKE ALL ON TABLE public\.public_vendor_recommendations\s+FROM PUBLIC, anon, authenticated, service_role/i);
    expect(sql).toMatch(/GRANT SELECT ON TABLE public\.public_vendor_recommendations\s+TO anon, authenticated, service_role/i);
    expect(sql).not.toMatch(/GRANT\s+(?:INSERT|UPDATE|DELETE|ALL)[^;]*public_vendor_recommendations/i);
  });
});
