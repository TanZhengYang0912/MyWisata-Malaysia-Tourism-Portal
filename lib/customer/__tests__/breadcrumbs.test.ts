import { readdirSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { getCustomerBreadcrumbModel } from "@/lib/customer/breadcrumbs";

describe("customer breadcrumb routes", () => {
  it("separates automatic, page-owned and hidden routes", () => {
    expect(getCustomerBreadcrumbModel("/customer/explore").mode).toBe("automatic");
    expect(getCustomerBreadcrumbModel("/customer/vendor/v1").mode).toBe("page-owned");
    expect(getCustomerBreadcrumbModel("/customer/checkout").mode).toBe("hidden");
    expect(getCustomerBreadcrumbModel("/customer/trip/t1").mode).toBe("hidden");
    expect(getCustomerBreadcrumbModel("/customer/unknown").mode).toBe("hidden");
  });
  it.each([
    ["/customer/kyc", "/customer/profile"],
    ["/customer/phone", "/customer/profile"],
    ["/customer/bookings/b1", "/customer/activity?tab=itinerary"],
  ])("gives %s a back link with a safe fallback", (path, fallbackHref) => {
    expect(getCustomerBreadcrumbModel(path)).toEqual({ mode: "back", items: [], fallbackHref });
  });
  it("shows the cart a trail and leaves checkout to its progress", () => {
    expect(getCustomerBreadcrumbModel("/customer/cart").items.map((item) => item.labelKey)).toEqual(["navigation.home", "ui.cart.title"]);
    expect(getCustomerBreadcrumbModel("/customer/checkout").mode).toBe("hidden");
  });
  it("gives every customer page a row above its title unless it is listed here on purpose", () => {
    const routes = readdirSync(resolve(process.cwd(), "app/customer"), { recursive: true, encoding: "utf8" })
      .filter((file) => file === "page.tsx" || file.endsWith("/page.tsx"))
      .map((file) => `/customer/${file}`.replace(/\/page\.tsx$/, "").replace(/\[[^\]]+\]/g, "x1"));
    expect(routes.filter((route) => getCustomerBreadcrumbModel(route).mode === "hidden").sort()).toEqual([
      "/customer",
      "/customer/checkout",
      "/customer/checkout/simulator/x1",
      "/customer/checkout/success",
      "/customer/outlet/x1",
      "/customer/search",
      "/customer/trip/x1",
      "/customer/verification",
      "/customer/wishlist",
    ]);
  });
  it("recognizes order access before generic order details", () => {
    expect(getCustomerBreadcrumbModel("/customer/orders/access").items.at(-1)?.labelKey).not.toBe("ui.breadcrumbs.orderDetails");
    expect(getCustomerBreadcrumbModel("/customer/orders/a-uuid").items.at(-1)?.labelKey).toBe("ui.breadcrumbs.orderDetails");
  });
});
