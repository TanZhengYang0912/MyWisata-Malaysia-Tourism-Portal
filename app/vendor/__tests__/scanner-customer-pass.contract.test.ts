import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

function read(path: string) {
  return readFileSync(resolve(process.cwd(), path), "utf8");
}

function getPath(obj: unknown, keyPath: string): unknown {
  return keyPath.split(".").reduce<unknown>((value, segment) => {
    if (!value || typeof value !== "object") return undefined;
    return (value as Record<string, unknown>)[segment];
  }, obj);
}

function extractPlaceholders(template: string): string[] {
  return [...template.matchAll(/\{\{\s*([^}\s]+)\s*\}\}/g)].map((match) => match[1]).sort();
}

describe("My Pass unified customer QR & vendor scanner checklist contract", () => {
  it("exposes My Pass trigger in account menu and orders pages while keeping header toolbar uncluttered", () => {
    const layout = read("app/customer/layout.tsx");
    const ordersPage = read("app/customer/orders/page.tsx");
    const orderDetailPage = read("app/customer/orders/[id]/page.tsx");
    const dialog = read("components/customer/my-pass-dialog.tsx");
    const modal = read("components/ui/centered-detail-modal.tsx");

    expect(layout).toContain("MyPassDialog");
    expect(layout).not.toContain("<MyPassButton");
    expect(layout).toContain('key={`my-pass-dialog-${currentUser.id}`}');
    expect(layout).toContain("CUSTOMER_CAPABILITY.ACCOUNT_MUTATION");
    expect(ordersPage).toContain("<MyPassTrigger");
    expect(orderDetailPage).toContain("<MyPassTrigger");
    expect(dialog).toContain("getCustomerPassQrOptions(512)");
    expect(dialog).toContain("/api/customer/my-pass");
    expect(dialog).toContain("60_000");
    expect(dialog).toContain("/customer/orders");
    expect(dialog).toContain("CenteredDetailModal");
    expect(dialog).toContain("AbortController");
    expect(modal).toContain("onCloseRef");
  });

  it("supports customer_pass checklist resolution, all 5 write endpoints, accessible labels, and partial-selection retention in scanner", () => {
    const scanner = read("components/vendor/redemption-scanner.tsx");

    expect(scanner).toContain('kind === "customer_pass"');
    expect(scanner).toContain("selectedPassKeys");
    expect(scanner).toContain("confirmCustomerPassItem");
    expect(scanner).toContain("/bookings/${entry.bookingId}/checkin");
    expect(scanner).toContain("/scanner/fulfil-food-order");
    expect(scanner).toContain("/scanner/fulfil-retail-pickup");
    expect(scanner).toContain("/scanner/fulfil-event-pickup");
    expect(scanner).toContain("/scanner/redeem-voucher");
    expect(scanner).toContain("customerPassPartialSuccess");
    expect(scanner).toContain("entry.pass.remaining");
    expect(scanner).toContain("htmlFor={entriesInputId}");
    expect(scanner).toContain("formatVoucherDiscount");
  });

  it("provides complete trilingual My Pass and scanner customer-pass copy with matching interpolation placeholders", () => {
    const locales = ["en", "zh-CN", "ms"] as const;
    const customerKeys = [
      "ui.myPass.openButton",
      "ui.myPass.eyebrow",
      "ui.myPass.title",
      "ui.myPass.subtitle",
      "ui.myPass.close",
      "ui.myPass.loadFailed",
      "ui.myPass.retry",
      "ui.myPass.qrAlt",
      "ui.myPass.generating",
      "ui.myPass.qrUnavailable",
      "ui.myPass.expiresIn",
      "ui.myPass.expired",
      "ui.myPass.refresh",
      "ui.myPass.copyCode",
      "ui.myPass.copiedCode",
      "ui.myPass.readyItemsHeading_one",
      "ui.myPass.readyItemsHeading_other",
      "ui.myPass.readyItemsHeadingPending",
      "ui.myPass.viewAllOrders",
      "ui.myPass.loadingItems",
      "ui.myPass.itemsLoadFailed",
      "ui.myPass.emptyTitle",
      "ui.myPass.emptyState",
      "ui.myPass.kinds.ticket",
      "ui.myPass.kinds.foodOrder",
      "ui.myPass.kinds.retailPickup",
      "ui.myPass.kinds.eventPickup",
      "ui.myPass.kinds.voucher",
      "ui.myPass.foodModes.dineIn",
      "ui.myPass.foodModes.takeaway",
    ];
    const vendorKeys = [
      "ui.scanner.customerPassKind",
      "ui.scanner.customerPassSelectedCount",
      "ui.scanner.customerPassSelectAll",
      "ui.scanner.customerPassClearSelection",
      "ui.scanner.confirmCustomerPass_one",
      "ui.scanner.confirmCustomerPass_other",
      "ui.scanner.customerPassConfirmed_one",
      "ui.scanner.customerPassConfirmed_other",
      "ui.scanner.customerPassPartialSuccess",
    ];

    const enCustomer = JSON.parse(read("app/i18n/locales/en/customer.json"));
    const enVendor = JSON.parse(read("app/i18n/locales/en/vendor.json"));

    for (const locale of locales) {
      const customerJson = JSON.parse(read(`app/i18n/locales/${locale}/customer.json`));
      const vendorJson = JSON.parse(read(`app/i18n/locales/${locale}/vendor.json`));

      for (const key of customerKeys) {
        const value = getPath(customerJson, key);
        const enValue = getPath(enCustomer, key) as string;
        expect(typeof value, `${locale}/customer.json:${key}`).toBe("string");
        expect((value as string).trim().length, `${locale}/customer.json:${key}`).toBeGreaterThan(0);
        expect(extractPlaceholders(value as string), `${locale}/customer.json:${key} placeholders`).toEqual(extractPlaceholders(enValue));
      }
      for (const key of vendorKeys) {
        const value = getPath(vendorJson, key);
        const enValue = getPath(enVendor, key) as string;
        expect(typeof value, `${locale}/vendor.json:${key}`).toBe("string");
        expect((value as string).trim().length, `${locale}/vendor.json:${key}`).toBeGreaterThan(0);
        expect(extractPlaceholders(value as string), `${locale}/vendor.json:${key} placeholders`).toEqual(extractPlaceholders(enValue));
      }
    }
  });
});
