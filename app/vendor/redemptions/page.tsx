'use client';

import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Pagination } from '@/components/shared/pagination';
import { DEFAULT_LOCALE, isAppLocale } from '@/lib/i18n/locale';
import { formatDateTime } from '@/lib/i18n/format';
import { getMalaysiaTodayDate } from '@/lib/datetime/malaysia';
import { BoxMinimalisticIcon } from '@solar-icons/react/linear/box-minimalistic';
import { CheckIcon } from '@solar-icons/react/linear/check';
import { ClipboardCheckIcon } from '@solar-icons/react/linear/clipboard-check';
import { CopyIcon } from '@solar-icons/react/linear/copy';
import { DownloadMinimalisticIcon } from '@solar-icons/react/linear/download-minimalistic';
import { MapPointIcon } from '@solar-icons/react/linear/map-point';
import { MenuDotsIcon } from '@solar-icons/react/linear/menu-dots';
import { RefreshIcon } from '@solar-icons/react/linear/refresh';
import { Shop2Icon } from '@solar-icons/react/linear/shop-2';
import { TicketCheckIcon } from '@solar-icons/react/linear/ticket-check';
import { TicketIcon } from '@solar-icons/react/linear/ticket';
import { TicketSaleIcon } from '@solar-icons/react/linear/ticket-sale';
import { UsersGroupRoundedIcon } from '@solar-icons/react/linear/users-group-rounded';
import { useAuth } from '@/hooks/use-auth';
import { VendorPageHeader } from '@/components/vendor/vendor-page-header';
import { VendorMetricStrip } from '@/components/vendor/vendor-primitives';
import { VendorListFilters } from '@/components/vendor/vendor-list-filters';
import { VendorMobileRecordCard } from '@/components/vendor/mobile-record-card';
import type { RedemptionRecord } from '@/app/api/vendors/[vendorId]/redemptions/route';

interface OutletOption {
  id: string;
  name: string;
}

export default function VendorRedemptionsPage() {
  const { t, i18n } = useTranslation('vendor');
  const locale = isAppLocale(i18n.resolvedLanguage) ? i18n.resolvedLanguage : DEFAULT_LOCALE;
  const { user } = useAuth();
  const vendorId = user?.activeVendorId;

  const [records, setRecords] = useState<RedemptionRecord[]>([]);
  const [outlets, setOutlets] = useState<OutletOption[]>([]);
  const [stats, setStats] = useState<{
    totalCount: number;
    todayCount: number;
    voucherCount: number;
    ticketCount: number;
    retailCount: number;
    activeOutletsCount: number;
    // Undefined until the server reports these counters (see migration 20261113231500).
    eventPickupCount?: number;
    foodOrderCount?: number;
  }>({
    totalCount: 0,
    todayCount: 0,
    voucherCount: 0,
    ticketCount: 0,
    retailCount: 0,
    activeOutletsCount: 0,
  });

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [totalRecords, setTotalRecords] = useState(0);
  const [outletFilter, setOutletFilter] = useState('');
  const [kindFilter, setKindFilter] = useState<'all' | 'voucher' | 'ticket' | 'event_pickup' | 'retail_pickup' | 'food_order'>('all');
  const [search, setSearch] = useState('');
  const [copiedId, setCopiedId] = useState<string | null>(null);
  // Kinds this vendor has any scans for, taken from unfiltered loads so tabs don't vanish while searching.
  // A bakery never sees Tickets; a tab appears once its first scan exists.
  const [activeKinds, setActiveKinds] = useState<Set<string>>(new Set());

  // Load Outlets for filter
  useEffect(() => {
    if (!vendorId) return;
    fetch(`/api/vendors/${vendorId}/outlets?page=1&pageSize=100&sort=name`, { cache: 'no-store' })
      .then((res) => res.json())
      .then((payload) => {
        if (payload.data?.items) {
          setOutlets(payload.data.items.map((o: { id: string; name: string }) => ({ id: o.id, name: o.name })));
        }
      })
      .catch(() => {
        // silently fallback
      });
  }, [vendorId]);

  // Load Redemptions
  const loadRedemptions = useCallback(
    async (currentPage = 1) => {
      if (!vendorId) return;
      setLoading(true);
      setError('');
      try {
        const params = new URLSearchParams({
          page: String(currentPage),
          pageSize: '15',
          kind: kindFilter,
        });
        if (outletFilter) params.set('outletId', outletFilter);
        if (search.trim()) params.set('q', search.trim());

        const res = await fetch(`/api/vendors/${vendorId}/redemptions?${params.toString()}`, { cache: 'no-store' });
        const payload = await res.json();
        if (!res.ok) throw new Error(payload.error?.message || t('ui.redemptions.loadFailed', 'Unable to load redemption records.'));

        setRecords(payload.data?.items || []);
        if (payload.data?.pagination) {
          setPage(payload.data.pagination.page);
          setTotalPages(payload.data.pagination.totalPages);
          setTotalRecords(payload.data.pagination.total);
        }
        if (payload.data?.stats) {
          const nextStats = payload.data.stats as typeof stats;
          setStats(nextStats);
          if (!outletFilter && !search.trim()) {
            setActiveKinds(new Set(Object.entries({
              voucher: nextStats.voucherCount,
              ticket: nextStats.ticketCount,
              retail_pickup: nextStats.retailCount,
              event_pickup: nextStats.eventPickupCount,
              food_order: nextStats.foodOrderCount,
            }).filter(([, count]) => (count ?? 0) > 0).map(([kind]) => kind)));
          }
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : t('ui.redemptions.loadFailed', 'Unable to load redemption records.'));
      } finally {
        setLoading(false);
      }
    },
    [kindFilter, outletFilter, search, t, vendorId],
  );

  useEffect(() => {
    // Load the first results page when the vendor and current filters are ready.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    loadRedemptions(1);
  }, [loadRedemptions]);

  async function copyToClipboard(text: string, id: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      setTimeout(() => setCopiedId(null), 2000);
    } catch {
      // fallback
    }
  }

  function handleExportCsv() {
    if (!records.length) return;
    const headers = ['ID', 'Type', 'Time', 'Outlet', 'Item Name', 'Code', 'Details', 'Customer Name', 'Customer Email', 'Staff'];
    const csvRows = records.map((r) => [
      `"${r.id}"`,
      `"${r.kind}"`,
      `"${new Date(r.redeemedAt).toLocaleString()}"`,
      `"${r.outlet.fullName}"`,
      `"${r.item.name.replace(/"/g, '""')}"`,
      `"${r.item.code || ''}"`,
      `"${r.item.details}"`,
      `"${r.customer.name.replace(/"/g, '""')}"`,
      `"${r.customer.email}"`,
      `"${r.staff?.name || t('ui.redemptions.staffNotRecorded', 'Not recorded')}"`,
    ]);

    const csvContent = 'data:text/csv;charset=utf-8,' + [headers.join(','), ...csvRows.map((row) => row.join(','))].join('\n');
    const encodedUri = encodeURI(csvContent);
    const link = document.createElement('a');
    link.setAttribute('href', encodedUri);
    link.setAttribute('download', `redemptions-report-${getMalaysiaTodayDate()}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  }

  return (
    <div className="space-y-6 pb-0 lg:pb-24">
      {/* Header */}
      <VendorPageHeader
        title={t('ui.redemptions.title', 'Redemptions & Scan Logs')}
        actions={
          <>
            <details className="group relative md:hidden">
              <summary
                aria-label={t('actions.moreActions')}
                title={t('actions.moreActions')}
                className="vp-btn-secondary inline-flex size-9 cursor-pointer list-none items-center justify-center p-0 outline-none [&::-webkit-details-marker]:hidden"
              >
                <MenuDotsIcon size={17} aria-hidden="true" />
              </summary>
              <div className="vp-pop-in absolute right-0 z-20 mt-2 flex w-52 origin-top-right flex-col gap-1 rounded-2xl border border-border bg-card p-2 shadow-xl">
                <button type="button" onClick={() => loadRedemptions(page)} disabled={loading} className="group inline-flex min-h-10 cursor-pointer items-center gap-2 rounded-full px-3.5 text-left text-sm font-semibold text-foreground transition-[background-color,color,transform] duration-150 hover:bg-secondary active:scale-[0.98] disabled:pointer-events-none disabled:opacity-40 motion-reduce:transform-none">
                  <RefreshIcon size={15} aria-hidden="true" className={loading ? 'animate-spin' : 'transition-transform duration-200 group-hover:rotate-45 motion-reduce:transform-none'} /> {t('actions.refresh')}
                </button>
                <button type="button" onClick={handleExportCsv} disabled={loading || records.length === 0} className="group inline-flex min-h-10 cursor-pointer items-center gap-2 rounded-full px-3.5 text-left text-sm font-semibold text-foreground transition-[background-color,color,transform] duration-150 hover:bg-secondary active:scale-[0.98] disabled:pointer-events-none disabled:opacity-40 motion-reduce:transform-none">
                  <DownloadMinimalisticIcon size={15} aria-hidden="true" className="transition-transform duration-180 group-hover:translate-y-[1px] motion-reduce:transform-none" /> {t('actions.exportCsv')}
                </button>
              </div>
            </details>
            <div className="hidden items-center gap-2 md:flex">
              <button
                type="button"
                onClick={() => loadRedemptions(page)}
                disabled={loading}
                className="vp-btn-secondary group inline-flex h-10 cursor-pointer items-center justify-center gap-1.5 px-4 text-sm font-medium outline-none disabled:pointer-events-none disabled:opacity-40"
              >
                <RefreshIcon size={15} className={loading ? 'animate-spin' : 'transition-transform duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] group-hover:rotate-45 motion-reduce:transform-none'} aria-hidden="true" />
                <span>{t('actions.refresh', 'Refresh')}</span>
              </button>
              <button
                type="button"
                onClick={handleExportCsv}
                disabled={loading || records.length === 0}
                className="vp-btn-secondary group inline-flex h-10 cursor-pointer items-center justify-center gap-1.5 px-4 text-sm font-semibold outline-none disabled:pointer-events-none disabled:opacity-40"
              >
                <DownloadMinimalisticIcon size={15} className="transition-transform duration-180 ease-[cubic-bezier(0.22,1,0.36,1)] group-hover:translate-y-[1px] motion-reduce:transform-none" aria-hidden="true" />
                <span>{t('actions.exportCsv', 'Export CSV')}</span>
              </button>
            </div>
          </>
        }
      />

      {/* Focused 4-metric KPI strip without repetitive subtitles; category counts live on the underline tabs below. */}
      <VendorMetricStrip
        ariaLabel={t('ui.redemptions.title')}
        items={[
          {
            key: 'total',
            label: t('ui.redemptions.totalRedemptions'),
            value: stats.totalCount,
            tone: 'primary',
            active: kindFilter === 'all',
            onClick: () => { setKindFilter('all'); setPage(1); },
          },
          {
            key: 'today',
            label: t('ui.redemptions.todayScans'),
            value: stats.todayCount,
            tone: 'positive',
          },
          ...[{
            key: 'ticket',
            label: t('ui.redemptions.ticketsAdmitted'),
            value: stats.ticketCount,
            active: kindFilter === 'ticket',
            onClick: () => { setKindFilter((current) => (current === 'ticket' ? 'all' : 'ticket')); setPage(1); },
          },
          {
            key: 'voucher',
            label: t('ui.redemptions.vouchersUsed'),
            value: stats.voucherCount,
            active: kindFilter === 'voucher',
            onClick: () => { setKindFilter((current) => (current === 'voucher' ? 'all' : 'voucher')); setPage(1); },
          }].filter((item) => activeKinds.has(item.key)),
        ]}
      />

      {/* Open-canvas table with single-baseline filter toolbar & underline tabs */}
      <section className="min-w-0">
        <VendorListFilters
          embedded
          tabs={{
            ariaLabel: t('ui.listFilters.kind'),
            value: kindFilter,
            onChange: (value) => {
              setKindFilter(value as typeof kindFilter);
              setPage(1);
            },
            options: [
              { value: 'all', label: t('ui.redemptions.filters.all', 'All Activity'), count: stats.totalCount },
              { value: 'voucher', label: t('ui.redemptions.filters.vouchers', 'Vouchers'), count: stats.voucherCount },
              { value: 'ticket', label: t('ui.redemptions.filters.tickets', 'Tickets'), count: stats.ticketCount },
              { value: 'retail_pickup', label: t('ui.redemptions.filters.retail', 'Retail pickups'), count: stats.retailCount },
              { value: 'event_pickup', label: t('ui.redemptions.filters.eventPickups', 'Event pickups'), count: stats.eventPickupCount },
              { value: 'food_order', label: t('ui.redemptions.filters.foodOrders', 'Food scans'), count: stats.foodOrderCount },
            ].filter((option) => option.value === 'all' || option.value === kindFilter || activeKinds.has(option.value)),
          }}
          query={search}
          onQueryChange={(value) => {
            setSearch(value);
            setPage(1);
          }}
          placeholder={t('ui.redemptions.searchPlaceholder', 'Search code, item, staff...')}
          chips={[
            ...(outletFilter ? [{ key: 'outlet', label: outlets.find((outlet) => outlet.id === outletFilter)?.name ?? outletFilter, onRemove: () => { setOutletFilter(''); setPage(1); } }] : []),
          ]}
          onClearAll={() => {
            setSearch('');
            setKindFilter('all');
            setOutletFilter('');
            setPage(1);
          }}
          drawerTitle={t('ui.listFilters.drawerTitle')}
        >
          {outlets.length > 1 ? (
            <label className="block space-y-2 text-sm font-semibold text-foreground">
              <span>{t('ui.redemptions.allOutlets', 'All Outlets')}</span>
              <select value={outletFilter} onChange={(event) => { setOutletFilter(event.target.value); setPage(1); }} className="h-11 w-full rounded-xl border border-input bg-card px-3 text-sm font-normal outline-none focus:border-primary focus:ring-2 focus:ring-primary/15 dark:border-border dark:bg-background">
                <option value="">{t('ui.redemptions.allOutlets', 'All Outlets')}</option>
                {outlets.map((outlet) => <option key={outlet.id} value={outlet.id}>{outlet.name}</option>)}
              </select>
            </label>
          ) : null}
        </VendorListFilters>
        {loading ? (
          <div className="p-8 text-center text-sm text-muted-foreground">
            <RefreshIcon size={24} className="mx-auto mb-2 animate-spin text-primary" aria-hidden="true" />
            <p>{t('ui.redemptions.loading', 'Loading redemption records...')}</p>
          </div>
        ) : error ? (
          <div className="p-8 text-center text-sm text-red-600 dark:text-red-300">
            <p>{error}</p>
            <button
              type="button"
              onClick={() => loadRedemptions(page)}
              className="mt-2 text-xs font-semibold text-primary underline"
            >
              {t('actions.tryAgain', 'Try again')}
            </button>
          </div>
        ) : records.length === 0 ? (
          <div className="p-12 text-center">
            <ClipboardCheckIcon size={36} className="mx-auto text-muted-foreground/40" aria-hidden="true" />
            <h3 className="mt-3 text-base font-bold text-gray-900 dark:text-foreground">
              {t('ui.redemptions.emptyTitle', 'No redemption records found')}
            </h3>
            <p className="mt-1 text-xs text-gray-500 dark:text-muted-foreground">
              {t('ui.redemptions.emptyDescription', 'When customers redeem vouchers or check in tickets at your outlets, scan activity will appear here.')}
            </p>
          </div>
        ) : (
          <>
          <div data-mobile-redemption-list className="space-y-3 py-3 md:hidden">
            {records.map((record) => (
              <VendorMobileRecordCard
                key={record.id}
                header={
                  <>
                    <div className="flex min-w-0 flex-wrap gap-2">
                      {record.kind === 'voucher' ? (
                        <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 dark:bg-emerald-500/10 px-2.5 py-1 text-xs font-semibold text-emerald-700 dark:text-emerald-200"><TicketSaleIcon size={13} aria-hidden="true" /> {t('ui.redemptions.kindVoucher', 'Voucher')}</span>
                      ) : record.kind === 'food_order' ? (
                        <span className="inline-flex items-center gap-1 rounded-full bg-orange-50 dark:bg-orange-500/10 px-2.5 py-1 text-xs font-semibold text-orange-700 dark:text-orange-200"><TicketCheckIcon size={13} aria-hidden="true" /> {t('ui.redemptions.kindFoodOrder', 'Food order scan')}</span>
                      ) : record.kind === 'retail_pickup' ? (
                        <span className="inline-flex items-center gap-1 rounded-full bg-primary/10 px-2.5 py-1 text-xs font-semibold text-primary"><BoxMinimalisticIcon size={13} aria-hidden="true" /> {t('ui.redemptions.kindRetailPickup', 'Retail pickup')}</span>
                      ) : record.kind === 'event_pickup' ? (
                        <span className="inline-flex items-center gap-1 rounded-full bg-violet-50 dark:bg-violet-500/10 px-2.5 py-1 text-xs font-semibold text-violet-700 dark:text-violet-200"><Shop2Icon size={13} aria-hidden="true" /> {t('ui.redemptions.kindEventPickup', 'Event pickup')}</span>
                      ) : (
                        <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 dark:bg-amber-500/10 px-2.5 py-1 text-xs font-semibold text-amber-700 dark:text-amber-200"><TicketIcon size={13} aria-hidden="true" /> {t('ui.redemptions.kindTicket', 'Ticket Pass')}</span>
                      )}
                    </div>
                    <time className="shrink-0 text-right text-xs text-muted-foreground">{formatDateTime(record.redeemedAt, locale, { timeZone: 'Asia/Kuala_Lumpur' })}</time>
                  </>
                }
              >
                <h3 className="break-words text-sm font-semibold text-foreground">{record.item.name}</h3>
                <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
                  <span className="break-words">{record.item.details}</span>
                  <span className="text-muted-foreground/50" aria-hidden="true">·</span>
                  <span className="inline-flex items-center gap-1.5 whitespace-nowrap font-mono font-bold text-primary">{record.item.code || '—'}{record.item.code && <button type="button" onClick={() => copyToClipboard(record.item.code!, record.id)} aria-label={t('ui.vouchers.copyCode')} title={t('ui.vouchers.copyCode')} className="inline-flex min-h-9 min-w-9 cursor-pointer items-center justify-center rounded-full transition-[background-color,box-shadow,transform] duration-150 ease-[cubic-bezier(0.2,0,0,1)] hover:bg-secondary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/30 active:scale-[0.97] motion-reduce:transform-none">{copiedId === record.id ? <CheckIcon size={14} className="text-emerald-600 dark:text-emerald-300" aria-hidden="true" /> : <CopyIcon size={14} aria-hidden="true" />}</button>}</span>
                </div>
                <dl className="grid gap-2 border-t border-border pt-3 text-xs sm:grid-cols-2">
                  {outlets.length > 1 && (
                    <div className="min-w-0"><dt className="font-semibold text-muted-foreground">{t('ui.redemptions.table.outlet', 'Outlet')}</dt><dd className="mt-0.5 break-words font-medium text-foreground">{record.outlet.name}</dd><dd className="mt-0.5 flex items-start gap-1 text-muted-foreground"><MapPointIcon size={12} className="mt-0.5 shrink-0" aria-hidden="true" /> {record.outlet.location}</dd></div>
                  )}
                  <div className="min-w-0"><dt className="font-semibold text-muted-foreground">{t('ui.redemptions.table.customer', 'Customer')}</dt><dd className="mt-0.5 break-words font-medium text-foreground">{record.customer.name}</dd><dd className="break-all text-muted-foreground">{record.customer.email}</dd></div>
                  <div className="min-w-0 sm:col-span-2"><dt className="font-semibold text-muted-foreground">{t('ui.redemptions.table.verifiedBy', 'Verified By')}</dt><dd className="mt-0.5 break-words text-foreground">{record.staff ? <span className="inline-flex items-center gap-1"><UsersGroupRoundedIcon size={12} className="shrink-0 text-primary" aria-hidden="true" />{record.staff.name} <span className="text-muted-foreground">· {record.staff.email}</span></span> : t('ui.redemptions.staffNotRecorded', 'Not recorded')}</dd></div>
                </dl>
              </VendorMobileRecordCard>
            ))}
          </div>
          <div className="hidden md:block overflow-x-auto">
            <table className="w-full min-w-[52rem] text-left text-sm">
              <thead className="border-b border-border bg-transparent text-[11px] font-semibold uppercase tracking-[0.06em] text-muted-foreground">
                <tr>
                  <th className="py-3.5 pl-2 pr-4">{t('ui.redemptions.table.type', 'Type')}</th>
                  <th className="px-4 py-3.5">{t('ui.redemptions.table.item', 'Item & Code')}</th>
                  {outlets.length > 1 && <th className="px-4 py-3.5">{t('ui.redemptions.table.outlet', 'Outlet')}</th>}
                  <th className="px-4 py-3.5">{t('ui.redemptions.table.customer', 'Customer')}</th>
                  <th className="px-4 py-3.5">{t('ui.redemptions.table.verifiedBy', 'Verified By')}</th>
                  <th className="py-3.5 pl-4 pr-2">{t('ui.redemptions.table.time', 'Time')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border text-foreground">
                {records.map((r) => (
                  <tr key={r.id} className="transition hover:bg-muted/60 dark:hover:bg-secondary/40">
                    {/* Type Badge */}
                    <td className="whitespace-nowrap px-5 py-4">
                      {r.kind === 'voucher' ? (
                        <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 dark:bg-emerald-500/10 px-2.5 py-1 text-xs font-semibold text-emerald-700 dark:text-emerald-200">
                          <TicketSaleIcon size={13} aria-hidden="true" />
                          <span>{t('ui.redemptions.kindVoucher', 'Voucher')}</span>
                        </span>
                      ) : r.kind === 'food_order' ? (
                        <span className="inline-flex items-center gap-1 rounded-full bg-orange-50 dark:bg-orange-500/10 px-2.5 py-1 text-xs font-semibold text-orange-700 dark:text-orange-200">
                          <TicketCheckIcon size={13} aria-hidden="true" />
                          <span>{t('ui.redemptions.kindFoodOrder', 'Food order scan')}</span>
                        </span>
                      ) : r.kind === 'retail_pickup' ? (
                        <span className="inline-flex items-center gap-1 rounded-full bg-primary/10 px-2.5 py-1 text-xs font-semibold text-primary">
                          <BoxMinimalisticIcon size={13} aria-hidden="true" />
                          <span>{t('ui.redemptions.kindRetailPickup', 'Retail pickup')}</span>
                        </span>
                      ) : r.kind === 'event_pickup' ? (
                        <span className="inline-flex items-center gap-1 rounded-full bg-violet-50 dark:bg-violet-500/10 px-2.5 py-1 text-xs font-semibold text-violet-700 dark:text-violet-200">
                          <Shop2Icon size={13} aria-hidden="true" />
                          <span>{t('ui.redemptions.kindEventPickup', 'Event pickup')}</span>
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 dark:bg-amber-500/10 px-2.5 py-1 text-xs font-semibold text-amber-700 dark:text-amber-200">
                          <TicketIcon size={13} aria-hidden="true" />
                          <span>{t('ui.redemptions.kindTicket', 'Ticket Pass')}</span>
                        </span>
                      )}
                    </td>

                    {/* Item & Code */}
                    <td className="px-5 py-4">
                      <p className="font-semibold text-foreground">{r.item.name}</p>
                      <div className="mt-1 flex items-center gap-2">
                        <span className="whitespace-nowrap font-mono text-xs font-bold text-primary">
                          {r.item.code || '—'}
                        </span>
                        {r.item.code && (
                          <button
                            type="button"
                            onClick={() => copyToClipboard(r.item.code!, r.id)}
                            title={t('ui.vouchers.copyCode')}
                            className="inline-flex size-7 cursor-pointer items-center justify-center rounded-full text-muted-foreground transition-[background-color,color,box-shadow,transform] duration-150 ease-[cubic-bezier(0.2,0,0,1)] hover:bg-secondary hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring active:scale-[0.97] motion-reduce:transform-none"
                          >
                            {copiedId === r.id ? (
                              <CheckIcon size={12} className="text-emerald-600 dark:text-emerald-300" aria-hidden="true" />
                            ) : (
                              <CopyIcon size={12} aria-hidden="true" />
                            )}
                          </button>
                        )}
                        <span className="text-xs text-muted-foreground">· {r.item.details}</span>
                      </div>
                    </td>

                    {/* Outlet (multi-outlet only) */}
                    {outlets.length > 1 && (
                      <td className="px-5 py-4">
                        <p className="flex items-center gap-1 font-medium text-foreground">
                          <Shop2Icon size={14} className="shrink-0 text-primary" aria-hidden="true" />
                          <span>{r.outlet.name}</span>
                        </p>
                        <p className="mt-0.5 flex items-center gap-1 text-xs text-muted-foreground">
                          <MapPointIcon size={11} aria-hidden="true" />
                          <span>{r.outlet.location}</span>
                        </p>
                      </td>
                    )}

                    {/* Customer */}
                    <td className="px-5 py-4">
                      <p className="font-medium text-foreground">{r.customer.name}</p>
                      <p className="text-xs text-muted-foreground">{r.customer.email}</p>
                    </td>

                    {/* Verified By */}
                    <td className="px-5 py-4">
                      {r.staff ? (
                        <div>
                          <p className="flex items-center gap-1 text-xs font-semibold text-foreground">
                            <UsersGroupRoundedIcon size={12} className="text-primary" aria-hidden="true" />
                            <span>{r.staff.name}</span>
                          </p>
                          <p className="text-[11px] text-muted-foreground">{r.staff.email}</p>
                        </div>
                      ) : (
                        <span className="text-xs text-muted-foreground">{t('ui.redemptions.staffNotRecorded', 'Not recorded')}</span>
                      )}
                    </td>

                    {/* Time */}
                    <td className="whitespace-nowrap px-5 py-4 text-xs font-medium text-gray-500 dark:text-muted-foreground">
                      {formatDateTime(r.redeemedAt, locale, { timeZone: 'Asia/Kuala_Lumpur' })}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          </>
        )}

        <Pagination
          currentPage={page}
          totalPages={totalPages}
          totalItems={totalRecords}
          pageSize={15}
          onPageChange={setPage}
          disabled={loading}
          className="mt-0 border-t border-border px-0 py-3"
        />
      </section>
    </div>
  );
}
