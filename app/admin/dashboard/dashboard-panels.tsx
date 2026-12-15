"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { ArrowUpRight, CalendarDays, RefreshCw } from "lucide-react";
import { useTranslation } from "react-i18next";
import { LazySalesChart } from "@/components/vendor/dashboard-charts";
import { UnderlineTabs } from "@/components/vendor/vendor-primitives";
import { DASHBOARD_CARD, DASHBOARD_SECTION_TITLE, DASHBOARD_TEXT_LINK } from "@/components/vendor/dashboard-styles";
import { Button } from "@/components/ui/button";
import { formatDate, formatMYR, formatNumber } from "@/lib/i18n/format";
import { DEFAULT_LOCALE, isAppLocale, type AppLocale } from "@/lib/i18n/locale";
import { getAdminEventScheduleStatus } from "@/lib/promotion-campaigns/locations";

type PlatformRange = "12m" | "30d" | "7d";
const RANGES: PlatformRange[] = ["12m", "30d", "7d"];

type PlatformSales = {
  range: PlatformRange;
  totalSales: number;
  totalOrders: number;
  activeVendors: number;
  growth: { sales: number | null; orders: number | null; activeVendors: number | null };
  buckets: { start: string; sales: number; orders: number }[];
};

function bucketLabel(start: string, range: PlatformRange, locale: AppLocale) {
  const date = new Date(`${start}T00:00:00+08:00`);
  return new Intl.DateTimeFormat(locale, range === "12m"
    ? { month: "short", timeZone: "Asia/Kuala_Lumpur" }
    : { day: "numeric", month: "short", timeZone: "Asia/Kuala_Lumpur" }).format(date);
}

/** Platform sales, orders and active vendors; shown only to staff with admin.reconciliation.manage. */
export function PlatformPerformanceCard({ pendingPayout, pendingRequests }: { pendingPayout: number | null; pendingRequests: number | null }) {
  const { t, i18n } = useTranslation("admin");
  const { t: tVendor } = useTranslation("vendor");
  const { t: tCommon } = useTranslation("common");
  const locale = isAppLocale(i18n.resolvedLanguage) ? i18n.resolvedLanguage : DEFAULT_LOCALE;
  const [range, setRange] = useState<PlatformRange>("12m");
  const [data, setData] = useState<PlatformSales | null>(null);
  const [failed, setFailed] = useState(false);
  const [loading, setLoading] = useState(true);
  const request = useRef<AbortController | null>(null);

  const load = useCallback(async (next: PlatformRange) => {
    // One request per range change; a newer choice cancels the older request.
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setLoading(true);
    try {
      const response = await fetch(`/api/admin/dashboard/platform-sales?range=${next}`, { cache: "no-store", signal: controller.signal });
      const body = await response.json().catch(() => null) as { data?: PlatformSales } | null;
      if (!response.ok || !body?.data) throw new Error(`platform sales ${response.status}`);
      setData(body.data);
      setFailed(false);
    } catch (error) {
      if (controller.signal.aborted) return;
      console.error("[admin-dashboard] platform sales failed", error);
      setFailed(true); // keep the last good figures on screen
    } finally {
      if (!controller.signal.aborted) setLoading(false);
    }
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load(range);
  }, [load, range]);
  useEffect(() => () => request.current?.abort(), []);

  const growthNote = (value: number | null) => value === null
    ? tVendor("ui.dashboard.home.kpi.noPriorPeriod")
    : `${value > 0 ? "+" : ""}${value}% ${tVendor("ui.dashboard.home.kpi.vsPrevious")}`;

  return (
    <section aria-labelledby="platform-performance-title" aria-busy={loading} className={`${DASHBOARD_CARD} p-5 sm:p-6`}>
      <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
        <h2 id="platform-performance-title" className={DASHBOARD_SECTION_TITLE}>{t("dashboard.platform.title")}</h2>
        <UnderlineTabs
          ariaLabel={t("dashboard.platform.rangeLabel")}
          size="sm"
          value={range}
          onChange={setRange}
          options={RANGES.map((value) => ({ value, label: t(`dashboard.platform.ranges.${value}`) }))}
        />
      </div>
      {failed && (
        <div role="alert" className="mb-4 flex flex-wrap items-center gap-3 text-sm text-destructive">
          {t("dashboard.platform.error")}
          <Button type="button" size="sm" variant="outline" onClick={() => void load(range)}>
            <RefreshCw className="vp-ico-spin" aria-hidden="true" /> {tCommon("appShell.error.retry")}
          </Button>
        </div>
      )}
      {data ? (
        <LazySalesChart
          key={data.range}
          data={data.buckets.map((bucket) => ({ label: bucketLabel(bucket.start, data.range, locale), revenue: bucket.sales, orders: bucket.orders }))}
          salesMode="all"
          hideCaption
          metrics={{
            revenueLabel: t("dashboard.platform.sales"),
            totalRevenue: data.totalSales,
            revenueGrowth: data.growth.sales,
            totalOrders: data.totalOrders,
            ordersGrowth: data.growth.orders,
            averageOrder: data.totalOrders > 0 ? data.totalSales / data.totalOrders : 0,
            averageOrderGrowth: null,
            hasPaidOrders: data.totalOrders > 0,
            repeatCustomerShare: null,
          }}
          staticMetrics={[
            {
              key: "pendingPayout",
              label: t("dashboard.metrics.pendingPayout"),
              value: pendingPayout === null ? "—" : formatMYR(pendingPayout, locale),
              note: pendingRequests === null ? undefined : t("dashboard.metrics.withdrawalRequests", { count: pendingRequests }),
            },
            {
              key: "activeVendors",
              label: t("dashboard.platform.activeVendors"),
              value: formatNumber(data.activeVendors, locale),
              note: growthNote(data.growth.activeVendors),
            },
          ]}
        />
      ) : !failed && <div className="h-72 animate-pulse rounded-2xl bg-muted/50 motion-reduce:animate-none" />}
    </section>
  );
}

type SpotlightLocation = { status?: string; starts_on: string; ends_on: string; opens_at: string; closes_at: string; registrations?: { status: string }[] };
type SpotlightCampaign = { id: string; title: string; status: string; starts_at: string; ends_at: string; locations?: SpotlightLocation[] };

/** Up to three events that have not ended, from the first page of the existing campaign list. */
export function EventSpotlightCard() {
  const { t, i18n } = useTranslation("admin");
  const { t: tCommon } = useTranslation("common");
  const locale = isAppLocale(i18n.resolvedLanguage) ? i18n.resolvedLanguage : DEFAULT_LOCALE;
  const [events, setEvents] = useState<SpotlightCampaign[] | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/admin/promotion-campaigns", { cache: "no-store", signal: controller.signal })
      .then(async (response) => {
        const body = await response.json().catch(() => null) as { data?: { campaigns?: SpotlightCampaign[] } } | null;
        if (!response.ok) throw new Error(`campaigns ${response.status}`);
        const now = new Date();
        setEvents((body?.data?.campaigns ?? [])
          .filter((campaign) => ["approved", "paused"].includes(campaign.status) && getAdminEventScheduleStatus(campaign, now) !== "ended")
          .sort((a, b) => Date.parse(a.starts_at) - Date.parse(b.starts_at))
          .slice(0, 3));
      })
      .catch((error) => {
        if (controller.signal.aborted) return;
        console.error("[admin-dashboard] event spotlight failed", error);
        setEvents([]);
      });
    return () => controller.abort();
  }, []);

  return (
    <section aria-labelledby="event-spotlight-title" className={`${DASHBOARD_CARD} p-5 sm:p-6`}>
      <div className="mb-4 flex items-center justify-between gap-3">
        <h2 id="event-spotlight-title" className={DASHBOARD_SECTION_TITLE}>{t("dashboard.spotlight.title")}</h2>
        <Link href="/admin/promotion-campaigns" className={DASHBOARD_TEXT_LINK}>
          {tCommon("actions.viewAll")} <ArrowUpRight size={15} className="vp-ico-arrow-ur" aria-hidden="true" />
        </Link>
      </div>
      {events === null ? (
        <div className="h-24 animate-pulse rounded-2xl bg-muted/50 motion-reduce:animate-none" />
      ) : events.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t("dashboard.spotlight.empty")}</p>
      ) : (
        <ul className="divide-y divide-border">
          {events.map((event) => {
            const pending = (event.locations ?? []).reduce((sum, location) => sum + (location.registrations?.filter((row) => row.status === "pending").length ?? 0), 0);
            return (
              <li key={event.id}>
                <Link href="/admin/promotion-campaigns" className="vp-row-interactive -mx-2 flex items-center gap-3 rounded-xl px-2 py-3">
                  <span className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary"><CalendarDays size={17} aria-hidden="true" /></span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-semibold text-foreground">{event.title}</span>
                    <span className="block truncate text-xs text-muted-foreground">{formatDate(event.starts_at, locale)} – {formatDate(event.ends_at, locale)}</span>
                  </span>
                  {pending > 0 && <span className="shrink-0 rounded-full bg-amber-50 px-2.5 py-1 text-[11px] font-semibold text-amber-800 dark:bg-amber-500/10 dark:text-amber-200">{t("dashboard.spotlight.pendingBooths", { count: pending })}</span>}
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
