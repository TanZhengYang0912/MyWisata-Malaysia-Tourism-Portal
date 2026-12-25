import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const source = readFileSync(resolve(process.cwd(), "app/customer/cart/page.tsx"), "utf8");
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
    expect(source).toContain('group.outletId !== "unavailable" && outletsStatus === "loading"');
  });

  it("validates only vouchers matching the selected vendor, outlet, and product", () => {
    expect(source).toContain("const candidateVouchers = useMemo(");
    expect(source).toContain("selectedVendorIds.has(voucher.vendorId)");
    expect(source).toContain("selectedOutletIds.has(voucher.outletId)");
    expect(source).toContain("selectedProductIds.has(voucher.productId)");
    expect(source).toContain("mapWithConcurrencyTwo(candidateVouchers, validate, controller.signal)");
  });

  it("explains each voucher scope using the existing cart catalogue data", () => {
    expect(source).toContain("function resolveVoucherScopeLabel(");
    expect(source).toContain("voucher.outletId");
    expect(source).toContain("voucher.vendorId");
    expect(source).toContain("voucher.productId");
    expect(source).toContain("scopeLabel:");
  });

  it("does not format the end date of a voucher that has none", () => {
    expect(source).toMatch(/voucher\.expiresAt\s*\?\s*tCustomer\("ui\.cart\.saveEnds"/);
    expect(source).toContain('tCustomer("ui.cart.saveNoEnd"');
    expect(source).toContain("value ? new Date(value).getTime() : Number.MAX_SAFE_INTEGER");
    for (const locale of localeSources) expect(locale).toContain('"saveNoEnd"');
  });

  it("separates the applied voucher from the other available offers", () => {
    expect(source).toContain("const appliedVoucherOption =");
    expect(source).toContain("const availableVoucherOptions =");
    expect(source).toContain("appliedVoucher?.id !== option.voucher.id");
    expect(source).toContain("availableVoucherOptions.length");
  });

  it("blocks applying another voucher until the current one is removed", () => {
    expect(source).toContain("disabled={applied || hasAppliedVoucher}");
    expect(source).toContain("hasAppliedVoucher={Boolean(appliedVoucher)}");
    expect(source).toContain("disabled={!code.trim() || Boolean(appliedVoucher)}");
    expect(source).toContain("if (appliedVoucher) return;");
    expect(source).toContain("removeCurrentBeforeSwitch");
    localeSources.forEach((localeSource) => expect(localeSource).toContain('"removeCurrentBeforeSwitch"'));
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

  it("uses the resolved seat count before allowing a booking quantity increase", () => {
    expect(source).toMatch(/disabled=\{outletClosed \|\| \(stockLimit !== undefined && item\.qty >= stockLimit\) \|\| \(item\.slotId && availability\.status !== "available"\) \|\| \(availability\.seatsLeft !== undefined && item\.qty >= availability\.seatsLeft\)\}/);
  });

  it("requires accommodation guest details before a cart line can be selected for checkout", () => {
    expect(source).toContain('activity.categorySlug === "accommodation" && !item.stayDetails');
    expect(source).toContain("StayGuestDetailsDialog");
    expect(source).toContain("updateStayDetails(index, details)");
    localeSources.forEach((localeSource) => expect(localeSource).toContain('"completeStayDetails"'));
  });

  it("keeps unavailable cart items visible in a trailing unavailable group instead of silently dropping them", () => {
    const groupsBlock = source.match(/const outletGroups = useMemo\([\s\S]*?\n  \}, \[items, activities, isOutletClosed, outlets, selectableKeys, selectedKeys, linePriceFor\]\);/);
    expect(groupsBlock?.[0]).toBeTruthy();
    expect(groupsBlock?.[0]).not.toContain("if (!activity) return;");
    expect(groupsBlock?.[0]).toContain('const outletId = activity && !isOutletClosed(activity, item) ? (item.outletId ?? activity.outletId) : "unavailable";');
    expect(groupsBlock?.[0]).toContain('Number(a.outletId === "unavailable") - Number(b.outletId === "unavailable")');
  });

  it("does not let a customer select an item from a closed outlet", () => {
    expect(source).toContain('return outletsStatus === "loaded" && !outlets.has(item.outletId ?? activity.outletId);');
    expect(source).toContain("if (isOutletClosed(activity, item)) return [];");
    expect(source).toContain("const available = !outletClosed && availability.available");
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
