import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const migration = readFileSync(resolve(process.cwd(), "supabase/migrations/20261217044219_customer_trip_hub_page.sql"), "utf8");

describe("customer Trip Hub page RPC migration", () => {
  it("checks the current owner and validates filter and sort values", () => {
    expect(migration).toMatch(/auth\.uid\(\)/i);
    expect(migration).toMatch(/v_owner_id\s+uuid\s*:=\s*auth\.uid\(\)/i);
    expect(migration).toMatch(/t\.user_id\s*=\s*v_owner_id/i);
    expect(migration).toMatch(/v_status\s+NOT IN\s*\('all',\s*'upcoming',\s*'past',\s*'unscheduled'\)/i);
    expect(migration).toMatch(/v_sort\s+NOT IN\s*\('newest',\s*'oldest',\s*'tripDate'\)/i);
  });

  it("filters and counts before a fixed ten-row page with stable ordering", () => {
    expect(migration).toMatch(/count\(\*\)[\s\S]*?FROM filtered/i);
    expect(migration).toMatch(/LIMIT\s+10/i);
    expect(migration).toMatch(/OFFSET/i);
    expect(migration).toMatch(/updated_at[\s\S]*?created_at[\s\S]*?id/i);
    expect(migration).toMatch(/created_at[\s\S]*?updated_at[\s\S]*?id/i);
    expect(migration).toMatch(/COALESCE\([\s\S]*?start_date[\s\S]*?end_date[\s\S]*?\)[\s\S]*?name[\s\S]*?id/i);
    expect(migration).toMatch(/position\(v_query\s+IN\s+lower\(t\.name\)\)/i);
  });

  it("exposes only an authenticated invoker wrapper", () => {
    expect(migration).toMatch(/CREATE OR REPLACE FUNCTION public\.get_customer_trip_hub_page/i);
    expect(migration).toMatch(/SECURITY INVOKER/i);
    expect(migration).toMatch(/REVOKE ALL ON FUNCTION public\.get_customer_trip_hub_page[^;]*FROM PUBLIC, anon/i);
    expect(migration).toMatch(/GRANT EXECUTE ON FUNCTION public\.get_customer_trip_hub_page[^;]*TO authenticated/i);
    expect(migration).toMatch(/GRANT EXECUTE ON FUNCTION app_private\.get_customer_trip_hub_page[^;]*TO authenticated/i);
  });
});
