import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

function read(file: string) {
  return readFileSync(resolve(process.cwd(), file), "utf8");
}

describe("vendor voucher catalogue linkage", () => {
  it("validates voucher product targets against the selected outlet scope", () => {
    const source = read("app/api/vendors/[vendorId]/vouchers/route.ts");
    expect(source).toContain("isProductEligibleForVoucherOutlet");
    expect(source).toContain("INVALID_PRODUCT_SCOPE");
    expect(source).toContain("outlet_offers");
  });

  it("applies the same linkage validation to bulk voucher imports", () => {
    const source = read("app/api/vendors/[vendorId]/vouchers/bulk/route.ts");
    expect(source).toContain("isProductEligibleForVoucherOutlet");
    expect(source).toContain("INVALID_PRODUCT_SCOPE");
    expect(source).toContain("redemption_mode");
  });

  it("keeps manager-created vouchers pending until the HQ owner reviews them", () => {
    const createSource = read("app/api/vendors/[vendorId]/vouchers/route.ts");
    const reviewSource = read("app/api/vendors/[vendorId]/vouchers/[voucherId]/review/route.ts");
    expect(createSource).toContain("created_by: access.access.userId");
    expect(createSource).toContain("resolveVoucherModerationState({ isOutletManager: access.access.isOutletManager");
    expect(reviewSource).toContain("authorizeVendor(vendorId, ['vendor_owner'], { requireApproved: true })");
    expect(reviewSource).toContain("getVendorReviewUpdate");
    expect(reviewSource).toContain("review_vendor_voucher_atomic");
  });

  it("resets the intermediate review stage when voucher content changes", () => {
    const updateSource = read("app/api/vendors/[vendorId]/vouchers/[voucherId]/route.ts");
    expect(updateSource).toContain("vendor_review_status");
    expect(updateSource).toContain("Object.assign(updateData, resolveVoucherModerationState");
  });

  it("offers a returned draft to its manager in the card list and in the desktop table", () => {
    const page = read("app/vendor/vouchers/page.tsx");
    expect(page.split("{canSendToOwner(voucher) && (")).toHaveLength(3);
  });

  it("persists redemption mode in CSV drafts and defaults older rows to online", () => {
    const source = read("app/api/vendors/[vendorId]/vouchers/drafts/route.ts");
    expect(source).toContain("redemptionMode: z.enum(['online', 'in_store', 'both']).default('online')");
  });
});
