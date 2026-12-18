import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const sql = readFileSync(
  new URL("../20261218060300_public_recommendation_projection_invoker.sql", import.meta.url),
  "utf8",
);
const view = sql.match(/CREATE VIEW public\.public_vendor_recommendations[\s\S]*?WHERE vr\.status IN \('approved', 'converted'\);/i)?.[0] ?? "";
const viewProjection = view.match(/SELECT([\s\S]*?)FROM public\.vendor_recommendations/i)?.[1] ?? "";
const publicPolicy = sql.match(/CREATE POLICY vendor_rec_public_approved_read[\s\S]*?;/i)?.[0] ?? "";

describe("public recommendation invoker migration", () => {
  it("uses an invoker-safe, metadata-only projection", () => {
    expect(sql).toMatch(/security_barrier\s*=\s*true/i);
    expect(sql).toMatch(/security_invoker\s*=\s*true/i);
    expect(view).toContain("vr.id");
    expect(view).toContain("vr.recommender_id");
    expect(view).toContain("vr.vendor_name");
    expect(view).toContain("c.name AS category_name");
    expect(view).toContain("vr.state");
    expect(view).toContain("vr.status");
    expect(view).toContain("vr.created_at");
    expect(viewProjection).not.toMatch(/category_id|description|why_recommend|contact_phone|contact_email|formatted_address|resolved_place_id|converted_vendor_id/i);
    expect(sql).toMatch(/DROP VIEW public\.public_vendor_recommendations;\s*CREATE VIEW/i);
    expect(sql).not.toMatch(/DROP VIEW[^;]*CASCADE/i);
  });

  it("limits anonymous base reads to approved metadata columns", () => {
    expect(sql).toMatch(/ALTER TABLE public\.vendor_recommendations ENABLE ROW LEVEL SECURITY/i);
    expect(publicPolicy).toMatch(/FOR SELECT TO anon/i);
    expect(publicPolicy).toMatch(/status IN \('approved', 'converted'\)/i);
    expect(publicPolicy).not.toMatch(/authenticated/i);
    expect(sql).toMatch(/REVOKE ALL ON TABLE public\.vendor_recommendations FROM PUBLIC, anon/i);
    expect(sql).toMatch(/GRANT SELECT \(id, recommender_id, vendor_name, category_id, state, status, created_at\)[\s\S]*?TO anon/i);
    expect(sql).toMatch(/GRANT SELECT ON TABLE public\.public_vendor_recommendations\s+TO anon, authenticated, service_role/i);
    expect(sql).not.toMatch(/GRANT\s+(?:INSERT|UPDATE|DELETE|ALL)[^;]*public_vendor_recommendations/i);
  });
});
