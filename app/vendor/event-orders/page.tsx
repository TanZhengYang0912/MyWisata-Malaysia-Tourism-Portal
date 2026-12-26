'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useTranslation } from 'react-i18next';
import { CloseIcon } from '@solar-icons/react/linear/close';
import { MagnifierIcon } from '@solar-icons/react/linear/magnifier';
import { QrCodeIcon } from '@solar-icons/react/linear/qr-code';
import { RefreshIcon } from '@solar-icons/react/linear/refresh';
import { useAuth } from '@/hooks/use-auth';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { StatusBadge } from '@/components/vendor/status-badge';
import { VendorMobileRecordCard } from '@/components/vendor/mobile-record-card';
import { VendorPageHeader } from '@/components/vendor/vendor-page-header';
import { UnderlineTabs, VendorCopyButton, VendorCustomerAvatar, VendorSlideOver } from '@/components/vendor/vendor-primitives';
import { formatMYR } from '@/lib/i18n/format';
import { DEFAULT_LOCALE, isAppLocale } from '@/lib/i18n/locale';
import { formatEventDate } from '@/lib/promotion-campaigns/locations';

type Reservation = {
  id: string;
  orderId: string;
  displayId: string;
  customerName?: string | null;
  customerAvatarUrl?: string | null;
  locationId: string;
  locationName: string;
  pickupDate: string;
  pickupLabel: string | null;
  itemName: string;
  quantity: number;
  lineTotal: number;
  status: string;
};

type ReservationTab = 'all' | 'to_collect' | 'collected';

function escapeRegex(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Strip duplicate location names and test/demo prefixes so the Pickup Window column
 * displays only the concise pickup time window (e.g. "17:00 – 19:00").
 */
function formatPickupWindow(item: Reservation): string {
  const raw = item.pickupLabel?.trim();
  if (!raw) return '—';

  let cleaned = raw;
  const testPrefix = /^(?:\[(?:test|demo)\]|(?:test|demo))\s*[:\-–—|·]*\s*/i;
  cleaned = cleaned.replace(testPrefix, '').trim();

  const location = item.locationName.trim();
  if (location) {
    const locationPrefix = new RegExp(`^${escapeRegex(location)}\\s*[·,:|–—\\-]\\s*`, 'i');
    cleaned = cleaned.replace(locationPrefix, '').trim();
  }

  cleaned = cleaned.replace(testPrefix, '').trim();

  // If a secondary segment still embeds a time window after a separator (e.g. "Venue · 17:00 – 19:00"), extract the window.
  const segments = cleaned.split(/\s*[·|]\s*/).map((part) => part.trim()).filter(Boolean);
  if (segments.length > 1) {
    const timeSegment = segments.find((part) => /\d{1,2}:\d{2}/.test(part));
    if (timeSegment) cleaned = timeSegment;
  }

  return cleaned || '—';
}

function buildScanHref(group?: { locationId: string; pickupDate: string; locationName: string } | null) {
  if (!group) return '/vendor/scanner?mode=event-pickup';
  return `/vendor/scanner?mode=event-pickup&locationId=${encodeURIComponent(group.locationId)}&date=${encodeURIComponent(group.pickupDate)}&locationName=${encodeURIComponent(group.locationName)}`;
}

/** Paid event reservations to hand over, by pickup date and window. */
export default function VendorEventOrdersPage() {
  const { t, i18n } = useTranslation('vendor');
  const locale = isAppLocale(i18n.resolvedLanguage) ? i18n.resolvedLanguage : DEFAULT_LOCALE;
  const { user } = useAuth();
  const vendorId = user?.activeVendorId;
  const router = useRouter();
  const searchParams = useSearchParams();
  // Set by the Event Detail shortcut: narrow the queue to one event.
  const eventId = searchParams.get('event');
  const eventName = searchParams.get('eventName');

  const [date, setDate] = useState('');
  const [selectedLocationId, setSelectedLocationId] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [view, setView] = useState<ReservationTab>('all');
  const [items, setItems] = useState<Reservation[] | null>(null);
  const [error, setError] = useState(false);
  /** Every location seen so far: choosing a day without reservations must not drop the chosen location. */
  const [knownLocations, setKnownLocations] = useState<Record<string, string>>({});
  const [activeItem, setActiveItem] = useState<Reservation | null>(null);

  const load = useCallback(async () => {
    if (!vendorId) return;
    setError(false);
    try {
      const params = new URLSearchParams();
      if (date) params.set('date', date);
      if (eventId) params.set('campaignId', eventId);
      const query = params.size ? `?${params.toString()}` : '';
      const response = await fetch(`/api/vendors/${vendorId}/event-orders${query}`, { cache: 'no-store' });
      const body = await response.json() as { data?: { items?: Reservation[] } };
      if (!response.ok) throw new Error('load');
      const loaded = body.data?.items ?? [];
      setItems(loaded);
      setKnownLocations((previous) => ({ ...previous, ...Object.fromEntries(loaded.map((item) => [item.locationId, item.locationName])) }));
    } catch {
      setItems([]);
      setError(true);
    }
  }, [date, eventId, vendorId]);

  useEffect(() => { (async () => { await load(); })(); }, [load]);

  const locationOptions = useMemo(() => Object.entries(knownLocations).map(([id, name]) => ({ id, name })), [knownLocations]);

  const activeLocationFilter = locationOptions.some((opt) => opt.id === selectedLocationId) ? selectedLocationId : '';

  const filteredBaseItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return (items ?? []).filter((item) => {
      if (activeLocationFilter && item.locationId !== activeLocationFilter) return false;
      if (!q) return true;
      return (
        item.displayId.toLowerCase().includes(q)
        || item.itemName.toLowerCase().includes(q)
        || (item.customerName ?? '').toLowerCase().includes(q)
        || formatPickupWindow(item).toLowerCase().includes(q)
      );
    });
  }, [items, activeLocationFilter, searchQuery]);

  const collectedCount = useMemo(
    () => filteredBaseItems.filter((item) => item.status === 'fulfilled').length,
    [filteredBaseItems],
  );
  const toCollectCount = filteredBaseItems.length - collectedCount;

  const visibleItems = useMemo(() => {
    if (view === 'to_collect') return filteredBaseItems.filter((item) => item.status !== 'fulfilled');
    if (view === 'collected') return filteredBaseItems.filter((item) => item.status === 'fulfilled');
    return filteredBaseItems;
  }, [filteredBaseItems, view]);

  const reservationGroups = useMemo(() => {
    const groupsByContext = new Map<string, {
      locationId: string;
      locationName: string;
      pickupDate: string;
      items: Reservation[];
    }>();
    for (const item of visibleItems) {
      const key = `${item.locationId}:${item.pickupDate}`;
      const group = groupsByContext.get(key) ?? {
        locationId: item.locationId,
        locationName: item.locationName,
        pickupDate: item.pickupDate,
        items: [],
      };
      group.items.push(item);
      groupsByContext.set(key, group);
    }
    return [...groupsByContext.values()];
  }, [visibleItems]);

  const hasFiltersActive = Boolean(activeLocationFilter || searchQuery.trim() || date);

  return (
    <div className="w-full space-y-7 pb-8">
      <VendorPageHeader
        title={t('ui.eventOrders.title')}
        actions={
          // Scanning needs one location and date; with several groups, each card has its own button.
          reservationGroups.length === 1 ? (
            <Button asChild size="sm" className="h-9 gap-1.5 rounded-full px-3 text-xs sm:h-10 sm:px-4 sm:text-sm">
              <Link href={buildScanHref(reservationGroups[0])}>
                <QrCodeIcon size={16} className="vp-ico-scan" aria-hidden="true" />
                <span>{t('ui.eventOrders.scan')}</span>
              </Link>
            </Button>
          ) : undefined
        }
      />

      {eventId && (
        <div className="flex">
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="max-w-full"
            onClick={() => router.replace('/vendor/event-orders')}
            aria-label={t('ui.eventOrders.clearEvent', { name: eventName || t('ui.eventOrders.thisEvent') })}
          >
            <span className="truncate">{eventName || t('ui.eventOrders.thisEvent')}</span>
            <CloseIcon size={14} className="vp-ico-close" aria-hidden="true" />
          </Button>
        </div>
      )}

      {/* Open-canvas table: single-baseline tabs + filters toolbar on top, grouped rows below */}
      <section className="min-w-0">
        <div className="flex flex-col gap-3 border-b border-border lg:flex-row lg:flex-wrap lg:items-end lg:justify-between">
          <UnderlineTabs<ReservationTab>
            ariaLabel={t('ui.eventOrders.viewFilter')}
            borderless
            className="lg:shrink-0"
            options={[
              { value: 'all', label: t('ui.eventOrders.showAll'), count: filteredBaseItems.length },
              { value: 'to_collect', label: t('ui.eventOrders.toCollect'), count: toCollectCount },
              { value: 'collected', label: t('ui.eventOrders.collected'), count: collectedCount },
            ]}
            value={view}
            onChange={(value) => setView(value)}
          />

          <div className="flex flex-wrap items-center gap-2 pb-2 lg:shrink-0">
            <label className="relative min-w-[180px] flex-1 sm:w-52 sm:flex-none">
              <span className="sr-only">{t('ui.eventOrders.searchPlaceholder')}</span>
              <MagnifierIcon
                size={15}
                aria-hidden="true"
                className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-muted-foreground"
              />
              <Input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder={t('ui.eventOrders.searchPlaceholder')}
                className="vp-search-pill h-9 pl-9.5 pr-8 text-sm outline-none [&::-webkit-search-cancel-button]:hidden"
              />
              {searchQuery && (
                <button
                  type="button"
                  data-vp-no-lift="true"
                  onClick={() => setSearchQuery('')}
                  aria-label={t('ui.eventOrders.clearDate')}
                  className="absolute right-2.5 top-1/2 inline-flex size-6 -translate-y-1/2 cursor-pointer items-center justify-center rounded-full text-muted-foreground outline-none hover:bg-primary/[0.06] hover:text-foreground focus:outline-none focus-visible:ring-2 focus-visible:ring-primary/35"
                >
                  <CloseIcon size={13} className="vp-ico-close" aria-hidden="true" />
                </button>
              )}
            </label>

            <label className="min-w-[155px] flex-1 sm:flex-none">
              <span className="sr-only">{t('ui.eventOrders.locationFilter')}</span>
              <select
                value={activeLocationFilter}
                onChange={(e) => setSelectedLocationId(e.target.value)}
                aria-label={t('ui.eventOrders.locationFilter')}
                className="vp-select-pill h-9 w-full pl-3.5 text-sm outline-none sm:w-44"
              >
                <option value="">{t('ui.eventOrders.allLocations')}</option>
                {locationOptions.map((loc) => (
                  <option key={loc.id} value={loc.id}>
                    {loc.name}
                  </option>
                ))}
              </select>
            </label>

            <div className="flex items-center gap-1.5">
              <label className="min-w-0">
                <span className="sr-only">{t('ui.eventOrders.date')}</span>
                <Input
                  type="date"
                  value={date}
                  onChange={(e) => setDate(e.target.value)}
                  aria-label={t('ui.eventOrders.date')}
                  title={t('ui.eventOrders.date')}
                  className="vp-date-pill h-9 w-[160px] px-3.5 text-sm tabular-nums outline-none"
                />
              </label>
              {date && (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => setDate('')}
                  className="h-9 px-2.5 text-xs text-muted-foreground hover:text-foreground"
                >
                  {t('ui.eventOrders.upcoming')}
                </Button>
              )}
            </div>
          </div>
        </div>

        {items === null ? (
          <div role="status" aria-live="polite" className="flex items-center justify-center gap-2 px-6 py-14 text-sm text-muted-foreground">
            <RefreshIcon size={16} className="animate-spin" aria-hidden="true" />
            <span>{t('ui.eventOrders.loading')}</span>
          </div>
        ) : error ? (
          <div role="alert" className="flex flex-wrap items-center justify-center gap-3 px-6 py-12 text-sm text-destructive">
            <span>{t('ui.eventOrders.loadError')}</span>
            <Button type="button" variant="outline" size="sm" onClick={() => void load()}>
              {t('ui.eventOrders.retry')}
            </Button>
          </div>
        ) : items.length === 0 ? (
          <p className="px-6 py-14 text-center text-sm text-muted-foreground">{t('ui.eventOrders.empty')}</p>
        ) : reservationGroups.length === 0 ? (
          <p className="px-6 py-14 text-center text-sm text-muted-foreground">
            {hasFiltersActive && filteredBaseItems.length === 0
              ? t('ui.eventOrders.noMatches')
              : view === 'to_collect'
                ? t('ui.eventOrders.allCollected')
                : view === 'collected'
                  ? t('ui.eventOrders.noCollected')
                  : t('ui.eventOrders.noMatches')}
          </p>
        ) : (
          <div key={`${view}:${activeLocationFilter}:${date}`} className="vp-panel-enter space-y-6 pt-5">
            {reservationGroups.map((group) => {
              const groupScanHref = buildScanHref(group);
              const allGroupItems = filteredBaseItems.filter(
                (item) => item.locationId === group.locationId && item.pickupDate === group.pickupDate,
              );
              const groupCollected = allGroupItems.filter((item) => item.status === 'fulfilled').length;
              const groupTotal = allGroupItems.length;
              const groupProgress = groupTotal ? Math.round((groupCollected / groupTotal) * 100) : 0;
              const allDone = groupTotal > 0 && groupCollected === groupTotal;
              // Stock to prepare for this date and location: quantities summed per item, collected or not.
              const prepTotals = new Map<string, number>();
              for (const item of allGroupItems) prepTotals.set(item.itemName, (prepTotals.get(item.itemName) ?? 0) + item.quantity);

              return (
                <div key={`${group.locationId}:${group.pickupDate}`}>
                  <header className="vp-stage-tint flex flex-wrap items-center justify-between gap-3 rounded-2xl px-4 py-2.5">
                    <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
                      <span className="vp-live-dot" data-tone={allDone ? undefined : 'amber'} aria-hidden="true" />
                      <h2 className="break-words text-sm font-semibold text-foreground">
                        {group.locationName}
                      </h2>
                      <span className="text-muted-foreground/50" aria-hidden="true">·</span>
                      <span className="text-xs font-medium tabular-nums text-muted-foreground">
                        {formatEventDate(group.pickupDate, locale)}
                      </span>
                    </div>

                    <div className="flex shrink-0 flex-wrap items-center gap-3">
                      <div className="flex items-center gap-2.5">
                        <div
                          className="vp-progress-rail h-2 w-24"
                          role="progressbar"
                          aria-valuemin={0}
                          aria-valuemax={groupTotal}
                          aria-valuenow={groupCollected}
                          aria-label={t('ui.eventOrders.progressShort', { collected: groupCollected, total: groupTotal })}
                        >
                          <div
                            className="h-full rounded-full bg-emerald-600 transition-[width] duration-300 motion-reduce:transition-none"
                            style={{ width: `${groupProgress}%` }}
                          />
                        </div>
                        <span
                          className={`inline-flex items-center whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-semibold tabular-nums ${
                            allDone
                              ? 'bg-emerald-50 text-emerald-700 ring-1 ring-inset ring-emerald-600/15 dark:bg-emerald-500/15 dark:text-emerald-300'
                              : 'bg-slate-100 text-slate-700 ring-1 ring-inset ring-slate-200 dark:bg-secondary dark:text-foreground dark:ring-border'
                          }`}
                        >
                          {t('ui.eventOrders.progressShort', { collected: groupCollected, total: groupTotal })}
                        </span>
                      </div>

                      {reservationGroups.length > 1 && (
                        <Button asChild size="sm" variant="outline" className="h-8 px-3 text-xs">
                          <Link href={groupScanHref}>
                            <QrCodeIcon size={14} className="vp-ico-scan" aria-hidden="true" />
                            <span>{t('ui.eventOrders.scan')}</span>
                          </Link>
                        </Button>
                      )}
                    </div>

                    {prepTotals.size > 0 && (
                      <p className="basis-full break-words text-xs text-muted-foreground">
                        <span className="font-semibold text-foreground">{t('common:format.label', { text: t('ui.eventOrders.prepLabel') })}</span>{' '}
                        <span className="tabular-nums">{[...prepTotals].map(([name, quantity]) => `${name} × ${quantity}`).join(' · ')}</span>
                      </p>
                    )}
                  </header>

                  {/* Mobile & tablet cards */}
                  <div data-mobile-event-order-list className="grid gap-3 py-3 sm:grid-cols-2 xl:hidden">
                    {group.items.map((item) => {
                      const isCollected = item.status === 'fulfilled';
                      return (
                        <VendorMobileRecordCard
                          key={item.id}
                          onClick={() => setActiveItem(item)}
                          header={
                            <div className="flex min-w-0 flex-1 items-start justify-between gap-2">
                              <div className="flex min-w-0 items-center gap-2.5">
                                <VendorCustomerAvatar
                                  name={item.customerName || t('ui.eventOrders.guestCustomer')}
                                  src={item.customerAvatarUrl}
                                  size="sm"
                                />
                                <div className="min-w-0">
                                  <p className="truncate text-sm font-semibold text-foreground">
                                    {item.customerName || t('ui.eventOrders.guestCustomer')}
                                  </p>
                                  <div
                                    onClick={(event) => event.stopPropagation()}
                                    className="mt-0.5 flex min-w-0 items-center gap-1 text-xs text-muted-foreground"
                                  >
                                    <span className="truncate font-mono tabular-nums">{item.displayId}</span>
                                    <VendorCopyButton
                                      value={item.displayId}
                                      label={t('ui.orders.copyOrderId', { id: item.displayId })}
                                      copiedLabel={t('ui.orders.orderIdCopied', { id: item.displayId })}
                                      alwaysVisible
                                    />
                                  </div>
                                </div>
                              </div>
                              <StatusBadge
                                status={isCollected ? 'completed' : 'pending'}
                                label={isCollected ? t('ui.eventOrders.collected') : t('ui.eventOrders.toCollect')}
                              />
                            </div>
                          }
                          footer={
                            <div className="flex items-center justify-between gap-2" onClick={(event) => event.stopPropagation()}>
                              <span className="text-sm font-semibold tabular-nums text-foreground">
                                {item.lineTotal === 0 ? t('ui.eventOrders.free') : formatMYR(item.lineTotal)}
                              </span>
                              {isCollected ? (
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="ghost"
                                  onClick={() => setActiveItem(item)}
                                  className="h-8 px-2.5 text-xs font-medium text-muted-foreground hover:text-primary"
                                >
                                  {t('ui.eventOrders.viewDetails')}
                                </Button>
                              ) : (
                                <Button
                                  asChild
                                  size="sm"
                                  variant="outline"
                                  className="h-8 px-3 text-xs font-semibold"
                                >
                                  <Link href={groupScanHref}>
                                    <QrCodeIcon size={13} className="vp-ico-scan" aria-hidden="true" />
                                    <span>{t('ui.eventOrders.scanToCollect')}</span>
                                  </Link>
                                </Button>
                              )}
                            </div>
                          }
                        >
                          <div className="rounded-xl bg-[var(--vp-soft,#f3f4f6)] px-3 py-2.5 dark:bg-white/[0.04]">
                            <p className="break-words text-sm font-medium text-foreground">
                              {item.itemName}
                              <span className="ml-1.5 text-xs font-normal tabular-nums text-muted-foreground">
                                × {item.quantity}
                              </span>
                            </p>
                            <p className="mt-1 text-xs tabular-nums text-muted-foreground">
                              {formatPickupWindow(item)}
                            </p>
                          </div>
                        </VendorMobileRecordCard>
                      );
                    })}
                  </div>

                  {/* Desktop table */}
                  <div className="hidden overflow-x-auto xl:block">
                    <div>
                      <table className="w-full min-w-[720px] text-left text-sm">
                        <thead className="border-b border-border bg-transparent text-[11px] font-semibold uppercase tracking-[0.09em] text-muted-foreground">
                          <tr>
                            <th scope="col" className="py-2.5 pl-2.5 pr-4">{t('ui.eventOrders.order')}</th>
                            <th scope="col" className="px-4 py-2.5">{t('ui.eventOrders.pickupWindow')}</th>
                            <th scope="col" className="px-4 py-2.5">{t('ui.eventOrders.item')}</th>
                            <th scope="col" className="px-4 py-2.5 text-right">{t('ui.eventOrders.total')}</th>
                            <th scope="col" className="px-4 py-2.5">{t('ui.eventOrders.status')}</th>
                            <th scope="col" className="py-2.5 pl-4 pr-2.5 text-right">{t('ui.eventOrders.action')}</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-border">
                          {group.items.map((item) => {
                            const isCollected = item.status === 'fulfilled';
                            return (
                              <tr
                                key={item.id}
                                tabIndex={0}
                                onClick={() => setActiveItem(item)}
                                onKeyDown={(event) => {
                                  if (event.key === 'Enter' || event.key === ' ') {
                                    event.preventDefault();
                                    setActiveItem(item);
                                  }
                                }}
                                className="group vp-row-interactive cursor-pointer outline-none focus:outline-none focus-visible:bg-muted focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary/35"
                              >
                                <td className="py-4.5 pl-2.5 pr-4 align-middle">
                                  <div className="flex min-w-0 items-center gap-2.5">
                                    <VendorCustomerAvatar
                                      name={item.customerName || t('ui.eventOrders.guestCustomer')}
                                      src={item.customerAvatarUrl}
                                    />
                                    <div className="min-w-0">
                                      <div className="truncate text-sm font-semibold text-foreground">
                                        {item.customerName || t('ui.eventOrders.guestCustomer')}
                                      </div>
                                      <div className="mt-0.5 flex min-w-0 items-center gap-1 text-xs text-muted-foreground">
                                        <span className="whitespace-nowrap font-mono tabular-nums">{item.displayId}</span>
                                        <VendorCopyButton
                                          value={item.displayId}
                                          label={t('ui.orders.copyOrderId', { id: item.displayId })}
                                          copiedLabel={t('ui.orders.orderIdCopied', { id: item.displayId })}
                                        />
                                      </div>
                                    </div>
                                  </div>
                                </td>
                                <td className="whitespace-nowrap px-4 py-4.5 align-middle font-medium tabular-nums text-foreground/85">
                                  {formatPickupWindow(item)}
                                </td>
                                <td className="px-4 py-4.5 align-middle">
                                  <div className="font-medium text-foreground">{item.itemName}</div>
                                  <div className="mt-0.5 text-xs tabular-nums text-muted-foreground">
                                    × {item.quantity}
                                  </div>
                                </td>
                                <td className="whitespace-nowrap px-4 py-4.5 text-right align-middle font-semibold tabular-nums text-foreground">
                                  {item.lineTotal === 0 ? t('ui.eventOrders.free') : formatMYR(item.lineTotal)}
                                </td>
                                <td className="whitespace-nowrap px-4 py-4.5 align-middle">
                                  <StatusBadge
                                    status={isCollected ? 'completed' : 'pending'}
                                    label={isCollected ? t('ui.eventOrders.collected') : t('ui.eventOrders.toCollect')}
                                  />
                                </td>
                                <td
                                  className="whitespace-nowrap py-4.5 pl-4 pr-2.5 text-right align-middle"
                                  onClick={(event) => event.stopPropagation()}
                                >
                                  {isCollected ? (
                                    <Button
                                      type="button"
                                      size="sm"
                                      variant="ghost"
                                      onClick={() => setActiveItem(item)}
                                      className="h-8 px-2.5 text-xs font-medium text-muted-foreground hover:text-primary"
                                    >
                                      {t('ui.eventOrders.viewDetails')}
                                    </Button>
                                  ) : (
                                    <Button
                                      asChild
                                      size="sm"
                                      variant="outline"
                                      className="h-8 px-3 text-xs font-semibold"
                                    >
                                      <Link href={groupScanHref}>
                                        <QrCodeIcon size={13} className="vp-ico-scan" aria-hidden="true" />
                                        <span>{t('ui.eventOrders.scanToCollect')}</span>
                                      </Link>
                                    </Button>
                                  )}
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      <VendorSlideOver
        inspector
        open={Boolean(activeItem)}
        onClose={() => setActiveItem(null)}
        title={activeItem?.displayId ?? t('ui.eventOrders.detailTitle')}
        subtitle={activeItem ? `${activeItem.locationName} · ${formatEventDate(activeItem.pickupDate, locale)}` : undefined}
        closeLabel={t('ui.eventOrders.closeDetails')}
        headerExtra={
          activeItem ? (
            <div className="mb-2 flex items-center gap-2">
              <StatusBadge
                status={activeItem.status === 'fulfilled' ? 'completed' : 'pending'}
                label={activeItem.status === 'fulfilled' ? t('ui.eventOrders.collected') : t('ui.eventOrders.toCollect')}
              />
              <VendorCopyButton
                value={activeItem.displayId}
                label={t('ui.orders.copyOrderId', { id: activeItem.displayId })}
                copiedLabel={t('ui.orders.orderIdCopied', { id: activeItem.displayId })}
                alwaysVisible
              />
            </div>
          ) : undefined
        }
        footer={
          activeItem && activeItem.status !== 'fulfilled' ? (
            <div className="vp-action-group flex items-center justify-end gap-2">
              <Button type="button" variant="outline" size="sm" onClick={() => setActiveItem(null)}>
                {t('ui.eventOrders.closeDetails')}
              </Button>
              <Button asChild size="sm">
                <Link href={buildScanHref(activeItem)}>
                  <QrCodeIcon size={15} className="vp-ico-scan" aria-hidden="true" />
                  <span>{t('ui.eventOrders.scanToCollect')}</span>
                </Link>
              </Button>
            </div>
          ) : undefined
        }
      >
        {activeItem && (
          <dl className="divide-y divide-border text-sm">
            <div className="flex items-baseline justify-between gap-4 py-3 first:pt-0">
              <dt className="text-xs font-medium text-muted-foreground">{t('ui.eventOrders.customer')}</dt>
              <dd className="text-right font-medium text-foreground">
                {activeItem.customerName || t('ui.eventOrders.guestCustomer')}
              </dd>
            </div>
            <div className="flex items-baseline justify-between gap-4 py-3">
              <dt className="text-xs font-medium text-muted-foreground">{t('ui.eventOrders.location')}</dt>
              <dd className="text-right font-medium text-foreground">{activeItem.locationName}</dd>
            </div>
            <div className="flex items-baseline justify-between gap-4 py-3">
              <dt className="text-xs font-medium text-muted-foreground">{t('ui.eventOrders.date')}</dt>
              <dd className="text-right font-medium tabular-nums text-foreground">
                {formatEventDate(activeItem.pickupDate, locale)}
              </dd>
            </div>
            <div className="flex items-baseline justify-between gap-4 py-3">
              <dt className="text-xs font-medium text-muted-foreground">{t('ui.eventOrders.pickupWindow')}</dt>
              <dd className="text-right font-medium tabular-nums text-foreground">{formatPickupWindow(activeItem)}</dd>
            </div>
            <div className="flex items-baseline justify-between gap-4 py-3">
              <dt className="text-xs font-medium text-muted-foreground">{t('ui.eventOrders.item')}</dt>
              <dd className="text-right font-medium text-foreground">{activeItem.itemName}</dd>
            </div>
            <div className="flex items-baseline justify-between gap-4 py-3">
              <dt className="text-xs font-medium text-muted-foreground">{t('ui.eventOrders.quantity')}</dt>
              <dd className="text-right font-medium tabular-nums text-foreground">× {activeItem.quantity}</dd>
            </div>
            <div className="flex items-baseline justify-between gap-4 py-3 last:pb-0">
              <dt className="text-xs font-medium text-muted-foreground">{t('ui.eventOrders.total')}</dt>
              <dd className="text-right text-base font-bold tabular-nums text-foreground">
                {activeItem.lineTotal === 0 ? t('ui.eventOrders.free') : formatMYR(activeItem.lineTotal)}
              </dd>
            </div>
          </dl>
        )}
      </VendorSlideOver>
    </div>
  );
}
