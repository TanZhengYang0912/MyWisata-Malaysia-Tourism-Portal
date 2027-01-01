import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

// CI has no database, so this reads migration SQL. The runtime proof is
// supabase/tests/refund_attempt_and_takeover.sql, run on an empty local Postgres.

function migration(file: string): string {
  return readFileSync(resolve(process.cwd(), "supabase/migrations", file), "utf8");
}

const sql = migration("20270101190022_refund_attempt_and_takeover.sql");
const previous = migration("20261230153343_harden_refund_leases_and_non_event_claims.sql");

function functionText(source: string, name: string): string {
  const start = source.indexOf(`CREATE OR REPLACE FUNCTION public.${name}(`);
  expect(start, `${name} is not defined`).toBeGreaterThanOrEqual(0);
  return source.slice(start, source.indexOf("$function$;", start) + "$function$;".length);
}

// Applies the planned edits to the previous body, so any other difference fails.
function edited(name: string, edits: Array<[string, string]>): string {
  return edits.reduce((text, [from, to]) => {
    expect(text.split(from), `${name}: ${from}`).toHaveLength(2);
    return text.replace(from, () => to);
  }, functionText(previous, name));
}

describe("refund attempt and takeover migration", () => {
  it("defines exactly the three planned functions", () => {
    expect([...sql.matchAll(/^CREATE OR REPLACE FUNCTION ([\w.]+)\(/gm)].map((match) => match[1]).sort()).toEqual([
      "public.reject_order_refund_review",
      "public.release_event_refund_review_claim",
      "public.take_over_refund_review",
    ]);
    expect(sql).toMatch(/^SET lock_timeout = '5s';$/m);
    expect(sql.trimEnd().endsWith("NOTIFY pgrst, 'reload schema';")).toBe(true);
  });

  it("adds the attempt column, empty by default, with its rule as a comment", () => {
    expect(sql).toContain("ALTER TABLE public.refunds ADD COLUMN provider_attempt_id uuid;");
    expect(sql).toContain("COMMENT ON COLUMN public.refunds.provider_attempt_id IS");
  });

  it.each([
    "reject_order_refund_review(uuid, uuid, text)",
    "release_event_refund_review_claim(uuid, uuid)",
    "take_over_refund_review(uuid, uuid, text)",
  ])("lets only service_role execute %s", (signature) => {
    expect(sql).toContain(`REVOKE ALL ON FUNCTION public.${signature} FROM PUBLIC, anon, authenticated;`);
    expect(sql).toContain(`GRANT EXECUTE ON FUNCTION public.${signature} TO service_role;`);
  });

  it("changes Reject only by the open attempt check and the cleared failure", () => {
    expect(functionText(sql, "reject_order_refund_review")).toBe(edited("reject_order_refund_review", [
      ["     OR r.provider_refund_id IS NOT NULL\n", "     OR r.provider_refund_id IS NOT NULL\n     OR r.provider_attempt_id IS NOT NULL\n"],
      ["         review_note = p_note,\n", "         review_note = p_note,\n         provider_failure_code = NULL,\n         provider_failure_message = NULL,\n"],
    ]));
  });

  it("releases a claim only for its current holder and only without an attempt", () => {
    expect(functionText(sql, "release_event_refund_review_claim")).toBe(edited("release_event_refund_review_claim", [
      ["  -- Allow Super Admin takeover so an offline/deactivated claiming admin cannot strand a refund forever.\n",
        "  -- Another admin's claim moves only through take_over_refund_review, which leaves an audit row.\n"],
      [`     AND provider_refund_id IS NULL
     AND refund_scope IS DISTINCT FROM 'event_payment_compensation'
     AND (
       review_claimed_by IS NULL
       OR review_claimed_by = p_actor
       OR public.is_super_admin(p_actor)
     );
`, `     AND review_claimed_by = p_actor
     AND provider_refund_id IS NULL
     AND provider_attempt_id IS NULL;
`],
    ]));
  });

  it("checks a takeover in the planned order, on a locked row, before it writes", () => {
    const text = functionText(sql, "take_over_refund_review");
    expect(text).toContain("SECURITY DEFINER");
    expect(text).toContain("SET search_path TO 'public', 'pg_temp'");
    expect(text).toContain("NOT public.is_super_admin(p_actor)");
    expect(text).not.toContain("has_staff_permission");
    expect(text).toMatch(/FROM public\.refunds WHERE id = p_refund FOR UPDATE/);
    expect([...text.matchAll(/RAISE EXCEPTION '(\w+)'/g)].map((match) => match[1])).toEqual([
      "super_admin_required",
      "refund_reason_invalid",
      "refund_not_pending",
      "self_dealing",
      "refund_not_locked",
    ]);
    expect(text.indexOf("refund_not_locked")).toBeLessThan(text.indexOf("UPDATE public.refunds"));
  });

  it("moves the claim without clearing it and writes one audit row", () => {
    const text = functionText(sql, "take_over_refund_review");
    const update = text.match(/UPDATE public\.refunds[\s\S]*?;/)?.[0] ?? "";
    expect([...update.matchAll(/(\w+) = /g)].map((match) => match[1])).toEqual(["review_claimed_by", "updated_at", "id"]);
    expect(text.match(/INSERT INTO/g)).toHaveLength(1);
    expect(text).toContain("'refund.review_taken_over'");
    expect(text).toContain("jsonb_build_object('claimedBy', r.review_claimed_by, 'claimedAt', r.review_claimed_at)");
    expect(text).toContain("jsonb_build_object('claimedBy', p_actor)");
  });
});
