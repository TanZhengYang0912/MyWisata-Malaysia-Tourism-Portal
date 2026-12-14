import { readFileSync, readdirSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const migrationsDirectory = resolve(process.cwd(), "supabase/migrations");

function migration(slug: string): string {
  const matches = readdirSync(migrationsDirectory).filter((file) => file.endsWith(`_${slug}.sql`));
  expect(matches, `expected one migration for ${slug}`).toHaveLength(1);
  return readFileSync(resolve(migrationsDirectory, matches[0]), "utf8");
}

describe("profile and recommendation security hardening migration", () => {
  it("revokes anon access on vendor_recommendations and exposes a safe public projection + DB aggregations", () => {
    const sql = migration("profile_recommendation_security_hardening");

    expect(sql).toContain("REVOKE ALL ON TABLE public.vendor_recommendations FROM anon;");
    expect(sql).toContain("CREATE POLICY vendor_rec_read");
    expect(sql).toContain("CREATE OR REPLACE VIEW public.public_vendor_recommendations");
    expect(sql).toContain("GRANT SELECT ON TABLE public.public_vendor_recommendations TO anon, authenticated, service_role;");
    const viewBlock = sql.match(/CREATE OR REPLACE VIEW public\.public_vendor_recommendations[\s\S]*?WHERE vr\.status IN \('approved', 'converted'\);/)?.[0] ?? "";
    expect(viewBlock).toBeTruthy();
    expect(viewBlock).not.toMatch(/contact_phone|contact_email|formatted_address|latitude|longitude/i);
    expect(sql).toContain("CREATE OR REPLACE FUNCTION public.get_converted_vendor_earliest_suggestions()");
    expect(sql).toContain("CREATE OR REPLACE FUNCTION public.admin_recommendation_facets(");
  });

  it("enforces column ACL + trigger boundaries on users profile/moderation fields and atomic bio RPCs", () => {
    const sql = migration("profile_recommendation_security_hardening");

    expect(sql).toContain("REVOKE UPDATE ON TABLE public.users FROM authenticated;");
    expect(sql).toContain("GRANT UPDATE (full_name, display_name, city, country, city_id, country_code, city_source, preferred_locale, updated_at)");
    expect(sql).toContain("RAISE EXCEPTION 'profile_fields_are_server_managed';");
    expect(sql).toContain("CREATE OR REPLACE FUNCTION public.record_profile_bio_violation(");
    expect(sql).toContain("CREATE OR REPLACE FUNCTION public.save_moderated_profile_bio(");
    expect(sql).toContain("AND u.bio_moderated_at IS NOT NULL");
    expect(sql).toContain("CREATE OR REPLACE FUNCTION public.purge_expired_closed_accounts(");
    expect(sql).toContain("NOTIFY pgrst, 'reload schema';");
  });

  it("hardens submit_recommendation_with_evidence validation and explicit image attestation", () => {
    const sql = migration("profile_recommendation_security_hardening");

    expect(sql).toContain("IF NOT app_private.customer_can_submit_recommendation(v_user) THEN");
    expect(sql).toContain("IF NOT COALESCE(p_image_attested, false) THEN");
    expect(sql).toContain("RAISE EXCEPTION 'duplicate_recommendation';");
    expect(sql).toContain("RAISE EXCEPTION 'category_invalid';");
    expect(sql).toContain("p_image_attested boolean DEFAULT false");
  });
});
