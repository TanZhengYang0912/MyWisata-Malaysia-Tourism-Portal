// Solar Icons (CC BY 4.0, credited on /legal/about): Linear at rest, Bold when the item is active.
import { BellIcon as BellRingingLinear } from "@solar-icons/react/linear/bell";
import { BellIcon as BellRingingBold } from "@solar-icons/react/bold/bell";
import { Buildings2Icon as BuildingsLinear } from "@solar-icons/react/linear/buildings-2";
import { Buildings2Icon as BuildingsBold } from "@solar-icons/react/bold/buildings-2";
import { CalendarMarkIcon as CalendarCheckLinear } from "@solar-icons/react/linear/calendar-mark";
import { CalendarMarkIcon as CalendarCheckBold } from "@solar-icons/react/bold/calendar-mark";
import { Chart2Icon as ChartLineUpLinear } from "@solar-icons/react/linear/chart-2";
import { Chart2Icon as ChartLineUpBold } from "@solar-icons/react/bold/chart-2";
import { ChatRoundDotsIcon as ChatCircleDotsLinear } from "@solar-icons/react/linear/chat-round-dots";
import { ChatRoundDotsIcon as ChatCircleDotsBold } from "@solar-icons/react/bold/chat-round-dots";
import { ClipboardListIcon as ClipboardTextLinear } from "@solar-icons/react/linear/clipboard-list";
import { ClipboardListIcon as ClipboardTextBold } from "@solar-icons/react/bold/clipboard-list";
import { ConfettiIcon as ConfettiLinear } from "@solar-icons/react/linear/confetti";
import { ConfettiIcon as ConfettiBold } from "@solar-icons/react/bold/confetti";
import { MapPointWaveIcon as MapPinAreaLinear } from "@solar-icons/react/linear/map-point-wave";
import { MapPointWaveIcon as MapPinAreaBold } from "@solar-icons/react/bold/map-point-wave";
import { MegaphoneIcon as MegaphoneLinear } from "@solar-icons/react/linear/megaphone";
import { MegaphoneIcon as MegaphoneBold } from "@solar-icons/react/bold/megaphone";
import { BoxIcon as PackageLinear } from "@solar-icons/react/linear/box";
import { BoxIcon as PackageBold } from "@solar-icons/react/bold/box";
import { QrCodeIcon as QrCodeLinear } from "@solar-icons/react/linear/qr-code";
import { QrCodeIcon as QrCodeBold } from "@solar-icons/react/bold/qr-code";
import { VerifiedCheckIcon as SealCheckLinear } from "@solar-icons/react/linear/verified-check";
import { VerifiedCheckIcon as SealCheckBold } from "@solar-icons/react/bold/verified-check";
import { Bag4Icon as ShoppingBagLinear } from "@solar-icons/react/linear/bag-4";
import { Bag4Icon as ShoppingBagBold } from "@solar-icons/react/bold/bag-4";
import { Widget5Icon as SquaresFourLinear } from "@solar-icons/react/linear/widget-5";
import { Widget5Icon as SquaresFourBold } from "@solar-icons/react/bold/widget-5";
import { Shop2Icon as StorefrontLinear } from "@solar-icons/react/linear/shop-2";
import { Shop2Icon as StorefrontBold } from "@solar-icons/react/bold/shop-2";
import { TicketIcon as TicketLinear } from "@solar-icons/react/linear/ticket";
import { TicketIcon as TicketBold } from "@solar-icons/react/bold/ticket";
import { WalletMoneyIcon as WalletLinear } from "@solar-icons/react/linear/wallet-money";
import { WalletMoneyIcon as WalletBold } from "@solar-icons/react/bold/wallet-money";
import type { NavIcon } from "@/components/shared/nav-icon";
import { OUTLET_MANAGER_SHOP_PAGE_HREF } from "@/lib/vendor/outlet-manager-navigation";

export type VendorNavigationItem = {
  href: string;
  activeHref?: string;
  label: string;
  icon: NavIcon;
  activeIcon?: NavIcon;
};

export type VendorNavigationSection = {
  labelKey: string;
  items: VendorNavigationItem[];
};

// Ordered by F-pattern gravity and daily task frequency: Overview -> Operations -> Events -> Finance -> Brand.
// Every section holds 2–5 items (zero single-item orphan categories).
const VENDOR_OWNER_SECTIONS: VendorNavigationSection[] = [
  {
    labelKey: "overview",
    items: [
      { href: "/vendor/dashboard", label: "Dashboard", icon: SquaresFourLinear, activeIcon: SquaresFourBold },
      { href: "/vendor/inbox", label: "Inbox", icon: ChatCircleDotsLinear, activeIcon: ChatCircleDotsBold },
      { href: "/vendor/announcements", label: "Announcements", icon: BellRingingLinear, activeIcon: BellRingingBold },
    ],
  },
  {
    labelKey: "operations",
    items: [
      { href: "/vendor/orders", label: "Orders", icon: ShoppingBagLinear, activeIcon: ShoppingBagBold },
      { href: "/vendor/bookings", label: "Bookings", icon: CalendarCheckLinear, activeIcon: CalendarCheckBold },
      { href: "/vendor/redemptions", label: "Redemptions", icon: SealCheckLinear, activeIcon: SealCheckBold },
      { href: "/vendor/products", label: "Products", icon: PackageLinear, activeIcon: PackageBold },
      { href: "/vendor/vouchers", label: "Vouchers", icon: TicketLinear, activeIcon: TicketBold },
    ],
  },
  {
    labelKey: "eventsPromotions",
    items: [
      { href: "/vendor/events", label: "Events", icon: ConfettiLinear, activeIcon: ConfettiBold },
      { href: "/vendor/event-orders", label: "Reservations", icon: ClipboardTextLinear, activeIcon: ClipboardTextBold },
      { href: "/vendor/event-promotions", label: "Promotions", icon: MegaphoneLinear, activeIcon: MegaphoneBold },
    ],
  },
  {
    labelKey: "financeInsights",
    items: [
      { href: "/vendor/wallet", label: "Wallet", icon: WalletLinear, activeIcon: WalletBold },
      { href: "/vendor/analytics", label: "Analytics", icon: ChartLineUpLinear, activeIcon: ChartLineUpBold },
    ],
  },
  {
    labelKey: "brandStorefronts",
    items: [
      { href: "/vendor/outlets", label: "Outlets", icon: MapPinAreaLinear, activeIcon: MapPinAreaBold },
      { href: "/vendor/profile", label: "Business profile", icon: BuildingsLinear, activeIcon: BuildingsBold },
    ],
  },
];

// Outlet managers land on Dashboard and keep counter-speed tools (Scanner, Orders, Bookings) right below.
const OUTLET_MANAGER_SECTIONS: VendorNavigationSection[] = [
  {
    labelKey: "overview",
    items: [
      { href: "/vendor/dashboard", label: "Dashboard", icon: SquaresFourLinear, activeIcon: SquaresFourBold },
      { href: "/vendor/inbox", label: "Inbox", icon: ChatCircleDotsLinear, activeIcon: ChatCircleDotsBold },
      { href: "/vendor/announcements", label: "Announcements", icon: BellRingingLinear, activeIcon: BellRingingBold },
    ],
  },
  {
    labelKey: "counterFulfilment",
    items: [
      { href: "/vendor/scanner", label: "Scanner", icon: QrCodeLinear, activeIcon: QrCodeBold },
      { href: "/vendor/orders", label: "Orders", icon: ShoppingBagLinear, activeIcon: ShoppingBagBold },
      { href: "/vendor/bookings", label: "Bookings", icon: CalendarCheckLinear, activeIcon: CalendarCheckBold },
    ],
  },
  {
    labelKey: "catalogOffers",
    items: [
      { href: "/vendor/products", label: "Products", icon: PackageLinear, activeIcon: PackageBold },
      { href: "/vendor/vouchers", label: "Vouchers", icon: TicketLinear, activeIcon: TicketBold },
    ],
  },
  {
    labelKey: "storefrontInsights",
    items: [
      { href: OUTLET_MANAGER_SHOP_PAGE_HREF, activeHref: "/vendor/outlets", label: "Shop page", icon: StorefrontLinear, activeIcon: StorefrontBold },
      { href: "/vendor/analytics", label: "Analytics", icon: ChartLineUpLinear, activeIcon: ChartLineUpBold },
    ],
  },
];

// Event vendors: lead with live Events, Reservations and Scanner; keep Wallet and Announcements together below.
const EVENT_VENDOR_SECTIONS: VendorNavigationSection[] = [
  {
    labelKey: "eventsCheckIn",
    items: [
      { href: "/vendor/events", label: "Events", icon: ConfettiLinear, activeIcon: ConfettiBold },
      { href: "/vendor/event-orders", label: "Reservations", icon: ClipboardTextLinear, activeIcon: ClipboardTextBold },
      { href: "/vendor/scanner", label: "Scanner", icon: QrCodeLinear, activeIcon: QrCodeBold },
    ],
  },
  {
    labelKey: "financeUpdates",
    items: [
      { href: "/vendor/wallet", label: "Wallet", icon: WalletLinear, activeIcon: WalletBold },
      { href: "/vendor/announcements", label: "Announcements", icon: BellRingingLinear, activeIcon: BellRingingBold },
    ],
  },
];

export function getVendorNavigationSections(isOutletManager: boolean, isEventVendor = false): VendorNavigationSection[] {
  if (isEventVendor) return EVENT_VENDOR_SECTIONS;
  return isOutletManager ? OUTLET_MANAGER_SECTIONS : VENDOR_OWNER_SECTIONS;
}
