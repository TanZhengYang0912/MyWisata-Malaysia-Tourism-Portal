import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const migrationSql = readFileSync(
  path.join(process.cwd(), "supabase/migrations/20261208133500_kyc_fix_super_admin_and_gate_ready.sql"),
  "utf8"
);

describe("20261208133500_kyc_fix_super_admin_and_gate_ready migration contract", () => {
  it("checks super_admin against p_expected_actor_id instead of auth.uid() in service_role RPC", () => {
    const start = migrationSql.indexOf("CREATE OR REPLACE FUNCTION app_private.stage_kyc_identity_confirmation_v2");
    const end = migrationSql.indexOf("$function$;", start);
    const fnBody = migrationSql.slice(start, end);

    expect(fnBody).not.toContain("app_private.is_kyc_review_super_admin()");
    expect(fnBody).toContain("u.id = p_expected_actor_id");
    expect(fnBody).toContain("r.name = 'super_admin'");
  });

  it("restores recently uploaded bound liveness challenges when deleting a draft submission", () => {
    const start = migrationSql.indexOf("CREATE OR REPLACE FUNCTION app_private.schedule_kyc_liveness_purge_on_terminal_status");
    const end = migrationSql.indexOf("$function$;", start);
    const fnBody = migrationSql.slice(start, end);

    expect(fnBody).toContain("IF OLD.status = 'draft' THEN");
    expect(fnBody).toContain("THEN 'uploaded'");
    expect(fnBody).toContain("AND other.status IN ('issued', 'uploaded')");
  });

  it("backfills legacy approved MY_IC bindings and opens kyc_identity_control with a 600s TTL", () => {
    expect(migrationSql).toContain("INSERT INTO app_private.kyc_identity_bindings");
    expect(migrationSql).toContain("'legacy_reserved'");
    expect(migrationSql).toContain("INSERT INTO app_private.kyc_identity_control");
    expect(migrationSql).toContain("VALUES (true, 'ready', 600, 1, clock_timestamp())");
  });
});
