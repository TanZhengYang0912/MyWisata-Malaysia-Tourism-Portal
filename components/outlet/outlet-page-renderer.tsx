"use client";

import type React from 'react';
import { useTranslation } from 'react-i18next';
import type { OutletPageRendererProps } from '@/components/outlet/outlet-block-types';
import { Accessibility, ArrowUpRight, Clock3, MapPin, Navigation, PawPrint, Phone } from 'lucide-react';
import { OutletBlockRenderer, OutletHeroRenderer, formatHours } from '@/components/outlet/outlet-block-renderer';
import { OutletShop } from '@/components/outlet/outlet-shop';
import { formatSpecialDate } from '@/components/customer/operating-hours-summary';
import { HotelPage } from '@/components/outlet/hotel-page';
import { readingOrder, resolveMobileColSpan, resolvePublicBentoSpans, resolveTabletColSpan } from '@/lib/vendor/outlet-grid';
import { DEFAULT_OUTLET_THEME, type OutletPageBlock, type OutletPageSection } from '@/lib/vendor/outlet-page-schema';
import { pickedProducts } from '@/lib/vendor/outlet-product-block';
import { resolveBodyFontCss } from '@/lib/vendor/outlet-surface';
import { MediaGallery } from '@/components/customer/media-gallery';
import { getOutletTaxonomyLabels } from '@/lib/customer/category-details';
import { Badge } from '@/components/ui/badge';
import { canonicalCategorySlug } from '@/lib/customer/discovery-categories';
import { localizeMalaysiaLocation } from '@/lib/i18n/malaysia-states';

/** Blocks the shop page already covers with its own header and sections. */
const SHOP_PAGE_BLOCK_TYPES = new Set<OutletPageBlock['type']>(['faq', 'hours', 'contact', 'review_highlight']);

function outletAddress(outlet: OutletPageRendererProps['outlet'], localize: (key: string) => string) {
  return outlet.address || localizeMalaysiaLocation(outlet.city, outlet.state, localize);
}

function VisitSummary({
  outlet,
  mode = 'public',
  showOperatingHours = true,
  primaryHref = '#full-menu',
}: {
  outlet: OutletPageRendererProps['outlet'];
  mode?: 'edit' | 'editor' | 'public';
  showOperatingHours?: boolean;
  primaryHref?: string | null;
}) {
  const { t, i18n } = useTranslation('customer');
  const address = outletAddress(outlet, t) || t('ui.labels.malaysia');
  const taxonomyLabels = getOutletTaxonomyLabels(outlet, t);
  const mapHref = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent([outlet.name, outlet.address, outlet.city, outlet.state].filter(Boolean).join(', '))}`;

  return (
    <section
      className={`relative z-10 rounded-3xl border border-border bg-card p-4 shadow-lg sm:p-6 ${
        mode === 'public' ? '-mt-6 mb-6 sm:-mt-8 sm:mb-8' : 'mb-6'
      }`}
      aria-label={t('ui.outlet.planVisit')}
    >
      <div className={`grid gap-4 text-sm text-muted-foreground sm:grid-cols-2 sm:gap-5 ${showOperatingHours ? 'xl:grid-cols-4' : 'xl:grid-cols-3'}`}>
        <div className="flex min-w-0 items-start gap-3">
          <MapPin size={18} className="mt-0.5 shrink-0 text-primary" aria-hidden="true" />
          <div className="min-w-0">
            <p className="text-xs font-semibold uppercase tracking-[0.14em] text-primary">{t('ui.labels.location')}</p>
            <p className="mt-1 break-words font-semibold text-foreground">{address}</p>
          </div>
        </div>
        {showOperatingHours && (
          <div className="flex min-w-0 items-start gap-3">
            <Clock3 size={18} className="mt-0.5 shrink-0 text-primary" aria-hidden="true" />
            <div className="min-w-0">
              <p className="text-xs font-semibold uppercase tracking-[0.14em] text-primary">{t('ui.labels.operatingHours')}</p>
              <p className="mt-1 break-words leading-5">
                {formatHours(outlet.operating_hours, {
                  scheduleUnavailable: t('ui.outlet.scheduleBeforeBooking'),
                  closed: t('ui.outlet.closed'),
                  allDay: t('ui.operatingHours.allDay'),
                  day: (day) => t(`ui.labels.days.${day.slice(0, 3).toLowerCase()}`),
                  date: (date) => formatSpecialDate(date, i18n?.resolvedLanguage),
                })}
              </p>
            </div>
          </div>
        )}
        <div className="flex min-w-0 items-start gap-3">
          <Phone size={18} className="mt-0.5 shrink-0 text-primary" aria-hidden="true" />
          <div className="min-w-0">
            <p className="text-xs font-semibold uppercase tracking-[0.14em] text-primary">{t('ui.outlet.contact')}</p>
            {outlet.phone ? (
              <a href={`tel:${outlet.phone}`} className="mt-1 block break-words font-semibold text-foreground hover:text-primary">
                {outlet.phone}
              </a>
            ) : (
              <p className="mt-1 break-words font-semibold text-foreground">
                {t('ui.labels.contactViaChat')}
              </p>
            )}
            {outlet.email && (
              <a href={`mailto:${outlet.email}`} className="mt-1 block break-words whitespace-normal text-xs hover:text-primary">
                {outlet.email}
              </a>
            )}
          </div>
        </div>
        <div className="flex min-w-0 items-start gap-3">
          <Accessibility size={18} className="mt-0.5 shrink-0 text-primary" aria-hidden="true" />
          <div className="min-w-0">
            <p className="text-xs font-semibold uppercase tracking-[0.14em] text-primary">{t('ui.outlet.goodToKnow')}</p>
            <p className="mt-1 break-words leading-5">
              {outlet.wheelchair_accessible === true ? t('ui.labels.wheelchairAccessible') : t('ui.outlet.askAccessDetails')}
              {outlet.pet_friendly === true ? ` · ${t('ui.outlet.petFriendly')}` : ''}
            </p>
          </div>
          {outlet.pet_friendly === true && <PawPrint size={14} className="mt-1 shrink-0 text-primary" aria-hidden="true" />}
        </div>
      </div>
      {taxonomyLabels.length > 0 && (
        <div className="mt-5 flex flex-wrap gap-2" aria-label={t('ui.outlet.goodToKnow')}>
          {taxonomyLabels.map((item) => <Badge key={item.slug} variant="secondary">{item.label}</Badge>)}
        </div>
      )}
      <div className="mt-4 flex flex-col gap-2 border-t border-border pt-4 sm:flex-row">
        {primaryHref && (
          <a href={primaryHref} className="inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-full bg-primary px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-primary/90 sm:w-auto">
            {t('ui.actions.viewExperiences')} <ArrowUpRight size={15} aria-hidden="true" />
          </a>
        )}
        <a href={mapHref} target="_blank" rel="noreferrer" className="inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-full border border-primary/20 px-4 py-2.5 text-sm font-semibold text-primary transition hover:bg-secondary sm:w-auto">
          <Navigation size={15} aria-hidden="true" />
          {t('ui.actions.getDirections')} <ArrowUpRight size={15} aria-hidden="true" />
        </a>
      </div>
    </section>
  );
}

function PublicBentoSections({
  document,
  blocks,
  outlet,
  products,
  vouchers,
}: {
  document: OutletPageRendererProps['document'];
  blocks: OutletPageBlock[];
  outlet: OutletPageRendererProps['outlet'];
  products: NonNullable<OutletPageRendererProps['products']>;
  vouchers: NonNullable<OutletPageRendererProps['vouchers']>;
}) {
  const theme = document.theme ?? DEFAULT_OUTLET_THEME;
  const gapClass = theme.gridGap === 'sm' ? 'gap-3' : theme.gridGap === 'lg' ? 'gap-6' : 'gap-4';
  const blockMap = new Map(blocks.map((block) => [block.id, block]));
  const sections: OutletPageSection[] = document.sections?.length
    ? document.sections
    : [{ id: 'section-main', layout: 'bento', blockIds: blocks.map((b) => b.id), paddingY: 'md' }];

  return (
    <div className="space-y-6">
      {sections.map((section) => {
        const sectionBlocks = section.blockIds
          .map((id) => blockMap.get(id))
          .filter((b): b is OutletPageBlock => Boolean(b));
        if (!sectionBlocks.length) return null;

        const desktopSpans = resolvePublicBentoSpans(section.layout, section.blockIds.length, sectionBlocks);

        const sectionPaddingClass = section.background
          ? section.paddingY === 'sm'
            ? 'rounded-2xl px-4 py-4 sm:px-6'
            : section.paddingY === 'lg'
              ? 'rounded-2xl px-4 py-8 sm:px-6'
              : 'rounded-2xl px-4 py-6 sm:px-6'
          : section.paddingY === 'sm'
            ? 'py-2'
            : section.paddingY === 'lg'
              ? 'py-6'
              : '';

        return (
          <section
            key={section.id}
            data-section-layout={section.layout}
            style={section.background ? { backgroundColor: section.background } : undefined}
            className={sectionPaddingClass || undefined}
          >
            <div className={`outlet-bento-grid ${gapClass}`}>
              {sectionBlocks.map((block, blockIndex) => {
                const desktopSpan = desktopSpans[blockIndex] ?? 12;
                const tabletSpan = resolveTabletColSpan(desktopSpan);
                const mobileSpan = resolveMobileColSpan(desktopSpan, block.mobile?.span);
                const hiddenOnMobile = Boolean(block.mobile?.hidden);

                return (
                  <div
                    key={block.id}
                    className={`outlet-bento-cell ${block.heightMode === 'compact' ? 'self-start' : ''} ${hiddenOnMobile ? 'hidden sm:block' : ''}`}
                    style={{
                      '--bento-cols-desktop': desktopSpan,
                      '--bento-cols-tablet': tabletSpan,
                      '--bento-cols-mobile': mobileSpan,
                    } as React.CSSProperties}
                  >
                    <OutletBlockRenderer
                      block={block}
                      outlet={outlet}
                      products={products}
                      vouchers={vouchers}
                      gallery={document.gallery}
                      featuredIds={document.featuredIds}
                      theme={theme}
                      w={desktopSpan}
                      h={block.h}
                      mode="public"
                    />
                  </div>
                );
              })}
            </div>
          </section>
        );
      })}
    </div>
  );
}

function PublicOutletTemplate({
  document,
  outlet,
  products = [],
  vouchers = [],
  reviews = [],
  reviewRatingBuckets = [],
  reviewTotal,
  previewOnly = false,
  published = false,
  shop,
}: Pick<
  OutletPageRendererProps,
  'document' | 'outlet' | 'products' | 'vouchers' | 'reviews' | 'reviewRatingBuckets' | 'reviewTotal' | 'previewOnly' | 'published' | 'shop'
>) {
  const { t } = useTranslation('customer');
  const theme = document.theme ?? DEFAULT_OUTLET_THEME;
  const heroImage = document.hero.imageUrl || document.gallery[0]?.url || outlet.stay?.photos?.[0]?.url;
  const hero = heroImage ? { ...document.hero, imageUrl: heroImage } : document.hero;
  const orderedBlocks = readingOrder(document.blocks);
  // Only a block placed in a section is drawn; otherwise the summary has to show the hours.
  const drawnBlockIds = document.sections?.length ? new Set(document.sections.flatMap((section) => section.blockIds)) : null;
  const hasDedicatedHoursBlock = orderedBlocks.some((block) => block.type === 'hours' && (!drawnBlockIds || drawnBlockIds.has(block.id)));
  const publicBlocks = orderedBlocks.filter(
    (block) =>
      // The full list below already shows every listing, so only a hand-picked selection gets its own block.
      (block.type !== 'product_grid' || pickedProducts(block, products).length > 0)
      && block.type !== 'gallery'
      && !(block.type === 'text' && !block.body?.trim()),
  );

  if (outlet.stay) {
    const isAccommodation = (product: (typeof products)[number]) =>
      canonicalCategorySlug(product.category_slug) === 'accommodation'
      || product.category?.trim().toLowerCase() === 'accommodation';
    const gallery = [...(outlet.stay.photos ?? []), ...document.gallery].filter(
      (item, index, items) =>
        item.url !== hero.imageUrl && items.findIndex((candidate) => candidate.url === item.url) === index,
    );
    const roomProducts = products.filter((product) => product.stay);
    const previewRoomProducts = products.filter(isAccommodation);
    const additionalProducts = products.filter((product) => !isAccommodation(product));

    return (
      <div style={{ fontFamily: resolveBodyFontCss(document.fontFamily, theme.fontPairing), backgroundColor: theme.canvasBackground }}>
        <div className="mx-auto max-w-7xl px-4 pt-6 sm:px-6">
          <div className="overflow-hidden rounded-[1.5rem] border border-border bg-primary shadow-lg sm:rounded-[1.75rem]">
            <OutletHeroRenderer hero={hero} brandColour={document.brandColour} theme={theme} outlet={outlet} mode="public" />
          </div>
        </div>
        <div className="outlet-public-content mx-auto max-w-7xl px-4 pb-12 sm:px-6">
          <VisitSummary
            outlet={outlet}
            mode="public"
            showOperatingHours={!hasDedicatedHoursBlock}
            primaryHref={additionalProducts.length ? '#full-menu' : previewRoomProducts.length || roomProducts.length ? '#rooms' : null}
          />
          {gallery.length > 0 && (
            <div className="mb-6 sm:mb-8">
              <MediaGallery
                items={gallery}
                label={t('ui.outlet.galleryLabel', { outlet: outlet.name })}
                previousLabel={t('ui.outlet.previousGallery')}
                nextLabel={t('ui.outlet.nextGallery')}
                slideLabel={t('ui.outlet.gallerySlide')}
                roleDescription={t('ui.accessibility.carousel')}
              />
            </div>
          )}
          {publicBlocks.length > 0 && (
            <PublicBentoSections
              document={document}
              blocks={publicBlocks}
              outlet={outlet}
              products={products}
              vouchers={vouchers}
            />
          )}
          <div className="mt-5 sm:mt-6">
            <HotelPage
              outlet={outlet}
              rooms={roomProducts}
              previewProducts={previewRoomProducts}
              additionalProducts={additionalProducts}
              embeddedInShop
              previewOnly={previewOnly}
              gallery={[]}
              reviews={reviews}
              reviewRatingBuckets={reviewRatingBuckets}
              reviewTotal={reviewTotal}
            />
          </div>
        </div>
      </div>
    );
  }

  const extraBlocks = published ? publicBlocks.filter((block) => !SHOP_PAGE_BLOCK_TYPES.has(block.type)) : [];
  return (
    <OutletShop document={document} outlet={outlet} products={products} published={published} shop={shop}>
      {extraBlocks.some((block) => block.type !== 'spacer' && block.type !== 'divider') && (
        <div className="outlet-public-content" style={{ fontFamily: resolveBodyFontCss(document.fontFamily, theme.fontPairing) }}>
          <PublicBentoSections document={document} blocks={extraBlocks} outlet={outlet} products={products} vouchers={vouchers} />
        </div>
      )}
    </OutletShop>
  );
}

export function OutletPageRenderer({
  document,
  outlet,
  products = [],
  vouchers = [],
  reviews = [],
  reviewRatingBuckets = [],
  reviewTotal,
  mode = 'public',
  previewOnly = false,
  published = false,
  shop,
  selectedBlockId,
  onSelect,
}: OutletPageRendererProps) {
  const theme = document.theme ?? DEFAULT_OUTLET_THEME;
  if (mode === 'public') {
    return (
      <PublicOutletTemplate
        document={document}
        outlet={outlet}
        products={products}
        vouchers={vouchers}
        reviews={reviews}
        reviewRatingBuckets={reviewRatingBuckets}
        reviewTotal={reviewTotal}
        previewOnly={previewOnly}
        published={published}
        shop={shop}
      />
    );
  }

  return (
    <div style={{ fontFamily: resolveBodyFontCss(document.fontFamily, theme.fontPairing), backgroundColor: theme.canvasBackground }}>
      <OutletHeroRenderer
        hero={document.hero}
        brandColour={document.brandColour}
        theme={theme}
        outlet={outlet}
        mode={mode}
        selected={selectedBlockId === document.hero.id}
        onSelect={onSelect}
      />
      <div className="mx-auto max-w-7xl px-6 py-10">
        <VisitSummary outlet={outlet} mode={mode} />
        <div className="outlet-grid">
          {readingOrder(document.blocks).map((block) => (
            <div
              key={block.id}
              className="outlet-grid__cell"
              style={{
                '--grid-w': block.colSpan ?? block.w,
              } as React.CSSProperties}
            >
              <OutletBlockRenderer
                block={block}
                outlet={outlet}
                products={products}
                vouchers={vouchers}
                gallery={document.gallery}
                featuredIds={document.featuredIds}
                theme={theme}
                w={block.colSpan ?? block.w}
                h={block.h}
                mode={mode}
                selected={selectedBlockId === block.id}
                onSelect={onSelect}
              />
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
