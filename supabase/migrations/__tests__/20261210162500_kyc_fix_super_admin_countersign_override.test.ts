import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const migrationSql = readFileSync(
  path.join(process.cwd(), "supabase/migrations/20261210162500_kyc_fix_super_admin_countersign_override.sql"),
  "utf8"
);

describe("20261210162500_kyc_fix_super_admin_countersign_override migration contract", () => {
  it("allows super_admin to authorize countersign when assigned elsewhere", () => {
    const start = migrationSql.indexOf("CREATE OR REPLACE FUNCTION app_private.authorize_kyc_countersign");
    const end = migrationSql.indexOf("$function$;", start);
    const fnBody = migrationSql.slice(start, end);

    expect(fnBody).toContain("AND NOT app_private.is_kyc_review_super_admin()");
    expect(fnBody).toContain("OR v_case.user_id = auth.uid()");
  });

  it("allows independent_second confirmation when primary_actor_id is an active super_admin", () => {
    const start = migrationSql.indexOf("CREATE OR REPLACE FUNCTION app_private.stage_kyc_identity_confirmation_v2");
    const end = migrationSql.indexOf("$function$;", start);
    const fnBody = migrationSql.slice(start, end);

    expect(fnBody).toContain("a.primary_actor_id <> p_expected_actor_id");
    expect(fnBody).toContain("a.primary_actor_id = v_case.assigned_to");
    expect(fnBody).toContain("u.id = a.primary_actor_id");
    expect(fnBody).toContain("r.name = 'super_admin'");
  });
});
