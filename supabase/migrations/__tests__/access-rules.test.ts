import { readFileSync, readdirSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

// CI has no database, so this reads migration SQL. The runtime proof is
// supabase/tests/access_rules_contract.sql, run against the linked project.

const migrationsDirectory = resolve(process.cwd(), "supabase/migrations");

function migration(slug: string): string {
  const matches = readdirSync(migrationsDirectory).filter((file) => file.endsWith(`_${slug}.sql`));
  expect(matches, `expected one migration for ${slug}`).toHaveLength(1);
  return readFileSync(resolve(migrationsDirectory, matches[0]), "utf8");
}

function definedFunctions(sql: string): string[] {
  return [...sql.matchAll(/^CREATE OR REPLACE FUNCTION ([\w.]+)\(/gm)].map((match) => match[1]).sort();
}

function functionText(sql: string, name: string): string {
  const start = sql.indexOf(`CREATE OR REPLACE FUNCTION ${name}(`);
  expect(start, `${name} is not defined`).toBeGreaterThanOrEqual(0);
  return sql.slice(start, sql.indexOf("$function$;", start));
}

const raises = (name: string) => `RAISE EXCEPTION '${name}'`;

const ruleByFunction: Record<string, { rule: string; error: string }> = {
  ...Object.fromEntries(
    [
      "app_private.apply_wallet_adjustment",
      "public.claim_event_refund_review",
      "app_private.resolve_guest_affiliate_commission_review",
      "app_private.staff_review_vendor",
      "app_private.staff_set_vendor_suspension",
      "public.set_vendor_fee_tier_pin",
      "app_private.review_catalogue_item",
      "app_private.review_vendor_event_promotion",
      "app_private.set_vendor_event_promotion_visibility",
      "app_private.review_campaign_vendor_registration",
      "app_private.review_campaign_vendor_registration_with_stall",
      "app_private.change_campaign_vendor_stall",
    ].map((name) => [name, { rule: raises("self_dealing"), error: "self_dealing" }]),
  ),
  "app_private.claim_vendor_recommendation": { rule: raises("self_referral"), error: "self_referral" },
  "app_private.resubmit_vendor_event_promotion": { rule: raises("payment_in_progress"), error: "forbidden" },
  "app_private.pay_vendor_event_promotion_from_wallet": { rule: "v.status = 'approved'", error: "forbidden" },
  "app_private.save_event_pickup_slot": { rule: "v.status = 'approved'", error: "forbidden" },
  "app_private.delete_event_pickup_slot": { rule: "v.status = 'approved'", error: "forbidden" },
  "app_private.submit_campaign_vendor_registration": { rule: "mv.status = 'approved'", error: "forbidden" },
  "app_private.resubmit_campaign_vendor_registration": { rule: "v.status = 'approved'", error: "forbidden" },
  "app_private.update_campaign_listing": { rule: "v.status = 'approved'", error: "forbidden" },
  "public.apply_external_reservation": { rule: raises("slot_not_in_source"), error: "slot_not_in_source" },
};

const firstWrite = /\b(?:INSERT INTO|UPDATE|DELETE FROM)\s+public\.|PERFORM app_private\.apply_hotel_profile_submission/;

describe("access rules migration", () => {
  it("redefines exactly the planned functions", () => {
    const sql = migration("enforce_self_dealing_and_ownership_rules");
    expect(definedFunctions(sql)).toEqual(Object.keys(ruleByFunction).sort());
    expect(sql).toContain("SET lock_timeout = '5s';");
  });

  it.each(Object.entries(ruleByFunction))("%s checks its rule before it writes", (name, { rule, error }) => {
    const text = functionText(migration("enforce_self_dealing_and_ownership_rules"), name);
    expect(text).toContain("SECURITY DEFINER");
    expect(text).toContain(raises(error));
    const ruleAt = text.indexOf(rule);
    expect(ruleAt).toBeGreaterThan(0);
    // A cancellation writes on its own path before a booking slot is loaded.
    const path = name === "public.apply_external_reservation" ? text.slice(text.indexOf("-- Lock target slot")) : text;
    expect(path.indexOf(rule)).toBeGreaterThan(0);
    expect(path.indexOf(rule)).toBeLessThan(path.search(firstWrite));
  });

  it("checks a refund before ordinary orders return early", () => {
    const text = functionText(migration("enforce_self_dealing_and_ownership_rules"), "public.claim_event_refund_review");
    expect(text.indexOf(raises("self_dealing"))).toBeLessThan(text.indexOf("jsonb_build_object('event', false)"));
  });

  it("leaves event promotions to the approved owner", () => {
    const sql = migration("enforce_self_dealing_and_ownership_rules");
    for (const name of ["app_private.resubmit_vendor_event_promotion", "app_private.pay_vendor_event_promotion_from_wallet"]) {
      const text = functionText(sql, name);
      expect(text).toContain("v.owner_id = auth.uid() AND v.status = 'approved'");
      expect(text).not.toContain("outlet_managers");
    }
  });
});

describe("suspended vendor fulfilment migration", () => {
  it.each([
    ["public.fulfil_event_pickup", "event_pickup_vendor_unavailable"],
    ["public.fulfil_food_order_group", "food_vendor_unavailable"],
    ["public.fulfil_retail_pickup", "retail_vendor_unavailable"],
  ])("%s accepts only approved and suspended vendors", (name, error) => {
    const text = functionText(migration("suspended_vendor_paid_order_fulfilment"), name);
    expect(text).toMatch(new RegExp(`coalesce\\(\\w+(?:\\.status)?, ''\\) NOT IN \\('approved', 'suspended'\\) THEN\\s+${raises(error)}`));
    expect(text).not.toContain("DISTINCT FROM 'approved'");
  });

  it("redefines only the three fulfilment functions", () => {
    const sql = migration("suspended_vendor_paid_order_fulfilment");
    expect(definedFunctions(sql)).toEqual(["public.fulfil_event_pickup", "public.fulfil_food_order_group", "public.fulfil_retail_pickup"]);
    expect(sql).toContain("SET lock_timeout = '5s';");
  });
});

describe("both migrations", () => {
  it.each(["enforce_self_dealing_and_ownership_rules", "suspended_vendor_paid_order_fulfilment"])(
    "%s keeps its public functions on the server and in the SQL proof",
    (slug) => {
      const sql = migration(slug);
      const contract = readFileSync(resolve(process.cwd(), "supabase/tests/access_rules_contract.sql"), "utf8");
      const names = definedFunctions(sql);
      for (const name of names) expect(contract).toContain(`('${name}(`);
      for (const name of names.filter((entry) => entry.startsWith("public."))) {
        expect(sql).toMatch(new RegExp(`REVOKE ALL ON FUNCTION ${name}\\([^)]*\\) FROM PUBLIC, anon, authenticated;`));
        expect(sql).toMatch(new RegExp(`GRANT EXECUTE ON FUNCTION ${name}\\([^)]*\\) TO service_role;`));
      }
    },
  );
});
