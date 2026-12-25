'use client';

import { useState, useTransition, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { ArrowRightUpIcon } from '@solar-icons/react/linear/arrow-right-up';
import { BoxIcon } from '@solar-icons/react/linear/box';
import { ClockCircleIcon } from '@solar-icons/react/linear/clock-circle';
import { GraphUpIcon } from '@solar-icons/react/linear/graph-up';
import { Shop2Icon } from '@solar-icons/react/linear/shop-2';
import { StarIcon } from '@solar-icons/react/linear/star';
import { StarIcon as StarBoldIcon } from '@solar-icons/react/bold/star';
import { StarsMinimalisticIcon } from '@solar-icons/react/linear/stars-minimalistic';
import {
  Bar, BarChart, CartesianGrid, Cell, Line, LineChart, ResponsiveContainer, Scatter, ScatterChart,
  Tooltip, XAxis, YAxis, ZAxis,
} from 'recharts';
import { useTranslation } from 'react-i18next';
import { formatAxisMYR, formatMYR, formatNumber } from '@/lib/i18n/format';
import { DEFAULT_LOCALE, isAppLocale } from '@/lib/i18n/locale';
import type { VendorAnalyticsSnapshot } from '@/lib/vendor/analytics';
import { localizeVendorFallback } from '@/lib/vendor/localize-fallback';
import { formatAnalyticsTrendBucket } from '@/lib/vendor/performance-ranking';
import { outletShortName } from '@/lib/outlet-display';
import { VendorShareAnalytics } from '@/components/vendor/vendor-share-analytics';
import { useAuth } from '@/hooks/use-auth';
import { DataFreshness } from '@/components/vendor/data-freshness';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { DASHBOARD_CARD, DASHBOARD_SECTION_TITLE } from '@/components/vendor/dashboard-styles';
import { UnderlineTabs } from '@/components/vendor/vendor-primitives';

const NAVY = 'var(--primary)';
const TEAL = '#0f766e';
const GOLD = '#ffcc00';
const MUTED = '#94a3b8';

type TrendMetric = 'revenue' | 'averageOrderValue' | 'orders';
type PeriodFilter = '7d' | '30d' | '12m';

const FILTER_PILL_CLASS =
  'vp-select-pill h-9 w-auto min-w-[9.5rem] px-3.5 text-[13px] font-medium text-foreground';

const TOOLTIP_STYLE = {
  borderRadius: 12,
  border: '1px solid var(--border)',
  background: 'var(--popover)',
  color: 'var(--popover-foreground)',
  fontSize: 13,
  padding: '8px 12px',
  boxShadow: '0 10px 28px -8px rgba(15, 23, 42, 0.12)',
};

export function VendorAnalyticsWorkspace({ data, generatedAt }: { data: VendorAnalyticsSnapshot; generatedAt?: string }) {
  const { t, i18n } = useTranslation('vendor');
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const { isVendorOwner } = useAuth();
  const locale = isAppLocale(i18n.resolvedLanguage) ? i18n.resolvedLanguage : DEFAULT_LOCALE;
  const [trendMetric, setTrendMetric] = useState<TrendMetric>('revenue');
  const [productMode, setProductMode] = useState<'revenue' | 'rating'>('revenue');

  const localizedTrend = data.trend.map((point) => ({
    ...point,
    label: point.bucketKey && point.bucketGranularity
      ? formatAnalyticsTrendBucket(point.bucketKey, point.bucketGranularity, locale)
      : point.label,
  }));
  const maxDemand = Math.max(1, ...data.demand.map((cell) => cell.orders));
  // 08:00–22:00 by default, wider when customers ordered earlier or later, so no order is left out.
  const demandHours = data.demand.filter((cell) => cell.orders > 0).map((cell) => cell.hour);
  const firstHour = Math.min(8, ...demandHours);
  const heatmapHours = Array.from({ length: Math.max(22, ...demandHours) - firstHour + 1 }, (_, index) => index + firstHour);
  const heatmapColumns = { gridTemplateColumns: `72px repeat(${heatmapHours.length}, minmax(28px, 1fr))` };
  const demandAt = (weekday: number, hour: number) => data.demand.find((cell) => cell.weekday === weekday && cell.hour === hour)?.orders || 0;
  const localizedProducts = data.products.map((product) => ({
    ...product,
    name: localizeVendorFallback(product.name, t),
    outletName: localizeVendorFallback(outletShortName(product.outletName), t),
  }));
  const localizedOutlets = data.outlets.map((outlet) => ({
    ...outlet,
    name: localizeVendorFallback(outletShortName(outlet.name), t),
  }));
  const productScatter = localizedProducts.map((product) => ({ ...product, x: product.units, y: product.revenue, z: Math.max(40, product.reviews * 30) }));
  const weekdayLabels = [
    t('ui.analytics.weekdays.mon'), t('ui.analytics.weekdays.tue'), t('ui.analytics.weekdays.wed'),
    t('ui.analytics.weekdays.thu'), t('ui.analytics.weekdays.fri'), t('ui.analytics.weekdays.sat'), t('ui.analytics.weekdays.sun'),
  ];

  function money(value: number) {
    return formatMYR(value, locale);
  }

  function navigateAnalytics(nextPeriod: string, nextOutlet: string) {
    const params = new URLSearchParams();
    if (nextPeriod) params.set('filter', nextPeriod);
    if (nextOutlet) params.set('outlet', nextOutlet);
    const qs = params.toString();
    startTransition(() => {
      router.replace(qs ? `/vendor/analytics?${qs}` : '/vendor/analytics', { scroll: false });
    });
  }

  const periodOptions: { value: PeriodFilter; label: string }[] = [
    { value: '7d', label: t('ui.analytics.controls.last7Days') },
    { value: '30d', label: t('ui.analytics.controls.last30Days') },
    { value: '12m', label: t('ui.analytics.controls.last12Months') },
  ];
  const currentPeriod = (data.filter as PeriodFilter) || '30d';
  const currentPeriodLabel = periodOptions.find((option) => option.value === currentPeriod)?.label ?? periodOptions[1].label;
  const currentOutletName = data.selectedOutletId
    ? localizeVendorFallback(
        data.outletsAvailable.find((outlet) => outlet.id === data.selectedOutletId)?.name,
        t,
      )
    : undefined;

  return (
    <div
      aria-busy={isPending}
      className={`mx-auto max-w-[1680px] space-y-8 transition-opacity duration-200 ${isPending ? 'opacity-70' : 'opacity-100'}`}
    >
      {/* Unified Apple-grade Page Header */}
      <header className="flex flex-col gap-4 xl:flex-row xl:items-end xl:justify-between">
        <div className="min-w-0">
          <h1 className="text-[1.625rem] font-semibold leading-[1.16] tracking-[-0.03em] text-foreground sm:text-[1.875rem]">
            {t('ui.analytics.title')}
          </h1>
          <p className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[13.5px] text-muted-foreground">
            <span>{currentPeriodLabel}</span>
            {currentOutletName ? (
              <>
                <span aria-hidden="true">·</span>
                <span>{currentOutletName}</span>
              </>
            ) : data.outletsAvailable.length > 1 ? (
              <>
                <span aria-hidden="true">·</span>
                <span>{t('ui.analytics.controls.allOutlets')}</span>
              </>
            ) : null}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-x-3 gap-y-2.5 xl:justify-end">
          {generatedAt && <DataFreshness generatedAt={generatedAt} />}
        </div>
      </header>

      {/* Open borderless KPI row resting directly on the canvas */}
      <section className="grid grid-cols-2 gap-x-6 gap-y-5 sm:grid-cols-4 sm:gap-x-8">
        <MetricCard
          label={t('ui.analytics.metrics.revenuePerOutlet')}
          value={money(data.metrics.revenuePerOutlet)}
          note={t('ui.analytics.metricNotes.revenuePerOutlet')}
        />
        <MetricCard
          label={t('ui.analytics.metrics.topProductShare')}
          value={`${data.metrics.topProductShare}%`}
          note={t('ui.analytics.metricNotes.topProductShare')}
        />
        <MetricCard
          label={t('ui.analytics.metrics.productsWithSales')}
          value={formatNumber(data.metrics.productsWithSales, locale)}
          note={t('ui.analytics.metricNotes.productsWithSales')}
        />
        <MetricCard
          label={t('ui.analytics.metrics.peakWindowOrders')}
          value={formatNumber(data.metrics.peakWindowOrders, locale)}
          note={t('ui.analytics.metricNotes.peakWindowOrders')}
        />
      </section>

      <div id="analytics-filter-desktop" className="hidden sm:flex flex-wrap items-center justify-end gap-2.5">
        {data.outletsAvailable.length > 1 && (
          <Select
            value={data.selectedOutletId || '__all__'}
            onValueChange={(value) => navigateAnalytics(currentPeriod, value === '__all__' ? '' : value)}
          >
            <SelectTrigger aria-label={t('ui.analytics.controls.outlet')} className={FILTER_PILL_CLASS}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="__all__">{t('ui.analytics.controls.allOutlets')}</SelectItem>
              {data.outletsAvailable.map((outlet) => (
                <SelectItem key={outlet.id} value={outlet.id}>{outletShortName(outlet.name)}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}

        <Select
          value={currentPeriod}
          onValueChange={(value) => navigateAnalytics(value, data.selectedOutletId || '')}
        >
          <SelectTrigger aria-label={t('ui.analytics.controls.period')} className={FILTER_PILL_CLASS}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {periodOptions.map((option) => (
              <SelectItem key={option.value} value={option.value}>{option.label}</SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      <div id="analytics-mobile-filters" className="flex sm:hidden flex-wrap items-center gap-2.5">
        {data.outletsAvailable.length > 1 && (
          <Select
            value={data.selectedOutletId || '__all__'}
            onValueChange={(value) => navigateAnalytics(currentPeriod, value === '__all__' ? '' : value)}
          >
            <SelectTrigger aria-label={t('ui.analytics.controls.outlet')} className={FILTER_PILL_CLASS}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="__all__">{t('ui.analytics.controls.allOutlets')}</SelectItem>
              {data.outletsAvailable.map((outlet) => (
                <SelectItem key={outlet.id} value={outlet.id}>{outletShortName(outlet.name)}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}

        <Select
          value={currentPeriod}
          onValueChange={(value) => navigateAnalytics(value, data.selectedOutletId || '')}
        >
          <SelectTrigger aria-label={t('ui.analytics.controls.period')} className={FILTER_PILL_CLASS}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {periodOptions.map((option) => (
              <SelectItem key={option.value} value={option.value}>{option.label}</SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      {/* Trend & Booking Mix */}
      <section className="grid items-stretch gap-6 xl:grid-cols-[minmax(0,1.5fr)_minmax(0,0.65fr)]">
        <Panel
          eyebrow={t('ui.analytics.revenueQuality.eyebrow')}
          title={t('ui.analytics.revenueQuality.title')}
          headerTabs={
            <UnderlineTabs
              ariaLabel={t('ui.analytics.revenueQuality.title')}
              size="sm"
              borderless
              value={trendMetric}
              onChange={setTrendMetric}
              options={(['revenue', 'averageOrderValue', 'orders'] as TrendMetric[]).map((metric) => ({
                value: metric,
                label: t(`ui.analytics.revenueQuality.metrics.${metric}`),
              }))}
            />
          }
        >
          <div key={trendMetric} className={`vp-panel-enter w-full ${localizedTrend.length ? 'h-[240px]' : ''}`}>
            {localizedTrend.length ? (
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={localizedTrend} margin={{ top: 10, right: 16, left: 6, bottom: 4 }}>
                  <CartesianGrid stroke="var(--border)" strokeOpacity={0.65} strokeDasharray="3 5" vertical={false} />
                  <XAxis dataKey="label" axisLine={false} tickLine={false} tickMargin={8} tick={{ fill: MUTED, fontSize: 12 }} />
                  <YAxis
                    width={trendMetric === 'orders' ? 40 : 72}
                    tickMargin={8}
                    axisLine={false}
                    tickLine={false}
                    tick={{ fill: MUTED, fontSize: 12 }}
                    tickFormatter={(value) => trendMetric === 'orders' ? formatNumber(Number(value), locale) : formatAxisMYR(Number(value))}
                  />
                  <Tooltip
                    formatter={(value) => [
                      trendMetric === 'orders' ? formatNumber(Number(value), locale) : money(Number(value)),
                      t(`ui.analytics.revenueQuality.metrics.${trendMetric}`),
                    ]}
                    contentStyle={TOOLTIP_STYLE}
                  />
                  <Line
                    type="monotone"
                    dataKey={trendMetric}
                    stroke={trendMetric === 'revenue' ? NAVY : TEAL}
                    strokeWidth={2.5}
                    dot={{ r: 3, fill: 'var(--card)', strokeWidth: 2 }}
                    activeDot={{ r: 5.5, fill: GOLD, stroke: NAVY, strokeWidth: 2 }}
                  />
                </LineChart>
              </ResponsiveContainer>
            ) : (
              <ChartEmptyState text={t('ui.analytics.empty.trend')} icon={GraphUpIcon} />
            )}
          </div>
        </Panel>

        <Panel title={t('ui.analytics.bookingMix.title')}>
          <div className="flex h-full min-h-[184px] flex-col justify-between gap-5">
            <div className="my-auto flex justify-center py-2">
              <div className="relative flex size-40 items-center justify-center rounded-full p-2 shadow-[0_14px_34px_-16px_rgba(15,27,76,0.22)] ring-1 ring-primary/[0.08] dark:shadow-[0_14px_34px_-14px_rgba(0,0,0,0.5)] dark:ring-white/10">
                <div
                  className="relative flex h-36 w-36 items-center justify-center rounded-full transition-transform duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] hover:scale-[1.03] motion-reduce:transform-none"
                  style={{ background: `conic-gradient(${NAVY} ${data.bookingMix.bookingShare}%, rgba(148,163,184,0.2) 0)` }}
                >
                  <div className="flex h-26 w-26 flex-col items-center justify-center rounded-full bg-card text-center shadow-[inset_0_1px_0_rgba(255,255,255,0.85),0_4px_14px_-4px_rgba(15,27,76,0.12)] dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.08)]">
                    <span className="text-2xl font-bold tracking-[-0.03em] tabular-nums text-foreground">{data.bookingMix.bookingShare}%</span>
                    <span className="mt-0.5 text-[11px] font-medium text-muted-foreground">{t('ui.analytics.bookingMix.booked')}</span>
                  </div>
                </div>
              </div>
            </div>
            <div className="space-y-3 pt-1">
              <div className="vp-progress-rail" aria-hidden="true">
                <div className="h-full rounded-full bg-primary transition-[width] duration-300" style={{ width: `${data.bookingMix.bookingShare}%` }} />
                <div className="h-full flex-1 rounded-full bg-slate-300/70 dark:bg-white/15" />
              </div>
              <div className="grid grid-cols-2 gap-4 text-center text-xs">
                <div>
                  <p className="text-base font-semibold tabular-nums text-foreground">{data.bookingMix.bookedOrders}</p>
                  <p className="mt-0.5 text-muted-foreground">{t('ui.analytics.bookingMix.booked')}</p>
                </div>
                <div>
                  <p className="text-base font-semibold tabular-nums text-foreground">{data.bookingMix.nonBookedOrders}</p>
                  <p className="mt-0.5 text-muted-foreground">{t('ui.analytics.bookingMix.nonBooked')}</p>
                </div>
              </div>
            </div>
          </div>
        </Panel>
      </section>

      {/* Demand Heatmap */}
      <Panel title={t('ui.analytics.demandHeatmap.title')}>
        <div className="overflow-x-auto pb-1">
          <div className="min-w-[680px]">
            <div className="mb-2 grid gap-1 text-center text-[11px] font-medium text-muted-foreground" style={heatmapColumns}>
              <span />
              {heatmapHours.map((hour) => <span key={hour} className="tabular-nums">{hour}</span>)}
            </div>
            {weekdayLabels.map((day, weekday) => (
              <div key={day} className="mb-1 grid items-center gap-1" style={heatmapColumns}>
                <span className="text-xs font-medium text-muted-foreground">{day}</span>
                {heatmapHours.map((hour) => {
                  const value = demandAt(weekday, hour);
                  return (
                    <div
                      key={hour}
                      title={`${day} ${hour}:00 · ${t('ui.analytics.demandHeatmap.orderCount', { count: value })}`}
                      className="h-7 rounded-md transition-transform duration-150 hover:scale-105"
                      style={{ backgroundColor: value ? `color-mix(in srgb, ${NAVY} ${22 + Math.round((value / maxDemand) * 78)}%, var(--card))` : 'var(--muted)' }}
                    />
                  );
                })}
              </div>
            ))}
            <div className="mt-3.5 flex items-center justify-end gap-2 text-[11px] text-muted-foreground">
              <span>{t('ui.analytics.demandHeatmap.less')}</span>
              <span className="h-3 w-3 rounded bg-muted" />
              <span className="h-3 w-3 rounded bg-primary/40" />
              <span className="h-3 w-3 rounded bg-primary" />
              <span>{t('ui.analytics.demandHeatmap.more')}</span>
            </div>
          </div>
        </div>
      </Panel>

      {/* Product Portfolio & Outlet Performance */}
      <section className="grid items-stretch gap-6 xl:grid-cols-[minmax(0,1.1fr)_minmax(0,0.9fr)]">
        <Panel
          title={t('ui.analytics.productPortfolio.title')}
          headerTabs={
            <UnderlineTabs
              ariaLabel={t('ui.analytics.productPortfolio.title')}
              size="sm"
              borderless
              value={productMode}
              onChange={setProductMode}
              options={(['revenue', 'rating'] as const).map((mode) => ({
                value: mode,
                label: t(`ui.analytics.productPortfolio.${mode}`),
              }))}
            />
          }
        >
          {productScatter.length > 0 && (
            <p className="mb-3 text-xs text-muted-foreground">{t('ui.analytics.productPortfolio.axisHint')}</p>
          )}
          <div key={productMode} className={`vp-panel-enter ${productScatter.length ? 'h-[240px]' : ''}`}>
            {productScatter.length ? (
              <ResponsiveContainer width="100%" height="100%">
                <ScatterChart margin={{ top: 10, right: 18, bottom: 10, left: 6 }}>
                  <CartesianGrid stroke="var(--border)" strokeOpacity={0.65} strokeDasharray="3 5" />
                  <XAxis type="number" dataKey="units" name={t('ui.analytics.productPortfolio.units')} tick={{ fill: MUTED, fontSize: 11 }} tickMargin={6} axisLine={false} tickLine={false} />
                  <YAxis
                    type="number"
                    dataKey={productMode === 'revenue' ? 'revenue' : 'rating'}
                    name={t(`ui.analytics.productPortfolio.${productMode}`)}
                    width={productMode === 'revenue' ? 72 : 44}
                    tickMargin={8}
                    tick={{ fill: MUTED, fontSize: 11 }}
                    axisLine={false}
                    tickLine={false}
                    tickFormatter={(value) => productMode === 'revenue' ? formatAxisMYR(Number(value)) : `${value}/5`}
                  />
                  <ZAxis type="number" dataKey="z" range={[70, 420]} />
                  <Tooltip
                    cursor={{ strokeDasharray: '4 4' }}
                    formatter={(value, name) => [name === t('ui.analytics.productPortfolio.revenue') ? money(Number(value)) : value, name]}
                    labelFormatter={(_, payload) => payload?.[0]?.payload?.name || ''}
                    contentStyle={TOOLTIP_STYLE}
                  />
                  <Scatter data={productScatter} fill={NAVY} />
                </ScatterChart>
              </ResponsiveContainer>
            ) : (
              <ChartEmptyState text={t('ui.analytics.empty.products')} icon={BoxIcon} />
            )}
          </div>
          {localizedProducts.length > 0 && (
            <div className="mt-5 space-y-1">
              {localizedProducts.slice(0, 5).map((product, index) => (
                <div key={product.id} className="vp-row-interactive -mx-2 flex items-center gap-3 rounded-xl px-2 py-2 text-sm">
                  <span className={`w-5 text-xs font-semibold tabular-nums ${index === 0 ? 'text-primary' : 'text-muted-foreground'}`}>0{index + 1}</span>
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-semibold text-foreground">{product.name}</p>
                    <p className="mt-0.5 truncate text-xs text-muted-foreground">{product.outletName} · {t('ui.analytics.productPortfolio.unitCount', { count: product.units })}</p>
                  </div>
                  <span className="font-semibold tabular-nums text-foreground">{money(product.revenue)}</span>
                </div>
              ))}
            </div>
          )}
        </Panel>

        <Panel title={t('ui.analytics.outletPerformance.title')}>
          <div className={localizedOutlets.length ? 'h-[240px]' : ''}>
            {localizedOutlets.length ? (
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={localizedOutlets.slice(0, 6)} layout="vertical" margin={{ top: 6, right: 20, left: 8, bottom: 0 }}>
                  <CartesianGrid stroke="var(--border)" strokeOpacity={0.65} strokeDasharray="3 5" horizontal={false} />
                  <XAxis type="number" axisLine={false} tickLine={false} tickMargin={6} tick={{ fill: MUTED, fontSize: 11 }} tickFormatter={(value) => formatAxisMYR(Number(value))} />
                  <YAxis type="category" dataKey="name" width={94} axisLine={false} tickLine={false} tick={{ fill: 'var(--muted-foreground)', fontSize: 11 }} />
                  <Tooltip formatter={(value) => [money(Number(value)), t('ui.analytics.metrics.revenue')]} contentStyle={TOOLTIP_STYLE} />
                  <Bar dataKey="revenue" fill={NAVY} radius={[0, 8, 8, 0]} barSize={18} />
                </BarChart>
              </ResponsiveContainer>
            ) : (
              <ChartEmptyState text={t('ui.analytics.empty.outlets')} icon={Shop2Icon} />
            )}
          </div>
          {localizedOutlets.length > 0 && (
            <div className="mt-5 space-y-1">
              {localizedOutlets.slice(0, 4).map((outlet) => (
                <div key={outlet.id} className="vp-row-interactive -mx-2 flex items-center gap-3 rounded-xl px-2 py-2 text-xs">
                  <span className="min-w-0 flex-1 truncate font-semibold text-foreground">{outlet.name}</span>
                  <span className="tabular-nums text-muted-foreground">{t('ui.analytics.outletPerformance.orderCount', { count: outlet.orders })}</span>
                  <span className="w-12 text-right font-semibold tabular-nums text-primary">{outlet.revenueShare}%</span>
                </div>
              ))}
            </div>
          )}
        </Panel>
      </section>

      {/* Customer Signal & Action Queue */}
      <section className="grid items-stretch gap-6 xl:grid-cols-[minmax(0,0.85fr)_minmax(0,1.15fr)]">
        <Panel title={t('ui.analytics.customerSignal.title')}>
          <div className={data.metrics.reviewCount ? 'h-[220px]' : ''}>
            {data.metrics.reviewCount ? (
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={data.ratingDistribution} margin={{ top: 12, right: 8, left: 0, bottom: 4 }}>
                  <CartesianGrid stroke="var(--border)" strokeOpacity={0.65} strokeDasharray="3 5" vertical={false} />
                  <XAxis dataKey="rating" tickFormatter={(value) => `${value}★`} axisLine={false} tickLine={false} tickMargin={6} tick={{ fill: MUTED, fontSize: 11 }} />
                  <YAxis width={32} allowDecimals={false} axisLine={false} tickLine={false} tickMargin={6} tick={{ fill: MUTED, fontSize: 11 }} />
                  <Tooltip formatter={(value) => [value, t('ui.analytics.customerSignal.reviews')]} contentStyle={TOOLTIP_STYLE} />
                  <Bar dataKey="count" radius={[8, 8, 0, 0]}>
                    {data.ratingDistribution.map((entry) => (
                      <Cell key={entry.rating} fill={entry.rating >= 4 ? TEAL : entry.rating === 3 ? '#64748b' : '#be5b5b'} />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            ) : (
              <ChartEmptyState text={t('ui.analytics.empty.reviews')} icon={StarIcon} compact />
            )}
          </div>
          <div className="mt-4 flex items-center justify-between pt-2 text-xs">
            <span className="text-muted-foreground">{t('ui.analytics.metrics.averageRating')}</span>
            <span className="inline-flex items-center gap-1 font-semibold tabular-nums text-foreground">
              <StarBoldIcon size={14} className="text-amber-500 dark:text-amber-400" />
              {data.metrics.averageRating === null ? '—' : `${data.metrics.averageRating}/5`}
            </span>
          </div>
        </Panel>

        <Panel title={t('ui.analytics.actionQueue.title')}>
          {data.insights.length > 0 ? (
            <div className="flex h-full flex-col justify-between gap-2">
              {data.insights.map((insight) => {
                const peakProduct = localizedProducts[0];
                const peakOutlet = localizedOutlets[0];
                const peakCell = [...data.demand].sort((a, b) => b.orders - a.orders || a.weekday - b.weekday || a.hour - b.hour)[0];

                let Icon = ArrowRightUpIcon;
                let iconTone = 'bg-primary/[0.06] text-primary dark:bg-primary/15 dark:text-primary';
                let headline = insight.value;
                let metricPrimary = '';
                let metricSecondary = '';

                if (insight.kind === 'top_product') {
                  Icon = ArrowRightUpIcon;
                  headline = peakProduct?.name || insight.value;
                  if (peakProduct) {
                    metricPrimary = money(peakProduct.revenue);
                    metricSecondary = `${data.metrics.topProductShare}% · ${t('ui.analytics.productPortfolio.unitCount', { count: peakProduct.units })}`;
                  }
                } else if (insight.kind === 'peak_window') {
                  Icon = ClockCircleIcon;
                  iconTone = 'bg-muted text-foreground/75';
                  headline = peakCell ? `${weekdayLabels[peakCell.weekday]} ${peakCell.hour}:00` : insight.value;
                  metricPrimary = t('ui.analytics.demandHeatmap.orderCount', { count: data.metrics.peakWindowOrders });
                  metricSecondary = t('ui.analytics.metricNotes.peakWindowOrders');
                } else {
                  Icon = Shop2Icon;
                  iconTone = 'bg-muted text-foreground/75';
                  headline = peakOutlet?.name || insight.value;
                  metricPrimary = peakOutlet ? `${peakOutlet.revenueShare}%` : insight.value;
                  if (peakOutlet) {
                    metricSecondary = `${t('ui.analytics.outletPerformance.orderCount', { count: peakOutlet.orders })} · ${money(peakOutlet.revenue)}`;
                  }
                }

                return (
                  <div
                    key={insight.kind}
                    className="vp-row-interactive group -mx-2 flex items-center justify-between gap-4 rounded-xl px-2 py-3"
                  >
                    <div className="flex min-w-0 items-center gap-3.5">
                      <span
                        aria-hidden="true"
                        className={`inline-flex size-10 shrink-0 items-center justify-center rounded-xl transition-transform duration-200 ease-[cubic-bezier(0.34,1.56,0.64,1)] group-hover:-rotate-6 group-hover:scale-105 motion-reduce:transform-none ${iconTone}`}
                      >
                        <Icon size={18} />
                      </span>
                      <div className="min-w-0">
                        <p className="text-xs font-medium text-muted-foreground">{t(insight.titleKey)}</p>
                        <p className="mt-0.5 line-clamp-2 break-words text-[15px] font-semibold tracking-[-0.01em] text-foreground">
                          {headline}
                        </p>
                      </div>
                    </div>
                    {metricPrimary && (
                      <div className="max-w-[48%] shrink-0 text-right tabular-nums">
                        <p className="text-[15px] font-semibold text-foreground">{metricPrimary}</p>
                        {metricSecondary && (
                          <p className="mt-0.5 text-xs text-muted-foreground">{metricSecondary}</p>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          ) : (
            <ChartEmptyState text={t('ui.analytics.empty.insights')} icon={StarsMinimalisticIcon} compact />
          )}
        </Panel>
      </section>

      {isVendorOwner && (
        <section className={`${DASHBOARD_CARD} overflow-hidden p-6`}>
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
            <h2 className={DASHBOARD_SECTION_TITLE}>{t('ui.analytics.marketingAttribution.title')}</h2>
          </div>
          <VendorShareAnalytics />
        </section>
      )}

      <div className="flex items-start gap-2.5 pt-2 text-xs text-muted-foreground">
        <StarsMinimalisticIcon className="mt-0.5 shrink-0 text-muted-foreground" size={15} />
        <p>
          <strong className="font-semibold text-foreground">{t('ui.analytics.dataNote.title')}</strong>{' '}
          {t('ui.analytics.dataNote.description')}
        </p>
      </div>
    </div>
  );
}

function Panel({
  eyebrow,
  title,
  headerTabs,
  children,
}: {
  eyebrow?: string;
  title: string;
  headerTabs?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className={`${DASHBOARD_CARD} flex flex-col overflow-hidden p-6`}>
      <div className="mb-5 flex flex-wrap items-center justify-between gap-x-6 gap-y-2">
        <div className="flex min-w-0 flex-wrap items-center gap-x-6 gap-y-1.5">
          <div>
            {eyebrow && (
              <p className="text-[11.5px] font-medium tracking-[0.02em] text-muted-foreground/75">
                {eyebrow}
              </p>
            )}
            <h2 className={DASHBOARD_SECTION_TITLE}>{title}</h2>
          </div>
          {headerTabs}
        </div>
      </div>
      <div className="flex-1">{children}</div>
    </section>
  );
}

function MetricCard({
  label,
  value,
  note,
  className = '',
}: {
  label: string;
  value: string;
  note: string;
  className?: string;
}) {
  return (
    <article
      title={note}
      className={`vp-stage-tint vp-card-interactive relative flex min-w-0 flex-col items-start rounded-[20px] px-4 py-4 sm:px-5 ${className}`}
    >
      <span className="text-[12px] font-medium text-muted-foreground">{label}</span>
      <p className="mt-2 text-[clamp(1.0625rem,5.4vw,1.625rem)] font-semibold leading-none tracking-[-0.03em] tabular-nums text-foreground sm:text-[clamp(1.25rem,2.3vw,1.875rem)]">
        {value}
      </p>
    </article>
  );
}

function ChartEmptyState({
  text,
  icon: Icon,
  compact = false,
}: {
  text: string;
  icon: typeof GraphUpIcon;
  compact?: boolean;
}) {
  return (
    <div className={`relative flex flex-col items-center justify-center overflow-hidden px-4 text-center ${compact ? 'h-[148px]' : 'h-[172px]'}`}>
      <svg
        aria-hidden="true"
        viewBox="0 0 640 160"
        preserveAspectRatio="none"
        className="pointer-events-none absolute inset-0 h-full w-full text-[#E8ECF2] dark:text-border/45"
      >
        <line x1="0" y1="32" x2="640" y2="32" stroke="currentColor" strokeWidth="1" strokeDasharray="4 6" />
        <line x1="0" y1="80" x2="640" y2="80" stroke="currentColor" strokeWidth="1" strokeDasharray="4 6" />
        <line x1="0" y1="128" x2="640" y2="128" stroke="currentColor" strokeWidth="1" strokeDasharray="4 6" />
        <path
          d="M0 124 C 110 124, 150 96, 240 102 C 330 108, 390 74, 480 82 C 550 88, 595 62, 640 66"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.5"
          strokeDasharray="3 5"
          opacity="0.7"
        />
      </svg>
      <div className="relative z-10 flex flex-col items-center gap-2 bg-card/90 px-5 py-2.5">
        <span className="inline-flex size-9 items-center justify-center rounded-full bg-[#F6F7FB] text-slate-400 dark:bg-secondary/60 dark:text-muted-foreground/80" aria-hidden="true">
          <Icon size={19} />
        </span>
        <p className="text-sm font-medium text-muted-foreground">{text}</p>
      </div>
    </div>
  );
}
