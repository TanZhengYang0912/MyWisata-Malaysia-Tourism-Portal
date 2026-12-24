import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const migration = readFileSync(resolve(process.cwd(), "supabase/migrations/20261223150500_fix_trip_function_runtime_errors.sql"), "utf8");

describe("trip function runtime fixes", () => {
  it("offsets the hub page with a scalar value instead of a joined column", () => {
    expect(migration).toContain("OFFSET (SELECT (page_meta.page - 1) * 10 FROM page_meta)");
    expect(migration).not.toMatch(/FROM filtered\s+CROSS JOIN page_meta/);
  });

  it("does not name the half-hour series after the variable n", () => {
    expect(migration).toMatch(/\bn integer;/);
    expect(migration).toContain("generate_series(0,47) AS half_hour(step)");
    expect(migration).not.toMatch(/generate_series\([^)]*\) n\b/);
  });
});
