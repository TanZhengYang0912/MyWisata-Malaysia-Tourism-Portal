import { describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { isUserAffiliatedWithVendorOrOutlet } from "@/lib/auth/vendor-self-interaction";

function makeFakeDb(matches: { vendorOwner?: boolean; userRole?: boolean; outletManager?: boolean }) {
  return {
    from(table: string) {
      const chain = {
        select: () => chain,
        eq: () => chain,
        limit: () => chain,
        maybeSingle: async () => {
          if (table === "vendors") return { data: matches.vendorOwner ? { id: "v-1" } : null, error: null };
          if (table === "user_roles") return { data: matches.userRole ? { user_id: "u-1" } : null, error: null };
          if (table === "outlet_managers") return { data: matches.outletManager ? { user_id: "u-1" } : null, error: null };
          return { data: null, error: null };
        },
      };
      return chain;
    },
  } as unknown as SupabaseClient;
}

describe("isUserAffiliatedWithVendorOrOutlet", () => {
  it("returns true for the vendor owner", async () => {
    await expect(
      isUserAffiliatedWithVendorOrOutlet(makeFakeDb({ vendorOwner: true }), "u-1", "v-1", "o-1"),
    ).resolves.toBe(true);
  });

  it("returns true for an assigned outlet manager", async () => {
    await expect(
      isUserAffiliatedWithVendorOrOutlet(makeFakeDb({ outletManager: true }), "u-1", "v-1", "o-1"),
    ).resolves.toBe(true);
  });

  it("returns true when user_roles links the user to the vendor", async () => {
    await expect(
      isUserAffiliatedWithVendorOrOutlet(makeFakeDb({ userRole: true }), "u-1", "v-1", "o-1"),
    ).resolves.toBe(true);
  });

  it("returns false for an unrelated customer", async () => {
    await expect(
      isUserAffiliatedWithVendorOrOutlet(makeFakeDb({}), "u-2", "v-1", "o-1"),
    ).resolves.toBe(false);
  });
});
