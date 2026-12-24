import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { Bookmark } from "lucide-react";
import {
  ACCOUNT_MENU_GROUPS,
  CUSTOMER_NAV,
  PARTNER_MENU_ITEMS,
  getCustomerAvatarInitials,
  getCustomerDisplayName,
  getAllAccountRoutes,
  isCustomerNavActive,
} from "@/lib/customer/header-navigation";

describe("customer header navigation", () => {
  it("uses the bookmark icon for the Saved account destination", () => {
    const savedEntry = ACCOUNT_MENU_GROUPS.flatMap((group) => group.items)
      .find((item) => item.href === "/customer/saved");

    expect(savedEntry?.icon).toBe(Bookmark);
  });

  it("keeps every customer destination discoverable", () => {
    expect(CUSTOMER_NAV.map((item) => item.href)).toEqual([
      "/customer",
      "/customer/explore",
      "/customer/trip",
    ]);
    expect(CUSTOMER_NAV[0]).toMatchObject({ href: "/customer", label: "Home" });
    expect(CUSTOMER_NAV.some((item) => item.href === "/customer/for-you")).toBe(false);
    expect(CUSTOMER_NAV.some((item) => item.href === "/customer/chat")).toBe(false);
    expect(CUSTOMER_NAV.some((item) => item.href === "/customer/map")).toBe(false);

    expect(getAllAccountRoutes()).toEqual([
      "/customer/saved",
      "/customer/activity?tab=itinerary",
      "/customer/orders",
      "/customer/vouchers",
      "/customer/wallet",
      "/customer/profile",
      "/customer/preferences",
      "/customer/support",
      "/legal/privacy",
      "/customer/affiliate",
      "/customer/profile/register-vendor",
      "/customer/recommendations",
    ]);

    expect(ACCOUNT_MENU_GROUPS.map((group) => group.label)).toEqual([
      "My Trips & Saved",
      "Orders & Wallet",
      "Account & Preferences",
    ]);

    // Pulled out of the account dropdown into its own header-level dropdown —
    // still discoverable, just not nested three levels deep in the profile menu.
    expect(PARTNER_MENU_ITEMS.map((item) => item.href)).toEqual([
      "/customer/affiliate",
      "/customer/profile/register-vendor",
      "/customer/recommendations",
    ]);
  });

  it("makes the existing Profile editor the single Profile & Verification entry", () => {
    const items = ACCOUNT_MENU_GROUPS.flatMap((group) => group.items);
    const profileEntry = items.find((item) => item.labelKey === "accountItems.profile");

    expect(profileEntry).toMatchObject({
      href: "/customer/profile",
      label: "Profile & Verification",
    });
    expect(items.filter((item) => item.href === "/customer/profile")).toHaveLength(1);
    expect(items.some((item) => item.href === "/customer/verification")).toBe(false);
  });

  it("uses a profile name and falls back to an email local part", () => {
    expect(getCustomerDisplayName({ name: "Aisha Lim", email: "aisha@example.com" }, "账户")).toBe("Aisha Lim");
    expect(getCustomerDisplayName({ name: "mock_cf_7@example.com", email: "mock_cf_7@example.com" }, "账户")).toBe("mock_cf_7");
    expect(getCustomerDisplayName({ name: "", email: "" }, "账户")).toBe("账户");
  });

  it("derives two-character initials for signed-in customer avatars without colliding with single-letter guest fallback", () => {
    expect(getCustomerAvatarInitials("Ghee Hiang Owner", "G")).toBe("GH");
    expect(getCustomerAvatarInitials("Aisha Lim", "A")).toBe("AL");
    expect(getCustomerAvatarInitials("alice", "A")).toBe("AL");
    expect(getCustomerAvatarInitials("O'Brien", "O")).toBe("OB");
    expect(getCustomerAvatarInitials("[VIP] Alice", "A")).toBe("VA");
    expect(getCustomerAvatarInitials("陈俊杰", "陈")).toBe("陈俊");
    expect(getCustomerAvatarInitials("", "?")).toBe("?");
  });

  it("matches navigation items by their pathname even when a link has a query", () => {
    expect(isCustomerNavActive("/customer/activity", "/customer/activity?tab=itinerary")).toBe(true);
    expect(isCustomerNavActive("/customer/activity/details", "/customer/activity?tab=itinerary")).toBe(true);
    expect(isCustomerNavActive("/customer/explore", "/customer/for-you")).toBe(false);
  });

  it("activates Home only on exactly /customer, not on sub-routes", () => {
    expect(isCustomerNavActive("/customer", "/customer")).toBe(true);
    expect(isCustomerNavActive("/customer/explore", "/customer")).toBe(false);
    expect(isCustomerNavActive("/customer/vendors", "/customer")).toBe(false);
    expect(isCustomerNavActive("/customer/trip", "/customer")).toBe(false);
  });

  it("matches primary sections for detail routes without trusting unknown sources", () => {
    // Events and vendors live inside Explore now, so their detail pages light up Explore.
    expect(isCustomerNavActive("/customer/activity/p1", "/customer/explore", "vendor")).toBe(true);
    expect(isCustomerNavActive("/customer/products/p1", "/customer/explore", "unexpected")).toBe(true);
    expect(isCustomerNavActive("/customer/vendor/v1/outlet/o1", "/customer/explore")).toBe(true);
    expect(isCustomerNavActive("/customer/vendors/abc", "/customer/explore")).toBe(true);
    expect(isCustomerNavActive("/customer/events/demo-popup-fiesta", "/customer/explore")).toBe(true);
    expect(isCustomerNavActive("/customer/events/event/vendor", "/customer/explore")).toBe(true);
    expect(isCustomerNavActive("/customer/place/penang", "/customer/explore")).toBe(true);
    expect(isCustomerNavActive("/customer/vendorish", "/customer/explore")).toBe(false);
    expect(isCustomerNavActive("/customer/activity", "/customer/explore")).toBe(false);
  });

  it("localizes the reused My Orders account entry", () => {
    const locales = {
      en: JSON.parse(readFileSync(resolve(process.cwd(), "app/i18n/locales/en/customer.json"), "utf8")),
      "zh-CN": JSON.parse(readFileSync(resolve(process.cwd(), "app/i18n/locales/zh-CN/customer.json"), "utf8")),
      ms: JSON.parse(readFileSync(resolve(process.cwd(), "app/i18n/locales/ms/customer.json"), "utf8")),
    };

    expect(locales.en.accountItems.orders).toEqual({ label: "My Orders", description: "Purchases, bookings and receipts" });
    expect(locales["zh-CN"].accountItems.orders).toEqual({ label: "我的订单", description: "购买、预订和收据" });
    expect(locales.ms.accountItems.orders).toEqual({ label: "Pesanan Saya", description: "Pembelian, tempahan dan resit" });
  });

  it("localizes the combined Profile & Verification entry", () => {
    const locales = {
      en: JSON.parse(readFileSync(resolve(process.cwd(), "app/i18n/locales/en/customer.json"), "utf8")),
      "zh-CN": JSON.parse(readFileSync(resolve(process.cwd(), "app/i18n/locales/zh-CN/customer.json"), "utf8")),
      ms: JSON.parse(readFileSync(resolve(process.cwd(), "app/i18n/locales/ms/customer.json"), "utf8")),
    };

    expect(locales.en.accountItems.profile).toEqual({ label: "Profile & Verification", description: "Choose and manage independent verification" });
    expect(locales["zh-CN"].accountItems.profile).toEqual({ label: "资料与验证", description: "选择并管理独立验证" });
    expect(locales.ms.accountItems.profile).toEqual({ label: "Profil & Pengesahan", description: "Pilih dan urus pengesahan berasingan" });
  });
});
