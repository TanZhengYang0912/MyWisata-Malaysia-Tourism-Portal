'use client';

import { useId, useRef, useState } from 'react';
import { ArrowDownIcon } from '@solar-icons/react/linear/arrow-down';
import { ArrowUpIcon } from '@solar-icons/react/linear/arrow-up';
import { ChartAreaIcon } from '@solar-icons/react/linear/chart-area';
import { GraphUpIcon } from '@solar-icons/react/linear/graph-up';
import { ListIcon } from '@solar-icons/react/linear/list';
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { useTranslation } from 'react-i18next';
import { UnderlineTabs } from '@/components/vendor/vendor-primitives';
import { useHorizontalSlider } from '@/components/vendor/use-sliding-indicator';
import { formatAxisMYR, formatMYR, formatNumber } from '@/lib/i18n/format';
import { DEFAULT_LOCALE, isAppLocale } from '@/lib/i18n/locale';
import type { DashboardSalesMode } from '@/lib/vendor/dashboard-metrics';

interface SalesPoint {
  label: string;
  revenue: number;
  orders: number;
}

export interface DashboardMetricSummary {
  revenueLabel: string;
  totalRevenue: number;
  revenueGrowth: number | null;
  totalOrders: number;
  ordersGrowth: number | null;
  averageOrder: number;
  averageOrderGrowth: number | null;
  hasPaidOrders?: boolean;
  repeatCustomerShare: number | null;
}

type Metric = 'revenue' | 'orders';

function MetricDelta({ value, label, zeroLabel, emptyLabel, noBaselineLabel, hasActivity }: { value: number | null; label: string; zeroLabel: string; emptyLabel?: string; noBaselineLabel?: string; hasActivity?: boolean }) {
  if (value === null) {
    if (!hasActivity && emptyLabel) return <span className="text-xs text-muted-foreground">{emptyLabel}</span>;
    return <span className="text-xs text-muted-foreground">{noBaselineLabel ?? '—'}</span>;
  }
  if (value === 0) {
    if (!hasActivity && emptyLabel) return <span className="text-xs text-muted-foreground">{emptyLabel}</span>;
    return <span className="text-xs text-muted-foreground"><span className="font-medium tabular-nums">{zeroLabel}</span> {label}</span>;
  }
  const isUp = value > 0;
  const Arrow = isUp ? ArrowUpIcon : ArrowDownIcon;
  return (
    <span className="inline-flex flex-wrap items-center gap-x-1 text-xs text-muted-foreground">
      <span className={`inline-flex items-center gap-0.5 font-semibold tabular-nums ${isUp ? 'text-emerald-700 dark:text-emerald-400' : 'text-rose-700 dark:text-rose-300'}`}>
        <Arrow size={12} aria-hidden="true" />
        {Math.abs(value)}%
      </span>
      <span>{label}</span>
    </span>
  );
}

const INSET_LEFT_DIVIDER =
  "before:content-[''] before:pointer-events-none before:absolute before:left-0 before:inset-y-4 before:w-px before:bg-[#F1F3F7] dark:before:bg-border";
const INSET_LEFT_DIVIDER_SM =
  "sm:before:content-[''] sm:before:pointer-events-none sm:before:absolute sm:before:left-0 sm:before:inset-y-4 sm:before:w-px sm:before:bg-[#F1F3F7] dark:sm:before:bg-border";

export default function SalesChart({
  data,
  salesMode = 'live',
  hideCaption = false,
  metrics,
}: {
  data: SalesPoint[];
  salesMode?: DashboardSalesMode;
  hideCaption?: boolean;
  metrics?: DashboardMetricSummary;
}) {
  const { t, i18n } = useTranslation('vendor');
  const locale = isAppLocale(i18n.resolvedLanguage) ? i18n.resolvedLanguage : DEFAULT_LOCALE;
  const [view, setView] = useState<'chart' | 'table'>('chart');
  const [metric, setMetric] = useState<Metric>('revenue');
  const metricStripRef = useRef<HTMLDivElement>(null);
  const metricSlider = useHorizontalSlider(metricStripRef, '[aria-pressed="true"]', [metric, Boolean(metrics)]);
  const gradientId = useId().replace(/:/g, '');
  const panelId = `${gradientId}-panel`;
  const emptyMessage = salesMode === 'all' ? 'charts.sales.noAllActivity' : salesMode === 'demo' ? 'charts.sales.noDemoActivity' : 'charts.sales.noPaidActivity';
  const scopeLabel = salesMode === 'all' ? 'ui.dashboard.salesMode.all' : salesMode === 'demo' ? 'ui.dashboard.salesMode.demo' : 'charts.sales.livePerformance';
  const description = salesMode === 'all' ? 'charts.sales.allActivityDescription' : salesMode === 'demo' ? 'charts.sales.demoDescription' : 'charts.sales.description';
  const format = (value: number) => metric === 'revenue' ? formatMYR(value, locale) : formatNumber(value, locale);
  const peak = data.reduce<SalesPoint | null>((best, point) => (!best || point[metric] > best[metric] ? point : best), null);
  const vsPrevious = t('ui.dashboard.home.kpi.vsPrevious');
  const zeroPercent = t('ui.dashboard.home.kpi.zeroPercent');
  const noPriorPeriod = t('ui.dashboard.home.kpi.noPriorPeriod');
  const hasPaidOrders = metrics?.hasPaidOrders ?? (metrics?.averageOrder ?? 0) > 0;

  return (
    <div className="flex flex-col">
      <style>{`@keyframes sc-view-in{from{opacity:0;transform:translate3d(0,4px,0)}to{opacity:1;transform:translate3d(0,0,0)}}`}</style>

      {/* Stripe/Vercel-style unified Metric Strip header when metrics are provided */}
      {metrics && (
        <div
          ref={metricStripRef}
          role="group"
          aria-label={t('ui.dashboard.overview')}
          className="relative -mx-6 -mt-6 mb-4 grid grid-cols-2 border-b border-[#F1F3F7] sm:grid-cols-4 dark:border-border"
        >
          <button
            type="button"
            aria-pressed={metric === 'revenue'}
            aria-controls={panelId}
            data-no-press="true"
            onClick={() => setMetric('revenue')}
            className={`group relative flex cursor-pointer flex-col items-start px-5 py-4 text-left transition-[background-color,transform] duration-180 ease-[cubic-bezier(0.22,1,0.36,1)] active:scale-[0.988] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary/40 motion-reduce:transform-none sm:px-6 sm:py-5 ${metric === 'revenue' ? 'bg-primary/[0.025] dark:bg-primary/10' : 'bg-white hover:bg-[#F8FAFC] dark:bg-card dark:hover:bg-secondary/35'}`}
          >
            <span className={`text-xs transition-colors duration-150 ${metric === 'revenue' ? 'font-semibold text-[#0F1B4C] dark:text-primary' : 'font-medium text-muted-foreground group-hover:text-foreground/80'}`}>
              {metrics.revenueLabel}
            </span>
            <span className="mt-1.5 text-2xl font-bold leading-none tracking-[-0.025em] tabular-nums text-foreground transition-transform duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] group-hover:translate-x-[1px] motion-reduce:transform-none sm:text-[1.625rem]">
              {formatMYR(metrics.totalRevenue, locale)}
            </span>
            <span className="mt-2">
              <MetricDelta value={metrics.revenueGrowth} label={vsPrevious} zeroLabel={zeroPercent} emptyLabel={t('ui.dashboard.home.kpi.noActivityInRange')} noBaselineLabel={noPriorPeriod} hasActivity={metrics.totalRevenue > 0} />
            </span>
            {metric === 'revenue' && !metricSlider.ready && (
              <span aria-hidden="true" className="absolute inset-x-5 -bottom-px h-[2px] rounded-full bg-[#0F1B4C] dark:bg-primary sm:inset-x-6" />
            )}
          </button>

          <button
            type="button"
            aria-pressed={metric === 'orders'}
            aria-controls={panelId}
            data-no-press="true"
            onClick={() => setMetric('orders')}
            className={`group relative flex cursor-pointer flex-col items-start px-5 py-4 text-left transition-[background-color,transform] duration-180 ease-[cubic-bezier(0.22,1,0.36,1)] active:scale-[0.988] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary/40 motion-reduce:transform-none sm:px-6 sm:py-5 ${metric === 'orders' ? 'bg-primary/[0.025] dark:bg-primary/10' : 'bg-white hover:bg-[#F8FAFC] dark:bg-card dark:hover:bg-secondary/35'} ${INSET_LEFT_DIVIDER}`}
          >
            <span className={`text-xs transition-colors duration-150 ${metric === 'orders' ? 'font-semibold text-[#0F1B4C] dark:text-primary' : 'font-medium text-muted-foreground group-hover:text-foreground/80'}`}>
              {t('ui.dashboard.home.kpi.orders')}
            </span>
            <span className="mt-1.5 text-2xl font-bold leading-none tracking-[-0.025em] tabular-nums text-foreground transition-transform duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] group-hover:translate-x-[1px] motion-reduce:transform-none sm:text-[1.625rem]">
              {formatNumber(metrics.totalOrders, locale)}
            </span>
            <span className="mt-2">
              <MetricDelta value={metrics.ordersGrowth} label={vsPrevious} zeroLabel={zeroPercent} emptyLabel={t('ui.dashboard.home.kpi.noOrdersInRange')} noBaselineLabel={noPriorPeriod} hasActivity={metrics.totalOrders > 0} />
            </span>
            {metric === 'orders' && !metricSlider.ready && (
              <span aria-hidden="true" className="absolute inset-x-5 -bottom-px h-[2px] rounded-full bg-[#0F1B4C] dark:bg-primary sm:inset-x-6" />
            )}
          </button>

          <div className={`relative flex flex-col items-start border-t border-[#F1F3F7] bg-white px-5 py-4 dark:border-border dark:bg-card sm:border-t-0 sm:px-6 sm:py-5 ${INSET_LEFT_DIVIDER_SM}`}>
            <span className="text-xs font-medium text-muted-foreground">{t('ui.dashboard.home.kpi.averageOrder')}</span>
            <span className="mt-1.5 text-2xl font-bold leading-none tracking-[-0.025em] tabular-nums text-foreground sm:text-[1.625rem]">
              {hasPaidOrders ? formatMYR(metrics.averageOrder, locale) : '—'}
            </span>
            <span className="mt-2">
              <MetricDelta value={metrics.averageOrderGrowth} label={vsPrevious} zeroLabel={zeroPercent} emptyLabel={t('ui.dashboard.home.kpi.noPaidOrders')} noBaselineLabel={noPriorPeriod} hasActivity={hasPaidOrders} />
            </span>
          </div>

          <div className={`relative flex flex-col items-start border-t border-[#F1F3F7] bg-white px-5 py-4 dark:border-border dark:bg-card sm:border-t-0 sm:px-6 sm:py-5 ${INSET_LEFT_DIVIDER}`}>
            <span className="text-xs font-medium text-muted-foreground">{t('ui.dashboard.home.kpi.repeatCustomers')}</span>
            <span className="mt-1.5 text-2xl font-bold leading-none tracking-[-0.025em] tabular-nums text-foreground sm:text-[1.625rem]">
              {metrics.repeatCustomerShare === null ? '—' : `${metrics.repeatCustomerShare}%`}
            </span>
            <span className="mt-2 text-xs text-muted-foreground">
              {metrics.repeatCustomerShare === null ? t('ui.dashboard.home.kpi.noBuyers') : t('ui.dashboard.home.kpi.repeatNote')}
            </span>
          </div>

          {metricSlider.ready && (
            <span
              aria-hidden="true"
              className={`pointer-events-none absolute -bottom-px left-0 h-[2.5px] rounded-full bg-[#0F1B4C] dark:bg-primary ${metricSlider.animate ? 'vp-glide-bar' : ''}`}
              style={{
                transform: `translate3d(${metricSlider.left + 20}px, 0, 0)`,
                width: `${Math.max(0, metricSlider.width - 40)}px`,
              }}
            />
          )}
        </div>
      )}

      <div className="mb-3 flex min-h-9 flex-wrap items-center justify-between gap-3">
        {metrics ? (
          peak && peak[metric] > 0 ? (
            <p className="text-xs font-medium tabular-nums text-muted-foreground">
              {t('ui.dashboard.home.chart.peak', { label: peak.label, value: format(peak[metric]) })}
            </p>
          ) : (
            <div aria-hidden="true" />
          )
        ) : (
          <UnderlineTabs
            ariaLabel={t('ui.dashboard.home.chart.view')}
            size="sm"
            value={metric}
            onChange={setMetric}
            options={[
              { value: 'revenue', label: t('charts.sales.revenue') },
              { value: 'orders', label: t('charts.sales.ordersLabel') },
            ]}
          />
        )}
        <div className="ml-auto flex flex-wrap items-center gap-x-5 gap-y-2">
          {!metrics && peak && peak[metric] > 0 && (
            <p className="text-xs font-medium tabular-nums text-muted-foreground">{t('ui.dashboard.home.chart.peak', { label: peak.label, value: format(peak[metric]) })}</p>
          )}
          <UnderlineTabs
            ariaLabel={t('ui.dashboard.home.chart.view')}
            size="sm"
            borderless
            value={view}
            onChange={setView}
            options={[
              { value: 'chart', label: t('ui.dashboard.home.chart.chart'), icon: <ChartAreaIcon size={14} aria-hidden="true" /> },
              { value: 'table', label: t('ui.dashboard.home.chart.table'), icon: <ListIcon size={14} aria-hidden="true" /> },
            ]}
          />
        </div>
      </div>

      <div id={panelId} key={`${view}-${metric}`} className={`${data.length ? 'min-h-[220px]' : ''} animate-[sc-view-in_200ms_cubic-bezier(0.22,1,0.36,1)] motion-reduce:animate-none`}>
        {!data.length ? (
          <div className="relative flex h-[172px] flex-col items-center justify-center overflow-hidden px-4 text-center">
            {/* Whisper-light dashed chart axes so the empty canvas feels intentional, never a stark blank void */}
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
            <div className="relative z-10 flex flex-col items-center gap-2 bg-white/90 px-5 py-2.5 dark:bg-card/90">
              <span className="inline-flex size-9 items-center justify-center rounded-full bg-[#F6F7FB] text-slate-400 dark:bg-secondary/60 dark:text-muted-foreground/80" aria-hidden="true">
                <GraphUpIcon size={19} />
              </span>
              <p className="text-sm font-medium text-muted-foreground">{t(emptyMessage)}</p>
            </div>
          </div>
        ) : view === 'table' ? (
          <div className="thin-scrollbar max-h-[260px] overflow-auto">
            <table className="w-full text-left text-sm">
              <thead className="sticky top-0 bg-white dark:bg-card">
                <tr className="border-b border-[#F1F3F7] text-[13px] text-muted-foreground dark:border-border">
                  <th scope="col" className="py-2.5 pr-3 font-medium">{t('ui.dashboard.home.chart.period')}</th>
                  <th scope="col" className="px-3 py-2.5 text-right font-medium">{t('charts.sales.revenue')}</th>
                  <th scope="col" className="py-2.5 pl-3 text-right font-medium">{t('charts.sales.ordersLabel')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F1F3F7] dark:divide-border/70">
                {data.map((point) => (
                  <tr key={point.label} className="transition-colors duration-75 hover:bg-muted/45">
                    <td className="py-2.5 pr-3 text-muted-foreground">{point.label}</td>
                    <td className="px-3 py-2.5 text-right font-medium tabular-nums text-foreground">{formatMYR(point.revenue, locale, { minimumFractionDigits: 2 })}</td>
                    <td className="py-2.5 pl-3 text-right tabular-nums text-foreground">{formatNumber(point.orders, locale)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="text-primary">
            <ResponsiveContainer width="100%" height={220}>
              <AreaChart data={data} margin={{ top: 12, right: 12, left: 4, bottom: 0 }}>
                <defs>
                  <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="currentColor" stopOpacity={0.14} />
                    <stop offset="100%" stopColor="currentColor" stopOpacity={0} />
                  </linearGradient>
                </defs>
                <CartesianGrid stroke="var(--border)" strokeOpacity={0.65} strokeDasharray="3 5" vertical={false} />
                <XAxis dataKey="label" axisLine={false} tickLine={false} tickMargin={8} tick={{ fill: 'var(--muted-foreground)', fontSize: 12 }} />
                <YAxis axisLine={false} tickLine={false} tickMargin={8} width={metric === 'revenue' ? 72 : 44} allowDecimals={metric === 'revenue'} tick={{ fill: 'var(--muted-foreground)', fontSize: 12 }} tickFormatter={(value) => metric === 'revenue' ? formatAxisMYR(Number(value)) : formatNumber(Number(value), locale)} />
                <Tooltip
                  cursor={{ stroke: 'var(--border)', strokeWidth: 1 }}
                  contentStyle={{
                    borderRadius: 12,
                    border: '1px solid var(--border)',
                    background: 'var(--popover)',
                    color: 'var(--popover-foreground)',
                    fontSize: 13,
                    padding: '8px 12px',
                    boxShadow: '0 2px 6px -1px rgba(1, 0, 102, 0.08), 0 10px 24px -6px rgba(1, 0, 102, 0.14)',
                  }}
                  labelStyle={{ color: 'var(--muted-foreground)', fontSize: 12, marginBottom: 2 }}
                  itemStyle={{ color: 'var(--foreground)', fontWeight: 600 }}
                  formatter={(value) => [metric === 'revenue' ? formatMYR(Number(value), locale, { minimumFractionDigits: 2 }) : formatNumber(Number(value), locale), metric === 'revenue' ? t('charts.sales.revenue') : t('charts.sales.ordersLabel')]}
                />
                <Area type="monotone" dataKey={metric} stroke="currentColor" strokeWidth={2.25} fill={`url(#${gradientId})`} dot={{ r: 3, fill: 'var(--card)', stroke: 'currentColor', strokeWidth: 2 }} activeDot={{ r: 5, fill: 'currentColor', stroke: 'var(--card)', strokeWidth: 2 }} isAnimationActive={false} />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        )}
      </div>
      {!hideCaption && (
        <p className="mt-3 flex flex-wrap items-center gap-x-1.5 text-xs text-muted-foreground">
          <span>{t(scopeLabel)}</span>
          <span aria-hidden="true" className="select-none">{'·'}</span>
          <span>{t(description)}</span>
        </p>
      )}
    </div>
  );
}
