'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Pagination } from '@/components/shared/pagination';
import { DEFAULT_LOCALE, isAppLocale } from '@/lib/i18n/locale';
import { redemptionDetails } from '@/lib/vendor/redemption-details';
import { formatDateTime } from '@/lib/i18n/format';
import { getMalaysiaTodayDate } from '@/lib/datetime/malaysia';
import { outletShortName } from '@/lib/outlet-display';
import { BoxMinimalisticIcon } from '@solar-icons/react/linear/box-minimalistic';
import { ClipboardCheckIcon } from '@solar-icons/react/linear/clipboard-check';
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
import { malaysiaCsvDateTime } from '@/lib/datetime/malaysia';
import { exportToCsv, fetchAllPages, type CsvColumn } from '@/lib/export-csv';
import { VendorPageHeader } from '@/components/vendor/vendor-page-header';
import { copyToClipboard, VendorCopyButton, VendorCustomerAvatar, VendorMetricStrip } from '@/components/vendor/vendor-primitives';
import { VendorListFilters } from '@/components/vendor/vendor-list-filters';
import { VendorMobileRecordCard } from '@/components/vendor/mobile-record-card';
import {
  resolveVisibleRedemptionKinds,
  type RedemptionFilterKind,
  type RedemptionKind,
  type ScannerCapabilities,
} from '@/lib/vendor/scanner-capabilities';
import type { RedemptionRecord } from '@/app/api/vendors/[vendorId]/redemptions/route';
import { requestErrorMessage } from '@/lib/request-error-message';

interface OutletOption {
  id: string;
  name: string;
}

const METRIC_PRIORITY: readonly RedemptionKind[] = [
  'ticket',
  'food_order',
  'retail_pickup',
  'event_pickup',
  'voucher',
];

const CSV_KIND_LABELS: Record<RedemptionKind, string> = {
  voucher: 'ui.redemptions.kindVoucher',
  ticket: 'ui.redemptions.kindTicket',
  retail_pickup: 'ui.redemptions.kindRetailPickup',
  event_pickup: 'ui.redemptions.kindEventPickup',
  food_order: 'ui.redemptions.kindFoodOrder',
};

export default function VendorRedemptionsPage() {
  const { t, i18n } = useTranslation('vendor');
  const locale = isAppLocale(i18n.resolvedLanguage) ? i18n.resolvedLanguage : DEFAULT_LOCALE;
  const { user, isEventVendor } = useAuth();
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
  const [kindFilter, setKindFilter] = useState<RedemptionFilterKind>('all');
  const [search, setSearch] = useState('');
  const [capabilitiesState, setCapabilitiesState] = useState<{
    vendorId: string;
    capabilities?: ScannerCapabilities;
    ready: boolean;
  }>({ vendorId: '', ready: false });

  // Load outlets & business capabilities so irrelevant category tabs stay hidden
  useEffect(() => {
    if (!vendorId || isEventVendor) return;
    const controller = new AbortController();
    fetch(
      `/api/vendors/${vendorId}/outlets?view=booking_metadata&page=1&pageSize=100&sort=name&includeCapabilities=1`,
      { cache: 'no-store', signal: controller.signal },
    )
      .then((res) => res.json())
      .then((payload) => {
        if (controller.signal.aborted) return;
        if (payload.data?.items) {
          setOutlets(payload.data.items.map((o: { id: string; name: string }) => ({ id: o.id, name: o.name })));
        }
        setCapabilitiesState({
          vendorId,
          capabilities: payload.data?.scannerCapabilities,
          ready: true,
        });
      })
      .catch(() => {
        if (controller.signal.aborted) return;
        setCapabilitiesState({ vendorId, capabilities: undefined, ready: true });
      });
    return () => controller.abort();
  }, [isEventVendor, vendorId]);

  const activeCapabilities =
    !isEventVendor && capabilitiesState.vendorId === vendorId
      ? capabilitiesState.capabilities
      : undefined;
  const capabilitiesReady =
    isEventVendor || (capabilitiesState.vendorId === vendorId && capabilitiesState.ready);

  const visibleKinds = useMemo(
    () =>
      resolveVisibleRedemptionKinds({
        isEventVendor,
        capabilities: activeCapabilities,
        capabilitiesReady,
        outletId: outletFilter,
        counts: stats,
        selectedKind: kindFilter,
      }),
    [activeCapabilities, capabilitiesReady, isEventVendor, kindFilter, outletFilter, stats],
  );

  const kindMeta: Record<
    RedemptionKind,
    { tabLabel: string; metricLabel: string; count: number | undefined }
  > = {
    voucher: {
      tabLabel: t('ui.redemptions.filters.vouchers', 'Vouchers'),
      metricLabel: t('ui.redemptions.vouchersUsed'),
      count: stats.voucherCount,
    },
    ticket: {
      tabLabel: t('ui.redemptions.filters.tickets', 'Tickets'),
      metricLabel: t('ui.redemptions.ticketsAdmitted'),
      count: stats.ticketCount,
    },
    retail_pickup: {
      tabLabel: t('ui.redemptions.filters.retail', 'Retail pickups'),
      metricLabel: t('ui.redemptions.retailPickups'),
      count: stats.retailCount,
    },
    event_pickup: {
      tabLabel: t('ui.redemptions.filters.eventPickups', 'Event pickups'),
      metricLabel: t('ui.redemptions.eventPickups'),
      count: stats.eventPickupCount,
    },
    food_order: {
      tabLabel: t('ui.redemptions.filters.foodOrders', 'Food scans'),
      metricLabel: t('ui.redemptions.foodOrders'),
      count: stats.foodOrderCount,
    },
  };

  const metricKinds = useMemo(
    () => METRIC_PRIORITY.filter((kind) => visibleKinds.includes(kind)).slice(0, 2),
    [visibleKinds],
  );

  function handleOutletFilterChange(nextOutletId: string) {
    setOutletFilter(nextOutletId);
    setPage(1);
    if (kindFilter !== 'all') {
      const nextSupportedKinds = resolveVisibleRedemptionKinds({
        isEventVendor,
        capabilities: activeCapabilities,
        capabilitiesReady,
        outletId: nextOutletId,
        counts: stats,
        selectedKind: 'all',
      });
      if (!nextSupportedKinds.includes(kindFilter)) {
        setKindFilter('all');
      }
    }
  }

  const [exporting, setExporting] = useState(false);
  const redemptionsAbortRef = useRef<AbortController | null>(null);

  const listParams = useCallback(() => {
    const params = new URLSearchParams({ kind: kindFilter });
    if (outletFilter) params.set('outletId', outletFilter);
    if (search.trim()) params.set('q', search.trim());
    return params;
  }, [kindFilter, outletFilter, search]);

  // Load Redemptions
  const loadRedemptions = useCallback(
    async (currentPage = 1) => {
      if (!vendorId) return;
      redemptionsAbortRef.current?.abort();
      const controller = new AbortController();
      redemptionsAbortRef.current = controller;
      setLoading(true);
      setError('');
      try {
        const params = listParams();
        params.set('page', String(currentPage));
        params.set('pageSize', '15');

        const res = await fetch(`/api/vendors/${vendorId}/redemptions?${params.toString()}`, { cache: 'no-store', signal: controller.signal });
        const payload = await res.json();
        if (controller.signal.aborted) return;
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
        }
      } catch (err) {
        if (controller.signal.aborted) return;
        setError(requestErrorMessage(err, t('ui.redemptions.loadFailed', 'Unable to load redemption records.')));
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    },
    [listParams, t, vendorId],
  );

  useEffect(() => {
    // Load the first results page when the vendor and current filters are ready.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    loadRedemptions(1);
    return () => {
      redemptionsAbortRef.current?.abort();
    };
  }, [loadRedemptions]);


  async function handleExportCsv() {
    if (!vendorId || !records.length || exporting) return;
    const columns: CsvColumn<RedemptionRecord>[] = [
      { header: t('ui.redemptions.csv.type'), accessor: (r) => t(CSV_KIND_LABELS[r.kind]) },
      { header: t('ui.redemptions.csv.time'), accessor: (r) => malaysiaCsvDateTime(r.redeemedAt) },
      { header: t('ui.redemptions.csv.outlet'), accessor: (r) => r.outlet.fullName },
      { header: t('ui.redemptions.csv.item'), accessor: (r) => r.item.name },
      { header: t('ui.redemptions.csv.code'), accessor: (r) => r.item.code },
      { header: t('ui.redemptions.csv.details'), accessor: (r) => r.item.details },
      { header: t('ui.redemptions.csv.customer'), accessor: (r) => r.customer.name },
      { header: t('ui.redemptions.csv.email'), accessor: (r) => r.customer.email },
      { header: t('ui.redemptions.csv.staff'), accessor: (r) => r.staff?.name || t('ui.redemptions.staffNotRecorded', 'Not recorded') },
    ];
    setExporting(true);
    try {
      exportToCsv(`redemptions-report-${getMalaysiaTodayDate()}`, columns, await fetchAllPages<RedemptionRecord>(`/api/vendors/${vendorId}/redemptions`, listParams()));
    } catch {
      setError(t('actions.exportFailed'));
    } finally {
      setExporting(false);
    }
  }

  return (
    <div className="space-y-7 pb-0 lg:pb-24">
      {/* Header */}
      <VendorPageHeader
        title={t('ui.redemptions.title', 'Redemptions & Scan Logs')}
        description={
          <span className="inline-flex flex-wrap items-center gap-2 tabular-nums">
            <span className="vp-live-dot" aria-hidden="true" />
            <span>{t('ui.redemptions.todayScans')}</span>
            <span aria-hidden="true" className="text-muted-foreground/60">·</span>
            <span className="font-semibold text-foreground">{stats.todayCount}</span>
          </span>
        }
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
                  <RefreshIcon size={15} aria-hidden="true" className={loading ? 'animate-spin' : 'vp-ico-spin'} /> {t('actions.refresh')}
                </button>
                <button type="button" onClick={() => void handleExportCsv()} disabled={loading || exporting || records.length === 0} className="group inline-flex min-h-10 cursor-pointer items-center gap-2 rounded-full px-3.5 text-left text-sm font-semibold text-foreground transition-[background-color,color,transform] duration-150 hover:bg-secondary active:scale-[0.98] disabled:pointer-events-none disabled:opacity-40 motion-reduce:transform-none">
                  <DownloadMinimalisticIcon size={15} aria-hidden="true" className="vp-ico-down" /> {t('actions.exportCsv')}
                </button>
              </div>
            </details>
            <div className="vp-action-group hidden items-center gap-2 md:flex">
              <button
                type="button"
                onClick={() => loadRedemptions(page)}
                disabled={loading}
                className="vp-btn-secondary group inline-flex h-10 cursor-pointer items-center justify-center gap-1.5 px-4 text-sm font-medium outline-none disabled:pointer-events-none disabled:opacity-40"
              >
                <RefreshIcon size={15} className={loading ? 'animate-spin' : 'vp-ico-spin'} aria-hidden="true" />
                <span>{t('actions.refresh', 'Refresh')}</span>
              </button>
              <button
                type="button"
                onClick={() => void handleExportCsv()}
                disabled={loading || exporting || records.length === 0}
                className="vp-btn-secondary group inline-flex h-10 cursor-pointer items-center justify-center gap-1.5 px-4 text-sm font-semibold outline-none disabled:pointer-events-none disabled:opacity-40"
              >
                <DownloadMinimalisticIcon size={15} className="vp-ico-down" aria-hidden="true" />
                <span>{t('actions.exportCsv', 'Export CSV')}</span>
              </button>
            </div>
          </>
        }
      />

      {/* Adaptive KPI strip tailored to the vendor's active business categories & recorded history */}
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
          ...metricKinds.map((kind) => ({
            key: kind,
            label: kindMeta[kind].metricLabel,
            value: kindMeta[kind].count ?? 0,
            active: kindFilter === kind,
            onClick: () => {
              setKindFilter((current) => (current === kind ? 'all' : kind));
              setPage(1);
            },
          })),
        ]}
      />

      {/* Open-canvas table with single-baseline filter toolbar & vendor-adaptive underline tabs */}
      <section className="min-w-0">
        <VendorListFilters
          embedded
          tabs={{
            ariaLabel: t('ui.listFilters.kind'),
            value: kindFilter,
            onChange: (value) => {
              setKindFilter(value as RedemptionFilterKind);
              setPage(1);
            },
            options: [
              { value: 'all', label: t('ui.redemptions.filters.all', 'All Activity'), count: stats.totalCount },
              ...visibleKinds.map((kind) => ({
                value: kind,
                label: kindMeta[kind].tabLabel,
                // Ticket numbers count admitted people; the list below has one line per scan.
                count: kind === 'ticket' && stats.totalCount !== undefined
                  ? stats.totalCount - (stats.voucherCount ?? 0) - (stats.retailCount ?? 0) - (stats.eventPickupCount ?? 0) - (stats.foodOrderCount ?? 0)
                  : kindMeta[kind].count,
              })),
            ],
          }}
          query={search}
          onQueryChange={(value) => {
            setSearch(value);
            setPage(1);
          }}
          placeholder={t('ui.redemptions.searchPlaceholder', 'Search code, item, staff...')}
          chips={[
            ...(outletFilter ? [{ key: 'outlet', label: outlets.find((outlet) => outlet.id === outletFilter)?.name ?? outletFilter, onRemove: () => handleOutletFilterChange('') }] : []),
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
            <label className="block space-y-2 text-xs font-semibold text-foreground">
              <span>{t('ui.redemptions.table.outlet', 'Outlet')}</span>
              <select value={outletFilter} onChange={(event) => handleOutletFilterChange(event.target.value)} className="vp-filter-field font-normal outline-none">
                <option value="">{t('ui.redemptions.allOutlets', 'All Outlets')}</option>
                {outlets.map((outlet) => <option key={outlet.id} value={outlet.id}>{outlet.name}</option>)}
              </select>
            </label>
          ) : null}
        </VendorListFilters>
        {loading ? (
          <div className="py-3">
            <div className="grid gap-3 sm:grid-cols-2 xl:hidden">
              {Array.from({ length: 4 }).map((_, index) => (
                <div key={index} className="h-44 animate-pulse rounded-2xl border border-border bg-muted/40" />
              ))}
            </div>
            <div className="hidden space-y-3 py-4 xl:block">
              {Array.from({ length: 5 }).map((_, index) => (
                <div key={index} className="h-14 animate-pulse rounded-xl bg-muted/50" />
              ))}
            </div>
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
          <div data-mobile-redemption-list className="grid gap-3 py-3 sm:grid-cols-2 xl:hidden">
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
                    <time className="shrink-0 text-right text-[11px] tabular-nums text-muted-foreground">{formatDateTime(record.redeemedAt, locale, { timeZone: 'Asia/Kuala_Lumpur' })}</time>
                  </>
                }
                footer={
                  <div className="flex items-center justify-between gap-3 text-xs">
                    <div className="flex min-w-0 items-center gap-2">
                      <VendorCustomerAvatar
                        name={record.customer.name}
                        src={record.customer.avatarUrl}
                        size="sm"
                      />
                      <div className="min-w-0">
                        <p className="truncate font-semibold text-foreground">{record.customer.name}</p>
                        <p className="truncate text-[11px] text-muted-foreground">{record.customer.email}</p>
                      </div>
                    </div>
                    <div className="min-w-0 shrink-0 text-right">
                      <p className="text-[11px] text-muted-foreground">{t('ui.redemptions.table.verifiedBy', 'Verified By')}</p>
                      <p className="mt-0.5 truncate font-medium text-foreground">
                        {record.staff ? record.staff.name : t('ui.redemptions.staffNotRecorded', 'Not recorded')}
                      </p>
                    </div>
                  </div>
                }
              >
                <div className="rounded-xl bg-[var(--vp-soft,#f3f4f6)] px-3 py-2.5 dark:bg-white/[0.04]">
                  <h3 className="break-words text-sm font-semibold text-foreground">{record.item.name}</h3>
                  <div className="mt-1 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
                    <span className="inline-flex items-center gap-1 whitespace-nowrap font-mono font-bold text-primary">
                      {record.item.code || '—'}
                      {record.item.code && (
                        <VendorCopyButton
                          value={record.item.code}
                          label={t('ui.vouchers.copyCode')}
                          copiedLabel={t('ui.vouchers.copied')}
                          onCopy={copyToClipboard}
                          alwaysVisible
                        />
                      )}
                    </span>
                    <span className="text-muted-foreground/50" aria-hidden="true">·</span>
                    <span className="break-words">{redemptionDetails(record.item.details, t)}</span>
                  </div>
                  {outlets.length > 1 && (
                    <p className="mt-1.5 flex items-center gap-1 truncate text-[11px] text-muted-foreground">
                      <MapPointIcon size={12} className="shrink-0" aria-hidden="true" />
                      <span className="truncate font-medium text-foreground">{record.outlet.name}</span>
                      <span aria-hidden="true">·</span>
                      <span className="truncate">{record.outlet.location}</span>
                    </p>
                  )}
                </div>
              </VendorMobileRecordCard>
            ))}
          </div>
          <div className="hidden overflow-x-auto xl:block">
            <table className="w-full min-w-[52rem] text-left text-sm">
              <thead className="border-b border-border bg-transparent text-[11px] font-semibold uppercase tracking-[0.06em] text-muted-foreground">
                <tr>
                  <th className="py-3.5 pl-2 pr-2.5">{t('ui.redemptions.table.type', 'Type')}</th>
                  <th className="px-2.5 py-3.5">{t('ui.redemptions.table.item', 'Item & Code')}</th>
                  {outlets.length > 1 && <th className="px-2.5 py-3.5">{t('ui.redemptions.table.outlet', 'Outlet')}</th>}
                  <th className="px-2.5 py-3.5">{t('ui.redemptions.table.customer', 'Customer')}</th>
                  <th className="px-2.5 py-3.5">{t('ui.redemptions.table.verifiedBy', 'Verified By')}</th>
                  <th className="py-3.5 pl-2.5 pr-2">{t('ui.redemptions.table.time', 'Time')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border text-foreground">
                {records.map((r) => (
                  <tr key={r.id} className="vp-row-interactive">
                    {/* Type Badge */}
                    <td className="whitespace-nowrap py-4.5 pl-2 pr-2.5">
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
                    <td className="px-2.5 py-4.5">
                      <p className="font-semibold text-foreground">{r.item.name}</p>
                      <div className="mt-1 flex flex-wrap items-center gap-x-1.5">
                        <span className="whitespace-nowrap font-mono text-xs font-bold text-primary">
                          {r.item.code || '—'}
                        </span>
                        {r.item.code && (
                          <VendorCopyButton
                            value={r.item.code}
                            label={t('ui.vouchers.copyCode')}
                            copiedLabel={t('ui.vouchers.copied')}
                            onCopy={copyToClipboard}
                          />
                        )}
                        <span className="text-xs text-muted-foreground">· {redemptionDetails(r.item.details, t)}</span>
                      </div>
                    </td>

                    {/* Outlet (multi-outlet only) */}
                    {outlets.length > 1 && (
                      <td className="px-2.5 py-4.5">
                        <p className="flex items-center gap-1 font-medium text-foreground">
                          <Shop2Icon size={14} className="shrink-0 text-primary" aria-hidden="true" />
                          <span>{outletShortName(r.outlet.name)}</span>
                        </p>
                        <p className="mt-0.5 flex items-center gap-1 text-xs text-muted-foreground">
                          <MapPointIcon size={11} aria-hidden="true" />
                          <span>{r.outlet.location}</span>
                        </p>
                      </td>
                    )}

                    {/* Customer */}
                    <td className="px-2.5 py-4.5">
                      <div className="flex min-w-0 items-center gap-2.5">
                        <VendorCustomerAvatar
                          name={r.customer.name}
                          src={r.customer.avatarUrl}
                        />
                        <div className="min-w-0 max-w-[8.5rem] 2xl:max-w-none">
                          <p className="truncate font-semibold text-foreground">{r.customer.name}</p>
                          <p className="truncate text-xs text-muted-foreground" title={r.customer.email ?? undefined}>{r.customer.email}</p>
                        </div>
                      </div>
                    </td>

                    {/* Verified By */}
                    <td className="px-2.5 py-4.5">
                      {r.staff ? (
                        <div>
                          <p className="flex items-center gap-1 text-xs font-semibold text-foreground">
                            <UsersGroupRoundedIcon size={12} className="text-primary" aria-hidden="true" />
                            <span>{r.staff.name}</span>
                          </p>
                          <p className="max-w-[8.5rem] truncate text-[11px] text-muted-foreground 2xl:max-w-none" title={r.staff.email ?? undefined}>{r.staff.email}</p>
                        </div>
                      ) : (
                        <span className="text-xs text-muted-foreground">{t('ui.redemptions.staffNotRecorded', 'Not recorded')}</span>
                      )}
                    </td>

                    {/* Time */}
                    <td className="py-4.5 pl-2.5 pr-2 text-xs font-medium text-gray-500 dark:text-muted-foreground">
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
