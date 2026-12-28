'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useTranslation } from 'react-i18next';
import { ArchiveIcon } from '@solar-icons/react/linear/archive';
import { AddCircleIcon } from '@solar-icons/react/linear/add-circle';
import { DownloadMinimalisticIcon } from '@solar-icons/react/linear/download-minimalistic';
import { MapPointIcon } from '@solar-icons/react/linear/map-point';
import { BoxMinimalisticIcon } from '@solar-icons/react/linear/box-minimalistic';
import { Pen2Icon } from '@solar-icons/react/linear/pen-2';
import { RestartIcon } from '@solar-icons/react/linear/restart';
import { StarIcon } from '@solar-icons/react/linear/star';
import { StarIcon as StarBoldIcon } from '@solar-icons/react/bold/star';
import { Shop2Icon } from '@solar-icons/react/linear/shop-2';
import { CloseIcon } from '@solar-icons/react/linear/close';
import { createClient } from '@/lib/supabase/client';
import { useAuth } from '@/hooks/use-auth';
import { useVendorReadOnly } from '@/hooks/use-vendor-read-only';
import { toRM } from '@/lib/money';
import { StatusBadge } from '@/components/vendor/status-badge';
import ProductForm from '@/components/vendor/product-form';
import ProductDetailsPage from '@/components/vendor/product-details-page';
import { VendorListFilters } from '@/components/vendor/vendor-list-filters';
import CompactThumbnail from '@/components/vendor/compact-thumbnail';
import { VendorMobileRecordCard } from '@/components/vendor/mobile-record-card';
import { Pagination as SharedPagination } from '@/components/shared/pagination';
import { VendorPageHeader } from '@/components/vendor/vendor-page-header';
import {
  MobilePageSelectionBar,
  PageSelectionCheckbox,
  VendorMetricStrip,
} from '@/components/vendor/vendor-primitives';
import BatchActionBar from '@/components/vendor/batch-action-bar';
import { outletLocation, outletShortName, outletIdLabel } from '@/lib/outlet-display';
import { useActionFeedback } from '@/components/providers/action-feedback';
import { useAppDialog } from '@/components/providers/app-dialog';
import { ShareButton } from '@/components/shared/share-button';
import { productImageUrl } from '@/lib/storage/product-image';
import { exportToCsv, fetchAllPages, type CsvColumn } from '@/lib/export-csv';
import { listingDisplayStatus } from '@/lib/vendor/product-form-helpers';
import { isOpenListingVersion, withOpenUpdate, type ListingPhoto, type ListingVersion } from '@/lib/vendor/listing-version';
import { isRoutineListing } from '@/lib/vendor/moderation-policy';
import { ListingUpdateBadge } from '@/components/vendor/listing-update-panel';
import { getMalaysiaTodayDate } from '@/lib/datetime/malaysia';

interface ProductData {
  id: string;
  display_id?: string;
  outlet_id: string;
  name: string;
  description?: string | null;
  product_type: string;
  base_price: number;
  status: string;
  review_status?: string;
  review_note?: string | null;
  category_id?: string | null;
  categories?: { name?: string | null; slug?: string | null } | null;
  type_slugs?: string[] | null;
  requires_booking: boolean;
  ticket_entry_policy?: 'single_entry' | 'group_entry' | 'multi_entry';
  ticket_entry_limit?: number;
  ticket_validity_days?: number | null;
  cover_url?: string | null;
  tags?: string[] | null;
  default_capacity?: number | null;
  digital_asset_url?: string | null;
  digital_asset_name?: string | null;
  digital_asset_type?: string | null;
  digital_asset_size?: number | null;
  media_assets?: { id: string; url: string; alt_text?: string | null; sort_order?: number | null }[];
  outlet?: { id?: string; name?: string; city?: string; state?: string };
  outlets?: Array<{ id: string; display_id?: string; name: string; short_name: string; city?: string | null; state?: string | null; price?: number }>;
  outlets_count?: number;
  sold_elsewhere?: boolean;
  rating?: number;
  reviews?: number;
  is_featured?: boolean;
  listing_update?: ListingVersion | null;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  variants?: any[];
  availableStock?: number;
  inventoryConfigured?: boolean;
  availableSlotCount?: number;
  fullFutureSlotCount?: number;
  lowStockThreshold?: number;
}

interface Pagination { page: number; pageSize: number; total: number; totalPages: number }

const TYPE_OPTIONS = [
  { value: 'food', label: 'productForm.types.food' }, { value: 'activity', label: 'productForm.types.activity' }, { value: 'experience', label: 'productForm.types.experience' }, { value: 'product', label: 'productForm.types.product' }, { value: 'digital', label: 'productForm.types.digital' }, { value: 'service', label: 'productForm.types.service' },
];

const SORT_OPTIONS = [
  { value: 'newest', label: 'ui.products.sortNewest' },
  { value: 'rating', label: 'ui.products.sortHighestRated' },
  { value: 'reviews', label: 'ui.products.sortMostReviews' },
  { value: 'outlets', label: 'ui.products.sortMostOutlets' },
  { value: 'price_high', label: 'ui.products.sortPriceHigh' },
  { value: 'price_low', label: 'ui.products.sortPriceLow' },
  { value: 'name', label: 'ui.products.sortName' },
];

function typeLabel(value: string, translate: (key: string) => string) {
  const option = TYPE_OPTIONS.find((item) => item.value === value);
  return option ? translate(option.label) : value;
}
function imageKind(value: string): 'food' | 'experience' | 'product' { return value === 'food' ? 'food' : value === 'activity' || value === 'experience' ? 'experience' : 'product'; }

export default function VendorProductsPage() {
  const { t } = useTranslation('vendor');
  const { user } = useAuth();
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const { showFeedback } = useActionFeedback();
  const { confirm } = useAppDialog();
  const supabase = useMemo(() => createClient(), []);
  const [products, setProducts] = useState<ProductData[]>([]);
  const [outlets, setOutlets] = useState<{ id: string; name: string; city?: string | null; state?: string | null }[]>([]);
  const [pagination, setPagination] = useState<Pagination>({ page: 1, pageSize: 10, total: 0, totalPages: 1 });
  const [serverStats, setServerStats] = useState<{ active: number; inactive: number; archived: number; pendingReview: number; needsAttention?: number } | null>(null);
  const [serverOutletCount, setServerOutletCount] = useState<number | null>(null);
  const [filters, setFilters] = useState({ q: '', productType: '', status: '', outletId: '', sort: 'newest', featured: false });
  const [featuredIds, setFeaturedIds] = useState<string[]>([]);
  const [togglingFeaturedId, setTogglingFeaturedId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [showForm, setShowForm] = useState(false);
  const [editingProduct, setEditingProduct] = useState<ProductData | null>(null);
  const [selectedProduct, setSelectedProduct] = useState<ProductData | null>(null);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [allFilteredSelected, setAllFilteredSelected] = useState(false);
  const [batchBusy, setBatchBusy] = useState(false);
  const [batchMessage, setBatchMessage] = useState('');
  const [copiedProductId, setCopiedProductId] = useState<string | null>(null);
  const [viewingOutletsProduct, setViewingOutletsProduct] = useState<ProductData | null>(null);

  const vendorId = user?.activeVendorId;
  const isOwner = user?.roles.includes('vendor_owner') ?? false;
  const isOutletManager = user?.roles.includes('outlet_manager') ?? false;
  const canManageOutlet = !isOwner && isOutletManager;
  const canViewProductDetails = isOwner || canManageOutlet;
  // The route refuses an owner's edit of a draft or archived listing.
  const readOnly = useVendorReadOnly();
  const canEditListing = (product: ProductData) => canManageOutlet
    || (isOwner && !readOnly && product.status !== 'archived' && product.review_status !== 'draft');
  // An open update is edited further, so the form starts from it.
  const formProduct = editingProduct && withOpenUpdate(editingProduct);
  const approvedListing = editingProduct?.review_status === 'approved' ? {
    isRoutine: isRoutineListing({ categorySlug: editingProduct.categories?.slug, productType: editingProduct.product_type, requiresBooking: editingProduct.requires_booking }),
    pendingPhotos: isOpenListingVersion(editingProduct.listing_update)
      ? ((editingProduct.listing_update?.proposed.gallery ?? []) as ListingPhoto[]).map(({ url }) => url)
      : null,
  } : undefined;
  const scopedOutlet = outlets.find((outlet) => outlet.id === user?.activeOutletIds?.[0]) || outlets[0];
  const outletCount = serverOutletCount ?? outlets.length;
  const showOutletColumn = outletCount > 1;
  const tableGridClass = canManageOutlet
    ? (showOutletColumn
      ? 'xl:min-w-[916px] xl:grid-cols-[32px_minmax(180px,1.7fr)_minmax(136px,1.1fr)_minmax(140px,1fr)_96px_96px_124px]'
      : 'xl:min-w-[840px] xl:grid-cols-[32px_minmax(260px,1.8fr)_minmax(180px,1.1fr)_116px_108px_124px]')
    : (showOutletColumn
      ? 'xl:min-w-[928px] xl:grid-cols-[minmax(220px,1.7fr)_minmax(150px,1.1fr)_minmax(140px,1fr)_96px_96px_124px]'
      : 'xl:min-w-[820px] xl:grid-cols-[minmax(260px,1.8fr)_minmax(180px,1.1fr)_116px_108px_136px]');
  // Status and featured remain mutually exclusive, as in the previous toolbar.
  const selectStatusTab = (value: string) => setFilters((current) => ({ ...current, status: value, featured: false }));
  const featuredToggle = isOwner ? (
    <button
      type="button"
      aria-pressed={filters.featured}
      title={t('ui.products.featuredToggleHint')}
      onClick={() => setFilters((current) => ({ ...current, featured: !current.featured, status: '' }))}
      className={`group inline-flex h-8.5 shrink-0 cursor-pointer items-center gap-1.5 px-2.5 text-xs font-medium outline-none sm:h-9 sm:px-3 sm:text-sm ${filters.featured ? 'vp-toolbar-trigger-active' : 'vp-toolbar-trigger'}`}
    >
      {filters.featured ? (
        <StarBoldIcon size={14} aria-hidden="true" className="text-amber-500 transition-transform duration-150 group-hover:scale-110 motion-reduce:transform-none" />
      ) : (
        <StarIcon size={14} aria-hidden="true" className="transition-transform duration-150 group-hover:scale-110 motion-reduce:transform-none" />
      )}
      <span className="tabular-nums">{t('ui.products.featuredTab', { count: featuredIds.length })}</span>
    </button>
  ) : null;

  const getInventoryState = (product: ProductData) => {
    const isTrackedPhysical = !product.requires_booking && product.product_type !== 'digital';
    const needsInventorySetup = isTrackedPhysical && product.inventoryConfigured === false;
    const isLowStock =
      isTrackedPhysical &&
      product.inventoryConfigured !== false &&
      product.availableStock !== undefined &&
      product.availableStock > 0 &&
      product.availableStock <= (product.lowStockThreshold ?? 5);
    const isOutOfStock = isTrackedPhysical && product.inventoryConfigured !== false && product.availableStock === 0;
    return { needsInventorySetup, isLowStock, isOutOfStock };
  };

  const renderAvailability = (product: ProductData, align: 'start' | 'end' = 'start') => {
    const { needsInventorySetup, isLowStock, isOutOfStock } = getInventoryState(product);
    const alignClass = align === 'end' ? 'items-end text-right' : 'items-start text-left';

    if (needsInventorySetup) {
      return canManageOutlet ? (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            setEditingProduct(product);
            setShowForm(true);
          }}
          className="-mx-2 inline-flex cursor-pointer items-center gap-1.5 rounded-full px-2 py-1 text-xs font-medium text-amber-800 transition-colors hover:bg-amber-500/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring dark:text-amber-300 dark:hover:bg-amber-500/15"
        >
          <span aria-hidden="true" className="size-1.5 shrink-0 rounded-full bg-amber-600 dark:bg-amber-400" />
          <span>{t('ui.products.inventorySetupNeeded')}</span>
        </button>
      ) : (
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-amber-800 dark:text-amber-300">
          <span aria-hidden="true" className="size-1.5 shrink-0 rounded-full bg-amber-600 dark:bg-amber-400" />
          <span>{t('ui.products.inventorySetupNeeded')}</span>
        </span>
      );
    }

    if (isOutOfStock) {
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-rose-700 dark:text-rose-300">
          <span aria-hidden="true" className="size-1.5 shrink-0 rounded-full bg-rose-600 dark:bg-rose-400" />
          <span>{t('ui.products.outOfStock')}</span>
        </span>
      );
    }

    if (isLowStock) {
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-amber-800 dark:text-amber-300">
          <span aria-hidden="true" className="size-1.5 shrink-0 rounded-full bg-amber-600 dark:bg-amber-400" />
          <span>{t('ui.products.stockCount', { count: product.availableStock, low: t('ui.products.lowStockSuffix') })}</span>
        </span>
      );
    }

    return (
      <div className={`flex flex-col gap-1 ${alignClass}`}>
        <span className="text-xs font-medium text-muted-foreground">
          {product.requires_booking
            ? product.availableSlotCount
              ? t('ui.products.futureSlots', { count: product.availableSlotCount })
              : product.fullFutureSlotCount
                ? t('ui.products.futureSlotsFull', { count: product.fullFutureSlotCount })
                : t('ui.products.noFutureSlots')
            : product.product_type === 'digital'
              ? t('ui.products.digitalAvailability')
              : t('ui.products.stockCount', { count: product.availableStock, low: '' })}
        </span>
        {product.requires_booking && !product.availableSlotCount && canManageOutlet && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              router.push(`/vendor/bookings?tab=operating-hours&productId=${product.id}&create=1`);
            }}
            className="text-[11px] font-semibold text-primary underline underline-offset-2 hover:text-primary/80"
          >
            {t('ui.products.manageSchedule')}
          </button>
        )}
      </div>
    );
  };

  const renderActionButtons = (product: ProductData) => {
    const isFeatured = featuredIds.includes(product.id);
    return (
      <>
        {isOwner && !readOnly && (
          <button
            type="button"
            disabled={togglingFeaturedId === product.id}
            onClick={(e) => {
              e.stopPropagation();
              void toggleFeatured(product.id);
            }}
            title={isFeatured ? t('ui.products.removeFromFeatured') : t('ui.products.addToFeatured')}
            aria-label={isFeatured ? t('ui.products.removeFromFeatured') : t('ui.products.addToFeatured')}
            className={`group rounded-full p-2 transition-[background-color,color,box-shadow,transform] duration-150 ease-[cubic-bezier(0.2,0,0,1)] active:scale-[0.97] motion-reduce:transform-none ${
              isFeatured
                ? 'bg-amber-100 text-amber-800 hover:bg-amber-200 dark:bg-amber-500/15 dark:text-amber-200 dark:hover:bg-amber-500/25'
                : 'text-muted-foreground hover:bg-amber-50 hover:text-amber-700 dark:hover:bg-amber-500/10 dark:hover:text-amber-200'
            }`}
          >
            {isFeatured ? (
              <StarBoldIcon size={16} className="text-amber-500 transition-transform duration-150 group-hover:scale-110 motion-reduce:transform-none" />
            ) : (
              <StarIcon size={16} className="transition-transform duration-150 group-hover:scale-110 motion-reduce:transform-none" />
            )}
          </button>
        )}
        <ShareButton compact variant="ghost" shareType="product" contentId={product.id} title={product.name} plainOnly />
        {canEditListing(product) && (
          <button
            type="button"
            onClick={() => {
              setEditingProduct(product);
              setShowForm(true);
            }}
            title={t('ui.products.editListing')}
            aria-label={t('ui.products.editListing')}
            className="group rounded-full p-2 text-muted-foreground transition-[background-color,color,box-shadow,transform] duration-150 ease-[cubic-bezier(0.2,0,0,1)] hover:bg-secondary hover:text-primary active:scale-[0.97] motion-reduce:transform-none"
          >
            <Pen2Icon size={16} className="vp-ico-tilt" />
          </button>
        )}
        {canManageOutlet && (
          <>
            {product.status === 'archived' ? (
              <button
                type="button"
                onClick={() => handleRestore(product.id)}
                title={t('ui.products.restoreListing')}
                aria-label={t('ui.products.restoreListing')}
                className="group rounded-full p-2 text-primary transition-[background-color,color,box-shadow,transform] duration-150 ease-[cubic-bezier(0.2,0,0,1)] hover:bg-secondary active:scale-[0.97] motion-reduce:transform-none"
              >
                <RestartIcon size={16} className="vp-ico-spin" />
              </button>
            ) : (
              <button
                type="button"
                onClick={() => handleDelete(product.id)}
                title={t('ui.products.archiveListing')}
                aria-label={t('ui.products.archiveListing')}
                className="group rounded-full p-2 text-muted-foreground transition-[background-color,color,box-shadow,transform] duration-150 ease-[cubic-bezier(0.2,0,0,1)] hover:bg-muted hover:text-foreground active:scale-[0.97] motion-reduce:transform-none"
              >
                <ArchiveIcon size={16} className="vp-ico-tilt" />
              </button>
            )}
          </>
        )}
      </>
    );
  };

  useEffect(() => {
    if (searchParams.get('create') !== '1' || !user) return;

    if (canManageOutlet) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setSelectedProduct(null);
      setEditingProduct(null);
      setShowForm(true);
    }

    const nextParams = new URLSearchParams(searchParams.toString());
    nextParams.delete('create');
    const nextQuery = nextParams.toString();
    router.replace(nextQuery ? `${pathname}?${nextQuery}` : pathname, { scroll: false });
  }, [canManageOutlet, pathname, router, searchParams, user]);

  // Each save sends the whole list, so saving before it has loaded would drop the other picks.
  const featuredLoadedRef = useRef(false);
  const loadFeaturedIds = useCallback(async () => {
    if (!vendorId) return;
    try {
      const res = await fetch(`/api/vendors/${vendorId}/featured-products`, { cache: 'no-store' });
      const payload = await res.json();
      if (res.ok && payload.data?.featuredProductIds) {
        setFeaturedIds(payload.data.featuredProductIds);
        featuredLoadedRef.current = true;
      }
    } catch {
      // ignore
    }
  }, [vendorId]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void loadFeaturedIds();
  }, [loadFeaturedIds]);

  async function toggleFeatured(productId: string) {
    if (!vendorId || !isOwner) return;
    if (!featuredLoadedRef.current) {
      showFeedback('error', t('ui.common.failed'));
      void loadFeaturedIds();
      return;
    }
    const isFeatured = featuredIds.includes(productId);
    if (!isFeatured && featuredIds.length >= 4) {
      showFeedback('error', t('ui.products.featuredLimitReached'));
      return;
    }

    const nextFeatured = isFeatured
      ? featuredIds.filter((id) => id !== productId)
      : [...featuredIds, productId];

    setTogglingFeaturedId(productId);
    setFeaturedIds(nextFeatured);
    setProducts((current) =>
      current.map((p) => (p.id === productId ? { ...p, is_featured: !isFeatured } : p))
    );

    try {
      const res = await fetch(`/api/vendors/${vendorId}/featured-products`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ productIds: nextFeatured }),
      });
      const payload = await res.json();
      if (!res.ok) {
        setFeaturedIds(featuredIds);
        setProducts((current) =>
          current.map((p) => (p.id === productId ? { ...p, is_featured: isFeatured } : p))
        );
        showFeedback('error', payload.error?.message || t('ui.common.failed'));
        return;
      }
      showFeedback(
        'success',
        isFeatured
          ? t('ui.products.featuredRemoved')
          : t('ui.products.featuredAdded', { count: nextFeatured.length })
      );
    } catch {
      setFeaturedIds(featuredIds);
      setProducts((current) =>
        current.map((p) => (p.id === productId ? { ...p, is_featured: isFeatured } : p))
      );
      showFeedback('error', t('ui.common.failed'));
    } finally {
      setTogglingFeaturedId(null);
    }
  }

  const [exporting, setExporting] = useState(false);
  const productsAbortRef = useRef<AbortController | null>(null);

  const listParams = useCallback(() => new URLSearchParams({
    q: filters.q,
    product_type: filters.productType,
    status: filters.status,
    outlet_id: filters.outletId,
    sort: filters.sort,
    ...(filters.featured ? { featured: 'true' } : {}),
  }), [filters]);

  const loadProducts = useCallback(async (requestedPage = pagination.page): Promise<ProductData[] | undefined> => {
    if (!vendorId) return;
    productsAbortRef.current?.abort();
    const controller = new AbortController();
    productsAbortRef.current = controller;
    setLoading(true); setError('');
    try {
      const params = listParams();
      params.set('page', String(requestedPage));
      params.set('pageSize', '10');
      const response = await fetch(`/api/vendors/${vendorId}/products?${params}`, { cache: 'no-store', signal: controller.signal });
      const payload = await response.json();
      if (controller.signal.aborted) return;
      if (!response.ok) { setError(payload.error?.message || t('ui.products.loadFailed')); setLoading(false); return; }
      setProducts(payload.data?.items || []);
      // Also refresh the open listing: a realtime reload can replace the request that was meant to.
      setSelectedProduct((open) => open && ((payload.data?.items as ProductData[] | undefined)?.find((item) => item.id === open.id) ?? open));
      setServerStats(payload.data?.stats || null);
      if (typeof payload.data?.outletCount === 'number') setServerOutletCount(payload.data.outletCount);
      setPagination(payload.data?.pagination || { page: requestedPage, pageSize: 10, total: 0, totalPages: 1 });
      setLoading(false);
      return payload.data?.items || [];
    } catch {
      if (controller.signal.aborted) return;
      setError(t('ui.products.loadFailed'));
      setLoading(false);
    }
  }, [listParams, pagination.page, t, vendorId]);

  /** Keeps the listing open after a stock or option change; it closes only when it left this list page. */
  async function refreshSelectedProduct(current: ProductData) {
    const items = await loadProducts(pagination.page);
    if (items) setSelectedProduct(items.find((item) => item.id === current.id) ?? null);
  }

  useEffect(() => {
    if (!vendorId) return;
    fetch(`/api/vendors/${vendorId}/outlets?page=1&pageSize=100`, { cache: 'no-store' }).then((response) => response.json()).then((payload) => setOutlets(payload.data?.items || payload.data || []));
  }, [vendorId]);

  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => { setSelectedIds([]); setAllFilteredSelected(false); loadProducts(1); return () => { productsAbortRef.current?.abort(); }; }, [filters, vendorId]); // eslint-disable-line react-hooks/exhaustive-deps

  // Realtime `in` filters accept at most 100 values, matching the outlet fetch above.
  const outletFilter = useMemo(() => outlets.slice(0, 100).map((outlet) => outlet.id).join(','), [outlets]);

  useEffect(() => {
    if (!vendorId || !outletFilter) return;
    // Scoped to this vendor's outlets: an unfiltered inventory subscription
    // reloaded this page for every stock change on the platform.
    const channel = supabase
      .channel(`vendor-inventory-${vendorId}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'inventory', filter: `outlet_id=in.(${outletFilter})` }, () => { void loadProducts(pagination.page); })
      .subscribe();
    return () => { void supabase.removeChannel(channel); };
  }, [vendorId, supabase, loadProducts, pagination.page, outletFilter]);

  async function handleDelete(productId: string) {
    if (!vendorId || !(await confirm(t('ui.products.archiveConfirm')))) return;
    try {
      const response = await fetch(`/api/vendors/${vendorId}/products/${productId}`, { method: 'DELETE' });
      if (!response.ok) { const payload = await response.json(); const message = payload.error?.code === 'SHARED_LISTING' ? t('ui.products.sharedListing') : payload.error?.message || t('ui.products.archiveFailed'); setError(message); showFeedback('error', message); return; }
      showFeedback('success', t('ui.products.archived'));
      setSelectedProduct(null); loadProducts(pagination.page);
    } catch { setError(t('ui.products.archiveFailed')); showFeedback('error', t('ui.products.archiveTryAgain')); }
  }

  async function handleRestore(productId: string) {
    if (!vendorId) return;
    try {
      const response = await fetch(`/api/vendors/${vendorId}/products/${productId}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ status: 'active' }) });
      if (!response.ok) { const payload = await response.json(); const message = payload.error?.message || t('ui.products.restoreFailed'); setError(message); showFeedback('error', message); return; }
      showFeedback('success', t('ui.products.restored'));
      setSelectedProduct(null); loadProducts(pagination.page);
    } catch { setError(t('ui.products.restoreFailed')); showFeedback('error', t('ui.products.restoreTryAgain')); }
  }

  async function copyProductId(productId: string) {
    try {
      await navigator.clipboard.writeText(productId);
      setCopiedProductId(productId);
      window.setTimeout(() => setCopiedProductId((current) => current === productId ? null : current), 1600);
    } catch {
      setError(t('ui.products.copyFailed'));
    }
  }

  const pageIds = products.map((product) => product.id);
  const selectedOnPageCount = pageIds.filter((id) => selectedIds.includes(id)).length;
  const allOnPageSelected = pageIds.length > 0 && selectedOnPageCount === pageIds.length;
  const someOnPageSelected = selectedOnPageCount > 0 && !allOnPageSelected;

  function toggleSelectCurrentPage() {
    setAllFilteredSelected(false);
    if (allOnPageSelected) {
      setSelectedIds((current) => current.filter((id) => !pageIds.includes(id)));
    } else {
      setSelectedIds((current) => [...new Set([...current, ...pageIds])]);
    }
  }

  function toggleSelected(productId: string) {
    setAllFilteredSelected(false);
    setSelectedIds((current) => current.includes(productId) ? current.filter((id) => id !== productId) : [...current, productId]);
  }

  async function applyBatch(action: string) {
    if (!vendorId) return;
    setBatchBusy(true); setBatchMessage('');
    let response: Response;
    let payload;
    try {
      response = await fetch(`/api/vendors/${vendorId}/batch`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ entity: 'products', action, ids: selectedIds, selectAllFiltered: allFilteredSelected, filters: { q: filters.q, productType: filters.productType, status: filters.status, outletId: filters.outletId } }) });
      payload = await response.json();
    } catch {
      setError(t('ui.common.batchFailed'));
      return;
    } finally {
      setBatchBusy(false);
    }
    if (!response.ok) { setError(payload.error?.message || t('ui.common.batchFailed')); return; }
    setBatchMessage(payload.data?.skipped
      ? t('ui.products.batchSummarySkipped', { updated: payload.data.updated, skipped: payload.data.skipped })
      : t('ui.products.batchSummary', { count: payload.data?.updated || 0 }));
    setSelectedIds([]); setAllFilteredSelected(false); loadProducts(1);
  }

  const stats = useMemo(() => {
    const active = serverStats?.active ?? products.filter((p) => p.status === 'active').length;
    const inactive = serverStats?.inactive ?? products.filter((p) => p.status === 'inactive').length;
    const archived = serverStats?.archived ?? products.filter((p) => p.status === 'archived').length;
    const attention = serverStats?.needsAttention ?? products.filter(
      (p) => !p.requires_booking && (p.product_type !== 'digital' && (p.inventoryConfigured === false || (p.inventoryConfigured && p.availableStock !== undefined && p.availableStock <= (p.lowStockThreshold ?? 5))))
    ).length;
    const total = serverStats ? serverStats.active + serverStats.inactive + serverStats.archived : pagination.total;
    return {
      total,
      active,
      inactive,
      attention,
      archived,
      outletCount,
    };
  }, [serverStats, products, pagination.total, outletCount]);

  async function handleExportProducts() {
    if (!vendorId || !products.length || exporting) return;
    const columns: CsvColumn<ProductData>[] = [
      { header: t('ui.products.csv.id'), accessor: (p) => p.display_id || p.id },
      { header: t('ui.products.csv.name'), accessor: (p) => p.name },
      { header: t('ui.products.csv.type'), accessor: (p) => typeLabel(p.product_type, t) },
      { header: t('ui.products.csv.outlet'), accessor: (p) => p.outlet?.name || '' },
      { header: t('ui.products.csv.price'), accessor: (p) => Number(p.base_price).toFixed(2) },
      { header: t('ui.products.csv.stock'), accessor: (p) => p.requires_booking ? t('ui.products.csv.booking') : p.product_type === 'digital' ? t('ui.products.csv.digital') : p.inventoryConfigured === false ? t('ui.products.inventorySetupNeeded') : String(p.availableStock ?? 0) },
      { header: t('ui.products.csv.status'), accessor: (p) => t(`ui.status.${listingDisplayStatus(p)}`) },
    ];
    setExporting(true);
    try {
      exportToCsv(`products-${getMalaysiaTodayDate()}`, columns, await fetchAllPages<ProductData>(`/api/vendors/${vendorId}/products`, listParams()));
    } catch {
      showFeedback('error', t('actions.exportFailed'));
    } finally {
      setExporting(false);
    }
  }

  const hasFilters = Boolean(filters.q || filters.productType || filters.status || filters.outletId || filters.featured);
  function clearFilters() { setFilters({ q: '', productType: '', status: '', outletId: '', sort: 'newest', featured: false }); }

  return (
    <div className="space-y-7">
      {selectedProduct ? <div key={selectedProduct.id} className="vp-panel-enter"><ProductDetailsPage
        key={selectedProduct.id}
        product={selectedProduct}
        vendorId={vendorId || ''}
        canManageOutlet={canManageOutlet}
        canEditListing={canEditListing(selectedProduct)}
        canEditType={isOwner && !readOnly}
        canViewDetails={canViewProductDetails}
        productTypeLabel={typeLabel(selectedProduct.product_type, t)}
        productImageKind={imageKind(selectedProduct.product_type)}
        outletFallback={scopedOutlet}
        outlets={selectedProduct.outlets}
        copiedProductId={copiedProductId}
        onCopyProductId={copyProductId}
        onBack={() => setSelectedProduct(null)}
        onEdit={() => { setEditingProduct(selectedProduct); setShowForm(true); }}
        onUpdate={() => { void refreshSelectedProduct(selectedProduct); }}
      /></div> : <div className="vp-panel-enter space-y-7">
      <VendorPageHeader
        title={t('ui.products.title')}
        description={isOwner ? t('ui.products.ownerHeaderDescription') : outletCount > 1 ? t('shell.managedOutlets', { count: outletCount }) : (
          <span className="inline-flex flex-wrap items-center gap-1.5">
            <span>{t('ui.products.assignedOutlet')}</span>
            <span aria-hidden="true" className="text-muted-foreground/60">·</span>
            <span className="font-medium text-foreground">{outletShortName(user?.activeOutletName || scopedOutlet?.name)}</span>
          </span>
        )}
        actions={<>
          <button
            type="button"
            onClick={() => void handleExportProducts()}
            disabled={loading || exporting || !products.length}
            aria-label={t('ui.common.exportCsv')}
            title={t('ui.common.exportCsv')}
            className="vp-btn-secondary group inline-flex size-9 cursor-pointer items-center justify-center p-0 text-xs font-semibold outline-none sm:min-h-10 sm:w-auto sm:gap-2 sm:px-4 sm:py-2 sm:text-sm"
          >
            <DownloadMinimalisticIcon size={16} aria-hidden="true" className="vp-ico-down" />
            <span className="hidden sm:inline">{t('ui.common.exportCsv')}</span>
          </button>
          {canManageOutlet && (
            <button
              type="button"
              onClick={() => { setEditingProduct(null); setShowForm(true); }}
              className="vp-btn-primary group inline-flex h-9 cursor-pointer items-center justify-center gap-1.5 px-3 text-xs font-semibold outline-none sm:min-h-10 sm:gap-2 sm:px-4 sm:py-2 sm:text-sm"
            >
              <AddCircleIcon size={16} aria-hidden="true" className="vp-ico-plus" /> {t('ui.products.addListing')}
            </button>
          )}
        </>}
      />

      {isOwner && !canManageOutlet && (
        <aside
          role="note"
          aria-labelledby="products-owner-scope-title"
          className="vp-stage-tint flex flex-col gap-3 rounded-[20px] px-5 py-4 text-sm sm:flex-row sm:items-center sm:justify-between"
        >
          <div className="min-w-0">
            <p id="products-owner-scope-title" className="font-semibold text-foreground">{t('ui.products.ownerReadOnlyBannerTitle')}</p>
            <p className="mt-0.5 text-xs leading-5 text-muted-foreground">{t('ui.products.ownerReadOnlyBannerBody')}</p>
          </div>
          <Link
            href="/vendor/outlets"
            className="vp-btn-secondary inline-flex min-h-10 shrink-0 items-center justify-center px-4 py-2 text-xs font-semibold outline-none"
          >
            {t('ui.products.manageOutletsCta')}
          </Link>
        </aside>
      )}

      {(stats.attention > 0 || stats.outletCount > 1) && (
        <VendorMetricStrip
          ariaLabel={t('ui.products.title')}
          items={[
            {
              key: 'attention',
              label: t('ui.products.attentionNeeded'),
              value: stats.attention,
              tone: stats.attention > 0 ? 'warning' : 'default',
            },
            ...(stats.outletCount > 1
              ? [{
                key: 'outlets',
                label: t('ui.products.outletsManaged'),
                value: stats.outletCount,
              }]
              : []),
          ]}
        />
      )}

      {canManageOutlet && <BatchActionBar dock selectedCount={selectedIds.length} total={pagination.total} allFilteredSelected={allFilteredSelected} onSelectAllFiltered={() => { setAllFilteredSelected(true); setSelectedIds(products.map((product) => product.id)); }} onClear={() => { setSelectedIds([]); setAllFilteredSelected(false); setBatchMessage(''); }} onApply={applyBatch} actions={[{ value: 'archive', label: t('ui.products.archiveSelected') }, { value: 'restore', label: t('ui.products.restoreSelected') }]} busy={batchBusy} message={batchMessage} />}
      {error && <div className="rounded-xl border border-red-200 dark:border-red-500/30 bg-red-50 dark:bg-red-500/10 px-4 py-3 text-sm text-red-700 dark:text-red-200">{error}</div>}
      <section className="min-w-0">
        <VendorListFilters
          embedded
          tabs={{
            ariaLabel: t('ui.products.statusFilter'),
            value: filters.status,
            onChange: selectStatusTab,
            options: [
              { value: '', label: t('ui.products.allStatuses'), count: stats.total },
              { value: 'active', label: t('ui.status.active'), count: stats.active },
              { value: 'inactive', label: t('ui.status.inactive'), count: stats.inactive },
              { value: 'archived', label: t('ui.status.archived'), count: stats.archived },
            ],
          }}
          query={filters.q}
          onQueryChange={(value) => setFilters((current) => ({ ...current, q: value }))}
          placeholder={t('ui.products.searchPlaceholder')}
          sort={filters.sort}
          defaultSort="newest"
          sortOptions={SORT_OPTIONS.map((option) => ({ value: option.value, label: t(option.label) }))}
          onSortChange={(sort) => setFilters((current) => ({ ...current, sort }))}
          chips={[
            ...(filters.productType ? [{ key: 'type', label: typeLabel(filters.productType, t), onRemove: () => setFilters((current) => ({ ...current, productType: '' })) }] : []),
            ...(filters.outletId ? [{ key: 'outlet', label: outlets.find((outlet) => outlet.id === filters.outletId)?.name ?? filters.outletId, onRemove: () => setFilters((current) => ({ ...current, outletId: '' })) }] : []),
            ...(filters.featured ? [{ key: 'featured', label: t('ui.products.featuredTab', { count: featuredIds.length }), onRemove: () => setFilters((current) => ({ ...current, featured: false })) }] : []),
          ]}
          onClearAll={clearFilters}
          drawerTitle={t('ui.listFilters.drawerTitle')}
          trailing={featuredToggle}
        >
          <label className="block space-y-2 text-xs font-semibold text-foreground">
            <span>{t('ui.listFilters.kind')}</span>
            <select value={filters.productType} onChange={(event) => setFilters((current) => ({ ...current, productType: event.target.value }))} className="vp-filter-field font-normal outline-none">
              <option value="">{t('ui.products.allTypes')}</option>
              {TYPE_OPTIONS.map((option) => <option key={option.value} value={option.value}>{t(option.label)}</option>)}
            </select>
          </label>
          {isOwner && showOutletColumn && (
            <label className="block space-y-2 text-xs font-semibold text-foreground">
              <span>{t('ui.products.outletColumn')}</span>
              <select value={filters.outletId} onChange={(event) => setFilters((current) => ({ ...current, outletId: event.target.value }))} className="vp-filter-field font-normal outline-none">
                <option value="">{t('ui.products.allOutlets')}</option>
                {outlets.map((outlet) => <option key={outlet.id} value={outlet.id}>{outletShortName(outlet.name)} · {outlet.city || outlet.state || 'Malaysia'}</option>)}
              </select>
            </label>
          )}
        </VendorListFilters>
        {loading ? (
          <div className="grid gap-3 py-3 sm:grid-cols-2 xl:grid-cols-1 xl:gap-3 xl:p-5">
            {Array.from({ length: 6 }).map((_, index) => (
              <div key={index} className="h-36 animate-pulse rounded-2xl bg-muted xl:h-20 xl:rounded-xl" />
            ))}
          </div>
        ) : products.length === 0 ? (
          <div className="px-6 py-16 text-center text-muted-foreground">
            <BoxMinimalisticIcon className="mx-auto mb-3 opacity-30" size={34} />
            <p className="text-sm">{hasFilters ? t('ui.products.noMatches') : t('ui.products.empty')}</p>
            {hasFilters && (
              <button type="button" onClick={clearFilters} className="mt-3 text-sm font-semibold text-primary hover:underline">
                {t('ui.common.clearFilters')}
              </button>
            )}
          </div>
        ) : (
          <>
            {canManageOutlet && (
              <MobilePageSelectionBar
                checked={allOnPageSelected}
                indeterminate={someOnPageSelected}
                onChange={() => toggleSelectCurrentPage()}
                label={t('ui.products.selectCurrentPage')}
                selectedCount={selectedOnPageCount}
                pageCount={products.length}
              />
            )}

            {/* Mobile (< 640px: 1-col) & Tablet (640px-1279px: 2-col) card grid */}
            <div data-mobile-product-list className="grid gap-3 py-3 sm:grid-cols-2 xl:hidden">
              {products.map((product) => {
                const isSelected = selectedIds.includes(product.id);
                const isFeatured = featuredIds.includes(product.id);
                const handleCardClick = (event: React.MouseEvent<HTMLElement>) => {
                  if ((event.target as HTMLElement).closest('button, a, input, select, textarea, label')) return;
                  setSelectedProduct(product);
                };

                return (
                  <VendorMobileRecordCard
                    key={product.id}
                    onClick={handleCardClick}
                    className={
                      isSelected
                        ? 'cursor-pointer border-primary/35 bg-primary/[0.025] dark:bg-primary/[0.06]'
                        : 'cursor-pointer hover:border-foreground/15'
                    }
                    header={
                      <div className="flex items-start gap-2.5">
                        {canManageOutlet && (
                          <label
                            onClick={(e) => e.stopPropagation()}
                            className="-ml-1.5 -mt-1 flex size-9 shrink-0 cursor-pointer items-center justify-center rounded-lg hover:bg-muted/60"
                          >
                            <input
                              type="checkbox"
                              checked={isSelected}
                              onChange={() => toggleSelected(product.id)}
                              aria-label={t('ui.products.selectListing', { name: product.name })}
                            />
                          </label>
                        )}
                        <CompactThumbnail
                          src={productImageUrl(product.cover_url)}
                          alt={product.name}
                          kind={imageKind(product.product_type)}
                        />
                        <div className="min-w-0 flex-1">
                          <button
                            type="button"
                            onClick={() => setSelectedProduct(product)}
                            className="line-clamp-2 text-left text-[14.5px] font-semibold leading-snug text-foreground transition-colors hover:text-primary"
                          >
                            {product.name}
                          </button>
                          <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
                            <span className="truncate">
                              {typeLabel(product.product_type, t)}
                              {product.requires_booking ? ` ${t('ui.products.bookingRequired')}` : ''}
                            </span>
                            {product.rating !== undefined && product.rating > 0 ? (
                              <span className="inline-flex items-center gap-1 text-[11px] font-medium tabular-nums text-foreground/80 dark:text-foreground/85">
                                <StarBoldIcon size={11} className="text-amber-500" />
                                {product.rating.toFixed(1)}
                                <span className="text-[10px] font-normal text-muted-foreground">({product.reviews})</span>
                              </span>
                            ) : null}
                          </div>
                          <div className="mt-1.5 empty:hidden"><ListingUpdateBadge update={product.listing_update} /></div>
                          {product.review_note && listingDisplayStatus(product) !== product.status && (
                            <p className="mt-1 line-clamp-2 text-xs text-amber-800 dark:text-amber-300">{t('ui.products.reviewNote', { note: product.review_note })}</p>
                          )}
                          {isFeatured && (
                            <div className="mt-1.5">
                              <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/[0.08] px-2 py-0.5 text-[10px] font-semibold text-amber-800/90 ring-1 ring-inset ring-amber-600/15 dark:bg-amber-400/10 dark:text-amber-200 dark:ring-amber-400/20">
                                <StarBoldIcon size={10} className="text-amber-500" />
                                {t('ui.products.featuredBadge')}
                              </span>
                            </div>
                          )}
                        </div>
                      </div>
                    }
                    footer={
                      <div className="flex items-center justify-between gap-2">
                        <StatusBadge status={listingDisplayStatus(product)} />
                        <div className="-mr-1.5 flex items-center gap-0.5 [&_button]:inline-flex [&_button]:min-h-9 [&_button]:min-w-9 [&_button]:items-center [&_button]:justify-center">
                          {renderActionButtons(product)}
                        </div>
                      </div>
                    }
                  >
                    <div className="flex items-center justify-between gap-3">
                      <span className="whitespace-nowrap text-[15px] font-semibold tabular-nums text-foreground">
                        {toRM(Number(product.base_price))}
                      </span>
                      <div className="min-w-0">{renderAvailability(product, 'end')}</div>
                    </div>

                    {showOutletColumn && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setViewingOutletsProduct(product);
                        }}
                        className="flex w-full items-center justify-between gap-2 rounded-xl bg-[var(--vp-soft,#f3f4f6)] px-3 py-2 text-left text-xs transition-colors hover:bg-muted dark:bg-white/[0.04] dark:hover:bg-white/[0.08]"
                        title={
                          product.outlets && product.outlets.length > 1
                            ? t('ui.products.clickToViewAllOutlets', { count: product.outlets.length })
                            : undefined
                        }
                      >
                        <div className="min-w-0 flex-1">
                          {product.outlets && product.outlets.length > 1 ? (
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-800 dark:bg-emerald-500/15 dark:text-emerald-200">
                                <Shop2Icon size={11} className="text-emerald-700 dark:text-emerald-200" />
                                {product.outlets.length === outlets.length && outlets.length > 1
                                  ? t('ui.products.allOutletsAvailable', { count: product.outlets.length })
                                  : t('ui.products.multiOutletAvailable', { count: product.outlets.length })}
                              </span>
                              <span className="truncate text-[11px] font-medium text-muted-foreground">
                                {product.outlets.map((o) => o.short_name || o.name).join(' · ')}
                              </span>
                            </div>
                          ) : (
                            <div className="flex items-center gap-1.5">
                              <MapPointIcon size={13} className="shrink-0 text-muted-foreground" />
                              <span className="truncate font-medium text-foreground">
                                {outletShortName(product.outlet?.name || user?.activeOutletName)}
                              </span>
                              {outletLocation(product.outlet?.city, product.outlet?.state) && (
                                <span className="truncate text-[11px] text-muted-foreground">
                                  · {outletLocation(product.outlet?.city, product.outlet?.state)}
                                </span>
                              )}
                            </div>
                          )}
                        </div>
                      </button>
                    )}
                  </VendorMobileRecordCard>
                );
              })}
            </div>

            {/* Desktop (>= 1280px) data table */}
            <div className="hidden overflow-x-auto xl:block">
              <div className={`grid ${tableGridClass} items-center gap-4 border-b border-border bg-transparent px-2 py-3 text-[11px] font-semibold uppercase tracking-[0.06em] text-muted-foreground`}>
                {canManageOutlet && (
                  <PageSelectionCheckbox
                    checked={allOnPageSelected}
                    indeterminate={someOnPageSelected}
                    onChange={() => toggleSelectCurrentPage()}
                    ariaLabel={t('ui.products.selectCurrentPage')}
                  />
                )}
                <span>{t('ui.products.listingColumn')}</span>
                {showOutletColumn && <span>{isOwner ? t('ui.products.outletColumn') : t('ui.products.assignedOutlet')}</span>}
                <span>{t('ui.products.availabilityColumn')}</span>
                <span className="text-right">{t('ui.products.priceColumn')}</span>
                <span>{t('ui.products.statusColumn')}</span>
                <span className="text-right">{t('ui.products.actionColumn')}</span>
              </div>
              <div className="divide-y divide-border">
                {products.map((product) => (
                  <article
                    key={product.id}
                    onClick={(event) => {
                      if ((event.target as HTMLElement).closest('button, a, input, select, textarea, label')) return;
                      setSelectedProduct(product);
                    }}
                    className={`group vp-row-interactive grid cursor-pointer items-center gap-4 px-2 py-4.5 ${tableGridClass}`}
                  >
                    {canManageOutlet && (
                      <div>
                        <input
                          type="checkbox"
                          checked={selectedIds.includes(product.id)}
                          onChange={() => toggleSelected(product.id)}
                          aria-label={t('ui.products.selectListing', { name: product.name })}
                        />
                      </div>
                    )}

                    {/* LISTING column: Thumbnail + Name + Type/Booking + Ratings */}
                    <div className="flex min-w-0 items-center gap-3.5">
                      <CompactThumbnail src={productImageUrl(product.cover_url)} alt={product.name} kind={imageKind(product.product_type)} />
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <button type="button" onClick={() => setSelectedProduct(product)} className="line-clamp-2 text-left text-sm font-semibold leading-5 text-foreground transition-colors hover:text-primary">
                            {product.name}
                          </button>
                          {featuredIds.includes(product.id) && (
                            <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/[0.08] px-2 py-0.5 text-[10px] font-semibold text-amber-800/90 ring-1 ring-inset ring-amber-600/15 dark:bg-amber-400/10 dark:text-amber-200 dark:ring-amber-400/20">
                              <StarBoldIcon size={10} className="text-amber-500" />
                              {t('ui.products.featuredBadge')}
                            </span>
                          )}
                        </div>
                        <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                          <span className="truncate">
                            {typeLabel(product.product_type, t)}{product.requires_booking ? ` ${t('ui.products.bookingRequired')}` : ''}
                          </span>
                          {product.rating !== undefined && product.rating > 0 ? (
                            <span className="inline-flex items-center gap-1 text-[11px] font-medium tabular-nums text-foreground/80 dark:text-foreground/85">
                              <StarBoldIcon size={11} className="text-amber-500" />
                              {product.rating.toFixed(1)}
                              <span className="text-[10px] font-normal text-muted-foreground">({product.reviews})</span>
                            </span>
                          ) : null}
                        </div>
                        <div className="mt-1.5 empty:hidden"><ListingUpdateBadge update={product.listing_update} /></div>
                        {product.review_note && listingDisplayStatus(product) !== product.status && (
                          <p className="mt-1 line-clamp-2 text-xs text-amber-800 dark:text-amber-300">{t('ui.products.reviewNote', { note: product.review_note })}</p>
                        )}
                      </div>
                    </div>

                    {/* OUTLET column: only shown when vendor has multiple outlets */}
                    {showOutletColumn && (
                      <div className="min-w-0 text-xs text-muted-foreground">
                        {product.outlets && product.outlets.length > 1 ? (
                          <button
                            type="button"
                            onClick={() => setViewingOutletsProduct(product)}
                            className="group/outlets -m-1.5 w-full max-w-[230px] rounded-xl p-1.5 text-left transition hover:bg-emerald-50/70 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary/20 dark:hover:bg-emerald-500/10"
                            title={t('ui.products.clickToViewAllOutlets', { count: product.outlets.length })}
                          >
                            <div className="flex items-center gap-1.5">
                              <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-800 transition-colors group-hover/outlets:bg-emerald-100 dark:bg-emerald-500/10 dark:text-emerald-200 dark:group-hover/outlets:bg-emerald-500/20">
                                <Shop2Icon size={11} className="text-emerald-700 dark:text-emerald-200" />
                                {product.outlets.length === outlets.length && outlets.length > 1
                                  ? t('ui.products.allOutletsAvailable', { count: product.outlets.length })
                                  : t('ui.products.multiOutletAvailable', { count: product.outlets.length })}
                              </span>
                            </div>
                            <span className="mt-1 block truncate font-medium text-foreground transition-colors group-hover/outlets:text-primary" title={product.outlets.map((o) => o.short_name || o.name).join(', ')}>
                              {product.outlets.map((o) => o.short_name || o.name).join(' · ')}
                            </span>
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setViewingOutletsProduct(product)}
                            className="group/outlets -m-1.5 w-full max-w-[230px] rounded-xl p-1.5 text-left transition hover:bg-muted focus:outline-none focus-visible:ring-2 focus-visible:ring-primary/20 dark:hover:bg-muted/50"
                          >
                            <span className="block truncate font-medium text-foreground transition-colors group-hover/outlets:text-primary">{outletShortName(product.outlet?.name || user?.activeOutletName)}</span>
                            <span className="mt-0.5 block truncate text-[11px] text-muted-foreground">{outletLocation(product.outlet?.city, product.outlet?.state)}</span>
                          </button>
                        )}
                      </div>
                    )}

                    {/* AVAILABILITY column: Inventory / Booking slots */}
                    <div className="min-w-0 text-xs">{renderAvailability(product, 'start')}</div>

                    {/* PRICE column: Right-aligned tabular amount */}
                    <div className="min-w-0 text-right">
                      <span className="block whitespace-nowrap text-sm font-semibold tabular-nums text-foreground">
                        {toRM(Number(product.base_price))}
                      </span>
                    </div>

                    {/* STATUS column: StatusBadge */}
                    <div className="flex items-center justify-start">
                      <StatusBadge status={listingDisplayStatus(product)} />
                    </div>

                    {/* ACTION column: Star toggle (featured on storefront), Share, Edit, Archive/Restore */}
                    <div className="flex items-center justify-end gap-0.5 [&_button]:inline-flex [&_button]:min-h-10 [&_button]:min-w-10 [&_button]:items-center [&_button]:justify-center">
                      {renderActionButtons(product)}
                    </div>
                  </article>
                ))}
              </div>
            </div>
            <SharedPagination currentPage={pagination.page} totalPages={pagination.totalPages} totalItems={pagination.total} pageSize={pagination.pageSize} onPageChange={(page) => { setPagination((current) => ({ ...current, page })); loadProducts(page); }} className="mt-0 border-t border-border px-0 py-3" />
          </>
        )}
      </section>
      </div>}

      {/* Covered Outlets Modal */}
      {viewingOutletsProduct && (
        <div
          className="vp-scrim-in fixed inset-0 z-[60] flex items-center justify-center bg-slate-950/35 p-4 backdrop-blur-[2px] dark:bg-black/60"
          onClick={(event) => { if (event.target === event.currentTarget) setViewingOutletsProduct(null); }}
        >
          <div role="dialog" aria-modal="true" className="vp-sheet-up-in w-full max-w-lg overflow-hidden rounded-[24px] border border-border bg-card shadow-[0_24px_60px_-18px_rgba(15,23,42,0.22)] dark:shadow-2xl">
            <div className="flex items-center justify-between border-b border-border bg-muted px-6 py-4 dark:bg-muted/50">
              <div className="flex items-center gap-2.5">
                <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-emerald-100 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-200">
                  <Shop2Icon size={18} />
                </div>
                <div>
                  <h3 className="text-base font-bold text-foreground">
                    {t('ui.products.coveredOutletsTitle', {
                      count: viewingOutletsProduct.outlets?.length || 1,
                    })}
                  </h3>
                  <p className="text-xs text-muted-foreground line-clamp-1">{viewingOutletsProduct.name}</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setViewingOutletsProduct(null)}
                aria-label={t('ui.products.closeOutletsModal')}
                className="vp-btn-secondary group inline-flex size-9 cursor-pointer items-center justify-center outline-none"
              >
                <CloseIcon size={17} className="vp-ico-close" />
              </button>
            </div>

            <div className="max-h-[60vh] space-y-3 overflow-y-auto p-6">
              <p className="text-xs text-muted-foreground">
                {t('ui.products.coveredOutletsDesc')}
              </p>

              <div className="space-y-2">
                {(() => {
                  const displayOutlets = viewingOutletsProduct.outlets && viewingOutletsProduct.outlets.length > 0
                    ? viewingOutletsProduct.outlets
                    : viewingOutletsProduct.outlet
                    ? [{
                        id: viewingOutletsProduct.outlet.id || viewingOutletsProduct.outlet_id,
                        name: viewingOutletsProduct.outlet.name || '',
                        short_name: viewingOutletsProduct.outlet.name || '',
                        city: viewingOutletsProduct.outlet.city || null,
                        state: viewingOutletsProduct.outlet.state || null,
                      }]
                    : outlets.filter((o) => o.id === viewingOutletsProduct.outlet_id);

                  if (displayOutlets.length === 0) {
                    return (
                      <div className="vp-stage-tint rounded-[16px] p-4 text-center text-xs text-muted-foreground">
                        {outletShortName(viewingOutletsProduct.outlet?.name || user?.activeOutletName)}
                      </div>
                    );
                  }

                  return displayOutlets.map((outlet, idx) => (
                    <div
                      key={outlet.id || idx}
                      className="vp-stage-tint vp-row-interactive flex items-start justify-between gap-3 rounded-[16px] p-3.5"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="text-sm font-semibold text-foreground">
                            {outlet.name}
                          </span>
                        </div>
                        <div className="mt-1 flex items-center gap-1.5 text-xs text-muted-foreground">
                          <MapPointIcon size={13} className="shrink-0 text-muted-foreground" />
                          <span>{outletLocation(outlet.city ?? undefined, outlet.state ?? undefined)}</span>
                        </div>
                      </div>
                      <span className="shrink-0 rounded-full bg-emerald-500/10 px-2.5 py-0.5 font-mono text-xs font-semibold text-emerald-700 dark:text-emerald-200">
                        {outletIdLabel(outlet.id)}
                      </span>
                    </div>
                  ));
                })()}
              </div>
            </div>

            <div className="flex justify-end border-t border-border bg-muted px-6 py-3.5 dark:bg-muted/40">
              <button
                type="button"
                onClick={() => setViewingOutletsProduct(null)}
                className="vp-btn-primary cursor-pointer px-4 py-2 text-xs font-semibold outline-none"
              >
                {t('ui.products.closeOutletsModal')}
              </button>
            </div>
          </div>
        </div>
      )}

      {(canManageOutlet ? showForm || editingProduct : isOwner && editingProduct) && vendorId && (
        <div
          className="vp-scrim-in fixed inset-0 z-[70] flex items-end justify-end bg-slate-950/35 backdrop-blur-[2px] sm:items-stretch dark:bg-black/55"
          onClick={(event) => { if (event.target === event.currentTarget) { setShowForm(false); setEditingProduct(null); } }}
        >
          <div className="vp-drawer-right-in flex max-h-[92dvh] w-full max-w-2xl flex-col overflow-hidden rounded-t-[24px] border border-border bg-card shadow-[-12px_0_40px_-14px_rgba(15,23,42,0.18)] sm:h-dvh sm:max-h-dvh sm:rounded-none sm:rounded-l-[24px] dark:shadow-2xl">
            <ProductForm vendorId={vendorId} contentOnly={isOwner} outletIds={isOwner ? undefined : user?.activeOutletIds} initialData={formProduct ? { id: formProduct.id, reviewStatus: formProduct.review_status, listingStatus: formProduct.status, soldElsewhere: formProduct.sold_elsewhere, outletPrices: formProduct.outlets?.filter((outlet) => outlet.price !== undefined), updateVersion: isOpenListingVersion(formProduct.listing_update) ? formProduct.listing_update?.updated_at : null, outletId: formProduct.outlet_id, categoryId: formProduct.category_id || undefined, name: formProduct.name, description: formProduct.description || undefined, productType: formProduct.product_type as 'product' | 'activity' | 'experience' | 'food' | 'digital' | 'service', basePrice: formProduct.base_price, requiresBooking: formProduct.requires_booking, ticketEntryPolicy: formProduct.ticket_entry_policy ?? 'single_entry', ticketEntryLimit: formProduct.ticket_entry_limit ?? 1, ticketValidityDays: formProduct.ticket_validity_days ?? undefined, coverUrl: productImageUrl(formProduct.cover_url) || undefined, tags: formProduct.tags || undefined, typeSlugs: formProduct.type_slugs ?? [], submissionMode: 'review', gallery: formProduct.media_assets?.map((media) => ({ url: media.url, alt: media.alt_text || undefined })), availableStock: formProduct.inventoryConfigured && (formProduct.outlets_count ?? 1) <= 1 && (formProduct.variants ?? []).filter((variant) => variant.is_active !== false).length === 1 ? formProduct.availableStock : undefined, lowStockThreshold: formProduct.inventoryConfigured && (formProduct.outlets_count ?? 1) <= 1 && (formProduct.variants ?? []).filter((variant) => variant.is_active !== false).length === 1 ? formProduct.lowStockThreshold : undefined, inventoryConfigured: formProduct.inventoryConfigured, inventorySetupSingleEntry: (formProduct.variants ?? []).filter((variant) => variant.is_active !== false).length <= 1 && (formProduct.outlets_count ?? 1) <= 1, defaultCapacity: formProduct.default_capacity || undefined, digitalAssetUrl: formProduct.digital_asset_url || undefined, digitalAssetName: formProduct.digital_asset_name || undefined, digitalAssetType: formProduct.digital_asset_type || undefined, digitalAssetSize: formProduct.digital_asset_size || undefined } : undefined} approved={approvedListing} onSuccess={() => { setShowForm(false); setEditingProduct(null); setSelectedProduct(null); loadProducts(pagination.page); }} onClose={() => { setShowForm(false); setEditingProduct(null); }} />
          </div>
        </div>
      )}
    </div>
  );
}
