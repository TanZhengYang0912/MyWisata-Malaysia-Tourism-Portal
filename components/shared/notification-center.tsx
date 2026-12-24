"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { BellIcon } from "@solar-icons/react/linear/bell";
import { CheckReadIcon } from "@solar-icons/react/linear/check-read";
import { useTranslation } from "react-i18next";
import { Pagination } from "@/components/shared/pagination";
import { NotificationRow } from "@/components/shared/notification-row";
import { useAuth } from "@/components/providers/auth";
import type { Notification, NotificationBellProps } from "./notification-bell";
import { formatDateTime } from "@/lib/i18n/format";
import { DEFAULT_LOCALE, isAppLocale } from "@/lib/i18n/locale";
import { localizeNotification } from "@/lib/notifications/localize";

export type NotificationCenterProps = Omit<NotificationBellProps, "allHref"> & { pageSize?: number };
type ApiBody = { data?: { items: Notification[]; page: number; pageSize: number; total: number; totalPages: number }; error?: { message?: string } };
type LoadedPage = { dataKey: string; items: Notification[]; total: number; totalPages: number };

function apiErrorMessage(body: ApiBody): string | null {
  const message = body.error?.message;
  return typeof message === "string" && message.trim() ? message : null;
}

const DEFAULT_CATEGORIES = [
  { value: "all", label: "All" },
  { value: "unread", label: "Unread" },
];

const CATEGORY_LABEL_KEYS: Record<string, string> = {
  all: "notifications.categories.all",
  wallet: "notifications.categories.wallet",
  bookings_purchases: "notifications.categories.bookings_purchases",
  recommendations_affiliate: "notifications.categories.recommendations_affiliate",
  support: "notifications.categories.support",
  account_security: "notifications.categories.account_security",
  messages: "notifications.categories.messages",
  withdrawal_approval_task: "notifications.categories.wallet",
  vendor_orders: "notifications.categories.vendor_orders",
  vendor_bookings: "notifications.categories.vendor_bookings",
  vendor_products: "notifications.categories.vendor_products",
  vendor_wallet: "notifications.categories.vendor_wallet",
  vendor_account: "notifications.categories.vendor_account",
};

export function NotificationCenter({ scope = "customer", vendorId = null, categories = DEFAULT_CATEGORIES, pageSize = 15 }: NotificationCenterProps) {
  const { t, i18n } = useTranslation("common");
  const { currentUser } = useAuth();
  const locale = isAppLocale(i18n.resolvedLanguage) ? i18n.resolvedLanguage : DEFAULT_LOCALE;
  const identityKey = `${currentUser?.id ?? "guest"}:${scope}:${scope === "vendor" ? vendorId ?? "" : ""}`;
  const identityRef = useRef(identityKey);
  const [filter, setFilter] = useState("all");
  const [loadedPage, setLoadedPage] = useState<LoadedPage | null>(null);
  const [pageState, setPageState] = useState({ viewKey: "", page: 1 });
  const [error, setError] = useState<{ identityKey: string; message: string } | null>(null);
  const [refreshVersion, setRefreshVersion] = useState(0);
  const safePageSize = Math.min(50, Math.max(1, pageSize));
  const visibleError = error?.identityKey === identityKey ? error.message : null;
  const pageViewKey = `${identityKey}:${filter}:${safePageSize}`;
  const page = pageState.viewKey === pageViewKey ? pageState.page : 1;
  const dataKey = `${pageViewKey}:${page}`;
  const items = loadedPage?.dataKey === dataKey ? loadedPage.items : [];
  const totalPages = loadedPage?.dataKey === dataKey ? loadedPage.totalPages : 1;
  const total = loadedPage?.dataKey === dataKey ? loadedPage.total : 0;
  // Unread is a first-class read-state filter rendered below. Do not render a
  // second tab when a caller also includes it in its category list.
  const categoryOptions = categories.filter((option) => option.value !== "unread");

  useLayoutEffect(() => {
    identityRef.current = identityKey;
  }, [identityKey]);

  useEffect(() => {
    if (scope !== "staff") return;
    const refreshWhenVisible = () => {
      if (document.visibilityState === "visible") setRefreshVersion((version) => version + 1);
    };
    const interval = window.setInterval(refreshWhenVisible, 30_000);
    document.addEventListener("visibilitychange", refreshWhenVisible);
    return () => {
      window.clearInterval(interval);
      document.removeEventListener("visibilitychange", refreshWhenVisible);
    };
  }, [scope]);

  useEffect(() => {
    const controller = new AbortController();
    const requestIdentity = identityKey;
    const requestDataKey = dataKey;
    (async () => {
      try {
        const params = new URLSearchParams({ page: String(page), pageSize: String(safePageSize) });
        if (scope === "vendor") { params.set("scope", "vendor"); if (vendorId) params.set("vendorId", vendorId); }
        else if (scope === "staff") params.set("scope", "staff");
        if (filter === "unread") params.set("read", "unread");
        else if (filter !== "all") params.set("category", filter);
        const response = await fetch(`/api/notifications?${params}`, { signal: controller.signal });
        const body = await response.json() as ApiBody;
        if (controller.signal.aborted || identityRef.current !== requestIdentity) return;
        if (!response.ok || !body.data) {
          setError({ identityKey: requestIdentity, message: apiErrorMessage(body) ?? t("notifications.loadError") });
          return;
        }
        const nextPage = Math.max(1, body.data.totalPages);
        if (page > nextPage) {
          setPageState({ viewKey: pageViewKey, page: nextPage });
          return;
        }
        setLoadedPage({ dataKey: requestDataKey, items: body.data.items, total: body.data.total, totalPages: nextPage });
        setError(null);
      } catch (caught) {
        if ((caught as Error).name !== "AbortError" && !controller.signal.aborted && identityRef.current === requestIdentity) {
          setError({ identityKey: requestIdentity, message: t("notifications.loadError") });
        }
      }
    })();
    return () => controller.abort();
  }, [dataKey, filter, identityKey, page, pageViewKey, refreshVersion, safePageSize, scope, vendorId, t]);

  async function markRead(id: string) {
    const requestIdentity = identityKey;
    try {
      const response = await fetch(`/api/notifications/${id}/read?${new URLSearchParams({ scope, ...(scope === "vendor" && vendorId ? { vendorId } : {}) })}`, { method: "PATCH" });
      if (identityRef.current !== requestIdentity) return;
      if (!response.ok) {
        setError({ identityKey: requestIdentity, message: t("notifications.loadError") });
        return;
      }
      setRefreshVersion((version) => version + 1);
    } catch {
      if (identityRef.current === requestIdentity) setError({ identityKey: requestIdentity, message: t("notifications.loadError") });
    }
  }

  async function markAll() {
    const requestIdentity = identityKey;
    const markAllParams = new URLSearchParams();
    if (scope === "vendor") { markAllParams.set("scope", "vendor"); if (vendorId) markAllParams.set("vendorId", vendorId); }
    if (scope === "staff") markAllParams.set("scope", "staff");
    try {
      const response = await fetch(`/api/notifications/read-all${markAllParams.toString() ? `?${markAllParams}` : ""}`, { method: "POST" });
      if (identityRef.current !== requestIdentity) return;
      if (!response.ok) {
        setError({ identityKey: requestIdentity, message: t("notifications.loadError") });
        return;
      }
      setRefreshVersion((version) => version + 1);
    } catch {
      if (identityRef.current === requestIdentity) setError({ identityKey: requestIdentity, message: t("notifications.loadError") });
    }
  }

  const tabs = [
    ...categoryOptions.map((option) => {
      const key = option.labelKey ?? CATEGORY_LABEL_KEYS[option.value];
      return {
        value: option.value,
        label: key ? t(key) : option.label,
      };
    }),
    { value: "unread", label: t("notifications.unread") },
  ];

  return (
    <div>
      {/* Clean UnderlineTabs filter bar + quiet Mark all as read action */}
      <div className="mb-6 flex flex-wrap items-end justify-between gap-4 border-b border-border">
        <div
          role="tablist"
          aria-label={t("filters.filter")}
          className="hide-scrollbar -mb-px -mt-3 flex items-center gap-6 overflow-x-auto"
        >
          {tabs.map((tab) => {
            const active = filter === tab.value;
            return (
              <button
                key={tab.value}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setFilter(tab.value)}
                className={`relative cursor-pointer whitespace-nowrap trim-text pt-3 pb-4 text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary/40 ${
                  active
                    ? "font-semibold text-primary"
                    : "font-medium text-muted-foreground hover:text-foreground"
                }`}
              >
                {tab.label}
                {active && (
                  <span aria-hidden="true" className="absolute inset-x-0 bottom-0 h-0.5 rounded-full bg-primary" />
                )}
              </button>
            );
          })}
        </div>

        <button
          type="button"
          onClick={() => void markAll()}
          className="mb-2 inline-flex shrink-0 sm:-mt-3 cursor-pointer items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-semibold text-primary transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40"
        >
          <CheckReadIcon size={15} aria-hidden />
          <span>{t("notifications.markAllAsRead")}</span>
        </button>
      </div>

      {visibleError && (
        <p role="alert" className="mb-6 rounded-xl border border-destructive/30 bg-destructive/5 px-4 py-3 text-sm text-destructive">
          {visibleError}
        </p>
      )}

      <div className="overflow-hidden rounded-2xl border border-border bg-card divide-y divide-border/70">
        {items.length === 0 ? (
          <div className="flex flex-col items-center justify-center px-6 py-14 text-center">
            <span aria-hidden="true" className="mb-3 flex size-11 items-center justify-center rounded-full bg-muted/80 text-muted-foreground">
              <BellIcon size={20} aria-hidden />
            </span>
            <p className="text-sm font-medium text-muted-foreground">
              {filter === "unread"
                ? t("notifications.noUnread")
                : t("notifications.noNotificationsFound")}
            </p>
          </div>
        ) : (
          items.map((item) => {
            const metadata = { ...item.metadata };
            if (typeof metadata.resolved_at === "string") {
              const resolvedTime = Date.parse(metadata.resolved_at);
              if (Number.isFinite(resolvedTime)) metadata.resolved_at_label = formatDateTime(resolvedTime, locale);
            }
            const localized = localizeNotification({ ...item, metadata }, (key, options) => t(key, options));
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
                onNavigate={(target) => {
                  if (!target.readAt) void markRead(target.id);
                }}
                variant="page"
              />
            );
          })
        )}
      </div>

      <Pagination
        currentPage={page}
        totalPages={totalPages}
        totalItems={total}
        pageSize={safePageSize}
        onPageChange={(next) => setPageState({ viewKey: pageViewKey, page: next })}
      />
    </div>
  );
}
