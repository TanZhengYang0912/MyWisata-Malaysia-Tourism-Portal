import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

vi.mock("@/components/providers/action-feedback", () => ({
  useActionFeedback: () => ({ showFeedback: vi.fn() }),
}));

vi.mock("@/components/providers/support-chat", () => ({
  useSupportChat: () => ({ selectChat: vi.fn(), unreadChatCount: 0 }),
}));

vi.mock("@/backend/domains/catalogue", () => ({
  CATEGORIES: [],
  STATES_MY: [],
}));

import VoucherHubClient, { groupVouchersByVendor } from "@/app/customer/vouchers/voucher-hub-client";
import type { CustomerVoucher } from "@/lib/customer/voucher-claims";

function makeVoucher(overrides: Partial<CustomerVoucher> = {}): CustomerVoucher {
  return {
    id: "v-1",
    vendorId: "vendor-1",
    vendorName: "Penang Road Famous Teochew Chendul",
    vendorLogoUrl: "/logo.png",
    vendorCoverUrl: "/cover.jpg",
    outletId: "outlet-1",
    outletName: "Penang Road Famous Teochew Chendul — Lebuh Keng Kwee",
    outletImageUrl: "/outlet-1.jpg",
    locationLabel: "George Town, Penang",
    productId: null,
    productName: null,
    eligibleProductCount: 5,
    eligibleProductNames: ["Original Chendul"],
    eligibleProducts: [{ name: "Original Chendul", imageUrl: null }],
    code: "CHENDUL10",
    name: "10% Off Chendul",
    voucherType: "percent",
    discountValue: 10,
    minSpend: 0,
    validFrom: null,
    validUntil: "2026-11-15T15:59:59Z",
    maxUses: 100,
    usesCount: 0,
    redemptionMode: "both",
    claim: null,
    ...overrides,
  };
}

describe("customer voucher hub header", () => {
  it("removes the help popover while keeping the voucher views and search", () => {
    const markup = renderToStaticMarkup(<VoucherHubClient />);

    expect(markup).not.toContain("ui.voucherHub.howItWorks");
    expect(markup).not.toContain("voucher-help");
    expect(markup).toContain("ui.voucherHub.browseDeals");
    expect(markup).toContain("ui.voucherHub.myVouchers");
    expect(markup).toContain('aria-label="ui.voucherHub.searchLabel"');
    expect(markup).toContain("ui.voucherHub.searchPlaceholder");
  });
});

describe("groupVouchersByVendor", () => {
  it("groups vouchers by vendor, collects distinct branches, and picks the strongest offer", () => {
    const groups = groupVouchersByVendor([
      makeVoucher({ id: "v-1", voucherType: "fixed", discountValue: 5 }),
      makeVoucher({
        id: "v-2",
        outletId: "outlet-2",
        outletName: "Penang Road Famous Teochew Chendul — Queensbay Mall",
        voucherType: "percent",
        discountValue: 15,
      }),
      makeVoucher({
        id: "v-3",
        vendorId: "vendor-2",
        vendorName: "Kooya Handicraft",
        vendorCoverUrl: null,
        outletId: "outlet-3",
        outletName: "Kooya Handicraft — Jalan Tukang Emas",
        outletImageUrl: "/kooya.jpg",
        locationLabel: "Melaka, Melaka",
        voucherType: "percent",
        discountValue: 10,
      }),
    ]);

    expect(groups).toHaveLength(2);
    expect(groups[0].vendorName).toBe("Penang Road Famous Teochew Chendul");
    expect(groups[0].vouchers).toHaveLength(2);
    expect(groups[0].branches).toHaveLength(2);
    expect(groups[0].bestOffer).toEqual({ kind: "percent", value: 15, isRange: true });
    expect(groups[0].coverImageUrl).toBe("/cover.jpg");

    expect(groups[1].vendorName).toBe("Kooya Handicraft");
    expect(groups[1].coverImageUrl).toBe("/kooya.jpg");
    expect(groups[1].bestOffer).toEqual({ kind: "percent", value: 10, isRange: false });
  });
});
