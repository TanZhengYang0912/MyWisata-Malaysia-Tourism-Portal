import type { ReactNode } from "react";
import type { BreadcrumbItem } from "@/components/shared/breadcrumbs";
import { getVendorHref } from "@/lib/customer/navigation-context";
import { getOutletShopHref } from "@/lib/customer/shop-navigation";
import { outletRepeatsVendor } from "@/lib/outlet-display";

export type CustomerBreadcrumbToken = { labelKey: string; href?: string };
/** `back` is for pages people reach from several places, where one fixed parent would be wrong. */
export type CustomerBreadcrumbModel =
  | { mode: "automatic" | "page-owned" | "hidden"; items: readonly CustomerBreadcrumbToken[] }
  | { mode: "back"; items: readonly []; fallbackHref: string };

const home = { labelKey: "navigation.home", href: "/customer" };
const topLevel: Record<string, string> = {
  explore: "navigation.explore", partners: "navigation.search", vendors: "navigation.search", events: "navigation.events", trip: "navigation.trip",
  activity: "navigation.activity", orders: "accountItems.orders.label", saved: "accountItems.saved.label",
  vouchers: "accountItems.vouchers.label", wallet: "accountItems.wallet.label", notifications: "accountItems.notifications.label",
  profile: "accountItems.profile.label", preferences: "accountItems.preferences.label", support: "accountItems.support.label",
  recommendations: "accountItems.recommendVendor.label", affiliate: "accountItems.earnShare.label",
  calendar: "ui.breadcrumbs.calendar", map: "navigation.map", cart: "ui.cart.title",
  "for-you": "ui.breadcrumbs.forYou",
};
const back: Array<{ pattern: RegExp; fallbackHref: string }> = [
  { pattern: /^\/customer\/(kyc|phone)$/, fallbackHref: "/customer/profile" },
  { pattern: /^\/customer\/bookings\/[^/]+$/, fallbackHref: "/customer/activity?tab=itinerary" },
];
const hidden = { mode: "hidden", items: [] } as const;
const owned = { mode: "page-owned", items: [] } as const;
const nested: Array<{ pattern: RegExp; parent?: string; labelKey: string }> = [
  { pattern: /^\/customer\/orders\/access$/, parent: "orders", labelKey: "ui.breadcrumbs.orderAccess" },
  { pattern: /^\/customer\/orders\/[^/]+$/, parent: "orders", labelKey: "ui.breadcrumbs.orderDetails" },
  { pattern: /^\/customer\/support\/[^/]+$/, parent: "support", labelKey: "ui.breadcrumbs.supportDetails" },
  { pattern: /^\/customer\/recommendations\/[^/]+$/, parent: "recommendations", labelKey: "ui.breadcrumbs.recommendationDetails" },
  { pattern: /^\/customer\/affiliate\/earnings$/, parent: "affiliate", labelKey: "ui.breadcrumbs.earnings" },
  { pattern: /^\/customer\/profile\/register-vendor$/, parent: "profile", labelKey: "accountItems.becomeVendor.label" },
  { pattern: /^\/customer\/profile\/[^/]+$/, labelKey: "ui.breadcrumbs.publicProfile" },
  { pattern: /^\/customer\/event-promotions\/[^/]+$/, labelKey: "ui.breadcrumbs.eventPromotion" },
];

export function getCustomerBreadcrumbModel(pathname: string): CustomerBreadcrumbModel {
  if (pathname === "/customer" || /^\/customer\/checkout(\/|$)/.test(pathname)
    || /^\/customer\/trip\/[^/]+/.test(pathname)
    || /^\/customer\/(outlet|wishlist|search|verification)(\/|$)/.test(pathname)) return hidden;
  if (/^\/customer\/(place|destination|vendor|vendors|outlets|products|activity|experience|events)\/[^/]+/.test(pathname)) return owned;
  // Withdrawals open from the customer and the vendor wallet, so the page picks its own way back.
  if (/^\/customer\/wallet\/withdrawals\/[^/]+$/.test(pathname)) return owned;
  const backMatch = back.find(({ pattern }) => pattern.test(pathname));
  if (backMatch) return { mode: "back", items: [], fallbackHref: backMatch.fallbackHref };
  const nestedMatch = nested.find(({ pattern }) => pattern.test(pathname));
  if (nestedMatch) return { mode: "automatic", items: [
    home,
    ...(nestedMatch.parent ? [{ labelKey: topLevel[nestedMatch.parent], href: `/customer/${nestedMatch.parent}` }] : []),
    { labelKey: nestedMatch.labelKey },
  ] };
  const match = /^\/customer\/([^/]+)$/.exec(pathname);
  const labelKey = match && topLevel[match[1]];
  return labelKey ? { mode: "automatic", items: [home, { labelKey }] } : hidden;
}

type ShopTrailLevel = { id: string; name: string; label: ReactNode };

/** Home › Explore › vendor › outlet › product. The deepest level given is the page itself, so it has no link. */
export function shopTrail({ home: homeLabel, explore, vendor, outlet, product }: {
  home: ReactNode;
  explore: ReactNode;
  vendor?: ShopTrailLevel | null;
  outlet?: ShopTrailLevel | null;
  product?: ReactNode;
}): BreadcrumbItem[] {
  const items: BreadcrumbItem[] = [
    { label: homeLabel, href: "/customer" },
    { label: explore, href: "/customer/explore?tab=experiences" },
  ];
  // An outlet named like its vendor is one level, and the outlet is the page that sells.
  if (vendor && !(outlet && outletRepeatsVendor(outlet.name, vendor.name))) items.push({ label: vendor.label, href: getVendorHref(vendor.id) });
  if (vendor && outlet) items.push({ label: outlet.label, href: getOutletShopHref(outlet.id) });
  if (product) items.push({ label: product });
  return items.map((item, index) => (index === items.length - 1 ? { label: item.label } : item));
}
