import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const directory = resolve(process.cwd(), "supabase/migrations");
const file = readdirSync(directory).find((name) => name.endsWith("_registration_photos_to_first_outlet.sql"));
const sql = file ? readFileSync(resolve(directory, file), "utf8") : "";
const definition = sql.slice(sql.indexOf("CREATE OR REPLACE FUNCTION"), sql.indexOf("$function$;")) + "$function$\n";
const photoInsert = definition.slice(definition.indexOf("INSERT INTO public.media_assets"));

// md5(pg_get_functiondef(...)) read from the live database on 2026-12-25, before this migration.
const LIVE_DEFINITION_MD5 = "b98f4ff3bfc8b7a54c359e07233bbab0";

describe("registration photos go to the first outlet", () => {
  it("stores the photos on the new vendor's first outlet in the chosen order", () => {
    expect(photoInsert).toMatch(/\(vendor_id, outlet_id, product_id, url, alt_text, media_type, sort_order\)\s+SELECT\s+v_vendor_id,\s+v_outlet_id,\s+NULL,/);
    expect(photoInsert).toContain("(item.ordinality - 1)::INT");
    expect(definition.indexOf("RETURNING id INTO v_outlet_id")).toBeLessThan(definition.indexOf("INSERT INTO public.media_assets"));
  });

  it("changes nothing else in the live definition", () => {
    const before = definition.replace("    v_vendor_id,\n    v_outlet_id,\n    NULL,", "    v_vendor_id,\n    NULL,\n    NULL,");
    expect(before).not.toBe(definition);
    expect(createHash("md5").update(before).digest("hex")).toBe(LIVE_DEFINITION_MD5);
  });

  it("keeps the function closed to visitors and touches no rows", () => {
    expect(sql).toMatch(/REVOKE ALL ON FUNCTION app_private\.register_vendor_with_outlet\([^)]*\) FROM PUBLIC, anon;/);
    expect(sql).toMatch(/GRANT EXECUTE ON FUNCTION app_private\.register_vendor_with_outlet\([^)]*\) TO authenticated, service_role;/);
    expect(sql.replace(definition.trimEnd(), "")).not.toMatch(/\b(DELETE|UPDATE|INSERT|DROP)\b/);
  });
});
