import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const routes = [
  "campaign-registrations/route.ts",
  "campaign-registrations/[id]/route.ts",
  "campaign-registrations/[id]/withdraw/route.ts",
  "campaign-listings/[listingId]/route.ts",
  "pickup-slots/route.ts",
  "pickup-slots/[slotId]/route.ts",
];

describe("event stall routes are owner-only", () => {
  it.each(routes)("%s never falls back to the default outlet manager role", (route) => {
    const source = readFileSync(join(process.cwd(), "app/api/vendors/[vendorId]", route), "utf8");
    const calls = source.match(/authorizeVendor\([^)]*\)/g) ?? [];

    expect(calls.length).toBeGreaterThan(0);
    for (const call of calls) expect(call).toContain("['vendor_owner']");
  });
});
