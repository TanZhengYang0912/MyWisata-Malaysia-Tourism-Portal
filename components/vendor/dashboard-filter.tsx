'use client';

import { useRouter, useSearchParams } from 'next/navigation';
import { CalendarIcon } from '@solar-icons/react/linear/calendar';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { getMalaysiaDateRangeDefaults } from '@/lib/datetime/date-input';
import { Button } from '@/components/ui/button';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { normalizeDashboardSalesMode } from '@/lib/vendor/dashboard-metrics';

export default function DashboardFilter() {
  const { t } = useTranslation('vendor');
  const searchParams = useSearchParams();
  const router = useRouter();
  const modeParams = searchParams.getAll('sales');
  const salesMode = normalizeDashboardSalesMode(modeParams.length === 1 ? modeParams[0] : undefined);
  const [from, setFrom] = useState(searchParams.get('from') || '');
  const [to, setTo] = useState(searchParams.get('to') || '');
  const [isCustomOpen, setIsCustomOpen] = useState(false);

  function filterHref(changes: Record<string, string | null>) {
    const params = new URLSearchParams(searchParams.toString());
    for (const [key, value] of Object.entries(changes)) {
      if (value === null) params.delete(key);
      else params.set(key, value);
    }
    return `?${params.toString()}`;
  }

  function primeDateRange() {
    const defaults = getMalaysiaDateRangeDefaults();
    setFrom((value) => value || defaults.from);
    setTo((value) => value || defaults.to);
  }

  const options = [
    { value: 'today', label: t('filters.today') },
    { value: '7d', label: t('filters.sevenDays') },
    { value: '30d', label: t('filters.thirtyDays') },
    { value: '12m', label: t('filters.twelveMonths') },
  ];
  const requestedFilter = searchParams.get('filter') || '30d';
  const filter = options.some((option) => option.value === requestedFilter) || requestedFilter === 'custom'
    ? requestedFilter
    : '30d';
  const selectedFilter = isCustomOpen || filter === 'custom' ? 'custom' : filter;

  const triggerPillClass =
    'vp-btn-secondary h-10 w-auto min-w-0 flex-1 cursor-pointer px-4 text-sm font-medium outline-none sm:w-[10.75rem] sm:flex-none';

  return (
    <div className="flex w-full min-w-0 max-w-full items-center gap-2 md:w-auto">
      <style>{`@keyframes df-pop-in{from{opacity:0;transform:translate3d(0,-6px,0) scale(0.98)}to{opacity:1;transform:translate3d(0,0,0) scale(1)}}`}</style>
      <Select value={salesMode} onValueChange={(value) => {
        if (value !== salesMode) router.push(filterHref({ sales: value }));
      }}>
        <SelectTrigger aria-label={t('ui.dashboard.salesScope')} className={triggerPillClass}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {(['all', 'live', 'demo'] as const).map((mode) => (
            <SelectItem key={mode} value={mode}>{t(`ui.dashboard.salesMode.${mode}`)}</SelectItem>
          ))}
        </SelectContent>
      </Select>

      <Select
        value={selectedFilter}
        onValueChange={(value) => {
          if (value === 'custom') {
            setIsCustomOpen(true);
            return;
          }
          setIsCustomOpen(false);
          if (value !== filter) router.push(filterHref({ filter: value }));
        }}
      >
        <SelectTrigger aria-label={t('filters.dateRange')} className={triggerPillClass}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {options.map((option) => <SelectItem key={option.value} value={option.value}>{option.label}</SelectItem>)}
          <SelectItem value="custom">{t('filters.custom')}</SelectItem>
        </SelectContent>
      </Select>

      <details open={isCustomOpen} className="relative shrink-0">
        <summary
          aria-label={t('filters.custom')}
          aria-controls="dashboard-custom-date-filter"
          aria-expanded={isCustomOpen}
          onClick={(event) => {
            event.preventDefault();
            setIsCustomOpen((open) => !open);
          }}
          className={`[&::-webkit-details-marker]:hidden group flex size-10 cursor-pointer list-none items-center justify-center outline-none ${filter === 'custom' || isCustomOpen ? 'vp-btn-secondary-active' : 'vp-btn-secondary'}`}
        >
          <CalendarIcon size={17} className="transition-transform duration-150 ease-[cubic-bezier(0.2,0,0,1)] group-hover:scale-105 motion-reduce:transform-none" aria-hidden="true" />
          <span className="sr-only">{t('filters.custom')}</span>
        </summary>
        <form id="dashboard-custom-date-filter" className="absolute right-0 top-full z-20 mt-2 w-64 origin-top-right rounded-xl border border-[#EAECF0] bg-white p-4 shadow-[0_12px_32px_-8px_rgba(15,23,42,0.12),0_2px_6px_rgba(15,23,42,0.04)] animate-[df-pop-in_180ms_cubic-bezier(0.2,0,0,1)] motion-reduce:animate-none dark:border-border dark:bg-popover dark:shadow-xl" onSubmit={(event) => { event.preventDefault(); if (!from) return; setIsCustomOpen(false); router.push(filterHref({ filter: 'custom', from, to: to || null })); }}>
          <p className="mb-2.5 text-xs font-semibold text-muted-foreground">{t('filters.dateRange')}</p>
          <label className="mb-2.5 block text-xs font-medium text-muted-foreground">{t('filters.from')}<input type="date" value={from} onFocus={primeDateRange} onChange={(event) => setFrom(event.target.value)} className="mt-1 h-9 w-full rounded-lg border border-[#EAECF0] bg-[#F8FAFC] px-3 text-sm text-foreground transition-colors focus-visible:border-[#0F1B4C]/35 focus-visible:bg-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/30 dark:border-border dark:bg-muted" required /></label>
          <label className="block text-xs font-medium text-muted-foreground">{t('filters.to')}<input type="date" value={to} min={from || undefined} onFocus={primeDateRange} onChange={(event) => setTo(event.target.value)} className="mt-1 h-9 w-full rounded-lg border border-[#EAECF0] bg-[#F8FAFC] px-3 text-sm text-foreground transition-colors focus-visible:border-[#0F1B4C]/35 focus-visible:bg-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/30 dark:border-border dark:bg-muted" /></label>
          <Button type="submit" className="mt-3.5 min-h-9 w-full text-xs font-semibold">{t('filters.applyRange')}</Button>
        </form>
      </details>
    </div>
  );
}
