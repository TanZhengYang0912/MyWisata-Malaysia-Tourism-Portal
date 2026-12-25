import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key: string, options?: Record<string, unknown>) => (options ? `${key} ${Object.values(options).join(" ")}` : key), i18n: { resolvedLanguage: "en" } }) }));
vi.mock("@/components/providers/action-feedback", () => ({ useActionFeedback: () => ({ showFeedback: vi.fn() }) }));

vi.mock("@/components/providers/auth", () => ({ useAuth: () => ({ currentUser: null }) }));
vi.mock("@/components/customer/use-customer-capability-gate", () => ({ useCustomerCapabilityGate: () => ({ openGate: vi.fn(), dialog: null }) }));

import { MerchantVouchers } from "@/components/customer/merchant-vouchers";

const voucher = { id: "a", code: "A", name: "Welcome", voucher_type: "fixed", discount_value: 5, min_spend: 30, valid_until: "2027-01-31T15:59:00Z" };

describe("MerchantVouchers", () => {
  it("shows each offer as a plain panel with its value, name, minimum spend, Malaysia end date and Claim", () => {
    const markup = renderToStaticMarkup(<MerchantVouchers vouchers={[voucher, { id: "b", code: "B", name: "Free tea", voucher_type: "freebie" }]} />);
    expect(markup.match(/<li /g)).toHaveLength(2);
    for (const text of ["ui.voucherHub.title", "ui.voucherHub.fixedOff 5", "Welcome", "ui.voucherHub.minSpend 30", "ui.voucherHub.ends Jan 31, 2027", "ui.voucherHub.freebie", "Free tea"]) expect(markup).toContain(text);
    expect(markup.match(/ui\.voucherHub\.ends/g)).toHaveLength(1);
    expect(markup.match(/ui\.voucherHub\.actions\.claim/g)).toHaveLength(2);
    expect(markup).not.toContain("border-dashed");
    expect(markup).toContain("lg:grid-cols-3");
  });

  it("keeps its page gutter by default (hotel pages) and lets a page that has one drop it", () => {
    expect(renderToStaticMarkup(<MerchantVouchers vouchers={[voucher]} />)).toContain("max-w-7xl");
    expect(renderToStaticMarkup(<MerchantVouchers vouchers={[voucher]} className="" />)).not.toContain("max-w-7xl");
  });

  it("renders nothing without vouchers", () => {
    expect(renderToStaticMarkup(<MerchantVouchers vouchers={[]} />)).toBe("");
  });
});
