import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { expect, it } from "vitest";

const sql = readFileSync(resolve(
  "supabase/migrations/20261216022500_outlet_manager_invitation_delivery_state.sql",
), "utf8");

it("keeps the exposed acceptance wrapper intact and checks the verified auth email in the private implementation", () => {
  expect(sql).toContain("CREATE OR REPLACE FUNCTION app_private.accept_outlet_manager_invitation");
  expect(sql).not.toContain("CREATE OR REPLACE FUNCTION public.accept_outlet_manager_invitation");
  expect(sql).toMatch(/FROM auth\.users\s+WHERE id = v_user_id AND email_confirmed_at IS NOT NULL/);
  expect(sql).toMatch(/FROM public\.outlets WHERE id = v_outlet_id FOR UPDATE[\s\S]*FROM public\.users WHERE id = v_user_id FOR UPDATE/);
});

it("scopes privileged invitation and assignment writes to the service role", () => {
  for (const name of ["issue_outlet_manager_invitation", "finish_outlet_manager_invitation_email",
    "assign_existing_outlet_manager", "remove_existing_outlet_manager"]) {
    expect(sql).toMatch(new RegExp(`REVOKE ALL ON FUNCTION [^;]*public\\.${name}\\([^;]+FROM PUBLIC, anon, authenticated;`));
    expect(sql).toMatch(new RegExp(`GRANT EXECUTE ON FUNCTION [^;]*public\\.${name}\\([^;]+TO service_role;`));
  }
  expect(sql).toMatch(/v_invitation\.id IS DISTINCT FROM p_expected_invitation_id/);
  expect(sql).toMatch(/WHERE id = p_invitation_id AND token_hash = p_token_hash\s+AND status = 'pending' AND email_delivery_status = 'sending'/);
  expect(sql).not.toMatch(/ADD\s+(?:COLUMN\s+)?(?:raw_token|invite_url)\b/i);
});
