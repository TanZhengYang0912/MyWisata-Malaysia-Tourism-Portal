// Vendor dashboard — all figures are derived from the remote Supabase database.

import Link from 'next/link';
import { redirect } from 'next/navigation';
import type { Icon as SolarIcon } from '@solar-icons/react/lib/types';
import { ArrowRightIcon } from '@solar-icons/react/linear/arrow-right';
import { ClockCircleIcon } from '@solar-icons/react/linear/clock-circle';
import { DangerTriangleIcon } from '@solar-icons/react/linear/danger-triangle';
import { StarIcon as StarLinear } from '@solar-icons/react/linear/star';
import { StarIcon as StarBold } from '@solar-icons/react/bold/star';
import { Bag4Icon as Bag4Duotone } from '@solar-icons/react/bold-duotone/bag-4';
import { BoxIcon as BoxDuotone } from '@solar-icons/react/bold-duotone/box';
import { ChatRoundDotsIcon as ChatRoundDotsDuotone } from '@solar-icons/react/bold-duotone/chat-round-dots';
import { ChecklistMinimalisticIcon as ChecklistMinimalisticDuotone } from '@solar-icons/react/bold-duotone/checklist-minimalistic';
import { getVendorDashboardData, type DashboardFilter } from '@/lib/vendor-dashboard';
import { formatDate, formatMYR, formatNumber } from '@/lib/i18n/format';
import { LazySalesChart } from '@/components/vendor/dashboard-charts';
import DashboardFilterControl from '@/components/vendor/dashboard-filter';
import DashboardRealtime from '@/components/vendor/dashboard-realtime';
import RecentTransactions from '@/components/vendor/recent-transactions';
import DashboardProductsCard from '@/components/vendor/dashboard-products-card';
import DashboardQuickFulfil from '@/components/vendor/dashboard-quick-fulfil';
import DashboardQuickRestock from '@/components/vendor/dashboard-quick-restock';
import { VendorRevenueAssistantCard } from '@/components/vendor/revenue-assistant-card';
import { getServerTranslation } from '@/lib/i18n/server';
import { normalizeDashboardSalesMode } from '@/lib/vendor/dashboard-metrics';
import { DataFreshness } from '@/components/vendor/data-freshness';
import { DASHBOARD_CARD, DASHBOARD_SECTION_TITLE, DASHBOARD_TEXT_LINK } from '@/components/vendor/dashboard-styles';

interface Props { searchParams?: Promise<{ filter?: string; from?: string; to?: string; sales?: string | string[] }> }

const FILTERS: DashboardFilter[] = ['today', '7d', '30d', '12m', 'custom'];

function normalizeFilter(value: string | undefined): DashboardFilter {
  return FILTERS.includes(value as DashboardFilter) ? value as DashboardFilter : '30d';
}

function greetingKey(date: Date) {
  const hour = Number(new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kuala_Lumpur', hour: '2-digit', hourCycle: 'h23' }).format(date));
  if (hour < 12) return 'ui.dashboard.home.greeting.morning';
  if (hour < 18) return 'ui.dashboard.home.greeting.afternoon';
  return 'ui.dashboard.home.greeting.evening';
}

type AttentionTile = {
  key: string;
  count: number;
  title: string;
  detail: string;
  action: string;
  href: string;
  icon: SolarIcon;
  badgeClass: string;
};

function initials(name: string) {
  return name.split(/\s+/).filter(Boolean).slice(0, 2).map((word) => word[0]).join('').toUpperCase() || '·';
}

export default async function VendorDashboard({ searchParams }: Props) {
  const { t, locale } = await getServerTranslation('vendor');
  const params = await searchParams;
  const filter = normalizeFilter(params?.filter);
  const salesMode = normalizeDashboardSalesMode(params?.sales);
  const isDemoSales = salesMode === 'demo';
  const isAllSales = salesMode === 'all';
  const data = await getVendorDashboardData(filter, { from: params?.from, to: params?.to }, salesMode);
  if (!data) redirect('/login');
  const isOutletManager = data.role === 'outlet_manager';
  const now = new Date();
  const generatedAt = now.toISOString();
  const rangeLabel = `${formatDate(data.range.start, locale, { timeZone: 'Asia/Kuala_Lumpur' })} – ${formatDate(data.range.end, locale, { timeZone: 'Asia/Kuala_Lumpur' })}`;
  const hasEarlierPending = data.pendingItems.some((item) => new Date(item.createdAt) < new Date(data.range.start));

  const attention: AttentionTile[] = ([
    {
      key: 'orders',
      count: data.stats.pendingOrders,
      title: t('ui.dashboard.home.attention.orders.title'),
      detail: hasEarlierPending ? t('ui.dashboard.home.attention.orders.detailEarlier') : t('ui.dashboard.home.attention.orders.detail'),
      action: t('ui.dashboard.home.attention.orders.action'),
      href: '/vendor/orders',
      icon: Bag4Duotone,
      badgeClass: 'bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300',
    },
    {
      key: 'messages',
      count: data.stats.unreadMessages ?? 0,
      title: t('ui.dashboard.home.attention.messages.title'),
      detail: t('ui.dashboard.home.attention.messages.detail'),
      action: t('ui.dashboard.home.attention.messages.action'),
      href: '/vendor/inbox',
      icon: ChatRoundDotsDuotone,
      badgeClass: 'bg-blue-50 text-blue-600 dark:bg-blue-500/15 dark:text-blue-300',
    },
    {
      key: 'lowStock',
      count: data.stats.lowStockCount,
      title: t('ui.dashboard.home.attention.lowStock.title'),
      detail: [...new Set(data.stockAlerts.map((alert) => alert.productName))].slice(0, 2).join(', '),
      action: t('ui.dashboard.home.attention.lowStock.action'),
      href: '/vendor/products',
      icon: BoxDuotone,
      badgeClass: 'bg-amber-50 text-amber-700 dark:bg-amber-500/15 dark:text-amber-300',
    },
    {
      key: 'setup',
      count: data.inventorySetupCount,
      title: t('ui.dashboard.home.attention.setup.title'),
      detail: t('ui.dashboard.home.attention.setup.detail'),
      action: t('ui.dashboard.home.attention.setup.action'),
      href: '/vendor/products',
      icon: ChecklistMinimalisticDuotone,
      badgeClass: 'bg-violet-50 text-violet-600 dark:bg-violet-500/15 dark:text-violet-300',
    },
  ] satisfies AttentionTile[]).filter((tile) => tile.count > 0);
  const taskCount = attention.reduce((total, tile) => total + tile.count, 0);
  const areasLabel = t('ui.dashboard.home.areas', { count: attention.length });
  const attentionGridClass = attention.length === 1
    ? 'grid grid-cols-1'
    : attention.length === 3
      ? 'grid grid-cols-1 divide-y divide-border md:grid-cols-3 md:divide-y-0'
      : 'grid grid-cols-1 divide-y divide-border md:grid-cols-2 md:divide-y-0';
  const startTasksButtonClass =
    'vp-btn-secondary group inline-flex min-h-9 shrink-0 cursor-pointer items-center justify-center gap-1.5 px-4 text-xs font-semibold outline-none';

  const revenueLabel = t(isDemoSales ? 'ui.dashboard.demoRevenue' : isAllSales ? 'ui.dashboard.home.kpi.revenue' : 'ui.dashboard.totalRevenue');
  const hasProvenanceNote = isDemoSales || data.stats.simulatedOrders > 0 || data.stats.unverifiedOrders > 0;
  const taskSummary = taskCount > 0
    ? t('ui.dashboard.home.tasksSummary', { count: taskCount, areas: areasLabel })
    : t('ui.dashboard.home.allCaughtUp');

  return (
    <div className="mx-auto max-w-[1680px] space-y-6">
      <style>{`@keyframes vd-rise{from{opacity:0;transform:translate3d(0,8px,0)}to{opacity:1;transform:translate3d(0,0,0)}}`}</style>
      <DashboardRealtime vendorId={data.vendor.id} />

      {/* Unified Greeting Header: promotes greeting to H1 and removes the standalone banner card */}
      <header className="flex flex-col gap-4 xl:flex-row xl:items-end xl:justify-between">
        <div className="min-w-0">
          <h1 className="text-[1.625rem] font-semibold leading-8 tracking-[-0.015em] text-foreground">
            {t(greetingKey(now), { name: data.vendor.name })}
          </h1>
          <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-sm text-muted-foreground">
            <span className="tabular-nums">{rangeLabel}</span>
            <span aria-hidden="true">·</span>
            <span>{taskSummary}</span>
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-3 xl:justify-end">
          <DashboardFilterControl />
          <DataFreshness generatedAt={generatedAt} />
        </div>
      </header>

      {/* Core Block 1: Flattened single-layer Needs Attention card with inset hairline dividers (zero card-in-card) */}
      {attention.length > 0 && (
        <section id="needs-attention" aria-labelledby="needs-attention-title" className={`${DASHBOARD_CARD} animate-[vd-rise_260ms_cubic-bezier(0.22,1,0.36,1)] motion-reduce:animate-none scroll-mt-24 overflow-hidden`}>
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-6 py-4">
            <h2 id="needs-attention-title" className={DASHBOARD_SECTION_TITLE}>{t('ui.dashboard.home.needsAttention')}</h2>
            {attention[0] && (
              attention[0].key === 'orders' && data.pendingItems.length > 0 ? (
                <DashboardQuickFulfil vendorId={data.vendor.id} items={data.pendingItems} className={startTasksButtonClass}>
                  {t('ui.dashboard.home.startTasks')} <ArrowRightIcon size={14} className="transition-transform duration-150 group-hover:translate-x-0.5 motion-reduce:transform-none" aria-hidden="true" />
                </DashboardQuickFulfil>
              ) : (
                <Link href={attention[0].href} className={startTasksButtonClass}>
                  {t('ui.dashboard.home.startTasks')} <ArrowRightIcon size={14} className="transition-transform duration-150 group-hover:translate-x-0.5 motion-reduce:transform-none" aria-hidden="true" />
                </Link>
              )
            )}
          </div>
          <div className={attentionGridClass}>
            {attention.map((tile, index) => {
              const Icon = tile.icon;
              const needsLeftDivider = attention.length === 3 ? index > 0 : index % 2 === 1;
              const needsTopDivider = attention.length > 3 && index >= 2;
              const dividerClass = [
                needsLeftDivider
                  ? "md:before:content-[''] md:before:pointer-events-none md:before:absolute md:before:left-0 md:before:inset-y-4 md:before:w-px md:before:bg-border"
                  : '',
                needsTopDivider ? 'md:border-t md:border-border' : '',
              ].filter(Boolean).join(' ');
              const tileClass = `group relative flex min-h-[7.75rem] cursor-pointer flex-col px-6 py-5 transition-colors duration-150 hover:bg-[#F8FAFC] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary/35 dark:hover:bg-secondary/35 ${dividerClass}`;
              const content = (
                <>
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-[28px] font-semibold leading-none tracking-[-0.025em] tabular-nums text-foreground">{formatNumber(tile.count, locale)}</p>
                      <p className="mt-2 text-sm font-semibold text-foreground">{tile.title}</p>
                    </div>
                    <span className={`inline-flex size-9 shrink-0 items-center justify-center rounded-full transition-transform duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] group-hover:scale-105 motion-reduce:transform-none ${tile.badgeClass}`} aria-hidden="true">
                      <Icon size={18} />
                    </span>
                  </div>
                  <div className="mt-auto flex items-end justify-between gap-3 pt-3">
                    <p className="min-w-0 line-clamp-1 text-xs text-muted-foreground" title={tile.detail}>{tile.detail}</p>
                    <span className="inline-flex shrink-0 items-center gap-1 text-xs font-semibold text-primary">
                      {tile.action}<ArrowRightIcon size={13} className="transition-transform duration-150 group-hover:translate-x-0.5 motion-reduce:transform-none" aria-hidden="true" />
                    </span>
                  </div>
                </>
              );
              if (tile.key === 'orders' && data.pendingItems.length > 0) {
                return <DashboardQuickFulfil key={tile.key} vendorId={data.vendor.id} items={data.pendingItems} className={`${tileClass} w-full text-left`}>{content}</DashboardQuickFulfil>;
              }
              if (tile.key === 'lowStock' && isOutletManager && data.stockAlerts.length > 0) {
                return <DashboardQuickRestock key={tile.key} vendorId={data.vendor.id} items={data.stockAlerts} className={`${tileClass} w-full text-left`}>{content}</DashboardQuickRestock>;
              }
              return (
                <Link key={tile.key} href={tile.href} className={tileClass}>
                  {content}
                </Link>
              );
            })}
          </div>
        </section>
      )}

      {/* Core Block 2: Unified Performance Card (4-KPI Metric Strip header + interactive trend chart) */}
      <section className={`${DASHBOARD_CARD} overflow-hidden p-6`} aria-label={t('charts.sales.performance')}>
        <LazySalesChart
          key={salesMode}
          data={data.chart}
          salesMode={salesMode}
          hideCaption={hasProvenanceNote}
          metrics={{
            revenueLabel,
            totalRevenue: data.stats.totalRevenue,
            revenueGrowth: data.stats.revenueGrowth,
            totalOrders: data.stats.salesOrders,
            ordersGrowth: data.stats.salesOrdersGrowth,
            averageOrder: data.stats.averageOrder,
            averageOrderGrowth: data.stats.averageOrderGrowth,
            hasPaidOrders: data.stats.salesOrders > 0,
            repeatCustomerShare: data.stats.repeatCustomerShare,
          }}
        />
        {hasProvenanceNote && (
          <div className="mt-4 flex items-start gap-2.5 border-t border-border pt-3.5 text-xs leading-5 text-muted-foreground" role="status">
            <DangerTriangleIcon size={15} className="mt-0.5 shrink-0 text-amber-700 dark:text-amber-300" aria-hidden="true" />
            <div className="min-w-0">
              <p className="max-w-[72ch]">{t(isDemoSales ? 'ui.dashboard.demoSalesDescription' : isAllSales ? 'ui.dashboard.salesProvenanceAllDescription' : 'ui.dashboard.salesProvenanceDescription')}</p>
              <p className="mt-1 flex flex-wrap gap-x-4 font-medium tabular-nums text-foreground/80">
                {data.stats.simulatedOrders > 0 && <span>{t(isDemoSales || isAllSales ? 'ui.dashboard.includedDemoSales' : 'ui.dashboard.simulatedSales', { amount: formatMYR(data.stats.simulatedRevenue, locale), count: data.stats.simulatedOrders })}</span>}
                {data.stats.unverifiedOrders > 0 && <span>{t('ui.dashboard.unverifiedSales', { amount: formatMYR(data.stats.unverifiedRevenue, locale), count: data.stats.unverifiedOrders })}</span>}
              </p>
            </div>
          </div>
        )}
      </section>

      {/* Mid band: Products & Outlets */}
      <div className="grid items-stretch gap-5 xl:grid-cols-[minmax(0,1.55fr)_minmax(0,1fr)]">
        <DashboardProductsCard topSelling={data.topSelling} topRated={data.topRatedProducts} />

        <section className={`${DASHBOARD_CARD} flex flex-col overflow-hidden`} aria-labelledby="dashboard-outlets-title">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-6 py-4">
            <div className="flex min-w-0 items-baseline gap-2.5">
              <h2 id="dashboard-outlets-title" className={DASHBOARD_SECTION_TITLE}>{t('ui.dashboard.home.outlets.title')}</h2>
              <span className="shrink-0 text-xs font-medium tabular-nums text-muted-foreground">{t('ui.dashboard.home.outlets.locations', { count: data.outlets.length })}</span>
            </div>
            <Link href="/vendor/outlets" className={`${DASHBOARD_TEXT_LINK} shrink-0`}>
              {t('ui.dashboard.home.links.outlets')}
              <ArrowRightIcon size={14} className="transition-transform duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] group-hover:translate-x-1 motion-reduce:transform-none" aria-hidden="true" />
            </Link>
          </div>
          {data.outlets.length === 1 ? (() => {
            const outlet = data.outlets[0];
            return (
              <div className="flex flex-1 flex-col justify-between gap-6 p-6">
                <div>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="truncate text-base font-semibold text-foreground" title={outlet.name}>{outlet.name}</p>
                    {!outlet.isActive ? (
                      <span className="inline-flex shrink-0 items-center gap-1.5 text-xs font-medium text-muted-foreground">
                        <ClockCircleIcon size={12} aria-hidden="true" />
                        {t('ui.dashboard.home.outlets.paused')}
                      </span>
                    ) : outlet.isOpen !== null && (
                      <span className="inline-flex shrink-0 items-center gap-1.5 text-xs font-medium text-muted-foreground">
                        {outlet.isOpen ? (
                          <span className="size-2 rounded-full bg-emerald-500" aria-hidden="true" />
                        ) : (
                          <ClockCircleIcon size={12} aria-hidden="true" />
                        )}
                        {t(outlet.isOpen ? 'ui.dashboard.home.outlets.open' : 'ui.dashboard.home.outlets.closed')}
                      </span>
                    )}
                  </div>
                  {outlet.location && (
                    <p className="mt-1 truncate text-xs text-muted-foreground" title={outlet.location}>{outlet.location}</p>
                  )}
                </div>

                <div>
                  <p className="text-xs font-medium text-muted-foreground">{t('ui.dashboard.home.kpi.revenue')}</p>
                  <p className="mt-1.5 text-[1.875rem] font-bold leading-none tracking-[-0.025em] tabular-nums text-foreground">
                    {formatMYR(outlet.revenue, locale)}
                  </p>
                </div>

                <dl className="grid grid-cols-2 gap-x-6 gap-y-4 border-t border-border pt-5">
                  <div>
                    <dt className="text-xs text-muted-foreground">{t('ui.dashboard.home.kpi.orders')}</dt>
                    <dd className="mt-1 text-base font-semibold tabular-nums text-foreground">{formatNumber(outlet.orders, locale)}</dd>
                  </div>
                  <div>
                    <dt className="text-xs text-muted-foreground">{t('ui.dashboard.activeListings')}</dt>
                    <dd className="mt-1 text-base font-semibold tabular-nums text-foreground">{formatNumber(data.stats.activeProducts, locale)}</dd>
                  </div>
                  <div>
                    <dt className="text-xs text-muted-foreground">{t('ui.dashboard.home.kpi.averageOrder')}</dt>
                    <dd className="mt-1 text-base font-semibold tabular-nums text-foreground">
                      {data.stats.salesOrders > 0 ? formatMYR(data.stats.averageOrder, locale) : '—'}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs text-muted-foreground">{t('ui.dashboard.bookingActivity')}</dt>
                    <dd className="mt-1 text-base font-semibold tabular-nums text-foreground">{formatNumber(data.stats.bookingItems, locale)}</dd>
                  </div>
                </dl>
              </div>
            );
          })() : data.outlets.length > 1 ? (
            <ul className="flex-1 divide-y divide-border px-6 py-4">
              {data.outlets.map((outlet) => (
                <li key={outlet.id} className="-mx-2 rounded-xl px-2 py-3.5 transition-colors duration-150 first:pt-1 last:pb-1 hover:bg-[#F8FAFC] dark:hover:bg-secondary/35">
                  <div className="flex items-baseline justify-between gap-3">
                    <p className="flex min-w-0 items-center gap-2">
                      <span className="truncate font-semibold text-foreground" title={outlet.name}>{outlet.name}</span>
                      {!outlet.isActive ? (
                        <span className="inline-flex shrink-0 items-center gap-1 text-xs text-muted-foreground"><ClockCircleIcon size={11} aria-hidden="true" />{t('ui.dashboard.home.outlets.paused')}</span>
                      ) : outlet.isOpen !== null && (
                        <span className="inline-flex shrink-0 items-center gap-1.5 text-xs text-muted-foreground">
                          {outlet.isOpen ? <span className="size-1.5 rounded-full bg-emerald-500" aria-hidden="true" /> : <ClockCircleIcon size={11} aria-hidden="true" />}
                          {t(outlet.isOpen ? 'ui.dashboard.home.outlets.open' : 'ui.dashboard.home.outlets.closed')}
                        </span>
                      )}
                    </p>
                    <p className="shrink-0 font-semibold tabular-nums text-foreground">{formatMYR(outlet.revenue, locale)}</p>
                  </div>
                  <div className="mt-2 h-1 overflow-hidden rounded-full bg-muted" aria-hidden="true">
                    <div className="h-full rounded-full bg-primary/70 transition-[width] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none dark:bg-primary/85" style={{ width: `${outlet.share}%` }} />
                  </div>
                  <div className="mt-1.5 flex items-center justify-between gap-3 text-xs text-muted-foreground">
                    <span className="truncate">{outlet.location}</span>
                    <span className="shrink-0 tabular-nums">{t('ui.dashboard.home.outlets.ordersShare', { orders: formatNumber(outlet.orders, locale), share: outlet.share })}</span>
                  </div>
                </li>
              ))}
            </ul>
          ) : (
            <div className="flex flex-1 items-center justify-center p-6">
              <p className="text-center text-sm text-muted-foreground">{t('ui.dashboard.home.outlets.empty')}</p>
            </div>
          )}
        </section>
      </div>

      <section className={`${DASHBOARD_CARD} p-6`}>
        <RecentTransactions
          items={data.recentTransactions}
          title={
            <div className="flex items-center gap-4">
              <h2 className={DASHBOARD_SECTION_TITLE}>{t('ui.dashboard.home.orders.title')}</h2>
              <Link href="/vendor/orders" className={DASHBOARD_TEXT_LINK}>
                {t('ui.dashboard.home.links.orders')}
                <ArrowRightIcon size={14} className="transition-transform duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] group-hover:translate-x-1 motion-reduce:transform-none" aria-hidden="true" />
              </Link>
            </div>
          }
        />
      </section>

      {/* Lower band: Customer Reviews & Store Suggestions */}
      <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]">
        <section className={`${DASHBOARD_CARD} p-6`} aria-labelledby="dashboard-reviews-title">
          <div className="mb-2 flex min-h-10 items-center justify-between gap-3">
            <h2 id="dashboard-reviews-title" className={DASHBOARD_SECTION_TITLE}>{t('ui.dashboard.home.reviews.title')}</h2>
            <Link href="/vendor/analytics" className={`${DASHBOARD_TEXT_LINK} shrink-0`}>
              {t('ui.dashboard.home.links.reviews')}
              <ArrowRightIcon size={14} className="transition-transform duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] group-hover:translate-x-1 motion-reduce:transform-none" aria-hidden="true" />
            </Link>
          </div>
          {data.latestReviews.length ? (
            <ul className="divide-y divide-border">
              {data.latestReviews.map((review) => (
                <li key={review.id} className="-mx-2 flex gap-3 rounded-xl px-2 py-4 transition-colors duration-150 first:pt-2 last:pb-0 hover:bg-muted/40">
                  <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-muted/85 text-xs font-semibold text-muted-foreground ring-1 ring-border/70" aria-hidden="true">{initials(review.productName)}</span>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-baseline justify-between gap-3">
                      <p className="truncate text-sm font-semibold text-foreground">{review.productName}</p>
                      <p className="shrink-0 text-xs tabular-nums text-muted-foreground">{formatDate(review.createdAt, locale, { timeZone: 'Asia/Kuala_Lumpur' })}</p>
                    </div>
                    {review.body && <p className="mt-1 line-clamp-2 text-sm leading-relaxed text-foreground/80">“{review.body}”</p>}
                    <p className="mt-2 flex items-center gap-0.5" aria-label={t('ui.dashboard.home.reviews.ratingLabel', { rating: review.rating })} role="img">
                      {[1, 2, 3, 4, 5].map((value) => {
                        const StarGlyph = value <= review.rating ? StarBold : StarLinear;
                        return <StarGlyph key={value} size={14} aria-hidden="true" className={value <= review.rating ? 'text-amber-500 dark:text-amber-400' : 'text-muted-foreground/35'} />;
                      })}
                    </p>
                  </div>
                </li>
              ))}
            </ul>
          ) : <p className="py-6 text-center text-sm text-muted-foreground">{t('ui.dashboard.home.reviews.empty')}</p>}
        </section>

        <VendorRevenueAssistantCard />
      </div>
    </div>
  );
}
