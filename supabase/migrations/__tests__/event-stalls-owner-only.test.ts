import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const sql = readFileSync(join(process.cwd(), "supabase/migrations/20261226000700_event_stalls_owner_only.sql"), "utf8");
const statements = sql.replace(/^--.*$/gm, "");

describe("event stalls are owner-only", () => {
  it("drops the outlet manager branch from both access checks", () => {
    expect(statements).not.toMatch(/outlet_managers/);
    expect(statements).toContain("v.id = p_vendor_id AND v.owner_id = auth.uid()");
    expect(statements).toMatch(/update_campaign_listing[\s\S]*?IF NOT app_private\.can_manage_vendor_events\(v_vendor_id\) THEN/);
  });

  it("keeps the existing function grants", () => {
    expect(statements).not.toMatch(/DROP FUNCTION|GRANT|REVOKE/);
  });
});
