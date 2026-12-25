"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import Link from "next/link";
import { AltArrowDownIcon } from "@solar-icons/react/linear/alt-arrow-down";
import { ArrowRightIcon } from "@solar-icons/react/linear/arrow-right";
import { BellIcon } from "@solar-icons/react/linear/bell";
import { CheckIcon } from "@solar-icons/react/linear/check";
import { CheckReadIcon } from "@solar-icons/react/linear/check-read";
import { useTranslation } from "react-i18next";
import { useAuth } from "@/components/providers/auth";
import { HEADER_ICON_BUTTON_CLASS } from "@/components/shared/header-icon-button";
import { NotificationRow } from "@/components/shared/notification-row";
import { DEFAULT_LOCALE, isAppLocale } from "@/lib/i18n/locale";
import { notificationPollDelay } from "@/lib/notifications/polling";
import { localizeNotification } from "@/lib/notifications/localize";
import { useViewportClampedPopoverPosition } from "@/components/shared/use-viewport-clamped-popover-position";

export type NotificationScope = "customer" | "vendor" | "staff";
export type NotificationCategoryOption = { value: string; label: string; labelKey?: string };
export type NotificationBellProps = {
  scope?: NotificationScope;
  vendorId?: string | null;
  allHref?: string;
  categories?: ReadonlyArray<NotificationCategoryOption>;
};
export type Notification = { id: string; type?: string; title: string; body: string; metadata?: Record<string, unknown>; link: string | null; category: string; readAt: string | null; createdAt: string };
type ApiBody = { data?: { items: Notification[]; total: number }; error?: { message?: string } };

const CUSTOMER_CATEGORIES: NotificationCategoryOption[] = [
  { value: "all", label: "All" },
  { value: "wallet", label: "Wallet" },
  { value: "bookings_purchases", label: "Bookings & Purchases" },
  { value: "recommendations_affiliate", label: "Recommendations & Affiliate" },
  { value: "messages", label: "Messages" },
  { value: "support", label: "Support" },
  { value: "account_security", label: "Account & Security" },
];

const VENDOR_CATEGORIES: NotificationCategoryOption[] = [
  { value: "all", label: "All" },
  { value: "vendor_orders", label: "Orders" },
  { value: "vendor_bookings", label: "Bookings" },
  { value: "vendor_products", label: "Products" },
  { value: "vendor_wallet", label: "Wallet" },
  { value: "vendor_account", label: "Account" },
];

const STAFF_CATEGORIES: NotificationCategoryOption[] = [
  { value: "all", label: "All" },
  { value: "wallet", label: "Wallet" },
  { value: "support", label: "Support" },
  { value: "account_security", label: "Account & Security" },
  { value: "messages", label: "Messages" },
];

const CATEGORY_LABEL_KEYS: Record<string, string> = {
  all: "notifications.categories.all",
  wallet: "notifications.categories.wallet",
  bookings_purchases: "notifications.categories.bookings_purchases",
  recommendations_affiliate: "notifications.categories.recommendations_affiliate",
  support: "notifications.categories.support",
  account_security: "notifications.categories.account_security",
  messages: "notifications.categories.messages",
  vendor_orders: "notifications.categories.vendor_orders",
  vendor_bookings: "notifications.categories.vendor_bookings",
  vendor_products: "notifications.categories.vendor_products",
  vendor_wallet: "notifications.categories.vendor_wallet",
  vendor_account: "notifications.categories.vendor_account",
};

function paramsFor(props: NotificationBellProps, category = "all", read = "all", pageSize = 15, page = 1, countOnly = false) {
  const params = new URLSearchParams({ page: String(page), pageSize: String(pageSize) });
  if (countOnly) params.set("countOnly", "1");
  if (props.scope === "vendor") {
    params.set("scope", "vendor");
    if (props.vendorId) params.set("vendorId", props.vendorId);
  } else if (props.scope === "staff") params.set("scope", "staff");
  if (category !== "all") params.set("category", category);
  if (read !== "all") params.set("read", read);
  return params;
}

/**
 * Headers use `backdrop-filter`, which turns them into the containing block of
 * `position: fixed` children, so a fixed panel inside the header is offset by
 * the header's own position. Portal out of the header; stay inside the
 * `.vendor-portal` wrapper when present so its scoped tokens still apply.
 */
function portalTarget(trigger: HTMLElement | null): HTMLElement {
  const scoped = typeof trigger?.closest === "function" ? trigger.closest<HTMLElement>(".vendor-portal") : null;
  return scoped ?? document.body;
}

export function NotificationBell({ scope = "customer", vendorId = null, allHref, categories }: NotificationBellProps) {
  const resolvedCategories = (categories ?? (scope === "vendor" ? VENDOR_CATEGORIES : scope === "staff" ? STAFF_CATEGORIES : CUSTOMER_CATEGORIES))
    .filter((option) => option.value !== "unread");
  const props = {
    scope,
    vendorId,
    allHref: allHref ?? (scope === "staff" ? "/admin/notifications" : "/customer/notifications"),
    categories: resolvedCategories,
  };
  const { t, i18n } = useTranslation("common");
  const { currentUser, vendorHomeHref, refreshUser } = useAuth();
  const locale = isAppLocale(i18n.resolvedLanguage) ? i18n.resolvedLanguage : DEFAULT_LOCALE;
  const identityKey = `${currentUser?.id ?? "guest"}:${scope}:${scope === "vendor" ? vendorId ?? "" : ""}`;
  const identityRef = useRef(identityKey);
  useLayoutEffect(() => {
    identityRef.current = identityKey;
  }, [identityKey]);

  const [open, setOpen] = useState(false);
  const [categoryMenuOpen, setCategoryMenuOpen] = useState(false);
  // Resolved on click (not during render) so the panel can portal out of the header.
  const [portalContainer, setPortalContainer] = useState<HTMLElement | null>(null);
  const [items, setItems] = useState<Notification[]>([]);
  const [feedIdentityKey, setFeedIdentityKey] = useState<string | null>(null);
  const [unread, setUnread] = useState(0);
  const [unreadIdentityKey, setUnreadIdentityKey] = useState<string | null>(null);
  const [category, setCategory] = useState("all");
  const [readFilter, setReadFilter] = useState<"all" | "unread">("all");
  const [total, setTotal] = useState(0);
  const [loadingMore, setLoadingMore] = useState(false);
  const [markingReadKeys, setMarkingReadKeys] = useState<string[]>([]);

  const itemsRef = useRef<Notification[]>(items);
  const feedGenerationRef = useRef(0);
  // Bumped only when notices are marked read. Opening or loading the feed must not discard a fresh unread count.
  const readGenerationRef = useRef(0);
  const markAllGenerationRef = useRef(0);
  const loadMoreRequestIdRef = useRef(0);
  const inFlightMarkReadKeysRef = useRef<Set<string>>(new Set());
  const markedReadKeysRef = useRef<Set<string>>(new Set());
  const markingAllRef = useRef(false);
  useLayoutEffect(() => {
    itemsRef.current = items;
  }, [items]);

  const ref = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const categoryMenuRef = useRef<HTMLDivElement>(null);
  const categoryTriggerRef = useRef<HTMLButtonElement>(null);
  const popoverPosition = useViewportClampedPopoverPosition(open, triggerRef, panelRef);

  const visibleItems = feedIdentityKey === identityKey ? items : [];
  const visibleUnread = unreadIdentityKey === identityKey ? unread : 0;
  const visibleTotal = feedIdentityKey === identityKey ? total : 0;

  function labelForCategory(option: NotificationCategoryOption) {
    if (option.value === "all") {
      return t("notifications.allCategories");
    }
    const key = option.labelKey ?? CATEGORY_LABEL_KEYS[option.value];
    return key ? t(key) : option.label;
  }

  const activeCategoryOption = props.categories.find((option) => option.value === category) ?? { value: "all", label: "All" };
  const activeCategoryLabel = labelForCategory(activeCategoryOption);

  useEffect(() => {
    inFlightMarkReadKeysRef.current.clear();
    markedReadKeysRef.current.clear();
    markingAllRef.current = false;
  }, [identityKey]);

  useEffect(() => {
    let cancelled = false;
    let inFlight = false;
    let consecutiveFailures = 0;
    let timer: number | null = null;
    const requestIdentity = identityKey;
    async function refreshUnread() {
      if (cancelled) return;
      if (document.visibilityState !== "visible" || inFlight) {
        scheduleNext();
        return;
      }
      inFlight = true;
      let succeeded = false;
      const startGeneration = readGenerationRef.current;
      try {
        const response = await fetch(`/api/notifications?${paramsFor({ scope, vendorId }, "all", "unread", 1, 1, true)}`);
        const body = await response.json() as ApiBody;
        if (!cancelled && identityRef.current === requestIdentity && readGenerationRef.current === startGeneration && response.ok && body.data) {
          setUnread(body.data.total);
          setUnreadIdentityKey(requestIdentity);
          succeeded = true;
        }
      } catch {
        // Keep the last known badge count when the poll is temporarily unavailable.
      } finally {
        inFlight = false;
        consecutiveFailures = succeeded ? 0 : Math.min(consecutiveFailures + 1, 10);
        scheduleNext();
      }
    }
    function scheduleNext() {
      if (cancelled) return;
      if (timer !== null) window.clearTimeout(timer);
      timer = window.setTimeout(() => void refreshUnread(), notificationPollDelay(30_000, consecutiveFailures));
    }
    function refreshWhenVisible() {
      if (document.visibilityState === "visible") void refreshUnread();
    }
    void refreshUnread();
    document.addEventListener("visibilitychange", refreshWhenVisible);
    return () => {
      cancelled = true;
      if (timer !== null) window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", refreshWhenVisible);
    };
  }, [identityKey, scope, vendorId]);

  useEffect(() => {
    feedGenerationRef.current += 1;
    let cancelled = false;
    let inFlight = false;
    let consecutiveFailures = 0;
    let timer: number | null = null;
    const requestIdentity = identityKey;
    async function refreshFeed() {
      if (!open || cancelled) return;
      if (document.visibilityState !== "visible" || inFlight) {
        scheduleNext();
        return;
      }
      inFlight = true;
      let succeeded = false;
      const startGeneration = feedGenerationRef.current;
      try {
        const response = await fetch(`/api/notifications?${paramsFor({ scope, vendorId }, category, readFilter)}`);
        const body = await response.json() as ApiBody;
        if (!cancelled && identityRef.current === requestIdentity && feedGenerationRef.current === startGeneration && response.ok && body.data) {
          setItems(body.data.items);
          setFeedIdentityKey(requestIdentity);
          setTotal(body.data.total);
          succeeded = true;
        }
      } catch {
        // Keep the last loaded notification feed when the request is unavailable.
      } finally {
        inFlight = false;
        consecutiveFailures = succeeded ? 0 : Math.min(consecutiveFailures + 1, 10);
        scheduleNext();
      }
    }
    function scheduleNext() {
      if (cancelled || !open) return;
      if (timer !== null) window.clearTimeout(timer);
      timer = window.setTimeout(() => void refreshFeed(), notificationPollDelay(30_000, consecutiveFailures));
    }
    function refreshWhenVisible() {
      if (document.visibilityState === "visible") void refreshFeed();
    }
    if (open) void refreshFeed();
    document.addEventListener("visibilitychange", refreshWhenVisible);
    return () => {
      cancelled = true;
      if (timer !== null) window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", refreshWhenVisible);
    };
  }, [identityKey, open, scope, vendorId, category, readFilter]);

  useEffect(() => {
    if (!open) return;
    // The panel is portalled, so it is no longer inside `ref`; check both.
    const close = (event: PointerEvent) => {
      const target = event.target as Node;
      if (categoryMenuOpen && !categoryMenuRef.current?.contains(target)) {
        setCategoryMenuOpen(false);
      }
      if (ref.current?.contains(target) || panelRef.current?.contains(target)) return;
      setCategoryMenuOpen(false);
      setOpen(false);
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      if (categoryMenuOpen) {
        setCategoryMenuOpen(false);
        categoryTriggerRef.current?.focus();
        return;
      }
      setOpen(false);
      triggerRef.current?.focus();
    };
    document.addEventListener("pointerdown", close);
    document.addEventListener("keydown", closeOnEscape);
    return () => {
      document.removeEventListener("pointerdown", close);
      document.removeEventListener("keydown", closeOnEscape);
    };
  }, [open, categoryMenuOpen]);

  async function markRead(id: string) {
    const requestIdentity = identityKey;
    const readKey = `${requestIdentity}:${id}`;
    if (inFlightMarkReadKeysRef.current.has(readKey) || markedReadKeysRef.current.has(readKey)) return;
    const existing = itemsRef.current.find((item) => item.id === id);
    if (existing?.readAt) return;
    inFlightMarkReadKeysRef.current.add(readKey);
    setMarkingReadKeys((current) => (current.includes(readKey) ? current : [...current, readKey]));
    const startMarkAllGeneration = markAllGenerationRef.current;
    try {
      const response = await fetch(`/api/notifications/${id}/read?${new URLSearchParams({ scope, ...(scope === "vendor" && vendorId ? { vendorId } : {}) })}`, { method: "PATCH" });
      if (
        !response.ok ||
        identityRef.current !== requestIdentity ||
        markAllGenerationRef.current !== startMarkAllGeneration ||
        markedReadKeysRef.current.has(readKey)
      ) {
        return;
      }
      markedReadKeysRef.current.add(readKey);
      feedGenerationRef.current += 1;
      readGenerationRef.current += 1;
      setItems((current) => {
        if (readFilter === "unread") return current.filter((item) => item.id !== id);
        return current.map((item) => (item.id === id ? { ...item, readAt: item.readAt ?? new Date().toISOString() } : item));
      });
      if (readFilter === "unread") {
        setTotal((current) => Math.max(0, current - 1));
      }
      setFeedIdentityKey(requestIdentity);
      setUnread((current) => Math.max(0, current - 1));
      setUnreadIdentityKey(requestIdentity);
    } finally {
      inFlightMarkReadKeysRef.current.delete(readKey);
      setMarkingReadKeys((current) => current.filter((itemKey) => itemKey !== readKey));
    }
  }

  async function markAll() {
    if (markingAllRef.current) return;
    markingAllRef.current = true;
    const requestIdentity = identityKey;
    const markAllParams = new URLSearchParams();
    if (scope === "vendor") { markAllParams.set("scope", "vendor"); if (vendorId) markAllParams.set("vendorId", vendorId); }
    if (scope === "staff") markAllParams.set("scope", "staff");
    try {
      const response = await fetch(`/api/notifications/read-all${markAllParams.toString() ? `?${markAllParams}` : ""}`, { method: "POST" });
      if (!response.ok || identityRef.current !== requestIdentity) return;
      markAllGenerationRef.current += 1;
      feedGenerationRef.current += 1;
      readGenerationRef.current += 1;
      for (const item of itemsRef.current) {
        markedReadKeysRef.current.add(`${requestIdentity}:${item.id}`);
      }
      setItems((current) => (readFilter === "unread" ? [] : current.map((item) => ({ ...item, readAt: item.readAt ?? new Date().toISOString() }))));
      if (readFilter === "unread") {
        setTotal(0);
      }
      setLoadingMore(false);
      setFeedIdentityKey(requestIdentity);
      setUnread(0);
      setUnreadIdentityKey(requestIdentity);
    } finally {
      markingAllRef.current = false;
    }
  }

  async function loadMore() {
    if (loadingMore || visibleItems.length >= visibleTotal) return;
    setLoadingMore(true);
    const page = Math.max(1, Math.floor(visibleItems.length / 15) + 1);
    const requestIdentity = identityKey;
    const startFeedGeneration = feedGenerationRef.current;
    const requestId = ++loadMoreRequestIdRef.current;
    try {
      const response = await fetch(`/api/notifications?${paramsFor(props, category, readFilter, 15, page)}`);
      const body = await response.json() as ApiBody;
      if (identityRef.current === requestIdentity && feedGenerationRef.current === startFeedGeneration && response.ok && body.data) {
        setItems((current) => {
          const knownIds = new Set(current.map((item) => item.id));
          return [...current, ...body.data!.items.filter((item) => !knownIds.has(item.id))];
        });
        setFeedIdentityKey(requestIdentity);
        setTotal(body.data.total);
      }
    } catch {
      // The existing notifications remain available if the next page cannot load.
    } finally {
      if (identityRef.current === requestIdentity && loadMoreRequestIdRef.current === requestId) {
        setLoadingMore(false);
      }
    }
  }

  function handleNavigate(item: Notification) {
    if (!item.readAt) void markRead(item.id);
    if (item.type === "vendor_approved" || (item.link?.startsWith("/vendor/") && !vendorHomeHref)) {
      void refreshUser?.();
    }
    setCategoryMenuOpen(false);
    setOpen(false);
  }

  return (
    <div ref={ref} className="relative shrink-0">
      <button
        ref={triggerRef}
        type="button"
        aria-label={t("accessibility.notifications")}
        aria-expanded={open}
        onClick={(event) => {
          setPortalContainer(portalTarget(event.currentTarget));
          setCategoryMenuOpen(false);
          setOpen((value) => !value);
        }}
        className={HEADER_ICON_BUTTON_CLASS}
      >
        <BellIcon size={18} aria-hidden />
        {visibleUnread > 0 && (
          <span className="absolute -right-0.5 -top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-[#0F1B4C] px-1 text-[0.625rem] font-semibold tabular-nums leading-none text-white ring-2 ring-background dark:bg-primary dark:text-primary-foreground">
            {visibleUnread > 99 ? "99+" : visibleUnread}
          </span>
        )}
      </button>

      {open && portalContainer && createPortal(
        <div
          ref={panelRef}
          role="dialog"
          aria-label={t("notifications.title")}
          data-vp-popover="notifications"
          style={popoverPosition ?? { visibility: "hidden" }}
          className="vp-pop-in fixed z-50 flex w-[min(26rem,calc(100vw-2rem))] flex-col overflow-hidden rounded-2xl border border-border/90 bg-white text-foreground shadow-[0_18px_44px_-12px_rgba(15,23,42,0.14),0_2px_8px_rgba(15,23,42,0.04)] dark:border-border dark:bg-popover dark:shadow-[0_24px_60px_-12px_rgba(0,0,0,0.58)]"
        >
          {/* Top header */}
          <div className="flex items-center justify-between px-4 pb-2 pt-3.5">
            <h2 className="text-[0.9375rem] font-semibold tracking-[-0.015em] text-foreground">
              {t("notifications.title")}
            </h2>
            <button
              type="button"
              onClick={() => void markAll()}
              className={`inline-flex cursor-pointer items-center gap-1.5 rounded-full px-2 py-1 text-xs font-medium transition-colors hover:bg-muted hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40 ${
                visibleUnread > 0 ? "text-primary" : "text-muted-foreground"
              }`}
            >
              <CheckReadIcon size={14} aria-hidden />
              <span>{t("notifications.markAllAsRead")}</span>
            </button>
          </div>

          {/* Option A filter bar: UnderlineTabs (All / Unread) + right-aligned Category dropdown */}
          <div className="flex items-center justify-between gap-3 border-b border-border px-4">
            <div role="tablist" aria-label={t("notifications.title")} className="flex items-center gap-5">
              <button
                type="button"
                role="tab"
                aria-selected={readFilter === "all"}
                onClick={() => {
                  setLoadingMore(false);
                  setReadFilter("all");
                }}
                className={`relative -mb-px cursor-pointer whitespace-nowrap pb-2.5 pt-1 text-xs transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40 ${
                  readFilter === "all"
                    ? "font-semibold text-primary"
                    : "font-medium text-muted-foreground hover:text-foreground"
                }`}
              >
                {t("notifications.all")}
                {readFilter === "all" && (
                  <span aria-hidden="true" className="absolute inset-x-0 bottom-0 h-0.5 rounded-full bg-primary" />
                )}
              </button>

              <button
                type="button"
                role="tab"
                aria-selected={readFilter === "unread"}
                onClick={() => {
                  setLoadingMore(false);
                  setReadFilter("unread");
                }}
                className={`relative -mb-px inline-flex cursor-pointer items-center gap-1.5 whitespace-nowrap pb-2.5 pt-1 text-xs transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40 ${
                  readFilter === "unread"
                    ? "font-semibold text-primary"
                    : "font-medium text-muted-foreground hover:text-foreground"
                }`}
              >
                <span>{t("notifications.unread")}</span>
                {visibleUnread > 0 && (
                  <span
                    className={`rounded-md px-1.5 py-0.5 text-[10.5px] font-semibold tabular-nums leading-none ${
                      readFilter === "unread"
                        ? "bg-primary/12 text-primary dark:bg-primary/20"
                        : "bg-muted text-muted-foreground"
                    }`}
                  >
                    {visibleUnread > 99 ? "99+" : visibleUnread}
                  </span>
                )}
                {readFilter === "unread" && (
                  <span aria-hidden="true" className="absolute inset-x-0 bottom-0 h-0.5 rounded-full bg-primary" />
                )}
              </button>
            </div>

            {props.categories.length > 1 && (
              <div ref={categoryMenuRef} className="relative pb-1.5">
                <button
                  ref={categoryTriggerRef}
                  type="button"
                  aria-haspopup="menu"
                  aria-expanded={categoryMenuOpen}
                  aria-label={t("notifications.filterByCategory")}
                  onClick={() => setCategoryMenuOpen((value) => !value)}
                  className={`inline-flex max-w-[11.5rem] cursor-pointer items-center gap-1 rounded-full px-2.5 py-1 text-xs transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40 ${
                    category !== "all"
                      ? "bg-primary/[0.08] font-semibold text-primary hover:bg-primary/[0.12] dark:bg-primary/20"
                      : "font-medium text-muted-foreground hover:bg-muted hover:text-foreground"
                  }`}
                >
                  <span className="truncate">{activeCategoryLabel}</span>
                  <AltArrowDownIcon
                    size={13}
                    aria-hidden
                    className={`shrink-0 transition-transform duration-150 ${categoryMenuOpen ? "rotate-180" : ""}`}
                  />
                </button>

                {categoryMenuOpen && (
                  <div
                    role="menu"
                    aria-label={t("notifications.filterByCategory")}
                    className="vp-pop-in absolute right-0 top-full z-20 mt-1.5 min-w-[12.5rem] max-w-[16rem] overflow-hidden rounded-xl border border-border bg-white p-1 shadow-[0_14px_32px_-8px_rgba(15,23,42,0.16),0_2px_6px_rgba(15,23,42,0.05)] dark:bg-popover dark:shadow-2xl"
                  >
                    {props.categories.map((option) => {
                      const selected = category === option.value;
                      return (
                        <button
                          key={option.value}
                          type="button"
                          role="menuitemradio"
                          aria-checked={selected}
                          onClick={() => {
                            setLoadingMore(false);
                            setCategory(option.value);
                            setCategoryMenuOpen(false);
                          }}
                          className={`flex w-full cursor-pointer items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs transition-colors ${
                            selected
                              ? "bg-primary/[0.08] font-semibold text-primary dark:bg-primary/20"
                              : "font-medium text-foreground/85 hover:bg-muted hover:text-foreground"
                          }`}
                        >
                          <span className="truncate">{labelForCategory(option)}</span>
                          {selected && <CheckIcon size={13} aria-hidden className="shrink-0 text-primary" />}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Notification feed */}
          <div className="thin-scrollbar max-h-[24rem] flex-1 overflow-y-auto divide-y divide-border/65">
            {visibleItems.length === 0 ? (
              <div className="flex flex-col items-center justify-center px-6 py-11 text-center">
                <span aria-hidden="true" className="mb-2.5 flex size-10 items-center justify-center rounded-full bg-muted/80 text-muted-foreground">
                  <BellIcon size={18} aria-hidden />
                </span>
                <p className="text-sm font-medium text-foreground/85">
                  {readFilter === "unread"
                    ? t("notifications.noUnread")
                    : t("notifications.noNotificationsYet")}
                </p>
              </div>
            ) : (
              visibleItems.map((item) => {
                const localized = localizeNotification(item, (key, options) => t(key, options));
                return (
                  <NotificationRow
                    key={item.id}
                    item={item}
                    title={localized.title}
                    body={localized.body}
                    locale={locale}
                    translate={(key, options) => t(key, options)}
                    markAsReadLabel={t("notifications.markAsRead")}
                    onMarkRead={(id) => void markRead(id)}
                    onNavigate={handleNavigate}
                    markingRead={markingReadKeys.includes(`${identityKey}:${item.id}`)}
                    variant="popover"
                  />
                );
              })
            )}
          </div>

          {/* Consistent footer closure */}
          {scope === "vendor" ? (
            visibleItems.length < visibleTotal ? (
              <div className="border-t border-border/80 px-4 py-2.5 text-center">
                <button
                  type="button"
                  onClick={() => void loadMore()}
                  disabled={loadingMore}
                  className="inline-flex cursor-pointer items-center justify-center rounded-full px-3 py-1 text-xs font-semibold text-primary transition-colors hover:bg-muted disabled:opacity-60"
                >
                  {loadingMore ? t("states.loading") : t("notifications.loadMore")}
                </button>
              </div>
            ) : visibleItems.length > 0 ? (
              <div className="border-t border-border/60 px-4 py-2 text-center">
                <span className="text-[11px] font-medium text-muted-foreground/75">
                  {t("notifications.caughtUp")}
                </span>
              </div>
            ) : null
          ) : (
            <div className="border-t border-border/80 px-4 py-2.5 text-center">
              <Link
                href={props.allHref}
                onClick={() => {
                  setCategoryMenuOpen(false);
                  setOpen(false);
                }}
                className="group inline-flex items-center gap-1 text-xs font-semibold text-primary transition-colors hover:text-primary/80"
              >
                <span>{t("notifications.viewAll")}</span>
                <ArrowRightIcon size={13} aria-hidden className="transition-transform duration-150 group-hover:translate-x-0.5" />
              </Link>
            </div>
          )}
        </div>,
        portalContainer,
      )}
    </div>
  );
}
