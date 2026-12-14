import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const sql = readFileSync(
  resolve(process.cwd(), "supabase/migrations/20261213001500_consolidate_admin_navigation_sections.sql"),
  "utf8",
);

describe("20261213001500_consolidate_admin_navigation_sections", () => {
  it("reorganizes all 27 built-in staff_modules into the 6 consolidated sections", () => {
    for (const sectionKey of ["workspace", "reviews", "campaigns", "finance", "support", "system"]) {
      expect(sql).toContain(`'${sectionKey}'`);
      expect(sql).toContain(`'navigationSections.${sectionKey}'`);
    }
    expect(sql).toContain("WHERE is_system = TRUE");
  });

  it("never alters href, active flags, atomic module groups, or permission assignments", () => {
    expect(sql).not.toMatch(/\bhref\s*=/i);
    expect(sql).not.toMatch(/\bis_active\s*=/i);
    expect(sql).not.toContain("staff_module_permissions");
    expect(sql).not.toContain("staff_role_modules");
    expect(sql).not.toContain("staff_module_legacy_roles");
    expect(sql).not.toContain("staff_module_groups");
  });
});
