import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const sql = readFileSync("supabase/migrations/20261212191528_harden_trip_planner_bounds.sql", "utf8");

describe("trip planner bounds hardening migration contract", () => {
  it("enforces the 90-day maximum duration in mutate_customer_trip create", () => {
    expect(sql).toContain("CREATE OR REPLACE FUNCTION app_private.mutate_customer_trip");
    expect(sql).toMatch(/IF p_operation\s*=\s*'create'[\s\S]*?\(t\.end_date\s*-\s*t\.start_date\)\s*\+\s*1\s*>\s*90[\s\S]*?RAISE EXCEPTION 'trip_dates_invalid'/);
  });

  it("rejects non-null scheduled_time for accommodation stops during schedule", () => {
    expect(sql).toMatch(/ELSIF p_operation\s*=\s*'schedule'[\s\S]*?i\.source\s*=\s*'vendor'\s+AND\s+i\.scheduled_time\s+IS NOT NULL[\s\S]*?c\.slug\s*=\s*'accommodation'[\s\S]*?RAISE EXCEPTION 'trip_schedule_invalid'/);
  });

  it("enforces the 90-day maximum duration in update_customer_trip_dates", () => {
    expect(sql).toContain("CREATE OR REPLACE FUNCTION app_private.update_customer_trip_dates");
    expect(sql).toMatch(/\(p_end_date\s*-\s*p_start_date\)\s*\+\s*1\s*>\s*90[\s\S]*?RAISE EXCEPTION 'trip_dates_invalid'/);
  });

  it("preserves owner locking, execution grants, and schema reload", () => {
    expect(sql).toContain("IF auth.uid() IS NULL THEN RAISE EXCEPTION 'authentication_required'; END IF;");
    expect(sql).toContain("REVOKE ALL ON FUNCTION app_private.mutate_customer_trip(text,timestamptz,text,jsonb) FROM PUBLIC,anon,service_role;");
    expect(sql).toContain("GRANT EXECUTE ON FUNCTION app_private.mutate_customer_trip(text,timestamptz,text,jsonb) TO authenticated;");
    expect(sql).toContain("REVOKE ALL ON FUNCTION app_private.update_customer_trip_dates(text,timestamptz,date,date) FROM PUBLIC,anon,authenticated,service_role;");
    expect(sql).toContain("GRANT EXECUTE ON FUNCTION app_private.update_customer_trip_dates(text,timestamptz,date,date) TO authenticated;");
    expect(sql).toContain("NOTIFY pgrst, 'reload schema';");
  });
});
