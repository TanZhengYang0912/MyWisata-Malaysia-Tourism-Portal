import { act } from "react";
import { findElements, findOne, installTestDom, TestEvent } from "@/components/shared/__tests__/render-test-dom";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("react-i18next", () => ({
  useTranslation: () => ({ i18n: { resolvedLanguage: "en" }, t: (key: string) => key }),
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

import { PlatformTicket } from "../platform-ticket";
import VoucherHubClient from "@/app/customer/vouchers/voucher-hub-client";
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
  it("keeps both views but hides search until vouchers load", () => {
    const markup = renderToStaticMarkup(<VoucherHubClient />);

    expect(markup).not.toContain("ui.voucherHub.howItWorks");
    expect(markup).not.toContain("voucher-help");
    expect(markup).toContain("ui.voucherHub.browseDeals");
    expect(markup).toContain("ui.voucherHub.myVouchers");
    expect(markup).toContain("ui.voucherHub.title");
    expect(markup).not.toContain("ui.voucherHub.searchPlaceholder");
  });
});

describe("platform deal tickets", () => {
  function render(voucher: CustomerVoucher) {
    return renderToStaticMarkup(<PlatformTicket voucher={voucher} busy={false} onClaim={vi.fn()} />);
  }

  it("only offers unclaimed platform discounts directly", () => {
    expect(render(makeVoucher())).toBe("");
    const voucher = makeVoucher({ platformCap: 15, name: "Malaysia Weekend", vendorId: "platform" });
    const markup = render(voucher);
    expect(markup).toContain("Malaysia Weekend");
    expect(markup).toContain("ui.voucherHub.cap");
    expect(markup).toContain("ui.voucherHub.actions.claim");
    expect(render({ ...voucher, claim: { id: "c", status: "claimed", claimedAt: "", expiresAt: null, redeemedAt: null } })).toBe("");
  });
});

it("claims directly, filters a stale merchant payload and keeps the personal tab", async () => {
  const document = installTestDom();
  Object.defineProperty(window, "location", { configurable: true, value: { search: "" } });
  const { createRoot } = await import("react-dom/client");
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container as unknown as Element);
  const deal = makeVoucher({ id: "platform-1", platformCap: 10, name: "Platform only", vendorId: "platform" });
  const get = vi.fn().mockResolvedValueOnce({ ok: true, json: async () => ({ data: { vouchers: [makeVoucher(), deal] } }) })
    .mockResolvedValue({ ok: true, json: async () => ({ data: { vouchers: [] } }) });
  vi.stubGlobal("fetch", get);
  try {
    await act(async () => { root.render(<VoucherHubClient />); });
    expect(container.textContent).toContain("Platform only");
    expect(container.textContent).not.toContain("10% Off Chendul");
    expect(findOne(container, el => el.tagName === "ARTICLE").getAttribute("class")).toContain("md:col-span-full");
    const click = async (label: string) => {
      const button = findOne(container, (el) => el.tagName === "BUTTON" && el.textContent === label);
      await act(async () => { button.dispatchEvent(new TestEvent("click", { bubbles: true })); });
    };
    await click("ui.voucherHub.actions.claim");
    expect(get).toHaveBeenCalledWith("/api/customer/vouchers/claim", expect.objectContaining({ method: "POST", body: JSON.stringify({ voucherId: deal.id }) }));
    expect(container.textContent).toContain("ui.voucherHub.quiet");
    expect(container.textContent).toContain("ui.voucherHub.viewMine");
    const past = makeVoucher({ vendorName: "Penang Road Famous Teochew Chendul", claim: {
      id: "past", status: "redeemed", claimedAt: "", expiresAt: null, redeemedAt: "2026-12-01T12:00:00Z",
    } });
    get.mockResolvedValueOnce({ ok: true, json: async () => ({ data: { vouchers: [past] } }) });
    await click("ui.voucherHub.myVouchers");
    expect(get).toHaveBeenLastCalledWith("/api/customer/vouchers?tab=mine", expect.anything());
    expect(findOne(container, el => el.tagName === "INPUT").getAttribute("placeholder")).toBe("ui.voucherHub.searchMine");
    const summary = findOne(container, el => el.tagName === "SUMMARY");
    expect(summary.textContent).toContain("Penang Road Famous Teochew Chendul");
    expect(summary.textContent).toContain("ui.voucherHub.actions.redeemed");
    expect(container.textContent).not.toContain("CHENDUL10");
  } finally {
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
  }
});

it.each([2, 3])("keeps search for %i offers and balances the last row", async count => {
  const document = installTestDom();
  Object.defineProperty(window, "location", { configurable: true, value: { search: "" } });
  const { createRoot } = await import("react-dom/client");
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container as unknown as Element);
  const vouchers = Array.from({ length: count }, (_, i) => makeVoucher({ id: String(i), platformCap: 10, vendorId: "platform" }));
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true, json: async () => ({ data: { vouchers } }) }));
  try {
    await act(async () => { root.render(<VoucherHubClient />); });
    expect(findOne(container, el => el.tagName === "INPUT").getAttribute("placeholder")).toBe("ui.voucherHub.searchPlaceholder");
    const tickets = findElements(container, el => el.tagName === "ARTICLE");
    expect(tickets).toHaveLength(count);
    expect(tickets.filter(el => el.getAttribute("class")?.includes("md:col-span-full"))).toHaveLength(count % 2);
  } finally {
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
  }
});
