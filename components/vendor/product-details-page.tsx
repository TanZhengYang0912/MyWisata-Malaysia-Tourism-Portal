'use client';

import { useEffect, useRef, useState } from 'react';
import { ArrowLeftIcon } from '@solar-icons/react/linear/arrow-left';
import { CheckIcon } from '@solar-icons/react/linear/check';
import { CopyIcon } from '@solar-icons/react/linear/copy';
import { MapPointIcon } from '@solar-icons/react/linear/map-point';
import { Pen2Icon } from '@solar-icons/react/linear/pen-2';
import { Shop2Icon } from '@solar-icons/react/linear/shop-2';
import CompactThumbnail from '@/components/vendor/compact-thumbnail';
import { useHorizontalSlider } from '@/components/vendor/use-sliding-indicator';
import VariantManager from '@/components/vendor/variant-manager';
import PriceRuleManager from '@/components/vendor/price-rule-manager';
import { listingDisplayStatus } from '@/lib/vendor/product-form-helpers';
import { StatusBadge } from '@/components/vendor/status-badge';
import { Button } from '@/components/ui/button';
import { ProductTypeSelector } from '@/components/vendor/product-type-selector';
import { ShareButton } from '@/components/shared/share-button';
import { cn } from '@/components/utils';
import { outletLocation, outletShortName } from '@/lib/outlet-display';
import { getProductDetailsLayoutClasses } from '@/lib/vendor/product-details-layout';
import { productImageUrl } from '@/lib/storage/product-image';
import { useTranslation } from 'react-i18next';
import { isAppLocale } from '@/lib/i18n/locale';
import { formatMYR, formatNumber } from '@/lib/i18n/format';
import { CATEGORY_DETAILS } from '@/lib/customer/category-details';
import { canonicalCategorySlug } from '@/lib/customer/discovery-categories';
import { useActionFeedback } from '@/components/providers/action-feedback';
import { requestErrorMessage } from '@/lib/request-error-message';
import { ListingUpdateBadge, ListingUpdatePanel } from '@/components/vendor/listing-update-panel';
import type { ListingVersion } from '@/lib/vendor/listing-version';

interface ProductVariantData {
  id: string;
  name: string;
  price_offset: number;
  is_default: boolean;
  sku: string | null;
  is_active?: boolean;
  inventory: { outlet_id?: string; quantity: number; reserved: number }[];
}

export interface ProductDetailsOutlet {
  id: string;
  name: string;
  short_name?: string;
  display_id?: string;
  city?: string | null;
  state?: string | null;
  price?: number;
}

export interface ProductDetailsData {
  sold_elsewhere?: boolean;
  id: string;
  display_id?: string;
  outlet_id: string;
  name: string;
  description?: string | null;
  product_type: string;
  type_slugs?: string[] | null;
  categories?: { name?: string | null; slug?: string | null } | null;
  base_price: number;
  status: string;
  review_status?: string | null;
  review_note?: string | null;
  listing_update?: ListingVersion | null;
  requires_booking: boolean;
  cover_url?: string | null;
  variants?: ProductVariantData[];
  availableStock?: number;
  lowStockThreshold?: number;
  outlet?: { id?: string; name?: string; city?: string; state?: string };
  /** All outlets this product is sold at (multi-outlet shared products). */
  outlets?: ProductDetailsOutlet[];
}

interface Props {
  product: ProductDetailsData;
  vendorId: string;
  canManageOutlet: boolean;
  /** Owners may edit the listing's content without managing its stock and price. */
  canEditListing: boolean;
  canEditType?: boolean;
  canViewDetails: boolean;
  productTypeLabel: string;
  productImageKind: 'food' | 'experience' | 'product';
  outletFallback?: { id?: string; name?: string; city?: string | null; state?: string | null };
  /** Multi-outlet list — overrides product.outlets if provided from the parent. */
  outlets?: ProductDetailsOutlet[];
  copiedProductId: string | null;
  onCopyProductId: (productId: string) => void;
  onBack: () => void;
  onEdit: () => void;
  onUpdate: () => void;
}

function ProductImage({ product, kind }: { product: ProductDetailsData; kind: Props['productImageKind'] }) {
  if (product.cover_url) {
    // External and Supabase URLs are not statically enumerable for next/image.
    // eslint-disable-next-line @next/next/no-img-element
    return <img src={productImageUrl(product.cover_url) || ''} alt={product.name} className="h-full w-full object-cover" />;
  }

  return (
    <div className="flex h-full w-full items-center justify-center bg-muted/40">
      <CompactThumbnail src={null} alt={product.name} kind={kind} size="md" />
    </div>
  );
}

const DETAIL_SECTION_IDS = ['customer-content', 'inventory', 'pricing'] as const;
type DetailSectionId = (typeof DETAIL_SECTION_IDS)[number];

function parseDetailSectionHash(hash: string): DetailSectionId | null {
  const normalized = hash.replace(/^#/, '');
  return DETAIL_SECTION_IDS.includes(normalized as DetailSectionId)
    ? (normalized as DetailSectionId)
    : null;
}

export default function ProductDetailsPage({ product, vendorId, canManageOutlet, canEditListing, canEditType = false, canViewDetails, productTypeLabel, productImageKind, outletFallback, outlets: outletsProp, copiedProductId, onCopyProductId, onBack, onEdit, onUpdate }: Props) {
  const { t, i18n } = useTranslation('vendor');
  const { showFeedback } = useActionFeedback();
  const locale = isAppLocale(i18n.resolvedLanguage) ? i18n.resolvedLanguage : 'en';
  const layout = getProductDetailsLayoutClasses();
  const categorySlug = canonicalCategorySlug(product.categories?.slug);
  const hasEditableProductTypes = Boolean(categorySlug && categorySlug !== 'accommodation' && CATEGORY_DETAILS[categorySlug]?.types.length);
  const [savedTypeSlugs, setSavedTypeSlugs] = useState<string[]>(product.type_slugs ?? []);
  const [typeSlugs, setTypeSlugs] = useState<string[]>(product.type_slugs ?? []);
  const [savingTypes, setSavingTypes] = useState(false);
  const [typeSaveError, setTypeSaveError] = useState('');
  const [activeSection, setActiveSection] = useState<DetailSectionId>('customer-content');
  const sectionNavRef = useRef<HTMLDivElement>(null);
  const manualScrollUntilRef = useRef(0);
  const navSlider = useHorizontalSlider(sectionNavRef, '[aria-current="location"]', [activeSection]);

  useEffect(() => {
    const syncFromHash = (scrollIntoView: boolean) => {
      const hashSection = parseDetailSectionHash(window.location.hash);
      if (!hashSection) {
        if (scrollIntoView) setActiveSection('customer-content');
        return;
      }
      setActiveSection(hashSection);
      if (scrollIntoView) {
        manualScrollUntilRef.current = Date.now() + 700;
        document.getElementById(hashSection)?.scrollIntoView({ behavior: 'auto', block: 'start' });
      }
    };

    const initRafId = window.requestAnimationFrame(() => syncFromHash(true));
    const handleHashChange = () => syncFromHash(false);

    let scrollRafId = 0;
    const handleScroll = () => {
      if (Date.now() < manualScrollUntilRef.current) return;
      if (scrollRafId) return;
      scrollRafId = window.requestAnimationFrame(() => {
        scrollRafId = 0;
        const nearBottom =
          window.scrollY > 40 &&
          window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 24;
        if (nearBottom) {
          setActiveSection('pricing');
          return;
        }
        let current: DetailSectionId = 'customer-content';
        for (const id of DETAIL_SECTION_IDS) {
          const el = document.getElementById(id);
          if (el && el.getBoundingClientRect().top <= 190) {
            current = id;
          }
        }
        setActiveSection((prev) => (prev === current ? prev : current));
      });
    };

    window.addEventListener('hashchange', handleHashChange);
    window.addEventListener('scroll', handleScroll, { passive: true });
    return () => {
      window.cancelAnimationFrame(initRafId);
      window.removeEventListener('hashchange', handleHashChange);
      window.removeEventListener('scroll', handleScroll);
      if (scrollRafId) window.cancelAnimationFrame(scrollRafId);
    };
  }, [product.id]);

  const handleSelectSection = (section: DetailSectionId) => {
    manualScrollUntilRef.current = Date.now() + 700;
    setActiveSection(section);
  };

  const handleBack = () => {
    if (typeof window !== 'undefined' && parseDetailSectionHash(window.location.hash)) {
      window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}`);
    }
    onBack();
  };
  const typesChanged = JSON.stringify(typeSlugs) !== JSON.stringify(savedTypeSlugs);

  async function saveProductTypes() {
    if (!canEditType || !typesChanged || savingTypes) return;
    setSavingTypes(true);
    setTypeSaveError('');
    try {
      const response = await fetch(`/api/vendors/${vendorId}/products/${product.id}/taxonomy`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ typeSlugs }),
      });
      const payload = await response.json().catch(() => null);
      if (!response.ok) throw new Error(payload?.error?.message || t('productDetails.typeSaveFailed'));
      setSavedTypeSlugs(typeSlugs);
      showFeedback('success', t('productDetails.typeUpdated'));
    } catch (error) {
      const message = requestErrorMessage(error, t('productDetails.typeSaveFailed'));
      setTypeSaveError(message);
      showFeedback('error', message);
    } finally {
      setSavingTypes(false);
    }
  }

  // Build a normalised outlet list: prefer outlets[] (multi-outlet API shape),
  // fall back to the singular outlet / outletFallback for legacy single-outlet products.
  const allOutlets: ProductDetailsOutlet[] = (outletsProp ?? product.outlets) && ((outletsProp ?? product.outlets)!.length > 0)
    ? (outletsProp ?? product.outlets)!
    : product.outlet
      ? [{ id: product.outlet.id || product.outlet_id, name: product.outlet.name || '', city: product.outlet.city, state: product.outlet.state }]
      : outletFallback
        ? [{ id: outletFallback.id || product.outlet_id, name: outletFallback.name || '', city: outletFallback.city, state: outletFallback.state }]
        : [];

  const [selectedOutletId, setSelectedOutletId] = useState<string>(
    allOutlets[0]?.id || product.outlet_id
  );

  const selectedOutlet = allOutlets.find((o) => o.id === selectedOutletId) ?? allOutlets[0];
  const isMultiOutlet = allOutlets.length > 1;

  const selectedOutletStock = product.variants?.filter((variant) => variant.is_active !== false).reduce((total, variant) => {
    const inventory = selectedOutlet?.id
      ? variant.inventory?.find((item) => item.outlet_id === selectedOutlet.id) ?? variant.inventory?.find((item) => !item.outlet_id)
      : variant.inventory?.[0];
    return total + Math.max(0, Number(inventory?.quantity ?? 0) - Number(inventory?.reserved ?? 0));
  }, 0) ?? product.availableStock;

  const productId = product.display_id || product.id;
  const location = outletLocation(selectedOutlet?.city, selectedOutlet?.state);
  const displayPrice = selectedOutlet?.price !== undefined ? Number(selectedOutlet.price) : Number(product.base_price);

  const stockSummary = product.requires_booking
    ? t('productDetails.timeSlots')
    : selectedOutletStock === undefined
      ? t('productDetails.inventoryNotLoaded')
      : t('productDetails.unitsAvailable', { count: formatNumber(selectedOutletStock, locale) });

  const navLinkClass = (section: DetailSectionId) =>
    cn(
      'group relative inline-flex shrink-0 items-center py-3 text-sm transition-[color,transform] duration-180 ease-[cubic-bezier(0.22,1,0.36,1)] active:scale-[0.96] motion-reduce:transform-none before:pointer-events-none before:absolute before:-inset-x-2.5 before:inset-y-1.5 before:-z-10 before:rounded-lg before:bg-muted/80 before:opacity-0 before:transition-opacity before:duration-150 hover:before:opacity-100 after:pointer-events-none after:absolute after:inset-x-0 after:bottom-0 after:h-[2px] after:rounded-full after:transition-opacity after:duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary/35',
      activeSection === section
        ? cn('font-semibold text-primary', navSlider.ready ? 'after:opacity-0' : 'after:bg-primary after:opacity-100')
        : 'font-medium text-muted-foreground hover:text-foreground after:opacity-0',
    );

  return (
    <div className={layout.page}>
      {/* Docked top breadcrumb & actions bar positioned cleanly beneath the 56px global header */}
      <div
        className={cn(
          layout.actions,
          'top-14 -mx-4 -mt-5 flex flex-wrap items-center justify-between gap-3 border-b border-border bg-background/95 px-4 py-3 backdrop-blur-md sm:-mx-6 sm:-mt-6 sm:px-6 xl:-mx-8 xl:px-8',
        )}
      >
        <div className="flex min-w-0 items-center gap-3">
          <button
            type="button"
            onClick={handleBack}
            className="group inline-flex w-fit shrink-0 cursor-pointer items-center gap-2 rounded-full px-2.5 py-1.5 text-sm font-medium text-muted-foreground transition-[background-color,color,transform] duration-150 hover:bg-muted hover:text-primary active:scale-[0.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/35 motion-reduce:transform-none"
          >
            <ArrowLeftIcon size={15} className="vp-ico-arrow-l" aria-hidden="true" />
            <span>{t('productDetails.backToProducts')}</span>
          </button>
          <span className="hidden h-4 w-px bg-border sm:block" aria-hidden="true" />
          <span className="hidden truncate text-sm font-semibold text-foreground sm:block">{product.name}</span>
        </div>
        <div className="vp-action-group flex items-center gap-2">
          <ShareButton compact shareType="product" contentId={product.id} title={product.name} plainOnly />
          {canEditListing && (
            <button
              type="button"
              onClick={onEdit}
              className="vp-btn-primary group inline-flex h-9 cursor-pointer items-center gap-2 px-4 text-xs font-semibold outline-none sm:text-sm"
            >
              <Pen2Icon size={14} className="vp-ico-tilt" aria-hidden="true" />
              <span>{t('productDetails.editListing')}</span>
            </button>
          )}
        </div>
      </div>

      {/* Unified Product Overview Hero Surface */}
      <section
        className="vp-stage-tint overflow-hidden rounded-[22px]"
        aria-labelledby="product-detail-title"
      >
        <div className="grid lg:grid-cols-[360px_minmax(0,1fr)]">
          <div className={cn(layout.heroMedia, 'bg-muted/35')}>
            <ProductImage product={product} kind={productImageKind} />
          </div>

          <div className={cn(layout.heroContent, 'justify-between gap-6 p-6 sm:p-7')}>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <span className="rounded-full bg-primary/[0.07] px-2.5 py-0.5 text-xs font-semibold text-primary dark:bg-white/[0.08] dark:text-foreground">
                  {productTypeLabel}
                </span>
                <StatusBadge status={listingDisplayStatus(product)} />
                <ListingUpdateBadge update={product.listing_update} />
              </div>
              {product.review_note && listingDisplayStatus(product) !== product.status && (
                <p className="mt-2 text-sm text-amber-800 dark:text-amber-300">{t('ui.products.reviewNote', { note: product.review_note })}</p>
              )}

              <div className="mt-3.5 flex flex-wrap items-baseline justify-between gap-x-6 gap-y-2">
                <h1
                  id="product-detail-title"
                  className="min-w-0 break-words text-[1.625rem] font-semibold leading-[1.16] tracking-[-0.03em] text-foreground sm:text-[1.875rem]"
                >
                  {product.name}
                </h1>
                <div className="shrink-0 text-left sm:text-right">
                  <p className="text-[1.625rem] font-semibold leading-none tracking-[-0.03em] tabular-nums text-primary">
                    {formatMYR(displayPrice, locale, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                  </p>
                  {isMultiOutlet && selectedOutlet?.price !== undefined && (
                    <p className="mt-1 text-[11px] font-medium text-muted-foreground">{t('productDetails.outletPrice')}</p>
                  )}
                </div>
              </div>
            </div>

            <dl data-vp-copy-scope="" className="grid gap-4 pt-2 sm:grid-cols-3">
              <div className="min-w-0">
                <dt className="text-xs font-medium text-muted-foreground">{t('productDetails.productId')}</dt>
                <dd className="mt-1.5 flex items-center gap-1.5">
                  <span className="truncate font-mono text-sm font-semibold text-foreground">{productId}</span>
                  <button
                    type="button"
                    data-vp-copy-btn=""
                    data-copied={copiedProductId === productId ? 'true' : undefined}
                    onClick={() => onCopyProductId(productId)}
                    title={copiedProductId === productId ? t('productDetails.copied') : t('productDetails.copyProductId')}
                    aria-label={t('productDetails.copyProductId')}
                    className="vp-copy-trigger relative inline-flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-md text-muted-foreground outline-none hover:bg-secondary hover:text-primary active:scale-95 focus-visible:ring-2 focus-visible:ring-primary/35 motion-reduce:transform-none before:absolute before:-inset-1.5 before:content-[''] lg:before:inset-0"
                  >
                    {copiedProductId === productId ? (
                      <CheckIcon size={13} className="text-emerald-600 dark:text-emerald-300" aria-hidden="true" />
                    ) : (
                      <CopyIcon size={13} className="vp-ico-tilt" aria-hidden="true" />
                    )}
                  </button>
                  {copiedProductId === productId && (
                    <span className="text-[11px] font-medium text-emerald-600 dark:text-emerald-300">{t('productDetails.copied')}</span>
                  )}
                </dd>
              </div>

              <div className="min-w-0">
                <dt className="text-xs font-medium text-muted-foreground">{t('productDetails.outlet')}</dt>
                <dd className="mt-1.5 min-w-0">
                  <p className="truncate text-sm font-semibold text-foreground">{outletShortName(selectedOutlet?.name)}</p>
                  {location && <p className="mt-0.5 truncate text-xs text-muted-foreground">{location}</p>}
                </dd>
              </div>

              <div className="min-w-0">
                <dt className="text-xs font-medium text-muted-foreground">{t('productDetails.availability')}</dt>
                <dd className="mt-1.5 text-sm font-semibold text-foreground">{stockSummary}</dd>
              </div>
            </dl>
          </div>
        </div>

        {/* Outlet selector — only shown when this product is offered at more than one outlet */}
        {isMultiOutlet && (
          <div className="bg-background/50 px-6 py-3.5 dark:bg-white/[0.03]">
            <div className="vp-action-group flex flex-wrap items-center gap-2">
              <span className="mr-1 inline-flex shrink-0 items-center gap-1.5 text-xs font-medium text-muted-foreground">
                <Shop2Icon size={13} className="text-primary" aria-hidden="true" />
                {t('productDetails.viewingOutlet')}
              </span>
              {allOutlets.map((outlet) => {
                const isActive = outlet.id === selectedOutletId;
                return (
                  <button
                    key={outlet.id}
                    type="button"
                    onClick={() => setSelectedOutletId(outlet.id)}
                    className={`inline-flex cursor-pointer items-center gap-1.5 rounded-full px-3 py-1 text-xs font-semibold outline-none ${
                      isActive
                        ? 'vp-btn-primary'
                        : 'vp-btn-secondary'
                    }`}
                  >
                    <MapPointIcon size={11} className={isActive ? 'text-primary-foreground/80' : 'text-muted-foreground'} aria-hidden="true" />
                    {outletShortName(outlet.short_name || outlet.name)}
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </section>

      {product.listing_update && (
        <ListingUpdatePanel
          vendorId={vendorId}
          product={{ ...product }}
          update={product.listing_update}
          canEdit={canEditListing}
          onEdit={onEdit}
          onWithdrawn={onUpdate}
        />
      )}

      {/* Clean Underline Section Navigation — outer sticky wrapper stays free of `relative` so twMerge preserves sticky positioning */}
      <nav
        aria-label={t('productDetails.sectionNavigation')}
        className={cn(
          layout.localNav,
          '-mx-4 bg-background/95 px-4 backdrop-blur-md sm:-mx-6 sm:px-6 xl:-mx-8 xl:px-8',
        )}
      >
        <div
          ref={sectionNavRef}
          className="relative flex max-w-full items-center gap-6 overflow-x-auto border-b border-border whitespace-nowrap [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
        >
          <a href="#customer-content" aria-current={activeSection === 'customer-content' ? 'location' : undefined} onClick={() => handleSelectSection('customer-content')} className={navLinkClass('customer-content')}>
            {t('productDetails.overview')}
          </a>
          <a href="#inventory" aria-current={activeSection === 'inventory' ? 'location' : undefined} onClick={() => handleSelectSection('inventory')} className={navLinkClass('inventory')}>
            {t('productDetails.variantsInventory')}
          </a>
          <a href="#pricing" aria-current={activeSection === 'pricing' ? 'location' : undefined} onClick={() => handleSelectSection('pricing')} className={navLinkClass('pricing')}>
            {t('productDetails.pricingRules')}
          </a>
          {navSlider.ready && (
            <span
              aria-hidden="true"
              className={cn(
                'pointer-events-none absolute bottom-0 left-0 h-[2px] rounded-full bg-primary',
                navSlider.animate && 'vp-glide-bar',
              )}
              style={{
                transform: `translate3d(${navSlider.left}px, 0, 0)`,
                width: `${navSlider.width}px`,
              }}
            />
          )}
        </div>
      </nav>

      <div className={layout.content}>
        <section id="customer-content" className={cn(layout.section, 'scroll-mt-44')}>
          <div className="flex flex-wrap items-baseline justify-between gap-3">
            <h2 className="text-base font-semibold tracking-[-0.01em] text-foreground">{t('productDetails.description')}</h2>
            <span className="text-xs text-muted-foreground">{t('productDetails.shownOnListing')}</span>
          </div>
          <p className="mt-3 max-w-4xl text-sm leading-relaxed text-muted-foreground">
            {product.description || t('productDetails.noDescription')}
          </p>
        </section>

        {canEditType && hasEditableProductTypes && (
          <section className={layout.section} aria-label={t('taxonomy.productTypes.title')}>
            <ProductTypeSelector
              categorySlug={categorySlug}
              value={typeSlugs}
              onChange={setTypeSlugs}
            />
            {typeSaveError && <p role="alert" className="mt-3 text-sm text-destructive">{typeSaveError}</p>}
            <Button type="button" className="mt-4 h-9 rounded-full px-4 text-xs font-semibold" disabled={!typesChanged || savingTypes} onClick={() => void saveProductTypes()}>
              {savingTypes ? t('productDetails.savingTypes') : t('productDetails.saveTypes')}
            </Button>
          </section>
        )}

        <section id="inventory" className={cn(layout.section, 'scroll-mt-44')}>
          {canViewDetails ? (
            <VariantManager
              vendorId={vendorId}
              productId={product.id}
              variants={product.variants || []}
              selectedOutletId={selectedOutlet?.id}
              requiresBooking={product.requires_booking}
              readOnly={!canManageOutlet}
              stockOnly={product.sold_elsewhere}
              asSectionHeader
              onUpdate={onUpdate}
            />
          ) : (
            <>
              <h2 className="text-base font-semibold tracking-[-0.01em] text-foreground">{t('productDetails.variantsInventory')}</h2>
              <p className="mt-3 text-sm text-muted-foreground">{t('productDetails.viewOnlyVariants')}</p>
            </>
          )}
        </section>

        <section id="pricing" className={cn(layout.section, 'scroll-mt-44')}>
          <div>
            <h2 className="text-base font-semibold tracking-[-0.01em] text-foreground">{t('productDetails.pricingRules')}</h2>
            <p className="mt-1 text-xs text-muted-foreground">{t('pricing.description')}</p>
          </div>
          {canViewDetails ? (
            <PriceRuleManager
              vendorId={vendorId}
              productId={product.id}
              // Only a shared listing has a price of its own at each outlet.
              outletId={selectedOutlet?.price !== undefined ? selectedOutlet.id : product.outlet_id}
              readOnly={!canManageOutlet}
              hideTitle
            />
          ) : (
            <p className="mt-3 text-sm text-muted-foreground">{t('productDetails.viewOnlyPricing')}</p>
          )}
        </section>
      </div>
    </div>
  );
}
