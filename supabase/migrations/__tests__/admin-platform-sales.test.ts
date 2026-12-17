import { readFileSync, readdirSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const migrationsDirectory = resolve(process.cwd(), "supabase/migrations");

function migration(slug: string): string {
  const matches = readdirSync(migrationsDirectory).filter((file) => file.endsWith(`_${slug}.sql`));
  expect(matches, `expected one migration for ${slug}`).toHaveLength(1);
  return readFileSync(resolve(migrationsDirectory, matches[0]), "utf8");
}

describe("admin platform sales migration", () => {
  const sql = migration("admin_platform_sales");

  it("is a read-only checked function behind the reconciliation permission", () => {
    expect(sql).toContain("CREATE OR REPLACE FUNCTION app_private.get_admin_platform_sales(p_range text)");
    expect(sql).toContain("LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = ''");
    expect(sql).toContain("IF NOT public.has_staff_permission(auth.uid(), 'admin.reconciliation.manage') THEN");
    expect(sql).toContain("RAISE EXCEPTION 'platform_sales_permission_required'");
    expect(sql).toContain("RAISE EXCEPTION 'platform_sales_invalid_range'");
    expect(sql).not.toMatch(/\b(INSERT|UPDATE|DELETE)\s/);
  });

  it("counts sales with the vendor dashboard rule (classifyDashboardSale, mode all)", () => {
    expect(sql).toContain("o.status IN ('paid', 'completed')");
    expect(sql).toContain("p.status = 'succeeded'");
    expect(sql).toContain("WHEN nullif(lower(btrim(p.provider)), '') IS NULL THEN 'unknown'");
    expect(sql).toContain("WHEN lower(btrim(p.provider)) = 'demo' THEN 'demo'");
    expect(sql).toContain("WHEN p.is_live IS TRUE THEN 'live'");
    expect(sql).toContain("WHEN p.is_live IS FALSE THEN 'test'");
    expect(sql).toContain("s.succeeded > 0 AND (s.all_live OR s.all_simulated)");
  });

  it("uses the vendor dashboard ranges and growth rule in Malaysia time", () => {
    expect(sql).toContain("AT TIME ZONE 'Asia/Kuala_Lumpur'");
    expect(sql).toContain("v_today - 6");
    expect(sql).toContain("v_today - 29");
    expect(sql).toContain("date_trunc('month', v_today) - interval '11 months'");
    expect(sql).toContain("round((p_current - p_previous) / p_previous * 100, 1)");
  });

  it("exposes only the signed-in wrapper, like the platform funds functions", () => {
    expect(sql).toContain("CREATE OR REPLACE FUNCTION public.get_admin_platform_sales(p_range text)");
    expect(sql).toContain("LANGUAGE sql SECURITY INVOKER SET search_path = ''");
    expect(sql).toContain("REVOKE ALL ON FUNCTION app_private.get_admin_platform_sales(text), public.get_admin_platform_sales(text)\n  FROM PUBLIC, anon, service_role;");
    expect(sql).toContain("GRANT EXECUTE ON FUNCTION app_private.get_admin_platform_sales(text), public.get_admin_platform_sales(text)\n  TO authenticated;");
  });
});
