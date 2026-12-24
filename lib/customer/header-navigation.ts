import type { LucideIcon } from "lucide-react";
import { ArrowRightLeft, Bookmark, Compass, FileText, Gift, Home, Inbox, Map, ReceiptText, ShieldCheck, SlidersHorizontal, Star, Store, Tag, WalletCards } from "lucide-react";
import type { Role } from "@/backend/core/types";
import { canAccessVendorPortal, getVendorPortalDestination } from "@/lib/auth/role-helpers";

export type CustomerNavigationItem = {
  href: string;
  label: string;
  labelKey: string;
  icon: LucideIcon;
};

export type CustomerAccountItem = CustomerNavigationItem & {
  description: string;
};

export type CustomerAccountGroup = {
  label: string;
  labelKey: string;
  items: CustomerAccountItem[];
};

export const CUSTOMER_NAV: CustomerNavigationItem[] = [
  { href: "/customer", label: "Home", labelKey: "navigation.home", icon: Home },
  { href: "/customer/explore", label: "Explore", labelKey: "navigation.explore", icon: Compass },
  { href: "/customer/trip", label: "Trip", labelKey: "navigation.trip", icon: Map },
];

export const ACCOUNT_MENU_GROUPS: CustomerAccountGroup[] = [
  {
    label: "My Trips & Saved",
    labelKey: "accountGroups.myTravel",
    items: [
      { href: "/customer/saved", label: "Saved", labelKey: "accountItems.saved", description: "Saved places and destinations", icon: Bookmark },
      { href: "/customer/activity?tab=itinerary", label: "My Activity", labelKey: "accountItems.activity", description: "Itineraries and activities", icon: Compass },
    ],
  },
  {
    label: "Orders & Wallet",
    labelKey: "accountGroups.paymentsVerification",
    items: [
      { href: "/customer/orders", label: "My Orders", labelKey: "accountItems.orders", description: "Purchases, bookings and receipts", icon: ReceiptText },
      { href: "/customer/vouchers", label: "My Vouchers", labelKey: "accountItems.vouchers", description: "Claimed partner deals", icon: Tag },
      { href: "/customer/wallet", label: "Wallet", labelKey: "accountItems.wallet", description: "Balance and payouts", icon: WalletCards },
    ],
  },
  {
    label: "Account & Preferences",
    labelKey: "accountGroups.account",
    items: [
      { href: "/customer/profile", label: "Profile & Verification", labelKey: "accountItems.profile", description: "Choose and manage independent verification", icon: ShieldCheck },
      { href: "/customer/preferences", label: "Preferences", labelKey: "accountItems.preferences", description: "Tune your recommendation feed", icon: SlidersHorizontal },
      { href: "/customer/support", label: "Support & Help", labelKey: "accountItems.support", description: "Get help with your trip", icon: Inbox },
      { href: "/legal/privacy", label: "Privacy & Terms", labelKey: "accountItems.privacyTerms", description: "Privacy policy, terms and your data", icon: FileText },
    ],
  },
];

// Was the account dropdown's "Partner & More" group — pulled out to its own
// header-level dropdown (to the right of the account menu) so it's a
// one-click surface rather than nested inside the profile menu.
export const PARTNER_MENU_ITEMS: CustomerAccountItem[] = [
  { href: "/customer/affiliate", label: "Earn & Share", labelKey: "accountItems.earnShare", description: "Manage affiliate activity", icon: Gift },
  { href: "/customer/profile/register-vendor", label: "Become a Vendor", labelKey: "accountItems.becomeVendor", description: "Apply to list your business", icon: Store },
  { href: "/customer/recommendations", label: "Recommend a Vendor", labelKey: "accountItems.recommendVendor", description: "Share local discoveries", icon: Star },
];

const VENDOR_PORTAL_MENU_ITEM: CustomerAccountItem = {
  href: "/vendor/dashboard",
  label: "Switch to Vendor Portal",
  labelKey: "accountItems.vendorPortal",
  description: "Manage your business and outlets",
  icon: ArrowRightLeft,
};

const EVENT_VENDOR_PORTAL_MENU_ITEM: CustomerAccountItem = {
  href: "/vendor/events",
  label: "Switch to Event Vendor Portal",
  labelKey: "accountItems.eventVendorPortal",
  description: "Manage your event stalls and bookings",
  icon: ArrowRightLeft,
};

/**
 * Returns the workspace switcher item for the customer avatar menu when the
 * signed-in user can access a vendor portal (null for guests, pure customers,
 * and internal staff).
 */
export function getVendorPortalMenuItem(
  roles: readonly Role[] = [],
  vendorKind?: "shop" | "event" | null,
): CustomerAccountItem | null {
  if (!canAccessVendorPortal(roles)) return null;
  const destination = getVendorPortalDestination(roles, vendorKind);
  return destination === "/vendor/events" ? EVENT_VENDOR_PORTAL_MENU_ITEM : VENDOR_PORTAL_MENU_ITEM;
}

/**
 * Returns Store dropdown items tailored to the signed-in user's roles.
 * Dual-role vendors hide "Become a Vendor" (since one account can only own one vendor)
 * while keeping the Store dropdown purely C-side growth/community.
 */
export function getPartnerMenuItems(
  roles: readonly Role[] = [],
): CustomerAccountItem[] {
  if (!canAccessVendorPortal(roles)) return PARTNER_MENU_ITEMS;
  return PARTNER_MENU_ITEMS.filter(
    (item) => item.href !== "/customer/profile/register-vendor",
  );
}

export function getAllAccountRoutes(): string[] {
  return [...ACCOUNT_MENU_GROUPS.flatMap((group) => group.items.map((item) => item.href)), ...PARTNER_MENU_ITEMS.map((item) => item.href)];
}

export function getCustomerDisplayName(user: { name?: string | null; email?: string | null }, localizedFallback: string): string {
  const name = user.name?.trim();
  const email = user.email?.trim();
  if (name && name !== email) return name;
  return email?.split("@")[0]?.trim() || name || localizedFallback;
}

export function getCustomerAvatarInitials(displayName?: string | null, fallback = "?"): string {
  const safeFallback = fallback?.trim() || "?";
  const trimmed = displayName?.trim();
  if (!trimmed) return safeFallback;
  const wordHeads = trimmed
    .split(/\s+/)
    .map((word) => word.match(/[\p{L}\p{N}]/u)?.[0] ?? "")
    .filter(Boolean);
  if (wordHeads.length >= 2) {
    return wordHeads.slice(0, 2).join("").toUpperCase();
  }
  const letters = trimmed.match(/[\p{L}\p{N}]/gu) ?? [];
  if (letters.length > 0) {
    return letters.slice(0, 2).join("").toUpperCase();
  }
  return safeFallback;
}

export function isCustomerNavActive(pathname: string, href: string, _source?: string): boolean {
  const targetPath = href.split("?")[0];
  // Home is exactly /customer — use strict equality so it does not light up on every sub-route.
  if (targetPath === "/customer") return pathname === "/customer";
  if (CUSTOMER_NAV.some((item) => item.href === href)) {
    // Events, vendors and products are found through Explore, so their detail pages light it up.
    if (/^\/customer\/(activity|products|vendor|vendors|outlet|outlets|events|place|destination|experience)\/[^/]+/.test(pathname)) return href === "/customer/explore";
  }
  return pathname === targetPath || pathname.startsWith(`${targetPath}/`);
}
