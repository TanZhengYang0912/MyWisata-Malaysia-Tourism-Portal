'use client';

import dynamic from 'next/dynamic';
import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ArrowRightUpIcon } from '@solar-icons/react/linear/arrow-right-up';
import { AddCircleIcon } from '@solar-icons/react/linear/add-circle';
import { EyeIcon } from '@solar-icons/react/linear/eye';
import { Routing2Icon } from '@solar-icons/react/linear/routing-2';
import { Pen2Icon } from '@solar-icons/react/linear/pen-2';
import { Shop2Icon } from '@solar-icons/react/linear/shop-2';
import { useRouter, useSearchParams } from 'next/navigation';
import { useAuth } from '@/hooks/use-auth';
import { useVendorReadOnly } from '@/hooks/use-vendor-read-only';
import { StatusBadge } from '@/components/vendor/status-badge';
import OutletForm from '@/components/vendor/outlet-form';
import { VendorListFilters } from '@/components/vendor/vendor-list-filters';
import CompactThumbnail from '@/components/vendor/compact-thumbnail';
import { Pagination as SharedPagination } from '@/components/shared/pagination';
import BatchActionBar from '@/components/vendor/batch-action-bar';
import OutletManagerPanel, { type PendingOutletManagerInvitation } from '@/components/vendor/outlet-manager-panel';
const OutletPageBuilder = dynamic(
  () => import('@/components/vendor/outlet-page-builder'),
  {
    ssr: false,
    loading: () => (
      <div className="flex min-h-[24rem] items-center justify-center rounded-[20px] bg-[var(--vp-surface-tint,rgba(15,27,76,0.026))] p-8 text-sm text-muted-foreground dark:bg-white/[0.032]">
        <span className="h-5 w-5 animate-spin rounded-full border-2 border-primary border-t-transparent" />
      </div>
    ),
  },
);
const HotelProfileEditor = dynamic(
  () =>
    import('@/components/vendor/hotel-profile-editor').then(
      (mod) => mod.HotelProfileEditor,
    ),
  {
    ssr: false,
    loading: () => (
      <div className="flex min-h-[24rem] items-center justify-center rounded-[20px] bg-[var(--vp-surface-tint,rgba(15,27,76,0.026))] p-8 text-sm text-muted-foreground dark:bg-white/[0.032]">
        <span className="h-5 w-5 animate-spin rounded-full border-2 border-primary border-t-transparent" />
      </div>
    ),
  },
);
import OutletShopPreview from '@/components/vendor/outlet-shop-preview';
import CenteredDetailModal from '@/components/ui/centered-detail-modal';
import OutletActionGroup from '@/components/vendor/outlet-action-group';
import { VendorMobileRecordCard } from '@/components/vendor/mobile-record-card';
import { VendorPageHeader } from '@/components/vendor/vendor-page-header';
import { VendorCopyButton } from '@/components/vendor/vendor-primitives';
import ActionConfirmationDialog from '@/components/vendor/action-confirmation-dialog';
import {
  outletLocation,
  outletShortName,
  outletIdLabel,
} from '@/lib/outlet-display';
import { useActionFeedback } from '@/components/providers/action-feedback';
import {
  getOutletManagerDestination,
  getOutletManagerEditorDestination,
  isOutletManagerShopEditMode,
  isOutletManagerShopMode,
} from '@/lib/vendor/outlet-manager-navigation';
import type { BadgeName, OutletBadgeChoice } from '@/lib/outlet-badges';

interface OutletData {
  id: string;
  display_id?: string;
  name: string;
  slug: string;
  city: string | null;
  state: string | null;
  postcode?: string | null;
  country?: string | null;
  lat: number | null;
  lng: number | null;
  phone: string | null;
  email: string | null;
  status: string;
  review_status?: string;
  address: string | null;
  coverUrl?: string | null;
  productsCount: number;
  welcome_message?: string | null;
  welcome_enabled?: boolean;
  food_service_modes?: ("dine_in" | "takeaway")[] | null;
  badge_slugs?: string[] | null;
  badgeChoice?: OutletBadgeChoice;
  accommodation_type_slugs?: string[] | null;
  isAccommodationOutlet?: boolean;
  operating_hours?: unknown;
  wheelchair_accessible?: boolean | null;
  pet_friendly?: boolean | null;
  manager?: { id: string; fullName: string; email: string } | null;
  pendingInvitation?: PendingOutletManagerInvitation | null;
}
interface Pagination {
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
}

export default function VendorOutletsPage() {
  const { t } = useTranslation('vendor');
  const { user } = useAuth();
  const router = useRouter();
  const searchParams = useSearchParams();
  const { showFeedback } = useActionFeedback();
  const [outlets, setOutlets] = useState<OutletData[]>([]);
  const [states, setStates] = useState<string[]>([]);
  const [badgeOptions, setBadgeOptions] = useState<BadgeName[]>([]);
  const [pagination, setPagination] = useState<Pagination>({
    page: 1,
    pageSize: 10,
    total: 0,
    totalPages: 1,
  });
  const [filters, setFilters] = useState({ q: '', state: '', status: '' });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [showForm, setShowForm] = useState(false);
  const [editingOutlet, setEditingOutlet] = useState<OutletData | null>(null);
  const [selectedOutlet, setSelectedOutlet] = useState<OutletData | null>(null);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [allFilteredSelected, setAllFilteredSelected] = useState(false);
  const [batchBusy, setBatchBusy] = useState(false);
  const [batchMessage, setBatchMessage] = useState('');
  const [pendingCloseOutlet, setPendingCloseOutlet] =
    useState<OutletData | null>(null);
  const [closeBusy, setCloseBusy] = useState(false);
  const [pendingReopenOutlet, setPendingReopenOutlet] =
    useState<OutletData | null>(null);
  const [reopenBusy, setReopenBusy] = useState(false);
  const [formDirty, setFormDirty] = useState(false);
  const [confirmDiscardOpen, setConfirmDiscardOpen] = useState(false);
  const vendorId = user?.activeVendorId;
  const isOwner = user?.roles.includes('vendor_owner') ?? false;
  const readOnly = useVendorReadOnly();
  const canEdit = isOwner && !readOnly;
  // An owner who also manages an outlet keeps the owner view.
  const isOutletManager = !isOwner && (user?.roles.includes('outlet_manager') ?? false);
  const managerMode = searchParams.get('mode');
  const managerShopMode = isOutletManagerShopMode(isOutletManager, managerMode);
  const managerShopEditMode = isOutletManagerShopEditMode(
    isOutletManager,
    searchParams.get('edit'),
  );
  const [builderOutlet, setBuilderOutlet] = useState<OutletData | null>(null);

  const loadOutlets = useCallback(
    async (requestedPage = pagination.page) => {
      if (!vendorId) return;
      setLoading(true);
      setError('');
      const params = new URLSearchParams({
        page: String(requestedPage),
        // The shop page picks one of all assigned outlets.
        pageSize: managerShopMode ? '100' : '10',
        q: filters.q,
        state: filters.state,
        status: filters.status,
      });
      const response = await fetch(
        `/api/vendors/${vendorId}/outlets?${params}`,
        { cache: 'no-store' },
      );
      const payload = await response.json();
      if (!response.ok) {
        setError(payload.error?.message || t('ui.outlets.loadFailed'));
        setLoading(false);
        return;
      }
      setOutlets(payload.data?.items || []);
      setStates(payload.data?.availableStates || []);
      setBadgeOptions(payload.data?.badgeOptions || []);
      setPagination(
        payload.data?.pagination || {
          page: requestedPage,
          pageSize: 10,
          total: 0,
          totalPages: 1,
        },
      );
      setLoading(false);
    },
    [filters, managerShopMode, pagination.page, t, vendorId],
  );

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    loadOutlets(1);
  }, [filters, managerShopMode, vendorId]); // eslint-disable-line react-hooks/exhaustive-deps

  const shopOutlet = outlets.find((outlet) => outlet.id === searchParams.get('outletId')) ?? outlets[0];

  if (managerShopMode && loading)
    return (
      <div className="rounded-[20px] bg-[var(--vp-surface-tint,rgba(15,27,76,0.026))] p-8 text-sm text-muted-foreground dark:bg-white/[0.032]">
        {t('ui.outlets.loadingShop')}
      </div>
    );
  if (managerShopMode && error)
    return (
      <div className="rounded-2xl bg-red-50 px-4 py-3 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-200">
        {error}
      </div>
    );
  if (managerShopMode && !shopOutlet)
    return (
      <div className="rounded-[20px] bg-amber-50/80 p-7 dark:bg-amber-500/10">
        <h1 className="text-[1.625rem] font-semibold leading-[1.16] tracking-[-0.03em] text-foreground sm:text-[1.875rem]">
          {t('ui.outlets.shopUnavailable')}
        </h1>
        <p className="mt-2.5 text-sm leading-6 text-muted-foreground">
          {t('ui.outlets.noAssignedOutlet')}
        </p>
      </div>
    );
  if (managerShopMode && vendorId && shopOutlet && managerShopEditMode)
    return (
      <div data-vp-solid-surface="true">
        <HotelProfileEditor vendorId={vendorId} outletId={shopOutlet.id} outletName={outletShortName(shopOutlet.name)} onClose={() => router.push(getOutletManagerDestination(true, shopOutlet.id))}>
          {(builderOnClose) => <OutletPageBuilder
            canDraftWithAi={false}
            vendorId={vendorId}
            outletId={shopOutlet.id}
            outletName={outletShortName(shopOutlet.name)}
            outletAddress={shopOutlet.address}
            outletCity={shopOutlet.city}
            outletState={shopOutlet.state}
            outletPhone={shopOutlet.phone}
            outletEmail={shopOutlet.email}
            outletOperatingHours={shopOutlet.operating_hours}
            outletWheelchairAccessible={shopOutlet.wheelchair_accessible}
            outletPetFriendly={shopOutlet.pet_friendly}
            onClose={builderOnClose}
          />}
        </HotelProfileEditor>
      </div>
    );
  if (managerShopMode && vendorId && shopOutlet)
    return (
      <div className="space-y-5">
        {outlets.length > 1 && (
          <select
            value={shopOutlet.id}
            onChange={(event) => router.replace(getOutletManagerDestination(true, event.target.value))}
            aria-label={t('ui.outlets.outletToShow')}
            className="vp-select-pill h-10 w-full max-w-sm cursor-pointer pl-3.5 text-sm font-semibold outline-none"
          >
            {outlets.map((outlet) => <option key={outlet.id} value={outlet.id}>{outlet.name}</option>)}
          </select>
        )}
        <OutletShopPreview
          key={shopOutlet.id}
          vendorId={vendorId}
          outlet={{
            id: shopOutlet.id,
            name: outletShortName(shopOutlet.name),
            address: shopOutlet.address,
            city: shopOutlet.city,
            state: shopOutlet.state,
            phone: shopOutlet.phone,
            email: shopOutlet.email,
            operating_hours: shopOutlet.operating_hours,
            wheelchair_accessible: shopOutlet.wheelchair_accessible,
            pet_friendly: shopOutlet.pet_friendly,
            isAccommodationOutlet: shopOutlet.isAccommodationOutlet,
            isClosed: shopOutlet.status === 'closed',
          }}
          onEdit={() =>
            router.push(
              shopOutlet.isAccommodationOutlet
                ? getOutletManagerEditorDestination(true, shopOutlet.id)
                : `/vendor/outlets/studio?outletId=${encodeURIComponent(shopOutlet.id)}`,
            )
          }
        />
      </div>
    );

  // Hotels open their profile form and other outlets the page editor; HotelProfileEditor picks.
  if (builderOutlet && vendorId && (canEdit || isOutletManager))
    return (
      <div data-vp-solid-surface="true">
        <HotelProfileEditor vendorId={vendorId} outletId={builderOutlet.id} outletName={outletShortName(builderOutlet.name)} onClose={() => setBuilderOutlet(null)}>
          {(builderOnClose) => <OutletPageBuilder
            canDraftWithAi={isOwner}
            vendorId={vendorId}
            outletId={builderOutlet.id}
            outletName={outletShortName(builderOutlet.name)}
            outletAddress={builderOutlet.address}
            outletCity={builderOutlet.city}
            outletState={builderOutlet.state}
            outletPhone={builderOutlet.phone}
            outletEmail={builderOutlet.email}
            outletOperatingHours={builderOutlet.operating_hours}
            outletWheelchairAccessible={builderOutlet.wheelchair_accessible}
            outletPetFriendly={builderOutlet.pet_friendly}
            backLabel="outlets"
            onClose={builderOnClose}
          />}
        </HotelProfileEditor>
      </div>
    );

  async function closeOutlet() {
    if (!vendorId || !pendingCloseOutlet) return;
    setCloseBusy(true);
    try {
      const response = await fetch(
        `/api/vendors/${vendorId}/outlets/${pendingCloseOutlet.id}`,
        { method: 'DELETE' },
      );
      if (!response.ok) {
        const payload = await response.json();
        const message = payload.error?.message || t('ui.outlets.closeFailed');
        setError(message);
        showFeedback('error', message);
        return;
      }
      showFeedback('success', t('ui.outlets.closedSuccess'));
      setSelectedOutlet(null);
      setPendingCloseOutlet(null);
      loadOutlets(pagination.page);
    } catch {
      setError(t('ui.outlets.closeFailed'));
      showFeedback('error', t('ui.outlets.closeTryAgain'));
    } finally {
      setCloseBusy(false);
    }
  }

  async function reopenOutlet() {
    if (!vendorId || !pendingReopenOutlet || reopenBusy) return;
    setReopenBusy(true);
    try {
      // Reuses the owner-only, vendor-scoped batch "activate" transition.
      const response = await fetch(`/api/vendors/${vendorId}/batch`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ entity: 'outlets', action: 'activate', ids: [pendingReopenOutlet.id], selectAllFiltered: false, filters: {} }),
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok || !payload.data?.updated) {
        const message = payload.error?.message || t('ui.outlets.reopenFailed');
        setError(message);
        showFeedback('error', message);
        return;
      }
      showFeedback('success', t('ui.outlets.reopened'));
      setSelectedOutlet(null);
      setPendingReopenOutlet(null);
      loadOutlets(pagination.page);
    } catch {
      setError(t('ui.outlets.reopenFailed'));
      showFeedback('error', t('ui.outlets.reopenFailed'));
    } finally {
      setReopenBusy(false);
    }
  }

  function closeForm() {
    setShowForm(false);
    setEditingOutlet(null);
    setFormDirty(false);
    setConfirmDiscardOpen(false);
  }

  function requestCloseForm() {
    if (formDirty) setConfirmDiscardOpen(true);
    else closeForm();
  }

  function openDetails(outlet: OutletData) {
    setSelectedOutlet(outlet);
  }

  function openEdit(outlet: OutletData | null) {
    setFormDirty(false);
    setEditingOutlet(outlet);
    setShowForm(true);
  }

  function statusSummary(outlet: OutletData) {
    if (outlet.status === 'active') return t('ui.outlets.statusSummaryActive');
    if (outlet.status === 'closed') return t('ui.outlets.statusSummaryClosed');
    if (outlet.review_status === 'pending_review') return t('ui.outlets.statusSummaryReview');
    return t('ui.outlets.statusSummaryInactive');
  }

  function statusLabel(status: string) {
    return t(`ui.status.${status}`, status.replace(/_/g, ' '));
  }

  function managerSummary(outlet: OutletData) {
    if (outlet.manager) return <span className="truncate text-foreground">{outlet.manager.fullName}</span>;
    if (outlet.pendingInvitation) return <span className="truncate text-muted-foreground">{t('ui.outlets.invitePending', { email: outlet.pendingInvitation.email })}</span>;
    return <span className="text-muted-foreground">{t('ui.outlets.noManager')}</span>;
  }

  function listingSummary(outlet: OutletData) {
    return outlet.productsCount > 0 ? (
      <span className="tabular-nums text-foreground">{outlet.productsCount} <span className="text-muted-foreground">{t('ui.outlets.listings')}</span></span>
    ) : (
      <span className="text-muted-foreground">{t('ui.outlets.noListings')}</span>
    );
  }

  function rowActions(outlet: OutletData) {
    return [
      {
        id: 'view-details',
        label: t('ui.outlets.viewDetails'),
        onSelect: () => openDetails(outlet),
        variant: 'secondary' as const,
        icon: EyeIcon,
        ariaLabel: t('ui.outlets.viewDetailsFor', { name: outletShortName(outlet.name) }),
      },
      ...(canEdit
        ? [{
            id: 'edit-outlet',
            label: t('ui.outlets.editOutlet'),
            onSelect: () => openEdit(outlet),
            variant: 'tertiary' as const,
            icon: Pen2Icon,
            ariaLabel: t('ui.outlets.editOutletNamed', { name: outletShortName(outlet.name) }),
          }]
        : []),
    ];
  }

  function clearFilters() {
    setFilters({ q: '', state: '', status: '' });
  }
  function toggleSelected(outletId: string) {
    setAllFilteredSelected(false);
    setSelectedIds((current) =>
      current.includes(outletId)
        ? current.filter((id) => id !== outletId)
        : [...current, outletId],
    );
  }
  async function applyBatch(action: string) {
    if (!vendorId) return;
    setBatchBusy(true);
    setBatchMessage('');
    const response = await fetch('/api/vendors/' + vendorId + '/batch', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        entity: 'outlets',
        action,
        ids: selectedIds,
        selectAllFiltered: allFilteredSelected,
        filters,
      }),
    });
    const payload = await response.json();
    setBatchBusy(false);
    if (!response.ok) {
      setError(payload.error?.message || t('ui.common.batchFailed'));
      return;
    }
    setBatchMessage(
      payload.data?.skipped
        ? t('ui.outlets.batchSummarySkipped', {
            updated: payload.data.updated,
            skipped: payload.data.skipped,
          })
        : t('ui.outlets.batchSummary', { count: payload.data?.updated || 0 }),
    );
    setSelectedIds([]);
    setAllFilteredSelected(false);
    loadOutlets(1);
  }

  return (
    <div className="space-y-7">
      <VendorPageHeader
        title={t('ui.outlets.title')}
        actions={canEdit && (
          <button
            type="button"
            onClick={() => openEdit(null)}
            className="vp-btn-primary group inline-flex h-9 cursor-pointer items-center justify-center gap-1.5 px-3 text-xs font-semibold outline-none sm:min-h-10 sm:gap-2 sm:px-4 sm:py-2 sm:text-sm"
          >
            <AddCircleIcon size={16} aria-hidden="true" className="vp-ico-plus" /> {t('ui.outlets.add')}
          </button>
        )}
      />

      {canEdit && (
        <BatchActionBar
          dock
          selectedCount={selectedIds.length}
          total={pagination.total}
          allFilteredSelected={allFilteredSelected}
          onSelectAllFiltered={() => {
            setAllFilteredSelected(true);
            setSelectedIds(outlets.map((outlet) => outlet.id));
          }}
          onClear={() => {
            setSelectedIds([]);
            setAllFilteredSelected(false);
            setBatchMessage('');
          }}
          onApply={applyBatch}
          actions={[
            { value: 'activate', label: t('ui.outlets.activateSelected') },
            { value: 'close', label: t('ui.outlets.closeSelected') },
          ]}
          busy={batchBusy}
          message={batchMessage}
        />
      )}
      {error && (
        <div role="alert" className="rounded-xl border border-red-200 dark:border-red-500/30 bg-red-50 dark:bg-red-500/10 px-4 py-3 text-sm text-red-700 dark:text-red-200">
          {error}
        </div>
      )}

      <div className="min-w-0">
        <VendorListFilters
          embedded
          tabs={{
            ariaLabel: t('ui.outlets.allStatuses'),
            value: filters.status,
            onChange: (status) => setFilters((current) => ({ ...current, status })),
            options: [
              { value: '', label: t('ui.outlets.allStatuses') },
              { value: 'active', label: t('ui.status.active') },
              { value: 'inactive', label: t('ui.status.inactive') },
              { value: 'closed', label: t('ui.status.closed') },
            ],
          }}
          query={filters.q}
          onQueryChange={(value) => setFilters((current) => ({ ...current, q: value }))}
          placeholder={t('ui.outlets.searchPlaceholder')}
          chips={[
            ...(filters.state ? [{ key: 'state', label: filters.state, onRemove: () => setFilters((current) => ({ ...current, state: '' })) }] : []),
          ]}
          onClearAll={clearFilters}
          drawerTitle={t('ui.listFilters.drawerTitle')}
        >
          <label className="block space-y-2 text-xs font-semibold text-foreground">
            <span>{t('outletForm.state')}</span>
            <select value={filters.state} onChange={(event) => setFilters((current) => ({ ...current, state: event.target.value }))} className="vp-filter-field font-normal outline-none">
              <option value="">{t('ui.outlets.allStates')}</option>
              {states.map((state) => <option key={state} value={state}>{state}</option>)}
            </select>
          </label>
        </VendorListFilters>

        {loading ? (
          <div role="status" aria-live="polite" aria-label={t('ui.outlets.loading', 'Loading outlets')}>
            {Array.from({ length: 4 }).map((_, index) => (
              <div key={index} className="flex items-center gap-3 border-b border-border px-4 py-3.5 last:border-0 animate-pulse">
                <div className="h-12 w-12 shrink-0 rounded-xl bg-muted" />
                <div className="flex-1 space-y-2">
                  <div className="h-3.5 w-40 rounded bg-muted" />
                  <div className="h-3 w-24 rounded bg-muted" />
                </div>
              </div>
            ))}
          </div>
        ) : outlets.length === 0 ? (
          <div className="px-6 py-16 text-center text-muted-foreground">
            <Shop2Icon className="mx-auto mb-3 opacity-30" size={34} aria-hidden="true" />
            <p className="text-sm">{t('ui.outlets.noMatches')}</p>
            <button
              type="button"
              onClick={clearFilters}
              className="mt-3 text-sm font-semibold text-primary hover:underline"
            >
              {t('ui.common.clearFilters')}
            </button>
          </div>
        ) : (
          <>
            {/* Desktop: one scannable list. Name, place, status, manager and listings are visible without opening anything. */}
            {/* Header and rows share one set of columns (subgrid), so the titles stay above their values. */}
            <section aria-label={t('ui.outlets.title')} className={`hidden gap-x-4 xl:grid ${isOwner ? 'grid-cols-[1.25rem_minmax(0,2.2fr)_minmax(0,1.2fr)_minmax(0,0.8fr)_minmax(0,0.8fr)_auto]' : 'grid-cols-[minmax(0,2.2fr)_minmax(0,1.2fr)_minmax(0,0.8fr)_minmax(0,0.8fr)_auto]'}`}>
              <div role="row" className="col-span-full grid grid-cols-subgrid items-center border-b border-border bg-transparent px-2 py-3 text-[11px] font-semibold uppercase tracking-[0.12em] text-muted-foreground">
                {isOwner && (
                  <input
                    type="checkbox"
                    aria-label={t('ui.outlets.selectCurrentPage')}
                    checked={
                      outlets.length > 0 &&
                      outlets.every((outlet) => selectedIds.includes(outlet.id))
                    }
                    onChange={(event) =>
                      setSelectedIds(
                        event.target.checked
                          ? outlets.map((outlet) => outlet.id)
                          : [],
                      )
                    }
                  />
                )}
                <span role="columnheader">{t('ui.outlets.columnOutlet')}</span>
                <span role="columnheader">{t('ui.outlets.columnManager')}</span>
                <span role="columnheader">{t('ui.outlets.columnListings')}</span>
                <span role="columnheader">{t('ui.outlets.columnStatus')}</span>
                <span className="sr-only">{t('ui.outlets.actions')}</span>
              </div>
              {outlets.map((outlet) => (
                <div
                  key={outlet.id}
                  role="row"
                  onClick={(event) => {
                    if ((event.target as HTMLElement).closest('button, a, input, select, textarea, label')) return;
                    openDetails(outlet);
                  }}
                  className={`group vp-row-interactive col-span-full grid cursor-pointer grid-cols-subgrid items-center border-b border-border px-2 py-4.5 text-sm last:border-0 ${selectedIds.includes(outlet.id) ? 'bg-primary/[0.045]' : ''}`}
                >
                  {isOwner && (
                    <input
                      type="checkbox"
                      checked={selectedIds.includes(outlet.id)}
                      onChange={() => toggleSelected(outlet.id)}
                      aria-label={t('ui.outlets.selectOutlet', { name: outlet.name })}
                    />
                  )}
                  <div className="flex min-w-0 items-center gap-3">
                    <CompactThumbnail src={outlet.coverUrl} alt={outlet.name} kind="outlet" size="md" />
                    <div className="min-w-0">
                      <button
                        type="button"
                        data-vp-no-lift="true"
                        onClick={() => openDetails(outlet)}
                        className="block max-w-full truncate text-left font-semibold text-foreground hover:text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded"
                      >
                        {outletShortName(outlet.name)}
                      </button>
                      <div className="mt-0.5 flex min-w-0 items-center gap-1 text-xs text-muted-foreground">
                        <span className="truncate">{outletLocation(outlet.city, outlet.state)}</span>
                        <span className="shrink-0 whitespace-nowrap font-mono">· {outlet.display_id || outletIdLabel(outlet.id)}</span>
                        <VendorCopyButton
                          value={outlet.display_id || outlet.id}
                          label={t('ui.outlets.copyOutletId')}
                        />
                      </div>
                    </div>
                  </div>
                  <div className="min-w-0 truncate">{managerSummary(outlet)}</div>
                  <div className="min-w-0">{listingSummary(outlet)}</div>
                  <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                    <StatusBadge status={outlet.status} label={statusLabel(outlet.status)} />
                    {outlet.review_status === 'pending_review' && <span className="text-xs text-muted-foreground">{t('ui.outlets.inReview')}</span>}
                  </div>
                  <OutletActionGroup ariaLabel={t('ui.outlets.outletActions', 'Outlet actions')} actions={rowActions(outlet)} />
                </div>
              ))}
            </section>

            {/* Below xl: compact card list inside open canvas. */}
            <section aria-label={t('ui.outlets.title')} className="space-y-3 py-4 xl:hidden">
              {isOwner && (
                <div className="flex items-center justify-between text-xs text-muted-foreground">
                  <span className="tabular-nums">
                    {t('ui.outlets.resultCount', {
                      count: pagination.total.toLocaleString(),
                    })}
                  </span>
                  <label className="inline-flex min-h-9 items-center gap-2 font-medium text-foreground">
                    <input
                      type="checkbox"
                      aria-label={t('ui.outlets.selectCurrentPage')}
                      checked={
                        outlets.length > 0 &&
                        outlets.every((outlet) => selectedIds.includes(outlet.id))
                      }
                      onChange={(event) =>
                        setSelectedIds(
                          event.target.checked
                            ? outlets.map((outlet) => outlet.id)
                            : [],
                        )
                      }
                    />
                    {t('ui.outlets.selectCurrentPage')}
                  </label>
                </div>
              )}
              <div data-mobile-outlet-list className="grid gap-3 sm:grid-cols-2">
                {outlets.map((outlet) => {
                  const isSelected = selectedIds.includes(outlet.id);
                  return (
                    <VendorMobileRecordCard
                      key={outlet.id}
                      onClick={() => openDetails(outlet)}
                      className={isSelected ? 'border-primary/40 bg-primary/[0.03] dark:bg-primary/10' : undefined}
                      header={
                        <div className="flex min-w-0 flex-1 items-start gap-2.5">
                          {isOwner && (
                            <label
                              onClick={(event) => event.stopPropagation()}
                              className="-ml-1.5 -mt-0.5 flex size-9 shrink-0 cursor-pointer items-center justify-center rounded-lg hover:bg-muted/60"
                            >
                              <input
                                type="checkbox"
                                checked={isSelected}
                                onChange={() => toggleSelected(outlet.id)}
                                aria-label={t('ui.outlets.selectOutlet', { name: outlet.name })}
                              />
                            </label>
                          )}
                          <CompactThumbnail src={outlet.coverUrl} alt={outlet.name} kind="outlet" size="md" />
                          <div className="min-w-0 flex-1">
                            <button
                              type="button"
                              onClick={(event) => {
                                event.stopPropagation();
                                openDetails(outlet);
                              }}
                              className="block max-w-full break-words rounded text-left text-sm font-semibold leading-snug text-foreground hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                            >
                              {outletShortName(outlet.name)}
                            </button>
                            <p className="mt-0.5 break-words text-xs text-muted-foreground">{outletLocation(outlet.city, outlet.state)}</p>
                          </div>
                          <div className="shrink-0 text-right">
                            <StatusBadge status={outlet.status} label={statusLabel(outlet.status)} />
                            {outlet.review_status === 'pending_review' && (
                              <span className="mt-1 block text-[11px] text-muted-foreground">{t('ui.outlets.inReview')}</span>
                            )}
                          </div>
                        </div>
                      }
                      footer={
                        <div className="flex flex-wrap items-center justify-between gap-2" onClick={(event) => event.stopPropagation()}>
                          <div className="flex items-center gap-1 text-xs text-muted-foreground">
                            <span className="truncate font-mono tabular-nums">{outlet.display_id || outletIdLabel(outlet.id)}</span>
                            <VendorCopyButton
                              value={outlet.display_id || outlet.id}
                              label={t('ui.outlets.copyOutletId')}
                              alwaysVisible
                            />
                          </div>
                          <OutletActionGroup ariaLabel={t('ui.outlets.outletActions', 'Outlet actions')} actions={rowActions(outlet)} />
                        </div>
                      }
                    >
                      <dl className="grid grid-cols-2 gap-3 rounded-xl bg-[var(--vp-soft,#f3f4f6)] px-3 py-2.5 text-xs dark:bg-white/[0.04]">
                        <div className="min-w-0">
                          <dt className="text-[11px] text-muted-foreground">{t('ui.outlets.columnManager')}</dt>
                          <dd className="mt-0.5 truncate text-sm font-medium text-foreground">{managerSummary(outlet)}</dd>
                        </div>
                        <div className="min-w-0">
                          <dt className="text-[11px] text-muted-foreground">{t('ui.outlets.columnListings')}</dt>
                          <dd className="mt-0.5 text-sm font-medium text-foreground">{listingSummary(outlet)}</dd>
                        </div>
                      </dl>
                    </VendorMobileRecordCard>
                  );
                })}
              </div>
            </section>
            {pagination.totalPages > 1 && (
              <SharedPagination
                currentPage={pagination.page}
                totalPages={pagination.totalPages}
                totalItems={pagination.total}
                pageSize={pagination.pageSize}
                onPageChange={(page) => {
                  setPagination((current) => ({ ...current, page }));
                  loadOutlets(page);
                }}
                className="mt-0 border-t border-border px-0 py-3"
              />
            )}
          </>
        )}
      </div>

      {canEdit && (showForm || editingOutlet) && vendorId && (
        <CenteredDetailModal
          title={t(editingOutlet ? 'outletForm.editTitle' : 'outletForm.addTitle')}
          subtitle={editingOutlet ? outletShortName(editingOutlet.name) : undefined}
          closeLabel={t('ui.outlets.close')}
          onClose={requestCloseForm}
          size="lg"
          layout="fixed"
          solidSurface
          headerClassName="shrink-0 border-b border-border px-5 py-4 sm:px-6 sm:py-5"
          className="!p-0 sm:max-w-3xl"
          overlayClassName="z-[60] !p-0 sm:!p-4"
        >
          <OutletForm
            vendorId={vendorId}
            showAccommodationTypes={editingOutlet?.isAccommodationOutlet}
            badges={{ options: badgeOptions, choice: editingOutlet?.badgeChoice, shown: editingOutlet?.badge_slugs ?? [] }}
            onDirtyChange={setFormDirty}
            initialData={
              editingOutlet
                ? {
                    id: editingOutlet.id,
                    name: editingOutlet.name,
                    address: editingOutlet.address || undefined,
                    city: editingOutlet.city || undefined,
                    state: editingOutlet.state || undefined,
                    postcode: editingOutlet.postcode || undefined,
                    country: editingOutlet.country || undefined,
                    phone: editingOutlet.phone || undefined,
                    email: editingOutlet.email || undefined,
                    lat: editingOutlet.lat ?? undefined,
                    lng: editingOutlet.lng ?? undefined,
                    welcomeMessage:
                      editingOutlet.welcome_message || undefined,
                    welcomeEnabled: editingOutlet.welcome_enabled ?? true,
                    wheelchairAccessible: editingOutlet.wheelchair_accessible ?? null,
                    petFriendly: editingOutlet.pet_friendly ?? null,
                    foodServiceModes: editingOutlet.food_service_modes ?? ["dine_in", "takeaway"],
                    badgeSlugs: editingOutlet.badgeChoice?.chosen ?? [],
                    accommodationTypeSlugs: editingOutlet.accommodation_type_slugs ?? [],
                  }
                : undefined
            }
            onSuccess={() => {
              closeForm();
              loadOutlets(pagination.page);
            }}
            onClose={requestCloseForm}
          />
        </CenteredDetailModal>
      )}
      <ActionConfirmationDialog
        open={confirmDiscardOpen}
        title={t('ui.outlets.unsavedTitle')}
        description={t('ui.outlets.unsavedBody')}
        confirmLabel={t('ui.outlets.discardChanges')}
        tone="danger"
        onCancel={() => setConfirmDiscardOpen(false)}
        onConfirm={closeForm}
      />

      {selectedOutlet && (
        <CenteredDetailModal
          eyebrow={t('ui.outlets.outletDetails')}
          title={outletShortName(selectedOutlet.name)}
          closeLabel={t('ui.outlets.closeDetails')}
          onClose={() => setSelectedOutlet(null)}
          size="lg"
        >
          {/* Summary: who/where/what state, read at a glance. */}
          <div className="mt-4 flex items-start gap-3">
            <CompactThumbnail
              src={selectedOutlet.coverUrl}
              alt={selectedOutlet.name}
              kind="outlet"
              size="md"
            />
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <StatusBadge status={selectedOutlet.status} label={statusLabel(selectedOutlet.status)} />
                {selectedOutlet.review_status === 'pending_review' && <span className="text-xs text-muted-foreground">{t('ui.outlets.inReview')}</span>}
              </div>
              <p className="mt-1.5 text-sm font-medium text-foreground">
                {outletLocation(selectedOutlet.city, selectedOutlet.state)}
              </p>
              <div className="mt-0.5 flex items-center gap-1 text-xs text-muted-foreground">
                <span className="break-all font-mono">{selectedOutlet.display_id || selectedOutlet.id}</span>
                <VendorCopyButton
                  value={selectedOutlet.display_id || selectedOutlet.id}
                  label={t('ui.outlets.copyOutletId')}
                  alwaysVisible
                />
              </div>
            </div>
          </div>

          <section aria-labelledby="outlet-details-heading" className="mt-5">
            <h3 id="outlet-details-heading" className="text-[11.5px] font-medium tracking-[0.02em] text-muted-foreground/75">{t('ui.outlets.sectionDetails')}</h3>
            <dl className="vp-stage-tint mt-2 divide-y divide-border/50 rounded-2xl text-sm">
              <div className="grid grid-cols-[7rem_minmax(0,1fr)] gap-3 px-3 py-2.5">
                <dt className="text-muted-foreground">{t('ui.outlets.addressLabel')}</dt>
                <dd className="break-words text-foreground">{selectedOutlet.address || <span className="text-muted-foreground">{t('ui.outlets.noAddress')}</span>}</dd>
              </div>
              <div className="grid grid-cols-[7rem_minmax(0,1fr)] gap-3 px-3 py-2.5">
                <dt className="text-muted-foreground">{t('ui.outlets.listedProducts')}</dt>
                <dd className="tabular-nums text-foreground">{selectedOutlet.productsCount}</dd>
              </div>
              <div className="grid grid-cols-[7rem_minmax(0,1fr)] gap-3 px-3 py-2.5" aria-label={t('ui.outlets.contactDetails')}>
                <dt className="text-muted-foreground">{t('ui.outlets.phoneLabel')}</dt>
                <dd className="break-words text-foreground">{selectedOutlet.phone ? <a className="hover:text-primary hover:underline" href={`tel:${selectedOutlet.phone}`}>{selectedOutlet.phone}</a> : <span className="text-muted-foreground">{t('ui.outlets.notProvided')}</span>}</dd>
              </div>
              <div className="grid grid-cols-[7rem_minmax(0,1fr)] gap-3 px-3 py-2.5">
                <dt className="text-muted-foreground">{t('ui.outlets.emailLabel')}</dt>
                <dd className="break-all text-foreground">{selectedOutlet.email ? <a className="hover:text-primary hover:underline" href={`mailto:${selectedOutlet.email}`}>{selectedOutlet.email}</a> : <span className="text-muted-foreground">{t('ui.outlets.notProvided')}</span>}</dd>
              </div>
            </dl>
            {selectedOutlet.lat && selectedOutlet.lng && (
              <a
                className="vp-btn-secondary group mt-2 inline-flex min-h-10 items-center gap-2 px-3.5 text-sm font-semibold outline-none"
                href={
                  'https://www.google.com/maps/dir/?api=1&destination=' +
                  selectedOutlet.lat +
                  ',' +
                  selectedOutlet.lng
                }
                target="_blank"
                rel="noreferrer"
              >
                <Routing2Icon size={15} aria-hidden="true" />
                {t('ui.outlets.getDirections')}
                <ArrowRightUpIcon size={14} aria-hidden="true" className="vp-ico-arrow-ur" />
              </a>
            )}
          </section>

          <div className="mt-4">
            <OutletActionGroup
              ariaLabel={t('ui.outlets.outletActions', 'Outlet actions')}
              layout="detail"
              actions={[
                ...(canEdit
                  ? [
                      {
                        id: 'edit-outlet',
                        label: t('ui.outlets.editOutletDetails'),
                        onSelect: () => {
                          const outlet = selectedOutlet;
                          setSelectedOutlet(null);
                          openEdit(outlet);
                        },
                        variant: 'primary' as const,
                        icon: Pen2Icon,
                      },
                    ]
                  : []),
                ...(canEdit || isOutletManager
                  ? [
                      {
                        id: 'edit-shop-page',
                        label: t('ui.outlets.editShopPage'),
                        onSelect: () => {
                          setBuilderOutlet(selectedOutlet);
                          setSelectedOutlet(null);
                        },
                        variant: isOwner ? 'secondary' as const : 'primary' as const,
                      },
                    ]
                  : []),
              ]}
            />
          </div>

          {isOwner && vendorId && (
            <section aria-labelledby="outlet-team-heading" className="mt-6">
              <h3 id="outlet-team-heading" className="text-sm font-semibold text-foreground">{t('ui.outlets.sectionTeam')}</h3>
              <div className="mt-2">
                <OutletManagerPanel
                  key={selectedOutlet.id}
                  vendorId={vendorId}
                  outletId={selectedOutlet.id}
                  outletName={outletShortName(selectedOutlet.name)}
                  manager={selectedOutlet.manager}
                  pendingInvitation={selectedOutlet.pendingInvitation}
                  onInvitationChanged={(pendingInvitation) => {
                    setSelectedOutlet((current) => current?.id === selectedOutlet.id ? { ...current, pendingInvitation } : current);
                    setOutlets((current) => current.map((outlet) =>
                      outlet.id === selectedOutlet.id ? { ...outlet, pendingInvitation } : outlet,
                    ));
                  }}
                  onChanged={() => {
                    setSelectedOutlet(null);
                    loadOutlets(pagination.page);
                  }}
                />
              </div>
            </section>
          )}

          {/* Operational state lives apart from editing so closing is never one mis-tap from "Edit". */}
          <section aria-labelledby="outlet-status-heading" className="mt-6 border-t border-border pt-4">
            <h3 id="outlet-status-heading" className="text-sm font-semibold text-foreground">{t('ui.outlets.sectionStatus')}</h3>
            <p className="mt-1 text-sm text-muted-foreground">{statusSummary(selectedOutlet)}</p>
            {canEdit && (selectedOutlet.status === 'active' || (selectedOutlet.status === 'closed' && selectedOutlet.review_status !== 'pending_review')) && (
              <div className="mt-3">
                <OutletActionGroup
                  ariaLabel={t('ui.outlets.sectionStatus')}
                  layout="detail"
                  actions={selectedOutlet.status === 'active'
                    ? [{
                        id: 'close-outlet',
                        label: t('ui.outlets.closeOutlet'),
                        onSelect: () => setPendingCloseOutlet(selectedOutlet),
                        variant: 'destructive' as const,
                      }]
                    : [{
                        id: 'reopen-outlet',
                        label: t('ui.outlets.reopenOutlet'),
                        onSelect: () => setPendingReopenOutlet(selectedOutlet),
                        variant: 'secondary' as const,
                      }]}
                />
              </div>
            )}
          </section>
        </CenteredDetailModal>
      )}
      <ActionConfirmationDialog
        open={Boolean(pendingCloseOutlet)}
        title={pendingCloseOutlet ? t('ui.outlets.closeConfirmTitle', { name: outletShortName(pendingCloseOutlet.name) }) : t('ui.outlets.closeOutlet')}
        description={t('ui.outlets.closeConsequences')}
        confirmLabel={t('ui.outlets.closeOutlet')}
        tone="danger"
        busy={closeBusy}
        onCancel={() => {
          if (!closeBusy) setPendingCloseOutlet(null);
        }}
        onConfirm={() => void closeOutlet()}
      />
      <ActionConfirmationDialog
        open={Boolean(pendingReopenOutlet)}
        title={pendingReopenOutlet ? t('ui.outlets.reopenConfirmTitle', { name: outletShortName(pendingReopenOutlet.name) }) : t('ui.outlets.reopenOutlet')}
        description={t('ui.outlets.reopenConsequences')}
        confirmLabel={t('ui.outlets.reopenOutlet')}
        busy={reopenBusy}
        onCancel={() => {
          if (!reopenBusy) setPendingReopenOutlet(null);
        }}
        onConfirm={() => void reopenOutlet()}
      />
    </div>
  );
}
