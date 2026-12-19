import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const migrationPath = resolve(
  process.cwd(),
  "supabase/migrations/20261219041500_split_guest_catalogue_read_policies.sql",
);
const tables = ["outlets", "products", "outlet_offers"] as const;

function migrationSql() {
  expect(existsSync(migrationPath), "guest catalogue read split migration must exist").toBe(true);
  return readFileSync(migrationPath, "utf8");
}

function policyText(sql: string, name: string) {
  const start = sql.indexOf(`CREATE POLICY ${name} `);
  expect(start, `${name} must be created`).toBeGreaterThanOrEqual(0);
  const next = sql.indexOf("CREATE POLICY", start + 1);
  return sql.slice(start, next === -1 ? undefined : next);
}

describe("guest catalogue read split migration", () => {
  it("gives guests an approved-only read on outlets, products and outlet offers", () => {
    const sql = migrationSql();

    for (const table of tables) {
      expect(sql).toMatch(new RegExp(`DROP POLICY IF EXISTS ${table}_public_read ON public\\.${table}`, "i"));
      expect(policyText(sql, `${table}_public_read`)).toMatch(
        new RegExp(`ON public\\.${table}\\s+FOR SELECT\\s+TO anon\\s+USING`, "i"),
      );
    }
    expect(policyText(sql, "outlets_public_read")).toMatch(/status::text = 'active' AND review_status::text = 'approved'/);
    expect(policyText(sql, "products_public_read")).toMatch(/status::text = 'active' AND review_status::text = 'approved'/);
  });

  it("keeps owner, manager and staff reads for signed-in users", () => {
    const sql = migrationSql();

    for (const table of tables) {
      expect(policyText(sql, `${table}_authenticated_read`)).toMatch(
        new RegExp(`ON public\\.${table}\\s+FOR SELECT\\s+TO authenticated\\s+USING`, "i"),
      );
    }
    const outlets = policyText(sql, "outlets_authenticated_read");
    expect(outlets).toContain("outlet_managers");
    expect(outlets).toContain("'admin.vendor.manage'");
    expect(outlets).toContain("'admin.catalogue.review'");
    expect(policyText(sql, "outlet_offers_authenticated_read")).toContain("outlet_managers");
  });

  it("keeps staff checks and private tables out of guest policies", () => {
    const sql = migrationSql();

    for (const table of tables) {
      const guestPolicy = policyText(sql, `${table}_public_read`);
      expect(guestPolicy).not.toContain("has_staff_permission");
      expect(guestPolicy).not.toContain("outlet_managers");
      expect(guestPolicy).not.toContain("auth.uid");
    }
  });

  it("never grants anon the staff permission function", () => {
    expect(migrationSql()).not.toMatch(/GRANT EXECUTE ON FUNCTION public\.has_staff_permission[^;]*anon/i);
  });
});
