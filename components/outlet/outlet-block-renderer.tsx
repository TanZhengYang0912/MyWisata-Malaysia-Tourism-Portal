"use client";

import NextImage from "next/image";

import { useState, type DragEvent } from 'react';
import { Trans, useTranslation } from 'react-i18next';
import Link from 'next/link';
import {
  ArrowRight,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Clock3,
  ExternalLink,
  ImageIcon,
  MapPin,
  MessageCircle,
  Navigation,
  Phone,
  Play,
  Sparkles,
  Star,
  Ticket,
  Upload,
} from 'lucide-react';
import { normalizeOutletLink } from '@/lib/vendor/outlet-link';
import { pickedProducts } from '@/lib/vendor/outlet-product-block';
import {
  DEFAULT_OUTLET_THEME,
  isVisualBlockType,
  type GalleryItem,
  type HeroBlock,
  type OutletPageBlock,
  type OutletPageTheme,
} from '@/lib/vendor/outlet-page-schema';
import type {
  OutletRendererOutlet,
  OutletRendererProduct,
  OutletRendererVoucher,
} from '@/components/outlet/outlet-block-types';
import {
  getCardFramingClasses,
  getSurfaceBackgroundStyle,
  getSurfaceButtonClasses,
  resolveHeadingFontCss,
  resolveSurfaceContrast,
} from '@/lib/vendor/outlet-surface';
import { PhotoRatingBadge } from '@/components/customer/photo-rating-badge';
import { getOptionalDiscoveryCategoryLabelKey } from '@/lib/customer/discovery-categories';
import { getVendorProductTypeLabelKey } from '@/lib/customer/vendor-page';
import { productImageUrl } from '@/lib/storage/product-image';
import { density } from '@/lib/vendor/outlet-grid';
import { formatMYR } from '@/lib/i18n/format';
import { formatHours, type OutletContentHoursCopy } from '@/lib/customer/operating-hours';
import { formatSpecialDate } from '@/components/customer/operating-hours-summary';

export { formatHours };
export type { OutletContentHoursCopy };

export interface BlockRenderModel {
  id: string;
  type: string;
  label: string;
  title: string;
  body: string;
  imageUrl?: string;
  cta?: string;
  buttonLink?: string;
}

const labels: Record<string, string> = {
  intro: 'Outlet introduction',
  text: 'Rich text',
  image: 'Photo',
  image_text: 'Photo & story',
  product_grid: 'Product showcase',
  gallery: 'Gallery',
  video_embed: 'Short video',
  hours: 'Hours & policies',
  contact: 'Map & location',
  amenities: 'Amenities',
  voucher_banner: 'Voucher banner',
  cta: 'Smart CTA',
  quick_actions: 'Quick actions',
  review_highlight: 'Traveller reviews',
  social_proof: 'Social proof',
  faq: 'FAQ',
  spacer: 'Spacer',
  divider: 'Divider',
  announcement_pill: 'Announcement',
  unknown: 'Unsupported section',
  hero: 'Hero banner',
};

const blockLabelKeys: Record<string, string> = {
  intro: 'ui.outlet.blockLabels.intro',
  text: 'ui.outlet.blockLabels.text',
  image: 'ui.outlet.blockLabels.image',
  image_text: 'ui.outlet.blockLabels.imageText',
  product_grid: 'ui.outlet.blockLabels.productGrid',
  gallery: 'ui.outlet.blockLabels.gallery',
  hours: 'ui.outlet.blockLabels.hours',
  contact: 'ui.outlet.blockLabels.contact',
  voucher_banner: 'ui.outlet.blockLabels.voucherBanner',
  cta: 'ui.outlet.blockLabels.cta',
  review_highlight: 'ui.outlet.blockLabels.reviewHighlight',
  social_proof: 'ui.outlet.blockLabels.socialProof',
  hero: 'ui.outlet.blockLabels.hero',
};

interface OutletContentCopy {
  label?: (type: string) => string;
  defaultTitle?: string;
  scheduleUnavailable?: string;
  closed?: string;
  allDay?: string;
  day?: (day: string) => string;
  date?: (date: string) => string;
  verifiedReview?: string;
}

type RenderableBlock = {
  id: string;
  type: string;
  title?: string;
  body?: string;
  image?: string;
  imageUrl?: string;
  cta?: string;
  buttonLink?: string;
};

export function getBlockRenderModel(block: RenderableBlock, copy: OutletContentCopy = {}): BlockRenderModel {
  return {
    id: block.id,
    type: block.type,
    label: copy.label?.(block.type) || labels[block.type] || block.type,
    title: block.title || copy.defaultTitle || 'Discover this outlet',
    body: block.body || '',
    imageUrl: block.imageUrl || block.image || undefined,
    cta: block.cta,
    buttonLink: block.buttonLink,
  };
}

function outletAddress(outlet: OutletRendererOutlet) {
  return outlet.address || [outlet.city, outlet.state].filter(Boolean).join(', ') || 'Malaysia';
}

export function resolveBlockContent(
  block: OutletPageBlock | { overrides?: { hours?: string; address?: string; phone?: string; review?: string } },
  outlet: OutletRendererOutlet,
  copy: OutletContentCopy = {},
) {
  const overrides = block.overrides || {};
  return {
    hours: overrides.hours || formatHours(outlet.operating_hours, copy),
    address: overrides.address || outletAddress(outlet),
    phone: overrides.phone || outlet.phone || '',
    review: overrides.review || copy.verifiedReview || 'Verified guests recommend this outlet.',
  };
}

function isEditMode(mode?: 'edit' | 'editor' | 'public'): boolean {
  return mode === 'edit' || mode === 'editor';
}

function paddingClass(padding?: 'sm' | 'md' | 'lg'): string {
  if (padding === 'sm') return 'p-3.5 sm:p-4';
  if (padding === 'lg') return 'p-6 sm:p-8';
  return 'p-4 sm:p-6';
}

function aspectRatioClass(aspectRatio?: OutletPageBlock['aspectRatio']): string {
  if (aspectRatio === '1:1') return 'aspect-square';
  if (aspectRatio === '16:9') return 'aspect-video';
  if (aspectRatio === '3:4') return 'aspect-[3/4]';
  if (aspectRatio === '4:3') return 'aspect-[4/3]';
  return '';
}

function parseYoutubeEmbedUrl(rawUrl?: string): string | null {
  if (!rawUrl) return null;
  try {
    const parsed = new URL(rawUrl);
    if (parsed.hostname.includes('youtube.com')) {
      const id = parsed.searchParams.get('v') || parsed.pathname.split('/shorts/')[1]?.split('/')[0];
      return id ? `https://www.youtube.com/embed/${encodeURIComponent(id)}` : null;
    }
    if (parsed.hostname === 'youtu.be') {
      const id = parsed.pathname.slice(1).split('/')[0];
      return id ? `https://www.youtube.com/embed/${encodeURIComponent(id)}` : null;
    }
  } catch {
    return null;
  }
  return null;
}

function formatVoucherBenefit(voucher: OutletRendererVoucher): string {
  const value = Number(voucher.discount_value || 0);
  if (voucher.voucher_type === 'percent' || voucher.voucher_type === 'percentage') return `${value}% OFF`;
  if (voucher.voucher_type === 'fixed' || voucher.voucher_type === 'fixed_amount') return `${formatMYR(value)} OFF`;
  if (voucher.voucher_type === 'bogo' || voucher.voucher_type === 'buy_x_get_y') return voucher.buy_quantity && voucher.free_quantity ? `Buy ${voucher.buy_quantity}, get ${voucher.free_quantity} free` : 'Buy & Get Deal';
  return voucher.name;
}

interface HeroProps {
  hero: HeroBlock;
  outlet: OutletRendererOutlet;
  brandColour?: string;
  theme?: OutletPageTheme;
  mode?: 'edit' | 'editor' | 'public';
  selected?: boolean;
  onSelect?: (blockId: string) => void;
  onEditHero?: (updates: Record<string, unknown>) => void;
  onEditEnd?: () => void;
  onInlineEditStateChange?: (editing: boolean) => void;
  onOpenMediaPicker?: () => void;
}

export function OutletHeroRenderer({
  hero,
  outlet,
  brandColour = '#0F1B4C',
  theme,
  mode = 'public',
  selected = false,
  onSelect,
  onEditHero,
  onEditEnd,
  onInlineEditStateChange,
  onOpenMediaPicker,
}: HeroProps) {
  const { t } = useTranslation('customer');
  const editingSurface = isEditMode(mode);
  const [editingField, setEditingField] = useState<'title' | 'body' | null>(null);

  const effectiveImage = hero.imageUrl || outlet.shopPhotos?.[0] || outlet.stay?.photos?.[0]?.url;
  const focalX = hero.focalX ?? 50;
  const focalY = hero.focalY ?? 50;
  const overlayOpacity = Math.max(0, Math.min(0.85, hero.overlayOpacity ?? 0.45));
  const headingFontFamily = resolveHeadingFontCss(theme?.fontPairing);
  const minHeightPx = hero.minHeightPx ?? (editingSurface ? 280 : 320);
  const locationLabel = [outlet.city, outlet.state].filter(Boolean).join(', ');
  const baseBrand = brandColour || '#0F1B4C';

  const startEditing = (field: 'title' | 'body') => {
    if (!editingSurface || !onEditHero) return;
    onSelect?.(hero.id);
    setEditingField(field);
    onInlineEditStateChange?.(true);
  };

  const stopEditing = () => {
    setEditingField(null);
    onInlineEditStateChange?.(false);
    onEditEnd?.();
  };

  const section = (
    <section
      data-surface="dark"
      className={`group/hero relative overflow-hidden transition-shadow ${
        mode === 'public' ? 'min-h-[240px] sm:min-h-[320px] lg:min-h-[360px]' : ''
      } ${selected ? 'ring-[1.5px] ring-[#0F1B4C] ring-offset-2' : ''}`}
      style={{
        backgroundColor: baseBrand,
        backgroundImage: effectiveImage
          ? undefined
          : `radial-gradient(circle at 82% 18%, rgba(255,255,255,0.16) 0%, rgba(255,255,255,0) 48%), linear-gradient(135deg, ${baseBrand} 0%, #192B6E 55%, #091233 100%)`,
        minHeight: editingSurface ? `${minHeightPx}px` : undefined,
      }}
    >
      {effectiveImage && (
        <>
          <NextImage unoptimized width={800} height={800}
            src={effectiveImage}
            alt={hero.title || outlet.name}
            className="pointer-events-none absolute inset-0 h-full w-full object-cover"
            style={{ objectPosition: `${focalX}% ${focalY}%` }}
          />
          {overlayOpacity > 0 && (
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-0"
              style={{
                background: `linear-gradient(105deg, rgba(10,19,54,${Math.min(0.92, overlayOpacity + 0.36)}) 0%, rgba(15,27,76,${overlayOpacity}) 52%, rgba(15,27,76,${Math.max(0.16, overlayOpacity - 0.16)}) 100%)`,
              }}
            />
          )}
        </>
      )}
      {locationLabel && (
        <div className="absolute left-5 top-5 z-10 inline-flex items-center gap-1.5 rounded-full border border-white/20 bg-white/12 px-3 py-1 text-[11px] font-medium text-white/95 backdrop-blur-md sm:left-8 sm:top-6">
          <MapPin size={12} aria-hidden="true" />
          <span>{locationLabel}</span>
        </div>
      )}
      {outlet.logoUrl && (
        <div className="absolute right-4 top-4 z-10 flex h-12 w-12 items-center justify-center overflow-hidden rounded-xl bg-white/95 p-1.5 shadow-lg sm:right-6 sm:top-6 sm:h-16 sm:w-16 sm:rounded-2xl sm:p-2">
          <NextImage unoptimized width={800} height={800} src={outlet.logoUrl} alt={t('ui.vendor.logoAlt', { vendor: outlet.name })} className="h-full w-full object-contain" />
        </div>
      )}
      {editingSurface && onOpenMediaPicker && (
        <button
          type="button"
          data-no-dnd="true"
          onClick={(event) => {
            event.stopPropagation();
            onOpenMediaPicker();
          }}
          className={`absolute bottom-4 right-4 z-20 inline-flex items-center gap-1.5 rounded-full border border-white/25 bg-white/92 px-3.5 py-1.5 text-xs font-semibold text-[#0F1B4C] shadow-lg backdrop-blur-md transition hover:bg-white ${
            selected ? 'opacity-100' : 'opacity-0 group-hover/hero:opacity-100'
          }`}
        >
          <ImageIcon size={13} aria-hidden="true" />
          {t(effectiveImage ? 'ui.outlet.changeCover' : 'ui.outlet.addCoverPhoto')}
        </button>
      )}
      <div
        className={`relative z-10 mx-auto flex max-w-7xl flex-col justify-end px-5 text-white sm:px-8 ${
          mode === 'public'
            ? 'min-h-[240px] pb-10 pt-16 sm:min-h-[320px] sm:pb-14 sm:pt-20 lg:min-h-[360px] lg:pb-16'
            : 'pb-10 pt-16 sm:pb-14 sm:pt-20'
        }`}
        style={{
          textAlign: hero.textAlign || 'left',
          alignItems: hero.textAlign === 'center' ? 'center' : hero.textAlign === 'right' ? 'flex-end' : 'flex-start',
          minHeight: editingSurface ? `${minHeightPx}px` : undefined,
        }}
      >
        {hero.showEyebrow && hero.eyebrow && (
          <p className="mb-2 text-[11px] font-semibold uppercase tracking-[0.2em] text-white/80">
            {hero.eyebrow}
          </p>
        )}
        {editingSurface && editingField === 'title' && onEditHero ? (
          <input
            autoFocus
            data-no-dnd="true"
            aria-label={t('ui.outlet.editHeroTitle')}
            value={hero.title}
            onChange={(event) => onEditHero({ title: event.target.value })}
            onBlur={stopEditing}
            onKeyDown={(event) => {
              if (event.key === 'Escape' || event.key === 'Enter') {
                event.preventDefault();
                stopEditing();
              }
            }}
            onClick={(event) => event.stopPropagation()}
            style={{ fontFamily: headingFontFamily }}
            className="block w-full max-w-3xl rounded-lg border border-white/50 bg-black/25 px-2.5 py-1 text-3xl font-bold leading-tight tracking-tight text-white outline-none focus:ring-2 focus:ring-white/60 sm:text-5xl"
          />
        ) : (
          <h1
            onDoubleClick={(event) => {
              event.stopPropagation();
              startEditing('title');
            }}
            title={editingSurface ? 'Double-click to edit title' : undefined}
            style={{ fontFamily: headingFontFamily }}
            className={`max-w-3xl break-words text-3xl font-black leading-tight tracking-[-0.02em] text-white sm:text-5xl lg:text-[52px] ${
              editingSurface ? 'cursor-text rounded-md transition hover:bg-white/10' : ''
            }`}
          >
            {hero.title || outlet.name}
          </h1>
        )}
        {editingSurface && editingField === 'body' && onEditHero ? (
          <textarea
            autoFocus
            data-no-dnd="true"
            aria-label={t('ui.outlet.editHeroCopy')}
            value={hero.body}
            onChange={(event) => onEditHero({ body: event.target.value })}
            onBlur={stopEditing}
            onKeyDown={(event) => {
              if (event.key === 'Escape') {
                event.preventDefault();
                stopEditing();
              }
            }}
            onClick={(event) => event.stopPropagation()}
            rows={2}
            className="mt-3 block w-full max-w-2xl resize-none rounded-lg border border-white/50 bg-black/25 px-2.5 py-1.5 text-sm leading-6 text-white outline-none focus:ring-2 focus:ring-white/60 sm:text-base"
          />
        ) : (
          (hero.body || editingSurface) && (
            <p
              onDoubleClick={(event) => {
                event.stopPropagation();
                startEditing('body');
              }}
              title={editingSurface ? 'Double-click to edit subtitle' : undefined}
              className={`mt-3 max-w-2xl break-words text-sm leading-relaxed text-white/85 sm:mt-4 sm:text-[15px] ${
                editingSurface ? 'cursor-text rounded-md transition hover:bg-white/10' : ''
              }`}
            >
              {hero.body || (editingSurface ? 'Double-click to add a short introduction' : '')}
            </p>
          )
        )}
        {hero.cta && (
          <div className="mt-6">
            {editingSurface ? (
              <span className="inline-flex items-center gap-2 rounded-full bg-white px-5 py-2.5 text-sm font-semibold text-[#0F1B4C] shadow-[0_8px_20px_-6px_rgba(0,0,0,0.35)]">
                {hero.cta}
                <ArrowRight size={15} aria-hidden="true" />
              </span>
            ) : (
              <a
                href={normalizeOutletLink(hero.buttonLink) ?? '#featured-products'}
                className="inline-flex items-center gap-2 rounded-full bg-white px-5 py-2.5 text-sm font-semibold text-[#0F1B4C] shadow-[0_8px_20px_-6px_rgba(0,0,0,0.35)] transition hover:bg-white/92"
              >
                {hero.cta}
                <ArrowRight size={15} aria-hidden="true" />
              </a>
            )}
          </div>
        )}
      </div>
    </section>
  );

  if (!editingSurface) return section;
  return (
    <div
      role="button"
      tabIndex={0}
      aria-label={t('ui.outlet.editHeroBanner')}
      onClick={() => onSelect?.(hero.id)}
      onKeyDown={(event) => {
        if ((event.key === 'Enter' || event.key === ' ') && event.target === event.currentTarget) {
          event.preventDefault();
          onSelect?.(hero.id);
        }
      }}
    >
      {section}
    </div>
  );
}

interface BlockRendererProps {
  block: OutletPageBlock | { id: string; type: 'hero'; title: string; body: string; imageUrl?: string; cta?: string; buttonLink?: string };
  outlet: OutletRendererOutlet;
  products?: OutletRendererProduct[];
  vouchers?: OutletRendererVoucher[];
  gallery?: GalleryItem[];
  featuredIds?: string[];
  theme?: OutletPageTheme;
  w?: number;
  h?: number;
  mode?: 'edit' | 'editor' | 'public';
  selected?: boolean;
  hideSelectionRing?: boolean;
  onSelect?: (blockId: string) => void;
  onEditBlock?: (updates: Partial<OutletPageBlock>) => void;
  onEditEnd?: () => void;
  onInlineEditStateChange?: (editing: boolean) => void;
  onOpenMediaPicker?: (blockId: string) => void;
  onDropImageFile?: (blockId: string, file: File) => void;
}

export function OutletBlockRenderer({
  block,
  outlet,
  products = [],
  vouchers = [],
  gallery = [],
  featuredIds = [],
  theme = DEFAULT_OUTLET_THEME,
  w,
  h = 2,
  mode = 'public',
  selected = false,
  hideSelectionRing = false,
  onSelect,
  onEditBlock,
  onEditEnd,
  onInlineEditStateChange,
  onOpenMediaPicker,
  onDropImageFile,
}: BlockRendererProps) {
  const { t, i18n } = useTranslation('customer');
  const [editingField, setEditingField] = useState<'title' | 'body' | 'cta' | null>(null);
  const [carouselIndex, setCarouselIndex] = useState(0);
  const [openFaqId, setOpenFaqId] = useState<string | null>(null);
  const [fileDragOver, setFileDragOver] = useState(false);

  const editingSurface = isEditMode(mode);
  const editable = editingSurface && Boolean(onEditBlock);
  const fullBlock: OutletPageBlock = 'x' in block
    ? block
    : {
        id: block.id,
        type: 'intro',
        title: block.title,
        body: block.body,
        imageUrl: block.imageUrl,
        cta: block.cta,
        buttonLink: block.buttonLink,
        x: 0,
        y: 0,
        w: w ?? 6,
        h,
      };

  const copy: OutletContentCopy = {
    label: (type) => (blockLabelKeys[type] ? t(blockLabelKeys[type]) : labels[type] || type),
    defaultTitle: t('ui.outlet.discoverThisOutlet'),
    scheduleUnavailable: t('ui.outlet.scheduleBeforeBooking'),
    closed: t('ui.outlet.closed'),
    allDay: t('ui.operatingHours.allDay'),
    day: (day) => t(`ui.labels.days.${day.slice(0, 3).toLowerCase()}`),
    date: (date) => formatSpecialDate(date, i18n?.resolvedLanguage),
    verifiedReview: t('ui.outlet.verifiedGuestsRecommend'),
  };

  const model = getBlockRenderModel(block, copy);
  const effectiveColSpan = w ?? fullBlock.colSpan ?? fullBlock.w ?? 6;
  const tile = density(effectiveColSpan, h);
  const live = resolveBlockContent(fullBlock, outlet, copy);

  const handPicked = pickedProducts(fullBlock, products);
  // Automatic product blocks are covered by OutletMenu / HotelPage; only hand-picked ones are shown on their own.
  if (mode === 'public' && fullBlock.type === 'product_grid' && !handPicked.length) return null;

  const surface = fullBlock.surface;
  const contrast = resolveSurfaceContrast(surface, fullBlock.style?.backgroundColor);
  const isDark = contrast === 'dark';
  const framing = surface?.framing ?? theme.cardStyle ?? 'bordered';
  const buttonStyle = surface?.buttonStyle ?? 'solid';
  const borderRadiusPx = theme.borderRadius ?? 16;
  const headingFontFamily = resolveHeadingFontCss(theme.fontPairing);
  const textAlign = fullBlock.style?.textAlign || 'left';
  const isVisual = isVisualBlockType(fullBlock.type);

  const headingTone = isDark ? 'text-white' : 'text-[#111827]';
  const bodyTone = isDark ? 'text-white/84' : 'text-[#4B5563]';
  const mutedTone = isDark ? 'text-white/65' : 'text-[#6B7280]';
  const chipBg = isDark ? 'bg-white/12 text-white border-white/15' : 'bg-[#F3F5F8] text-[#0F1B4C] border-[#E5E7EB]';
  const subtleSurface = isDark ? 'bg-white/10 border-white/15' : 'bg-[#F8FAFC] border-[#EEF0F4]';

  const startInlineEdit = (field: 'title' | 'body' | 'cta') => {
    if (!editable) return;
    onSelect?.(fullBlock.id);
    setEditingField(field);
    onInlineEditStateChange?.(true);
  };

  const endInlineEdit = () => {
    setEditingField(null);
    onInlineEditStateChange?.(false);
    onEditEnd?.();
  };

  const handlePhotoDrop = (event: DragEvent<HTMLDivElement>) => {
    if (!editingSurface || !onDropImageFile) return;
    const file = event.dataTransfer.files?.[0];
    if (!file || !file.type.startsWith('image/')) return;
    event.preventDefault();
    event.stopPropagation();
    setFileDragOver(false);
    onDropImageFile(fullBlock.id, file);
  };

  // Spacer utility block
  if (fullBlock.type === 'spacer') {
    const heightPx = Math.max(16, Math.min(160, fullBlock.minHeightPx ?? 48));
    return (
      <div
        data-block-type="spacer"
        style={{ height: `${heightPx}px` }}
        onClick={() => editingSurface && onSelect?.(fullBlock.id)}
        className={`relative flex w-full items-center justify-center transition ${
          editingSurface
            ? `rounded-lg border border-dashed ${selected ? 'border-[#0F1B4C] bg-[#0F1B4C]/[0.04]' : 'border-[#D1D5DB] bg-transparent hover:border-[#0F1B4C]/40'}`
            : ''
        }`}
      >
        {editingSurface && (
          <span className="rounded bg-white/90 px-2 py-0.5 text-[11px] font-medium tabular-nums text-[#6B7280]">
            {t('ui.outlet.spacerLabel', { height: heightPx })}
          </span>
        )}
      </div>
    );
  }

  // Divider utility block
  if (fullBlock.type === 'divider') {
    return (
      <div
        data-block-type="divider"
        onClick={() => editingSurface && onSelect?.(fullBlock.id)}
        className={`flex w-full items-center py-3 transition ${
          editingSurface && selected ? 'rounded-lg bg-[#0F1B4C]/[0.03] px-2' : ''
        }`}
      >
        <div className="h-px w-full bg-[#E5E7EB]" />
      </div>
    );
  }

  // Announcement pill utility block
  if (fullBlock.type === 'announcement_pill') {
    return (
      <div
        data-surface={contrast}
        data-block-type="announcement_pill"
        onClick={() => editingSurface && onSelect?.(fullBlock.id)}
        style={{
          ...getSurfaceBackgroundStyle(surface, fullBlock.style?.backgroundColor || '#EDF2FA'),
          borderRadius: `${Math.min(borderRadiusPx, 16)}px`,
        }}
        className={`flex h-full min-h-fit w-full items-center justify-between gap-3 px-4 py-3 ${getCardFramingClasses(framing, isDark)} ${
          editingSurface && selected && !hideSelectionRing ? 'ring-2 ring-[#0F1B4C]' : ''
        }`}
      >
        <div className="flex min-w-0 items-center gap-2.5">
          <span className={`inline-flex size-7 shrink-0 items-center justify-center rounded-full ${isDark ? 'bg-white/15 text-white' : 'bg-[#0F1B4C] text-white'}`}>
            <Sparkles size={14} aria-hidden="true" />
          </span>
          {editable && editingField === 'title' ? (
            <input
              autoFocus
              data-no-dnd="true"
              value={fullBlock.title || ''}
              onChange={(event) => onEditBlock?.({ title: event.target.value })}
              onBlur={endInlineEdit}
              onKeyDown={(event) => {
                if (event.key === 'Enter' || event.key === 'Escape') {
                  event.preventDefault();
                  endInlineEdit();
                }
              }}
              onClick={(event) => event.stopPropagation()}
              className={`min-w-0 flex-1 rounded border border-[#0F1B4C]/30 bg-white/90 px-2 py-0.5 text-sm font-semibold text-[#111827] outline-none`}
            />
          ) : (
            <p
              onDoubleClick={(event) => {
                event.stopPropagation();
                startInlineEdit('title');
              }}
              className={`min-w-0 break-words text-sm font-semibold ${headingTone}`}
            >
              {fullBlock.title || 'Announcement highlight'}
            </p>
          )}
        </div>
        {fullBlock.cta && (
          <span className={`shrink-0 text-xs font-semibold ${isDark ? 'text-white/90' : 'text-[#0F1B4C]'}`}>
            {fullBlock.cta} →
          </span>
        )}
      </div>
    );
  }

  // Fallback for unknown legacy/future block types
  if (fullBlock.type === 'unknown') {
    return (
      <section
        data-surface="light"
        data-block-type="unknown"
        style={{ borderRadius: `${borderRadiusPx}px` }}
        onClick={() => editingSurface && onSelect?.(fullBlock.id)}
        className={`flex h-full min-h-fit w-full flex-col justify-center border border-dashed border-[#D1D5DB] bg-[#F8FAFC] p-5 text-left ${
          editingSurface && selected && !hideSelectionRing ? 'ring-2 ring-[#0F1B4C]' : ''
        }`}
      >
        <p className="text-sm font-semibold text-[#111827]">
          {fullBlock.title || 'Custom block'}
        </p>
        <p className="mt-1 text-xs text-[#6B7280]">
          <Trans
            t={t}
            i18nKey="ui.outlet.unknownBlock"
            values={{ type: fullBlock.unknownType || 'unknown' }}
            components={{ blockType: <code className="rounded bg-[#EEF0F4] px-1 py-0.5 font-mono text-[11px]"/> }}
          />
        </p>
      </section>
    );
  }

  const isPhotoOnly = fullBlock.type === 'image';
  const isPhotoStory = fullBlock.type === 'image_text';
  const resolvedPhotoUrl = model.imageUrl || (isPhotoOnly || isPhotoStory ? outlet.shopPhotos?.[0] : undefined);
  const allGalleryItems: GalleryItem[] = gallery.length > 0
    ? gallery
    : (outlet.shopPhotos ?? []).map((url, idx) => ({ url, alt: `${outlet.name} photo ${idx + 1}` }));

  // Products selection: Auto Top vs Manual Pick
  const selectedIds = fullBlock.type === 'product_grid' && fullBlock.productMode === 'manual' && fullBlock.productIds?.length
    ? fullBlock.productIds
    : fullBlock.type === 'product_grid' && fullBlock.productIds?.length
      ? fullBlock.productIds
      : featuredIds;
  const visibleProducts = handPicked.length
    ? handPicked
    : products.filter((product) => !selectedIds.length || selectedIds.includes(product.id));
  const maxProductColsForSpan = effectiveColSpan <= 4 ? 1 : effectiveColSpan <= 6 ? 2 : effectiveColSpan <= 9 ? 3 : 4;
  const productCols = Math.min(
    fullBlock.productColumns ?? Math.max(1, Math.min(tile.columns, 4)),
    maxProductColsForSpan,
  );
  const showPrice = fullBlock.productShowPrice !== false;
  const showDescription = fullBlock.productShowDescription === true;
  const showBookingTag = fullBlock.productShowBookingTag === true;

  // Height model: content blocks NEVER clip (`min-height: fit-content; overflow: visible`),
  // and omit inline `height: auto` so Tailwind `h-full` fills stretched Bento rows cleanly
  // with zero hollow void below shorter sibling cards.
  const heightStyle: React.CSSProperties = isVisual
    ? {
        minHeight: fullBlock.minHeightPx ? `${fullBlock.minHeightPx}px` : undefined,
      }
    : {
        minHeight: fullBlock.heightMode === 'tall' ? '260px' : 'fit-content',
      };

  const renderTitle = () => {
    if (isPhotoOnly && !fullBlock.title) return null;
    if (editable && editingField === 'title') {
      return (
        <input
          autoFocus
          data-no-dnd="true"
          aria-label={t('ui.outlet.editBlockTitle', { label: model.label })}
          value={fullBlock.title ?? ''}
          onChange={(event) => onEditBlock?.({ title: event.target.value })}
          onBlur={endInlineEdit}
          onKeyDown={(event) => {
            if (event.key === 'Enter' || event.key === 'Escape') {
              event.preventDefault();
              endInlineEdit();
            }
          }}
          onClick={(event) => event.stopPropagation()}
          style={{ fontFamily: headingFontFamily }}
          className="block w-full rounded-lg border border-[#0F1B4C]/35 bg-white px-2.5 py-1 text-lg font-bold text-[#111827] outline-none ring-2 ring-[#0F1B4C]/15"
        />
      );
    }
    if (isPhotoOnly) return null;
    return (
      <h2
        onDoubleClick={(event) => {
          event.stopPropagation();
          startInlineEdit('title');
        }}
        title={editable ? 'Double-click to edit heading' : undefined}
        style={{ fontFamily: headingFontFamily }}
        className={`break-words text-lg font-bold leading-snug tracking-[-0.015em] sm:text-[21px] ${headingTone} ${
          editable ? 'cursor-text rounded transition hover:bg-black/[0.04]' : ''
        }`}
      >
        {model.title}
      </h2>
    );
  };

  const renderBody = () => {
    if (isPhotoOnly) return null;
    if (editable && editingField === 'body') {
      return (
        <textarea
          autoFocus
          data-no-dnd="true"
          aria-label={t('ui.outlet.editBlockCopy', { label: model.label })}
          value={fullBlock.body ?? ''}
          onChange={(event) => onEditBlock?.({ body: event.target.value })}
          onBlur={endInlineEdit}
          onKeyDown={(event) => {
            if (event.key === 'Escape') {
              event.preventDefault();
              endInlineEdit();
            }
          }}
          onClick={(event) => event.stopPropagation()}
          rows={3}
          placeholder={t('ui.outlet.writeDetailsPlaceholder')}
          className="mt-2 block w-full resize-none rounded-lg border border-[#0F1B4C]/35 bg-white px-2.5 py-1.5 text-sm leading-6 text-[#111827] outline-none ring-2 ring-[#0F1B4C]/15"
        />
      );
    }
    return model.body && (
      <p
        onDoubleClick={(event) => {
          event.stopPropagation();
          startInlineEdit('body');
        }}
        title={editable ? 'Double-click to edit copy' : undefined}
        className={`mt-2 break-words text-sm leading-6 ${bodyTone} ${
          editable ? 'cursor-text rounded transition hover:bg-black/[0.04]' : ''
        }`}
      >
        {model.body}
      </p>
    );
  };

  const activeVoucher = vouchers.find((v) => v.status === 'active') || vouchers[0];
  const videoEmbedUrl = parseYoutubeEmbedUrl(fullBlock.videoUrl);
  const videoLink = normalizeOutletLink(fullBlock.videoUrl);
  const mapQuery = encodeURIComponent([outlet.name, live.address, outlet.city, outlet.state].filter(Boolean).join(', '));
  const mapHref = `https://www.google.com/maps/search/?api=1&query=${mapQuery}`;

  const innerContent = (
    <div className="relative z-10 flex h-full flex-col" style={{ textAlign }}>
      {/* Eyebrow Badge: strictly opt-in (off by default — zero forced blue debug labels!) */}
      {fullBlock.showEyebrow && fullBlock.eyebrow && (
        <p className={`mb-1.5 text-[11px] font-semibold uppercase tracking-[0.14em] ${isDark ? 'text-white/75' : 'text-[#0F1B4C]'}`}>
          {fullBlock.eyebrow}
        </p>
      )}

      {renderTitle()}
      {renderBody()}

      {/* Photo Card & Photo + Story */}
      {(isPhotoOnly || isPhotoStory) && (
        <div
          onDragOver={(event) => {
            if (!editingSurface) return;
            event.preventDefault();
            setFileDragOver(true);
          }}
          onDragLeave={() => setFileDragOver(false)}
          onDrop={handlePhotoDrop}
          className={`${isPhotoOnly ? 'h-full' : 'mt-4'} relative overflow-hidden rounded-xl ${aspectRatioClass(fullBlock.aspectRatio || '4:3')} ${
            fileDragOver ? 'ring-2 ring-[#0F1B4C]' : ''
          }`}
          style={{
            minHeight: fullBlock.minHeightPx ? `${Math.max(160, fullBlock.minHeightPx - (isPhotoStory ? 96 : 24))}px` : '200px',
          }}
        >
          {resolvedPhotoUrl ? (
            <>
              <NextImage unoptimized width={800} height={800}
                src={resolvedPhotoUrl}
                alt={model.title || outlet.name}
                className="h-full w-full object-cover"
              />
              {editingSurface && onOpenMediaPicker && (
                <button
                  type="button"
                  data-no-dnd="true"
                  onClick={(event) => {
                    event.stopPropagation();
                    onOpenMediaPicker(fullBlock.id);
                  }}
                  className="absolute bottom-2.5 right-2.5 inline-flex items-center gap-1.5 rounded-lg bg-white/95 px-2.5 py-1.5 text-xs font-semibold text-[#0F1B4C] opacity-0 shadow-md transition group-hover:opacity-100 hover:bg-white focus-visible:opacity-100"
                >
                  <ImageIcon size={13} aria-hidden="true" />
                  {t('ui.outlet.replacePhoto')}
                </button>
              )}
            </>
          ) : editingSurface ? (
            <button
              type="button"
              data-no-dnd="true"
              onClick={(event) => {
                event.stopPropagation();
                onOpenMediaPicker?.(fullBlock.id);
              }}
              className="flex h-full min-h-[180px] w-full flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-[#D1D5DB] bg-[#F8FAFC] px-4 py-6 text-center transition hover:border-[#0F1B4C] hover:bg-[#EDF2FA]/50"
            >
              <Upload size={20} className="text-[#0F1B4C]" aria-hidden="true" />
              <span className="text-xs font-semibold text-[#111827]">{t('ui.outlet.chooseOrDropImage')}</span>
              <span className="text-[11px] text-[#6B7280]">{t('ui.outlet.imageFormatsShort')}</span>
            </button>
          ) : (
            <div className="flex h-full min-h-[180px] flex-col items-center justify-center rounded-xl border border-[#EEF0F4] bg-[#F8FAFC] px-4 text-center text-sm text-[#6B7280]">
              <ImageIcon size={22} className="mb-2 text-[#0F1B4C]/50" aria-hidden="true" />
              <p className="font-semibold text-[#111827]">{t('ui.outlet.photosComingSoon')}</p>
            </div>
          )}
        </div>
      )}

      {/* Gallery (Collage / Horizontal Swipe / Carousel) */}
      {fullBlock.type === 'gallery' && (
        allGalleryItems.length > 0 ? (
          fullBlock.galleryLayout === 'carousel' ? (
            <div className="relative mt-4 overflow-hidden rounded-xl">
              <NextImage unoptimized width={800} height={800}
                src={allGalleryItems[carouselIndex % allGalleryItems.length].url}
                alt={allGalleryItems[carouselIndex % allGalleryItems.length].alt || outlet.name}
                className={`w-full rounded-xl object-cover ${aspectRatioClass(fullBlock.aspectRatio || '16:9') || 'aspect-video'}`}
              />
              {allGalleryItems.length > 1 && (
                <>
                  <button
                    type="button"
                    data-no-dnd="true"
                    aria-label={t('ui.outlet.previousPhoto')}
                    onClick={(event) => {
                      event.stopPropagation();
                      setCarouselIndex((i) => (i - 1 + allGalleryItems.length) % allGalleryItems.length);
                    }}
                    className="absolute left-2.5 top-1/2 -translate-y-1/2 rounded-full bg-white/90 p-1.5 text-[#0F1B4C] shadow-md transition hover:bg-white"
                  >
                    <ChevronLeft size={16} />
                  </button>
                  <button
                    type="button"
                    data-no-dnd="true"
                    aria-label={t('ui.outlet.nextPhoto')}
                    onClick={(event) => {
                      event.stopPropagation();
                      setCarouselIndex((i) => (i + 1) % allGalleryItems.length);
                    }}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded-full bg-white/90 p-1.5 text-[#0F1B4C] shadow-md transition hover:bg-white"
                  >
                    <ChevronRight size={16} />
                  </button>
                  <span className="absolute bottom-2.5 right-2.5 rounded-full bg-[#0F1B4C]/85 px-2.5 py-0.5 text-[11px] font-semibold tabular-nums text-white">
                    {(carouselIndex % allGalleryItems.length) + 1} / {allGalleryItems.length}
                  </span>
                </>
              )}
            </div>
          ) : fullBlock.galleryLayout === 'swipe' ? (
            <div className="mt-4 flex snap-x snap-mandatory gap-3 overflow-x-auto pb-1">
              {allGalleryItems.slice(0, 8).map((item) => (
                <NextImage unoptimized width={800} height={600}
                  key={item.url}
                  src={item.url}
                  alt={item.alt || t('ui.outlet.galleryAlt', { outlet: outlet.name })}
                  className="aspect-[4/3] w-56 shrink-0 snap-start rounded-xl object-cover"
                />
              ))}
            </div>
          ) : (
            <div
              className="mt-4 grid gap-2.5"
              style={{ gridTemplateColumns: `repeat(${Math.min(allGalleryItems.length, effectiveColSpan <= 4 ? 1 : effectiveColSpan >= 8 ? 3 : 2)}, minmax(0, 1fr))` }}
            >
              {allGalleryItems.slice(0, effectiveColSpan >= 8 ? 6 : 4).map((item) => (
                <NextImage unoptimized width={800} height={600}
                  key={item.url}
                  src={item.url}
                  alt={item.alt || t('ui.outlet.galleryAlt', { outlet: outlet.name })}
                  className="aspect-[4/3] w-full rounded-xl object-cover"
                />
              ))}
            </div>
          )
        ) : (
          <div className={`mt-4 flex items-center gap-3 rounded-xl border border-dashed px-4 py-5 text-sm ${subtleSurface} ${mutedTone}`}>
            <ImageIcon size={20} className="shrink-0" aria-hidden="true" />
            <div>
              <p className={`font-semibold ${headingTone}`}>
                {editingSurface ? t('ui.outlet.addShopPhotos') : t('ui.outlet.photosComingSoon')}
              </p>
              <p className="mt-0.5 text-xs">{t('ui.outlet.galleryPreparing')}</p>
            </div>
          </div>
        )
      )}

      {/* Short Video Embed */}
      {fullBlock.type === 'video_embed' && (
        <div className="mt-4 overflow-hidden rounded-xl border border-[#EEF0F4] bg-[#0F1B4C]/5">
          {videoEmbedUrl ? (
            <div className="aspect-video w-full">
              <iframe
                src={videoEmbedUrl}
                title={model.title || 'Outlet video'}
                className="h-full w-full"
                allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                allowFullScreen
              />
            </div>
          ) : videoLink ? (
            <a
              href={videoLink}
              target="_blank"
              rel="noreferrer"
              className={`flex items-center justify-between gap-3 px-4 py-5 ${subtleSurface}`}
            >
              <span className="flex items-center gap-3">
                <span className="grid size-10 place-items-center rounded-full bg-[#0F1B4C] text-white">
                  <Play size={16} aria-hidden="true" />
                </span>
                <span className="min-w-0">
                  <span className={`block text-sm font-semibold ${headingTone}`}>{t('ui.outlet.watchShortVideo')}</span>
                  <span className={`block break-all text-xs ${mutedTone}`}>{fullBlock.videoUrl}</span>
                </span>
              </span>
              <ExternalLink size={15} className={mutedTone} />
            </a>
          ) : (
            <div className="flex min-h-[160px] flex-col items-center justify-center gap-2 px-4 py-6 text-center">
              <Play size={22} className={mutedTone} aria-hidden="true" />
              <p className={`text-xs font-semibold ${mutedTone}`}>{t('ui.outlet.pasteVideoLinkHint')}</p>
            </div>
          )}
        </div>
      )}

      {/* Product Showcase (aligned with shared CardFrame / OutletProductCard design) */}
      {fullBlock.type === 'product_grid' && (
        visibleProducts.length > 0 ? (
          <div
            id={mode === 'public' ? undefined : 'featured-products'}
            className="mt-4 grid gap-4 sm:gap-5"
            style={{ gridTemplateColumns: `repeat(${Math.min(productCols, Math.max(1, visibleProducts.length))}, minmax(0, 1fr))` }}
          >
            {visibleProducts.slice(0, handPicked.length || Math.max(4, productCols * 2)).map((product) => {
              const productHref = `/customer/products/${product.id}?outletId=${encodeURIComponent(outlet.id)}&returnTo=${encodeURIComponent(`/customer/outlets/${outlet.id}`)}`;
              const typeKey = getOptionalDiscoveryCategoryLabelKey(product.product_type ?? product.category_slug);
              const typeLabel = typeKey
                ? t(typeKey)
                : product.product_type
                  ? t(getVendorProductTypeLabelKey(product.product_type))
                  : product.category || null;
              const cardInner = (
                <>
                  <div className={`relative aspect-[1.3] w-full overflow-hidden rounded-[6px] ${isDark ? 'bg-white/10' : 'bg-[#F3F5F8]'}`}>
                    {product.cover_url ? (
                      <NextImage unoptimized width={800} height={800}
                        src={productImageUrl(product.cover_url) || ''}
                        alt={product.name}
                        className={`h-full w-full object-cover ${editingSurface ? '' : 'transition-transform duration-[450ms] ease-out group-hover/prod:scale-[1.04]'}`}
                      />
                    ) : (
                      <div className={`flex h-full flex-col items-center justify-center gap-1.5 ${isDark ? 'text-white/60' : 'text-[#0F1B4C]/60'}`}>
                        <ImageIcon size={20} strokeWidth={1.5} aria-hidden="true" />
                        <span className="text-xs font-semibold">{t('ui.vendor.photoComingSoon')}</span>
                      </div>
                    )}
                    {product.ratingKnown !== false && (
                      <div className="pointer-events-none absolute bottom-3 right-3 z-10">
                        <PhotoRatingBadge rating={product.rating ?? 0} reviews={product.reviews ?? 0} />
                      </div>
                    )}
                  </div>
                  <div className="flex min-w-0 flex-1 flex-col pt-3.5">
                    {typeLabel && (
                      <p className={`mb-1 break-words text-xs ${mutedTone}`}>{typeLabel}</p>
                    )}
                    <h3
                      className={`min-h-[2.36em] break-words font-[family-name:var(--font-display)] text-[19px] font-semibold leading-[1.18] tracking-[-0.01em] sm:text-[21px] ${isDark ? 'text-white' : 'text-[#0F1B4C]'}`}
                    >
                      {product.name}
                    </h3>
                    {showDescription && product.description && (
                      <p className={`mt-2 break-words text-xs leading-[1.65] ${mutedTone}`}>
                        {product.description}
                      </p>
                    )}
                    {showBookingTag && (
                      <p className={`mt-2 inline-flex items-center gap-1 text-xs font-semibold ${isDark ? 'text-white/85' : 'text-[#0F1B4C]'}`}>
                        <span>{product.requires_booking ? t('ui.outlet.bookingRequired') : t('ui.outlet.availableToExplore')}</span>
                        <ArrowRight size={12} aria-hidden="true" />
                      </p>
                    )}
                    {showPrice && (
                      <div className="mt-auto pt-3">
                        <div className={`border-t pt-3 text-right ${isDark ? 'border-white/15' : 'border-[#E5E7EB]'}`}>
                          <p className={`text-[20px] font-extrabold leading-[1.3] tracking-[-0.5px] tabular-nums sm:text-[22px] ${isDark ? 'text-white' : 'text-[#0F1B4C]'}`}>
                            {Number(product.base_price) === 0 ? t('ui.placeActivity.free') : formatMYR(Number(product.base_price))}
                          </p>
                        </div>
                      </div>
                    )}
                  </div>
                </>
              );
              const cardClass = 'group/prod relative flex min-w-0 flex-col rounded-[6px]';
              return editingSurface ? (
                <article key={product.id} className={cardClass}>{cardInner}</article>
              ) : (
                <Link key={product.id} href={productHref} className={cardClass}>
                  {cardInner}
                </Link>
              );
            })}
          </div>
        ) : (
          <div id="featured-products" className={`mt-4 rounded-xl border border-dashed px-4 py-6 text-center text-xs font-medium ${subtleSurface} ${mutedTone}`}>
            {editingSurface ? 'Your live outlet listings will appear here automatically.' : t('ui.outletMenu.emptyDescription')}
          </div>
        )
      )}

      {/* Hours & Policies */}
      {fullBlock.type === 'hours' && (
        <div className="mt-4 space-y-2.5 text-sm">
          {outlet.stay && (outlet.stay.checkInTime || outlet.stay.checkOutTime) && (
            <div className={`grid grid-cols-2 divide-x rounded-xl border px-3.5 py-2.5 ${isDark ? 'divide-white/15 border-white/15 bg-white/10' : 'divide-[#EEF0F4] border-[#EEF0F4] bg-[#F8FAFC]'}`}>
              <div className="pr-3">
                <p className={`text-[10px] font-semibold uppercase tracking-[0.12em] ${mutedTone}`}>{t('ui.outlet.checkIn')}</p>
                <p className={`mt-0.5 text-sm font-bold tabular-nums ${headingTone}`}>{outlet.stay.checkInTime || '15:00'}</p>
              </div>
              <div className="pl-3">
                <p className={`text-[10px] font-semibold uppercase tracking-[0.12em] ${mutedTone}`}>{t('ui.outlet.checkOut')}</p>
                <p className={`mt-0.5 text-sm font-bold tabular-nums ${headingTone}`}>{outlet.stay.checkOutTime || '12:00'}</p>
              </div>
            </div>
          )}
          <div className={`flex items-start gap-3 rounded-xl border px-3.5 py-3 ${subtleSurface}`}>
            <span className={`grid size-8 shrink-0 place-items-center rounded-lg ${isDark ? 'bg-white/15 text-white' : 'bg-[#0F1B4C]/[0.07] text-[#0F1B4C]'}`}>
              <Clock3 size={15} aria-hidden="true" />
            </span>
            <p className={`min-w-0 break-words pt-0.5 text-[13px] leading-relaxed ${bodyTone}`}>{live.hours}</p>
          </div>
          {outlet.stay?.policies && (
            <p className={`break-words text-xs leading-5 ${mutedTone}`}>{outlet.stay.policies}</p>
          )}
        </div>
      )}

      {/* Map & Location */}
      {fullBlock.type === 'contact' && (
        <div
          className={`mt-4 space-y-3 rounded-xl border px-4 py-3.5 text-sm ${subtleSurface}`}
          style={{
            backgroundImage: isDark
              ? 'radial-gradient(rgba(255,255,255,0.08) 1px, transparent 1px)'
              : 'radial-gradient(rgba(15,27,76,0.06) 1px, transparent 1px)',
            backgroundSize: '14px 14px',
          }}
        >
          <div className="flex items-start gap-3">
            <span className={`grid size-8 shrink-0 place-items-center rounded-lg ${isDark ? 'bg-white/15 text-white' : 'bg-[#0F1B4C]/[0.08] text-[#0F1B4C]'}`}>
              <MapPin size={15} aria-hidden="true" />
            </span>
            <div className="min-w-0 flex-1 space-y-1">
              <p className={`break-words text-[13px] font-medium leading-snug ${headingTone}`}>{live.address}</p>
              {live.phone && (
                <p className={`inline-flex items-center gap-1.5 text-xs font-semibold tabular-nums ${mutedTone}`}>
                  <Phone size={12} aria-hidden="true" />
                  {live.phone}
                </p>
              )}
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            <a
              className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-semibold transition ${
                isDark
                  ? 'border-white/25 bg-white/12 text-white hover:bg-white/20'
                  : 'border-[#D1D5DB] bg-white text-[#0F1B4C] shadow-2xs hover:border-[#0F1B4C]'
              }`}
              href={mapHref}
              target="_blank"
              rel="noreferrer"
              onClick={(event) => editingSurface && event.preventDefault()}
            >
              <Navigation size={12} aria-hidden="true" />
              {t('ui.outlet.openDirections')}
            </a>
          </div>
        </div>
      )}

      {/* Amenities */}
      {fullBlock.type === 'amenities' && (
        <div className="mt-4 space-y-2">
          {(outlet.stay?.amenities?.length
            ? outlet.stay.amenities.map((a) => a.label)
            : [
                outlet.wheelchair_accessible ? 'Wheelchair accessible' : null,
                outlet.pet_friendly ? 'Pet friendly' : null,
                ...(outlet.badgeSlugs ?? []).map((s) => outlet.badgeLabels?.[s] ?? s.replace(/_/g, ' ')),
              ].filter((v): v is string => Boolean(v))
          ).length > 0 ? (
            <div className="flex flex-wrap gap-2">
              {(outlet.stay?.amenities?.length
                ? outlet.stay.amenities.map((a) => a.label)
                : [
                    outlet.wheelchair_accessible ? 'Wheelchair accessible' : null,
                    outlet.pet_friendly ? 'Pet friendly' : null,
                    ...(outlet.badgeSlugs ?? []).map((s) => outlet.badgeLabels?.[s] ?? s.replace(/_/g, ' ')),
                  ].filter((v): v is string => Boolean(v))
              ).map((label) => (
                <span key={label} className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium ${chipBg}`}>
                  <Sparkles size={11} className="opacity-75" aria-hidden="true" />
                  {label}
                </span>
              ))}
            </div>
          ) : editingSurface ? (
            <div className="space-y-2">
              <div className="flex flex-wrap gap-1.5 opacity-65">
                {['Free Wi-Fi', 'Air conditioning', 'Parking'].map((sample) => (
                  <span key={sample} className={`inline-flex items-center rounded-full border border-dashed px-2.5 py-1 text-[11px] font-medium ${chipBg}`}>
                    {sample}
                  </span>
                ))}
              </div>
              <p className={`text-[11px] ${mutedTone}`}>
                {t('ui.outlet.amenitiesSyncedHint')}
              </p>
            </div>
          ) : (
            <p className={`text-xs ${mutedTone}`}>
              {t('ui.outlet.amenitiesAutoHint')}
            </p>
          )}
        </div>
      )}

      {/* Quick Action Bar (WhatsApp / Waze / Google Maps / Call) */}
      {fullBlock.type === 'quick_actions' && (() => {
        const qa = fullBlock.quickActions || {};
        const phone = qa.phone || live.phone;
        const waDigits = (qa.whatsapp || phone || '').replace(/[^0-9]/g, '');
        const waHref = qa.whatsapp?.startsWith('http')
          ? qa.whatsapp
          : waDigits ? `https://wa.me/${waDigits}` : '#';
        const wazeHref = qa.waze?.startsWith('http')
          ? qa.waze
          : `https://waze.com/ul?q=${mapQuery}&navigate=yes`;
        const gmapsHref = qa.googleMaps?.startsWith('http') ? qa.googleMaps : mapHref;
        const actions = [
          { id: 'whatsapp', label: 'WhatsApp', href: waHref, icon: MessageCircle, enabled: Boolean(qa.whatsapp || waDigits) },
          { id: 'waze', label: 'Waze', href: wazeHref, icon: Navigation, enabled: true },
          { id: 'maps', label: 'Google Maps', href: gmapsHref, icon: MapPin, enabled: true },
          { id: 'phone', label: phone ? `Call ${phone}` : 'Call outlet', href: phone ? `tel:${phone}` : '#', icon: Phone, enabled: Boolean(phone) },
        ].filter((item) => item.enabled || editingSurface);
        return (
          <div className="mt-3 flex flex-wrap gap-2">
            {actions.map(({ id, label, href, icon: Icon }) => (
              <a
                key={id}
                href={href}
                target={id === 'phone' ? undefined : '_blank'}
                rel={id === 'phone' ? undefined : 'noreferrer'}
                onClick={(event) => editingSurface && event.preventDefault()}
                className={`inline-flex items-center gap-1.5 rounded-full border px-3.5 py-2 text-xs font-semibold transition ${
                  isDark
                    ? 'border-white/20 bg-white/10 text-white hover:bg-white/20'
                    : 'border-[#E5E7EB] bg-white text-[#0F1B4C] shadow-2xs hover:border-[#0F1B4C]/40 hover:bg-[#F8FAFC]'
                }`}
              >
                <Icon size={14} aria-hidden="true" />
                {label}
              </a>
            ))}
          </div>
        );
      })()}

      {/* Voucher Banner */}
      {fullBlock.type === 'voucher_banner' && (
        <div className={`mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-dashed pt-4 ${isDark ? 'border-white/20' : 'border-[#E5E7EB]'}`}>
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            {(fullBlock.voucherCode || activeVoucher?.code) && (
              <span className={`inline-flex items-center gap-1.5 rounded-lg border border-dashed px-3 py-1.5 font-mono text-xs font-bold tracking-wider ${chipBg}`}>
                <Ticket size={14} aria-hidden="true" />
                {fullBlock.voucherCode || activeVoucher?.code}
              </span>
            )}
            {(fullBlock.voucherDiscount || activeVoucher) && (
              <span className={`rounded-full px-2.5 py-1 text-xs font-bold ${isDark ? 'bg-white/15 text-white' : 'bg-[#EDF2FA] text-[#0F1B4C]'}`}>
                {fullBlock.voucherDiscount || (activeVoucher ? formatVoucherBenefit(activeVoucher) : '')}
              </span>
            )}
          </div>
          {editable && editingField === 'cta' ? (
            <input
              autoFocus
              data-no-dnd="true"
              value={fullBlock.cta || ''}
              onChange={(event) => onEditBlock?.({ cta: event.target.value })}
              onBlur={endInlineEdit}
              onKeyDown={(event) => {
                if (event.key === 'Enter' || event.key === 'Escape') {
                  event.preventDefault();
                  endInlineEdit();
                }
              }}
              onClick={(event) => event.stopPropagation()}
              className="rounded-lg border border-[#0F1B4C] bg-white px-3 py-1.5 text-sm font-semibold text-[#111827] outline-none"
            />
          ) : (
            <Link
              href={normalizeOutletLink(model.buttonLink) ?? '#featured-products'}
              onClick={(event) => editingSurface && event.preventDefault()}
              onDoubleClick={(event) => {
                event.preventDefault();
                event.stopPropagation();
                startInlineEdit('cta');
              }}
              className={getSurfaceButtonClasses(buttonStyle, isDark)}
            >
              {model.cta || t('ui.outlet.exploreOutlet')}
            </Link>
          )}
        </div>
      )}

      {/* Smart CTA */}
      {fullBlock.type === 'cta' && (
        <div className="mt-auto pt-4">
          {editable && editingField === 'cta' ? (
            <input
              autoFocus
              data-no-dnd="true"
              value={fullBlock.cta || ''}
              onChange={(event) => onEditBlock?.({ cta: event.target.value })}
              onBlur={endInlineEdit}
              onKeyDown={(event) => {
                if (event.key === 'Enter' || event.key === 'Escape') {
                  event.preventDefault();
                  endInlineEdit();
                }
              }}
              onClick={(event) => event.stopPropagation()}
              className="rounded-lg border border-[#0F1B4C] bg-white px-3 py-1.5 text-sm font-semibold text-[#111827] outline-none"
            />
          ) : (
            <Link
              href={normalizeOutletLink(model.buttonLink) ?? '#featured-products'}
              onClick={(event) => editingSurface && event.preventDefault()}
              onDoubleClick={(event) => {
                event.preventDefault();
                event.stopPropagation();
                startInlineEdit('cta');
              }}
              className={getSurfaceButtonClasses(buttonStyle, isDark)}
            >
              {model.cta || t('ui.outlet.exploreOutlet')}
            </Link>
          )}
        </div>
      )}

      {/* Traveller Reviews */}
      {fullBlock.type === 'review_highlight' && (
        <div className={`mt-4 rounded-xl border px-4 py-3.5 text-sm leading-6 ${subtleSurface}`}>
          <div className="mb-2 flex items-center gap-1.5">
            <div className="flex items-center gap-0.5 text-amber-400" aria-hidden="true">
              {[0, 1, 2, 3, 4].map((idx) => (
                <Star key={idx} size={13} fill="currentColor" />
              ))}
            </div>
            <span className={`text-xs font-bold tabular-nums ${headingTone}`}>
              {outlet.stay && outlet.stay.rating > 0 ? outlet.stay.rating.toFixed(1) : '4.9'}
            </span>
            {outlet.stay && outlet.stay.reviews > 0 && (
              <span className={`text-xs tabular-nums ${mutedTone}`}>{t('ui.outlet.reviewsCount', { count: outlet.stay.reviews })}</span>
            )}
          </div>
          <p className={`border-l-2 pl-3 text-[13px] italic leading-relaxed break-words ${isDark ? 'border-white/30' : 'border-[#0F1B4C]/25'} ${bodyTone}`}>
            &ldquo;{live.review}&rdquo;
          </p>
        </div>
      )}

      {/* Social Proof */}
      {fullBlock.type === 'social_proof' && (
        <div className="mt-3 flex items-center gap-2 text-sm font-semibold">
          <Star size={15} className="shrink-0 text-amber-500" fill="currentColor" aria-hidden="true" />
          <span className={headingTone}>{t('ui.outlet.trustedByTravellers')}</span>
        </div>
      )}

      {/* FAQ Accordion */}
      {fullBlock.type === 'faq' && (
        <div className={`mt-4 divide-y ${isDark ? 'divide-white/15' : 'divide-[#EEF0F4]'}`}>
          {(fullBlock.faqItems?.length
            ? fullBlock.faqItems
            : [{ id: 'faq-default', question: 'Do I need to book in advance?', answer: 'Online booking is recommended to secure your preferred time slot.' }]
          ).map((item) => {
            const isOpen = openFaqId === item.id;
            return (
              <div key={item.id} className="py-2.5 first:pt-0 last:pb-0">
                <button
                  type="button"
                  data-no-dnd="true"
                  onClick={(event) => {
                    event.stopPropagation();
                    setOpenFaqId(isOpen ? null : item.id);
                  }}
                  className={`flex w-full items-center justify-between gap-2 text-left text-sm font-semibold ${headingTone}`}
                >
                  <span className="break-words">{item.question}</span>
                  <ChevronDown size={15} className={`shrink-0 transition-transform ${isOpen ? 'rotate-180' : ''}`} />
                </button>
                {isOpen && (
                  <p className={`mt-1.5 break-words text-xs leading-5 ${bodyTone}`}>{item.answer}</p>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );

  const surfacePhotoBg = surface?.mode === 'photo' && surface.photoUrl ? (
    <>
      <NextImage unoptimized width={800} height={800}
        src={surface.photoUrl}
        alt=""
        aria-hidden="true"
        className={`pointer-events-none absolute inset-0 h-full w-full ${
          surface.photoFit === 'contain' ? 'object-contain' : 'object-cover'
        }`}
        style={{ objectPosition: `${surface.focalX ?? 50}% ${surface.focalY ?? 50}%` }}
      />
      {surface.overlayMode !== 'none' && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0"
          style={{
            backgroundColor: surface.overlayMode === 'light'
              ? `rgba(255, 255, 255, ${surface.overlayOpacity ?? 0.55})`
              : `rgba(15, 27, 76, ${surface.overlayOpacity ?? 0.45})`,
          }}
        />
      )}
    </>
  ) : null;

  const containerStyle: React.CSSProperties = {
    ...getSurfaceBackgroundStyle(surface, fullBlock.style?.backgroundColor),
    ...heightStyle,
    borderRadius: `${borderRadiusPx}px`,
  };

  const containerClass = `group relative flex w-full flex-col ${isVisual ? 'overflow-hidden' : 'overflow-visible'} ${
    isPhotoOnly ? 'p-2' : paddingClass(fullBlock.padding)
  } ${getCardFramingClasses(framing, isDark)} ${
    editingSurface && selected && !hideSelectionRing ? 'ring-2 ring-[#0F1B4C]' : ''
  }`;
  const heightFillClass = fullBlock.heightMode === 'compact' ? 'h-auto' : 'h-full';

  if (editingSurface) {
    if (hideSelectionRing) {
      return (
        <div
          data-surface={contrast}
          data-block-type={fullBlock.type}
          className={`${containerClass} ${heightFillClass} text-left`}
          style={containerStyle}
        >
          {surfacePhotoBg}
          {innerContent}
        </div>
      );
    }
    return (
      <div
        role="button"
        tabIndex={0}
        data-surface={contrast}
        data-block-type={fullBlock.type}
        className={`${containerClass} ${heightFillClass} text-left`}
        style={containerStyle}
        onClick={() => onSelect?.(fullBlock.id)}
        onKeyDown={(event) => {
          if ((event.key === 'Enter' || event.key === ' ') && event.target === event.currentTarget) {
            event.preventDefault();
            onSelect?.(fullBlock.id);
          }
        }}
      >
        {surfacePhotoBg}
        {innerContent}
      </div>
    );
  }

  return (
    <section
      data-surface={contrast}
      data-block-type={fullBlock.type}
      className={`${containerClass} ${heightFillClass}`}
      style={containerStyle}
    >
      {surfacePhotoBg}
      {innerContent}
    </section>
  );
}
