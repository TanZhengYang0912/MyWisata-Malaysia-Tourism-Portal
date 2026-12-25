import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

function read(file: string) {
  return readFileSync(resolve(process.cwd(), file), "utf8");
}

describe("customer voucher API contracts", () => {
  it("requires a signed-in user for browse and claim routes", () => {
    const browse = read("app/api/customer/vouchers/route.ts");
    const claim = read("app/api/customer/vouchers/claim/route.ts");
    expect(browse).toContain("auth.getUser()");
    expect(claim).toContain("auth.getUser()");
    expect(browse).toContain("UNAUTHORIZED");
    expect(claim).toContain("UNAUTHORIZED");
  });

  it("uses the current user's claim rows when building My Vouchers", () => {
    const browse = read("app/api/customer/vouchers/route.ts");
    expect(browse).toContain("customer_voucher_claims");
    expect(browse).toContain(".eq(\"user_id\", user.id)");
    expect(browse).toContain("tab");
    expect(browse).toContain("claimedVoucherIds");
    expect(browse).toContain('.in("id", [...claimedVoucherIds])');
    expect(browse).toContain("claimedVoucherIds.size === 0");
    expect(browse).toContain("valid_until.is.null,valid_until.gte.");
    expect(browse).toContain("!claimedVoucherIds.has(voucher.id)");
  });

  it("returns real outlet coverage and redemption mode from the catalogue", () => {
    const browse = read("app/api/customer/vouchers/route.ts");
    expect(browse).toContain("outlet_offers");
    expect(browse).toContain("eligibleProductsByOutlet");
    expect(browse).toContain("eligibleProductCount");
    expect(browse).toContain("eligibleProductNames");
    expect(browse).toContain("productName");
    expect(browse).toContain("redemptionMode: row.redemption_mode");
  });

  it("keeps vendor-wide vouchers visible without requiring an outlet relation", () => {
    const browse = read("app/api/customer/vouchers/route.ts");
    expect(browse).not.toContain("outlets!inner");
    expect(browse).toContain("!row.outlet_id");
    expect(browse).toContain('status === "active"');
    expect(browse).toContain('review_status === "approved"');
  });

  it("resolves voucher imagery from the outlet before falling back to vendor branding", () => {
    const browse = read("app/api/customer/vouchers/route.ts");
    expect(browse).toContain("outlet_pages(hero_url)");
    expect(browse).toContain("media_assets(url,alt_text,media_type,sort_order)");
    expect(browse).toContain("managed_by_vendor_id");
    expect(browse).toContain("resolveOutletImage");
    expect(browse).toContain("outletImageUrl");
    expect(browse).toContain("vendors(id,name,logo_url,cover_url)");
    expect(browse).toContain("vendorLogoUrl: vendorImageUrl(vendor?.logo_url)");
    expect(browse).toContain("vendorCoverUrl: vendorImageUrl(vendor?.cover_url)");
  });

  it("does not offer a saved voucher whose total uses are all taken", () => {
    const browse = read("app/api/customer/vouchers/route.ts");
    expect(browse).toContain("unavailable: !row.is_active || isFullyUsed(row)");
  });

  it("claims only by voucher ID and delegates ownership to the RPC", () => {
    const claim = read("app/api/customer/vouchers/claim/route.ts");
    expect(claim).toContain("voucherId");
    expect(claim).toContain("databaseUuidSchema");
    expect(claim).not.toContain("voucherId: z.string().uuid()");
    expect(claim).toContain("claim_voucher");
    expect(claim).toContain("p_voucher_id");
    expect(claim).not.toContain("userId");
  });

  it("shows a saved voucher as used once the customer reached the limit with the typed code", () => {
    const browse = read("app/api/customer/vouchers/route.ts");
    expect(browse).toContain('.from("voucher_redemptions")');
    expect(browse).toContain("uses.length >= row.per_customer_limit");
    expect(browse).toContain('status: "redeemed"');
  });
});
