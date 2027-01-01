"use client";

import { useEffect, useRef, useState, ViewTransition, type MouseEvent } from "react";
import Image from "next/image";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { Bell, ChevronRight, LogIn, LogOut, QrCode, ShoppingCart, Store } from "lucide-react";
import { useRequireRole } from "@/components/providers/auth";
import { useCart } from "@/components/providers/cart";
import dynamic from "next/dynamic";

const ChatbotWidget = dynamic(
  () => import("@/components/shared/chatbot-widget").then((m) => m.ChatbotWidget),
  { ssr: false, loading: () => null },
);
import { HEADER_ICON_BUTTON_CLASS } from "@/components/shared/header-icon-button";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { NotificationBell } from "@/components/shared/notification-bell";
import { CustomerPreferencesMenu } from "@/components/customer/customer-preferences-menu";
import { MY_PASS_QR_UNDER_MAINTENANCE, MyPassDialog } from "@/components/customer/my-pass-dialog";
import { CustomerSiteFooter } from "@/components/customer/customer-site-footer";
import { customerFooterVariant } from "@/lib/customer/footer-navigation";
import { PAGE_TRANSITION } from "@/lib/customer/page-transitions";
import { useCustomerHeaderLayout } from "@/components/customer/use-customer-header-layout";
import { useTranslation } from "react-i18next";
import { WishlistProvider, useWishlist } from "@/components/providers/wishlist";
import { SavedDestinationsProvider, useSavedDestinations } from "@/components/providers/saved-destinations";
import { TripProvider } from "@/components/providers/trip";
import { SupportChatProvider } from "@/components/providers/support-chat";
import { supabase } from "@/backend/supabase";
import { ACCOUNT_MENU_GROUPS, getPartnerMenuItems, getVendorPortalMenuItem, getCustomerAvatarInitials, getCustomerDisplayName, isCustomerNavActive } from "@/lib/customer/header-navigation";
import { CustomerPrimaryNavigation } from "@/components/customer/customer-primary-navigation";
import { CustomerBreadcrumbs } from "@/components/customer/customer-breadcrumbs";
import { LOGO_BRAND_NAME } from "@/lib/i18n/invariant-tokens";
import { guestLoginHref, guestProtectedCustomerPath } from "@/lib/auth/guest-mode";
import { CUSTOMER_CAPABILITY } from "@/lib/auth/customer-capabilities";
import { useCustomerCapabilityGate } from "@/components/customer/use-customer-capability-gate";
import { isCustomerBrowsePath, isPublicCustomerPath } from "@/lib/auth/public-customer-paths";
import { CustomerCapabilityGateProvider } from "@/components/customer/customer-capability-gate-dialog";
import { useViewportClampedPopoverPosition } from "@/components/shared/use-viewport-clamped-popover-position";

const UNREAD_POLL_MS = 30_000;

export default function CustomerLayout({ children }: { children: React.ReactNode }) {
  return (
    <TripProvider>
      <WishlistProvider>
        <SavedDestinationsProvider>
          <SupportChatProvider>
            <CustomerCapabilityGateProvider>
              <CustomerLayoutInner>{children}</CustomerLayoutInner>
            </CustomerCapabilityGateProvider>
          </SupportChatProvider>
        </SavedDestinationsProvider>
      </WishlistProvider>
    </TripProvider>
  );
}

function CustomerLayoutInner({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const isTripRoute = pathname === "/customer/trip" || pathname.startsWith("/customer/trip/");
  const isOrderRoute = pathname === "/customer/orders" || /^\/customer\/orders\/[^/]+\/?$/.test(pathname);
  const isBookingDetailRoute = /^\/customer\/bookings\/[^/]+\/?$/.test(pathname);
  const hideMobileChatLauncher = pathname === "/customer/vouchers" || isOrderRoute || isBookingDetailRoute;
  const isActivityDetailPage = /^\/customer\/(activity|products)\/[^/]+\/?$/.test(pathname);
  const { currentUser, roles = [], loading } = useRequireRole(["customer"], { allowUnauthenticated: isPublicCustomerPath });
  const partnerMenuItems = getPartnerMenuItems(roles);
  const vendorPortalItem = getVendorPortalMenuItem(roles, currentUser?.vendorKind);
  const gate = useCustomerCapabilityGate();
  const { count } = useCart();
  const { savedIds } = useWishlist();
  const { savedStates } = useSavedDestinations();
  const savedCount = savedIds.size + savedStates.size;
  const accountMenuRef = useRef<HTMLDivElement>(null);
  const accountTriggerRef = useRef<HTMLButtonElement>(null);
  const accountPanelRef = useRef<HTMLDivElement>(null);
  const [accountMenuOpen, setAccountMenuOpen] = useState(false);
  const [myPassOpen, setMyPassOpen] = useState(false);
  const accountMenuPosition = useViewportClampedPopoverPosition(accountMenuOpen, accountTriggerRef, accountPanelRef);
  const partnerMenuRef = useRef<HTMLDivElement>(null);
  const headerRef = useRef<HTMLElement>(null);
  const headerLinksRef = useRef<HTMLDivElement>(null);
  const partnerTriggerRef = useRef<HTMLButtonElement>(null);
  const partnerPanelRef = useRef<HTMLDivElement>(null);
  const [partnerMenuOpen, setPartnerMenuOpen] = useState(false);
  const partnerMenuPosition = useViewportClampedPopoverPosition(partnerMenuOpen, partnerTriggerRef, partnerPanelRef);
  // CLAUDE-FIXES-2.md item 1: a dot on the Support account item when there's an
  // unread admin reply anywhere in my tickets. Polled — no realtime chat
  // infra exists elsewhere in this repo to piggyback on.
  const [unreadTickets, setUnreadTickets] = useState(0);

  // Depends on the id: the profile object is replaced on every tab focus.
  const currentUserId = currentUser?.id;
  useEffect(() => {
    if (!currentUserId) return;
    let cancelled = false;
    let inFlight = false;
    async function poll() {
      if (cancelled || document.visibilityState !== "visible" || inFlight) return;
      inFlight = true;
      try {
        const res = await fetch("/api/support/unread-count");
        const body = (await res.json()) as { data: { count: number } | null };
        if (!cancelled && res.ok && body.data) setUnreadTickets(body.data.count);
      } catch {
        // best-effort — a failed poll just leaves the last-known count showing
      } finally {
        inFlight = false;
      }
    }
    function refreshWhenVisible() {
      if (document.visibilityState === "visible") void poll();
    }
    void poll();
    const interval = window.setInterval(() => void poll(), UNREAD_POLL_MS);
    document.addEventListener("visibilitychange", refreshWhenVisible);
    return () => {
      cancelled = true;
      window.clearInterval(interval);
      document.removeEventListener("visibilitychange", refreshWhenVisible);
    };
  }, [currentUserId]);

  // Vendor-chat unread count moved into SupportChatProvider — it's now the
  // floating widget's own toggle-bubble badge, not the account avatar's,
  // since vendor chat has no affordance left in the account menu at all.

  useEffect(() => {
    if (!accountMenuOpen) return;

    function closeOnOutsideClick(event: PointerEvent) {
      if (accountMenuRef.current && !accountMenuRef.current.contains(event.target as Node)) {
        setAccountMenuOpen(false);
      }
    }

    function closeOnEscape(event: KeyboardEvent) {
      if (event.key === "Escape") setAccountMenuOpen(false);
    }

    document.addEventListener("pointerdown", closeOnOutsideClick);
    document.addEventListener("keydown", closeOnEscape);
    return () => {
      document.removeEventListener("pointerdown", closeOnOutsideClick);
      document.removeEventListener("keydown", closeOnEscape);
    };
  }, [accountMenuOpen]);

  useEffect(() => {
    if (!partnerMenuOpen) return;

    function closeOnOutsideClick(event: PointerEvent) {
      if (partnerMenuRef.current && !partnerMenuRef.current.contains(event.target as Node)) {
        setPartnerMenuOpen(false);
      }
    }

    function closeOnEscape(event: KeyboardEvent) {
      if (event.key === "Escape") setPartnerMenuOpen(false);
    }

    document.addEventListener("pointerdown", closeOnOutsideClick);
    document.addEventListener("keydown", closeOnEscape);
    return () => {
      document.removeEventListener("pointerdown", closeOnOutsideClick);
      document.removeEventListener("keydown", closeOnEscape);
    };
  }, [partnerMenuOpen]);

  const { t: tCommon } = useTranslation("common");
  const { t: tCustomer, i18n } = useTranslation("customer");
  useCustomerHeaderLayout(headerRef, headerLinksRef, `${i18n.language}:${currentUser?.id ?? ""}:${loading}`);

  async function handleAuthAction() {
    setAccountMenuOpen(false);
    if (currentUser) {
      const { error } = await supabase.auth.signOut();
      if (error) return;
      router.replace("/login");
    } else {
      router.replace(guestLoginHref(pathname + window.location.search));
    }
  }

  const guestPublic = !currentUser && isPublicCustomerPath(pathname);
  // Browse pages render (and server-render) while sign-in resolves; other pages wait.
  if (loading ? !isCustomerBrowsePath(pathname) : !currentUser && !guestPublic) {
    return <div className="customer-portal min-h-screen flex items-center justify-center text-muted-foreground text-sm">{tCommon("states.loadingEllipsis")}</div>;
  }

  const customerDisplayName = currentUser
    ? getCustomerDisplayName(currentUser, tCommon("strictMigration.accountFallbackName"))
    : tCommon("account.guestMenu");
  function confirmGuestNavigation(event: MouseEvent<HTMLDivElement>) {
    if (loading || currentUser || event.defaultPrevented || (event.button !== 0 && event.button !== 1)) return;
    const anchor = event.target instanceof Element ? event.target.closest("a[href]") : null;
    if (!anchor || anchor.hasAttribute("download")) return;
    const nextPath = guestProtectedCustomerPath(anchor.getAttribute("href")!, window.location.href);
    if (!nextPath) return;
    // Capture runs before Link and descendant click handlers can navigate or mutate.
    event.preventDefault();
    event.stopPropagation();
    gate(CUSTOMER_CAPABILITY.ACCOUNT_MUTATION, nextPath);
    setAccountMenuOpen(false);
    setPartnerMenuOpen(false);
  }

  return (
    <div className="customer-portal min-h-screen flex flex-col" style={{ backgroundColor: "var(--background)" }} onClickCapture={confirmGuestNavigation} onAuxClickCapture={confirmGuestNavigation}>
      {/* One row only when it fits, else the phone's two rows: useCustomerHeaderLayout sets data-layout on this nav. */}
      <nav ref={headerRef} className="group/header sticky top-0 z-40 border-b border-border bg-background/95 backdrop-blur-md print:hidden" data-customer-header="" style={{ viewTransitionName: "customer-header" }}>
        <div className={`max-w-7xl mx-auto px-2 sm:px-6 flex items-center gap-1 sm:gap-8 ${isTripRoute ? "h-14 md:h-17" : "h-17"}`}>
          <Link href="/customer" className="group relative flex items-center gap-2.5 shrink-0">
              {/* Phones get the stacked two-line logo; the horizontal one would be about 12px tall there. */}
              <Image
                src="/branding/mylawatan-logo-stacked.png?v=1"
                alt={LOGO_BRAND_NAME}
                width={1009}
                height={331}
                priority
                data-logo-tone="navy"
                className={`block h-auto sm:hidden ${isTripRoute ? "w-[62px] min-[400px]:w-[76px] min-[420px]:w-[84px]" : "w-[62px] min-[400px]:w-[84px] min-[430px]:w-[94px]"}`}
              />
              {/* White twins, shown only while Home's hero photo is behind the header (globals.css, [data-header-over]). */}
              <Image
                src="/branding/mylawatan-logo-stacked-white.png"
                alt=""
                aria-hidden="true"
                width={1009}
                height={331}
                data-logo-tone="white"
                className={`absolute left-0 top-1/2 -translate-y-1/2 opacity-0 block h-auto sm:hidden ${isTripRoute ? "w-[62px] min-[400px]:w-[76px] min-[420px]:w-[84px]" : "w-[62px] min-[400px]:w-[84px] min-[430px]:w-[94px]"}`}
              />
              <Image
                src="/branding/mylawatan-logo-transparent.png?v=7"
                alt={LOGO_BRAND_NAME}
                width={1880}
                height={271}
                priority
                data-logo-tone="navy"
                className="hidden h-auto sm:block sm:w-[240px] lg:w-[140px] xl:w-[320px]"
              />
              <Image
                src="/branding/mylawatan-logo-transparent-white.png"
                alt=""
                aria-hidden="true"
                width={1880}
                height={271}
                data-logo-tone="white"
                className="absolute left-0 top-1/2 hidden h-auto -translate-y-1/2 opacity-0 sm:block sm:w-[240px] lg:w-[140px] xl:w-[320px]"
              />
          </Link>

          <div ref={headerLinksRef} className="hidden min-w-0 flex-1 items-center gap-5 overflow-hidden xl:flex xl:gap-6 group-data-[layout=single]/header:flex group-data-[layout=stacked]/header:hidden">
              <CustomerPrimaryNavigation pathname={pathname} layout="single" />
          </div>
          <div className="ml-auto flex shrink-0 items-center gap-0.5 sm:gap-1">
            <CustomerPreferencesMenu />
            {currentUser ? <NotificationBell key={currentUser.id} /> : (
              <button type="button" aria-label={tCommon("accessibility.notifications")} onClick={() => gate(CUSTOMER_CAPABILITY.ACCOUNT_MUTATION, "/customer/notifications")} className={HEADER_ICON_BUTTON_CLASS}>
                <Bell size={18} />
              </button>
            )}
            <Link
              href="/customer/cart"
              aria-label={count > 0
                ? tCommon(count === 1 ? "cart.itemCount" : "cart.itemCountPlural", { count })
                : tCommon("cart.label")}
              className={HEADER_ICON_BUTTON_CLASS}
            >
              <ShoppingCart size={18} className="text-foreground" />
              {count > 0 && (
                <span className="absolute -right-1 -top-1 min-w-4 rounded-full bg-primary px-1 text-center text-[0.5625rem] font-bold leading-4 text-white">
                  {count > 99 ? "99+" : count}
                </span>
              )}
            </Link>

            {/* Was nested inside the account dropdown as its own "Partner &
                More" group — pulled out to its own header-level dropdown,
                between the cart and the account menu, per explicit request:
                one click instead of three levels deep in the profile menu. */}
            <div ref={partnerMenuRef} className="relative flex h-full shrink-0 items-center">
              <button
                type="button"
                ref={partnerTriggerRef}
                onClick={() => setPartnerMenuOpen((open) => !open)}
                aria-expanded={partnerMenuOpen}
                aria-haspopup="menu"
                aria-label={tCustomer("accountGroups.more")}
                title={tCustomer("accountGroups.more")}
                className={HEADER_ICON_BUTTON_CLASS}
              >
                <Store size={18} />
              </button>

              {partnerMenuOpen && (
                <div
                  ref={partnerPanelRef}
                  role="menu"
                  aria-label={tCustomer("accountGroups.more")}
                  className="thin-scrollbar fixed z-50 w-72 max-w-[calc(100vw-1rem)] overflow-x-hidden overflow-y-auto rounded-2xl border border-border bg-card p-2 shadow-[0_18px_45px_rgba(1,0,102,0.16)]"
                  style={partnerMenuPosition ?? { visibility: "hidden" }}
                >
                  {partnerMenuItems.map((item) => {
                    const active = isCustomerNavActive(pathname, item.href);
                    return (
                      <Link
                        key={item.href}
                        href={item.href}
                        role="menuitem"
                        aria-current={active ? "page" : undefined}
                        onClick={() => setPartnerMenuOpen(false)}
                        className={`flex items-center gap-3 rounded-xl px-3 py-2.5 transition hover:bg-secondary ${active ? "bg-secondary" : ""}`}
                      >
                        <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-secondary text-primary">
                          <item.icon size={16} />
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-sm font-semibold text-foreground">{tCustomer(`${item.labelKey}.label`)}</span>
                        </span>
                      </Link>
                    );
                  })}
                </div>
              )}
            </div>
          </div>

          <div ref={accountMenuRef} className="relative flex h-full shrink-0 items-center">
              <button
                type="button"
                ref={accountTriggerRef}
                data-account-trigger=""
                onClick={() => setAccountMenuOpen((open) => !open)}
                aria-expanded={accountMenuOpen}
                aria-haspopup="menu"
                aria-label={currentUser
                  ? tCommon("account.openMenuFor", { name: customerDisplayName })
                  : tCommon("account.guestMenu")}
                disabled={loading}
                className="flex min-h-11 min-w-11 items-center justify-center rounded-full border border-primary/45 p-1 transition-colors hover:border-accent active:border-accent"
              >
                <span className="relative flex h-8 w-8 items-center justify-center rounded-full bg-primary text-xs font-bold text-white shadow-xs">
                  <Avatar key={currentUser?.id ?? "guest"} className="h-8 w-8">
                    <AvatarImage src={currentUser?.avatarUrl ?? undefined} alt="" className="object-cover" />
                    <AvatarFallback className="bg-primary text-xs font-bold text-white">
                      {currentUser
                        ? getCustomerAvatarInitials(customerDisplayName, currentUser.avatarInitial)
                        : (loading ? "" : "G")}
                    </AvatarFallback>
                  </Avatar>
                  {unreadTickets > 0 && (
                    <span className="absolute -right-0.5 -top-0.5 h-2.5 w-2.5 rounded-full border-2 border-background bg-destructive" />
                  )}
                </span>
              </button>

              {accountMenuOpen && (
                <div
                  ref={accountPanelRef}
                  role="menu"
                  aria-label={tCommon("account.menu")}
                  className="thin-scrollbar fixed z-50 w-80 max-w-[calc(100vw-1rem)] overflow-x-hidden overflow-y-auto rounded-2xl border border-border bg-card p-2 shadow-[0_18px_45px_rgba(1,0,102,0.16)]"
                  style={accountMenuPosition ?? { visibility: "hidden" }}
                >
                  <div className="border-b border-border px-3 py-2.5">
                    <p className="truncate text-sm font-bold text-foreground">{customerDisplayName}</p>
                    <p className="mt-0.5 truncate text-xs text-muted-foreground">{currentUser?.email ?? tCommon("account.guestMenu")}</p>
                  </div>
                  <div className="pt-1.5">
                    {vendorPortalItem && (
                      <div className="mb-1.5 border-b border-border pb-1.5">
                        <Link
                          href={vendorPortalItem.href}
                          role="menuitem"
                          onClick={() => setAccountMenuOpen(false)}
                          className="flex items-center gap-3 rounded-xl px-3 py-2.5 transition hover:bg-secondary"
                        >
                          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
                            <vendorPortalItem.icon size={16} aria-hidden="true" />
                          </span>
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-sm font-semibold text-foreground">{tCustomer(`${vendorPortalItem.labelKey}.label`)}</span>
                            {currentUser?.vendorName && (
                              <span className="block truncate text-xs text-muted-foreground">{currentUser.vendorName}</span>
                            )}
                          </span>
                          <ChevronRight size={15} aria-hidden="true" className="shrink-0 text-muted-foreground" />
                        </Link>
                      </div>
                    )}
                    {!MY_PASS_QR_UNDER_MAINTENANCE && (
                      <div className="border-b border-border pb-1.5">
                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => {
                            setAccountMenuOpen(false);
                            if (!currentUser) {
                              gate(CUSTOMER_CAPABILITY.ACCOUNT_MUTATION, pathname);
                              return;
                            }
                            setMyPassOpen(true);
                          }}
                          className="flex w-full cursor-pointer items-center gap-3 rounded-xl px-3 py-2.5 text-left transition hover:bg-secondary"
                        >
                          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-secondary text-primary">
                            <QrCode size={16} aria-hidden="true" />
                          </span>
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-sm font-semibold text-foreground">{tCustomer("ui.myPass.openButton")}</span>
                          </span>
                        </button>
                      </div>
                    )}
                    {ACCOUNT_MENU_GROUPS.map((group) => (
                      <div key={group.labelKey} className="not-first:mt-2">
                        <p className="px-3 pb-1 pt-2 text-[0.625rem] font-bold uppercase tracking-[0.14em] text-muted-foreground">{tCustomer(group.labelKey)}</p>
                        {group.items.map((item) => {
                          const active = isCustomerNavActive(pathname, item.href);
                          return (
                            <Link
                              key={item.href}
                              href={item.href}
                              role="menuitem"
                              aria-current={active ? "page" : undefined}
                              aria-label={item.href === "/customer/vouchers" ? tCustomer("accountItems.vouchers.label") : undefined}
                              onClick={() => setAccountMenuOpen(false)}
                              className={`flex items-center gap-3 rounded-xl px-3 py-2.5 transition hover:bg-secondary ${active ? "bg-secondary" : ""}`}
                            >
                              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-secondary text-primary">
                                <item.icon size={16} fill={item.href === "/customer/saved" && savedCount > 0 ? "currentColor" : "none"} />
                              </span>
                              <span className="min-w-0 flex-1">
                                <span className="flex items-center justify-between gap-2 text-sm font-semibold text-foreground">
                                  <span className="flex items-center gap-2 truncate">
                                    {tCustomer(`${item.labelKey}.label`)}
                                    {item.href === "/customer/support" && unreadTickets > 0 && <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-primary" />}
                                  </span>
                                  {item.href === "/customer/saved" && savedCount > 0 && (
                                    <span className="shrink-0 rounded-full bg-primary/10 px-1.5 py-0.5 text-[0.625rem] font-bold text-primary">
                                      {savedCount > 99 ? "99+" : savedCount}
                                    </span>
                                  )}
                                </span>
                              </span>
                            </Link>
                          );
                        })}
                      </div>
                    ))}
                  </div>
                  <div className="mt-2 border-t border-border pt-2">
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => void handleAuthAction()}
                      className="flex min-h-11 w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left text-sm font-semibold text-muted-foreground transition hover:bg-secondary hover:text-primary"
                    >
                      {currentUser ? <LogOut size={16} aria-hidden="true" /> : <LogIn size={16} aria-hidden="true" />}
                      {currentUser ? tCommon("actions.signOut") : tCommon("account.signIn")}
                    </button>
                  </div>
                </div>
              )}
          </div>
        </div>

        {/* Responsive secondary row: the same navigation scrolls horizontally on mobile */}
        <div className={`flex items-center gap-4 overflow-x-auto px-4 hide-scrollbar xl:hidden group-data-[layout=single]/header:hidden group-data-[layout=stacked]/header:flex ${isTripRoute ? "py-1" : "py-2"}`}>
          <CustomerPrimaryNavigation pathname={pathname} layout="stacked" />
        </div>
      </nav>

      {/* Keyed by pathname so every customer route change runs one exit/enter pair; query-only changes do not animate. */}
      <main className={isActivityDetailPage ? "flex-none" : "flex-1 min-h-0"}><ViewTransition key={pathname} enter={PAGE_TRANSITION} exit={PAGE_TRANSITION} default="none"><CustomerBreadcrumbs />{children}</ViewTransition></main>
      {/* Preserve footer space only where the mobile chat launcher is visible. */}
      <CustomerSiteFooter variant={customerFooterVariant(pathname)} className={hideMobileChatLauncher ? "pb-0" : "pb-16 sm:pb-0"} />
      <ChatbotWidget hideLauncherOnMobile={hideMobileChatLauncher} />
      {!MY_PASS_QR_UNDER_MAINTENANCE && currentUser && myPassOpen && (
        <MyPassDialog
          key={`my-pass-dialog-${currentUser.id}`}
          open={myPassOpen}
          onOpenChange={setMyPassOpen}
        />
      )}
    </div>
  );
}
