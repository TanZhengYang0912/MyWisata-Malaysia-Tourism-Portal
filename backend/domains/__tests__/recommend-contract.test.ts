import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const source = readFileSync(
  resolve(process.cwd(), "backend/domains/recommend.ts"),
  "utf8",
);

describe("canonical recommendation preference contract", () => {
  it("keeps the shared recommendation domain independent of profile survey persistence", () => {
    expect(source).toContain("preferred_radius_km");
    expect(source).not.toContain("travel_style");
    expect(source).not.toContain("travelStyle");
  });

  it("calls no function that is closed to signed-in users and writes no chat rows", () => {
    for (const file of ["recommend", "discovery", "identity"]) {
      const text = readFileSync(resolve(process.cwd(), `backend/domains/${file}.ts`), "utf8");
      expect(text).not.toMatch(/collaborative_recommendations|review_vendor_recommendation|gen_affiliate_code/);
      expect(text).not.toMatch(/from\("chat_(?:threads|messages)"\)\s*\.(?:insert|upsert|update|delete)\(/);
    }
  });
});
