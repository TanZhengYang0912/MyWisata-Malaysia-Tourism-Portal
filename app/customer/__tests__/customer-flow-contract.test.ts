import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { getCustomerBreadcrumbModel } from "@/lib/customer/breadcrumbs";

function read(file: string) {
  return readFileSync(resolve(process.cwd(), file), "utf8");
}

describe("customer purchase flow", () => {
  it("lets customers leave the cart for discovery and continue to checkout", () => {
    const source = read("app/customer/cart/page.tsx");
    expect(source).toContain('href="/customer"');
    expect(source).toContain('tCustomer("ui.cart.continueShopping")');
    expect(read("app/customer/cart/cart-bar.tsx")).toContain('t("ui.cart.checkOut")');
    expect(source).toContain('voucherHref("/customer/checkout", vouchers.usableCodes)');
  });

  it("preserves the selected cart lines across a full checkout navigation", () => {
    const source = read("components/providers/cart.tsx");
    expect(source).toContain("customer-cart-selection-");
    expect(source).toContain("sessionStorage");
  });

  it("lets customers return from checkout when they need to change the cart", () => {
    const source = read("app/customer/checkout/page.tsx");
    expect(source).toContain('voucherHref("/customer/cart", voucherCodes)');
    expect(source).not.toMatch(/"\/customer\/cart"(?!, voucherCodes)/);
    expect(source).toContain('tCustomer("ui.actions.backToCart")');
    expect(source).toContain('tCustomer("ui.checkout.nothing")');
  });

  it("offers both history and discovery after an order is confirmed", () => {
    const source = read("app/customer/orders/[id]/page.tsx");
    expect(source).not.toContain("<BackLink");
    expect(getCustomerBreadcrumbModel("/customer/orders/o1").items.map((item) => item.href)).toContain("/customer/orders");
    expect(source).toContain('href="/customer"');
    expect(source).toContain('tCustomer("ui.actions.continueExploring")');
  });
});
