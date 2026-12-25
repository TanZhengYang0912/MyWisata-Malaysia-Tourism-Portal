import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const files = ["page.tsx", "cart-bar.tsx", "cart-line.tsx", "cart-quantity.tsx", "cart-voucher-row.tsx", "use-cart-vouchers.ts"];
const source = files.map((file) => readFileSync(resolve(process.cwd(), "app/customer/cart", file), "utf8")).join("\n");
const localeSources = ["en", "ms", "zh-CN"].map((locale) =>
  readFileSync(resolve(process.cwd(), `app/i18n/locales/${locale}/customer.json`), "utf8"),
);

describe("cart voucher outlet validation", () => {
  it("uses the cart line's selected outlet before the product default", () => {
    expect(source).toMatch(/outletId:\s*item\.outletId\s*\?\?\s*activity\?\.outletId/);
  });

  it("shows the cart line's selected outlet next to the product", () => {
    expect(source).toContain("const outlet = outlets.get(item.outletId ?? activity.outletId);");
    // Only the outlets in the cart are read, and a pending read is not shown as "Unavailable items".
    expect(source).toContain("useOutletsByIds(cartOutletIds(items, activities))");
    expect(source).not.toContain("getOutlets(");
    expect(source).toContain('outletsStatus === "loading"');
  });

  it("explains each voucher scope using the existing cart catalogue data", () => {
    expect(source).toContain("function resolveVoucherScopeLabel(");
    expect(source).toContain("voucher.outletId");
    expect(source).toContain("voucher.vendorId");
    expect(source).toContain("voucher.productId");
    expect(source).toContain("scopeLabel:");
  });

  it("keeps saved selections until cart activity availability has finished loading", () => {
    expect(source).toContain("activitiesReady");
    expect(source).toMatch(/if \(!activitiesReady \|\| bookingSlotsStatus === "loading" \|\| outletsStatus === "loading"\) return;[\s\S]*selectedKeys\.forEach/);
  });

  it("uses one resolved slot availability decision for cart rows and bulk selection", () => {
    expect(source).toContain("getCartLineAvailability");
    expect(source).toContain("resolveBookingSlotLookupStatus");
    expect(source).toMatch(/const bookingActivityRequestToken = useMemo\(\(\) => Symbol\(bookingActivityKey\)/);
    expect(source).toMatch(/if \(!activitiesReady \|\| bookingSlotsStatus === "loading" \|\| outletsStatus === "loading"\) return;/);
    localeSources.forEach((localeSource) => {
      expect(localeSource).toContain('"checkingAvailability"');
      expect(localeSource).toContain('"availabilityCheckFailed"');
    });
  });

  it("limits the quantity to the stock or the seats left", () => {
    expect(source).toContain("max={stockLimit ?? availability.seatsLeft}");
  });

  it("requires accommodation guest details before a cart line can be selected for checkout", () => {
    expect(source).toContain('activity.categorySlug === "accommodation" && !item.stayDetails');
    expect(source).toContain("StayGuestDetailsDialog");
    expect(source).toContain("updateStayDetails(index, details)");
    localeSources.forEach((localeSource) => expect(localeSource).toContain('"completeStayDetails"'));
  });

  it("keeps the approved cart free of the controls that were taken out", () => {
    expect(source).not.toMatch(/MessageCircle|Wallet|Trash2|findSimilar/);
  });

  it("does not let a customer select an item from a closed outlet", () => {
    expect(source).toContain('return outletsStatus === "loaded" && !outlets.has(item.outletId ?? activity.outletId);');
    expect(source).toContain("if (isOutletClosed(activity, item)) return [];");
    expect(source).toContain("activity && !isOutletClosed(activity, item) ? activity.vendorId");
    expect(source).toContain("return !activity || isOutletClosed(activity, item);");
    localeSources.forEach((localeSource) => expect(localeSource).toContain('"outletClosed"'));
  });

  it("waits for activitiesReady before rendering cart groups and offers bulk removal only when lookup succeeded", () => {
    expect(source).toContain("{!activitiesReady ? (");
    expect(source).toContain('tCustomer("ui.cart.loadingItems")');
    expect(source).toContain("const unavailableKeys = useMemo(() => {");
    expect(source).toContain("if (!activitiesReady || activitiesFailed) return [];");
    expect(source).toContain("!activitiesFailed && unavailableKeys.length > 0");
    expect(source).toContain("await removeItems(unavailableKeys)");
    localeSources.forEach((localeSource) => {
      expect(localeSource).toContain('"loadingItems"');
      expect(localeSource).toContain('"removeAllUnavailable"');
      expect(localeSource).toContain('"removingUnavailable"');
    });
  });
});
