import { z } from 'zod';
import { databaseUuidSchema } from '@/lib/validation/schemas';
import {
  GRID_COLS,
  LEGACY_GRID_COLS,
  fits,
  gridRowCount,
  mapLegacyColsTo12,
  type AspectRatioPreset,
} from '@/lib/vendor/outlet-grid';
import {
  normalizeHex,
  type ButtonVisualStyle,
  type CardFraming,
  type OutletBlockSurface,
  type PhotoFitMode,
  type PhotoOverlayMode,
  type SurfaceMode,
} from '@/lib/vendor/outlet-surface';

const mediaUrlSchema = z.string().trim().max(2000).refine(
  (value) => value.startsWith('/') || /^https?:\/\//i.test(value),
  { message: 'Must be an http(s) URL or a relative path' },
);
const optionalUrl = z.union([mediaUrlSchema, z.literal('')]).optional();

export const outletPageBlockTypes = [
  'intro',
  'text',
  'image',
  'image_text',
  'product_grid',
  'gallery',
  'video_embed',
  'hours',
  'contact',
  'amenities',
  'voucher_banner',
  'cta',
  'quick_actions',
  'review_highlight',
  'social_proof',
  'faq',
  'spacer',
  'divider',
  'announcement_pill',
  'unknown',
] as const;

export type OutletPageBlockType = typeof outletPageBlockTypes[number];

export type SectionLayoutMode = 'full-bleed' | 'bento' | 'split';
export type BlockHeightMode = 'auto' | 'compact' | 'tall';
export type BlockPaddingSize = 'sm' | 'md' | 'lg';
export type GalleryLayoutMode = 'collage' | 'swipe' | 'carousel';
export type FontPairingId = 'modern-sans' | 'resort-editorial';
export type GridGapSize = 'sm' | 'md' | 'lg';

/**
 * Dual-track height classification:
 * - Visual blocks may be vertically resized (`minHeightPx` / `aspectRatio`).
 * - Content blocks ALWAYS use `height: auto; min-height: fit-content;` so buttons,
 *   vouchers, dropzones, and copy are never clipped.
 */
export const VISUAL_BLOCK_TYPES: ReadonlySet<OutletPageBlockType> = new Set([
  'image',
  'image_text',
  'gallery',
  'video_embed',
  'spacer',
]);

export function isVisualBlockType(type: OutletPageBlockType): boolean {
  return VISUAL_BLOCK_TYPES.has(type);
}

export function isContentBlockType(type: OutletPageBlockType): boolean {
  return !VISUAL_BLOCK_TYPES.has(type);
}

/**
 * Minimum 12-column width guardrail per block type so dragging a block narrow
 * never crushes buttons, prices, or dropzones.
 */
export const BLOCK_MIN_COL_SPAN: Record<OutletPageBlockType, number> = {
  intro: 6,
  text: 3,
  image: 3,
  image_text: 6,
  product_grid: 4,
  gallery: 6,
  video_embed: 6,
  hours: 4,
  contact: 4,
  amenities: 4,
  voucher_banner: 4,
  cta: 4,
  quick_actions: 4,
  review_highlight: 4,
  social_proof: 3,
  faq: 4,
  spacer: 3,
  divider: 3,
  announcement_pill: 4,
  unknown: 3,
};

/** Default [colSpan, rowUnits] on the 12-column Bento grid when newly inserted. */
export const BLOCK_DEFAULT_SIZE: Record<OutletPageBlockType, [number, number]> = {
  intro: [12, 2],
  text: [6, 2],
  image: [6, 3],
  image_text: [6, 3],
  product_grid: [12, 3],
  gallery: [6, 3],
  video_embed: [6, 3],
  hours: [6, 2],
  contact: [6, 2],
  amenities: [6, 2],
  voucher_banner: [6, 2],
  cta: [6, 2],
  quick_actions: [12, 1],
  review_highlight: [6, 2],
  social_proof: [4, 1],
  faq: [6, 2],
  spacer: [12, 1],
  divider: [12, 1],
  announcement_pill: [12, 1],
  unknown: [6, 2],
};

/** Smallest [colSpan, rowUnits] a block may be resized to. */
export const BLOCK_MIN_SIZE: Record<OutletPageBlockType, [number, number]> = {
  intro: [6, 1],
  text: [3, 1],
  image: [3, 2],
  image_text: [6, 2],
  product_grid: [4, 2],
  gallery: [6, 2],
  video_embed: [6, 2],
  hours: [4, 1],
  contact: [4, 1],
  amenities: [4, 1],
  voucher_banner: [4, 2],
  cta: [4, 2],
  quick_actions: [4, 1],
  review_highlight: [4, 1],
  social_proof: [3, 1],
  faq: [4, 1],
  spacer: [3, 1],
  divider: [3, 1],
  announcement_pill: [4, 1],
  unknown: [3, 1],
};

export function canResizeBlockTo(
  blocks: OutletPageBlock[],
  block: OutletPageBlock,
  w: number,
  h: number,
): boolean {
  const [minW, minH] = BLOCK_MIN_SIZE[block.type] ?? [3, 1];
  if (w < minW || h < minH || w > GRID_COLS) return false;
  if (block.w === w && block.h === h) return w >= minW && h >= minH;
  const candidate = { x: block.x, y: block.y, w, h };
  return fits(blocks, candidate, GRID_COLS, gridRowCount([...blocks, candidate]), block.id);
}

/**
 * Vendor-typed values that replace live outlet data for one block. A key that
 * is absent means "use the outlet's own data" — an empty string is never
 * stored, the key is deleted instead.
 */
export interface OutletBlockOverrides {
  hours?: string;
  address?: string;
  phone?: string;
  review?: string;
}

export interface OutletBlockMobileOverride {
  order?: number;
  span?: 'half' | 'full';
  hidden?: boolean;
}

export interface OutletBlockQuickActions {
  whatsapp?: string;
  waze?: string;
  googleMaps?: string;
  phone?: string;
}

export interface OutletBlockFaqItem {
  id: string;
  question: string;
  answer: string;
}

export interface OutletPageSection {
  id: string;
  layout: SectionLayoutMode;
  title?: string;
  blockIds: string[];
  background?: string;
  paddingY?: BlockPaddingSize;
}

export interface OutletPageTheme {
  canvasBackground: string;
  fontPairing: FontPairingId;
  cardStyle: CardFraming;
  borderRadius: 8 | 16 | 24;
  gridGap: GridGapSize;
}

export interface OutletPageBlock {
  id: string;
  type: OutletPageBlockType;
  unknownType?: string;
  sectionId?: string;
  eyebrow?: string;
  showEyebrow?: boolean;
  title?: string;
  body?: string;
  image?: string;
  imageUrl?: string;
  assetId?: string;
  cta?: string;
  buttonLink?: string;
  productIds?: string[];
  productMode?: 'auto_top' | 'manual';
  productColumns?: 2 | 3 | 4;
  productShowPrice?: boolean;
  productShowDescription?: boolean;
  productShowBookingTag?: boolean;
  galleryLayout?: GalleryLayoutMode;
  videoUrl?: string;
  voucherCode?: string;
  voucherDiscount?: string;
  quickActions?: OutletBlockQuickActions;
  faqItems?: OutletBlockFaqItem[];
  colSpan?: number;
  heightMode?: BlockHeightMode;
  minHeightPx?: number;
  aspectRatio?: AspectRatioPreset;
  padding?: BlockPaddingSize;
  style?: {
    backgroundColor?: string;
    textAlign?: 'left' | 'center' | 'right';
    spacing?: 'compact' | 'medium' | 'large';
  };
  surface?: OutletBlockSurface;
  mobile?: OutletBlockMobileOverride;
  x: number;
  y: number;
  w: number;
  h: number;
  overrides?: OutletBlockOverrides;
}

export interface HeroBlock {
  id: string;
  type: 'hero';
  eyebrow?: string;
  showEyebrow?: boolean;
  title: string;
  body: string;
  imageUrl?: string;
  assetId?: string;
  cta?: string;
  buttonLink?: string;
  overlayOpacity?: number;
  imagePosition?: string;
  focalX?: number;
  focalY?: number;
  minHeightPx?: number;
  textAlign?: 'left' | 'center' | 'right';
  surface?: OutletBlockSurface;
}

export interface GalleryItem {
  url: string;
  alt?: string;
  assetId?: string;
}

export interface OutletPageDocument {
  version: number;
  hero: HeroBlock;
  sections?: OutletPageSection[];
  blocks: OutletPageBlock[];
  gallery: GalleryItem[];
  brandColour: string;
  fontFamily: string;
  theme?: OutletPageTheme;
  featuredIds: string[];
  seoTitle: string;
  seoDescription: string;
}

export interface LegacyOutletPageFields {
  hero_url?: unknown;
  brand_colour?: unknown;
  font_family?: unknown;
  featured_ids?: unknown;
  seo_title?: unknown;
  seo_description?: unknown;
  blocks?: unknown;
  gallery?: unknown;
}

export const DEFAULT_OUTLET_THEME: OutletPageTheme = {
  canvasBackground: '#F6F7F9',
  fontPairing: 'modern-sans',
  cardStyle: 'bordered',
  borderRadius: 16,
  gridGap: 'md',
};

const surfaceSchema = z.object({
  mode: z.enum(['solid', 'gradient', 'photo']),
  solidColor: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(),
  solidOpacity: z.number().min(0).max(1).optional(),
  gradientPreset: z.string().max(80).optional(),
  gradientFrom: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(),
  gradientTo: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(),
  gradientAngle: z.number().min(0).max(360).optional(),
  photoUrl: optionalUrl,
  photoAssetId: z.string().max(2100).optional(),
  photoFit: z.enum(['cover', 'contain']).optional(),
  focalX: z.number().min(0).max(100).optional(),
  focalY: z.number().min(0).max(100).optional(),
  overlayMode: z.enum(['none', 'dark', 'light']).optional(),
  overlayOpacity: z.number().min(0).max(0.85).optional(),
  framing: z.enum(['bordered', 'borderless', 'elevated']).optional(),
  buttonStyle: z.enum(['solid', 'outline', 'link']).optional(),
}).strict().optional();

const styleSchema = z.object({
  backgroundColor: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(),
  textAlign: z.enum(['left', 'center', 'right']).optional(),
  spacing: z.enum(['compact', 'medium', 'large']).optional(),
}).strict().optional();

const overridesSchema = z.object({
  hours: z.string().max(500).optional(),
  address: z.string().max(500).optional(),
  phone: z.string().max(80).optional(),
  review: z.string().max(1000).optional(),
}).strict().optional();

const mobileOverrideSchema = z.object({
  order: z.number().int().min(0).max(100).optional(),
  span: z.enum(['half', 'full']).optional(),
  hidden: z.boolean().optional(),
}).strict().optional();

const quickActionsSchema = z.object({
  whatsapp: z.string().max(500).optional(),
  waze: z.string().max(500).optional(),
  googleMaps: z.string().max(500).optional(),
  phone: z.string().max(80).optional(),
}).strict().optional();

const faqItemSchema = z.object({
  id: z.string().min(1).max(80),
  question: z.string().max(255),
  answer: z.string().max(1000),
}).strict();

const sectionSchema = z.object({
  id: z.string().min(1).max(120),
  layout: z.enum(['full-bleed', 'bento', 'split']),
  title: z.string().max(160).optional(),
  blockIds: z.array(z.string().min(1).max(120)).max(50),
  background: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(),
  paddingY: z.enum(['sm', 'md', 'lg']).optional(),
}).strict();

const themeSchema = z.object({
  canvasBackground: z.string().regex(/^#[0-9a-fA-F]{6}$/),
  fontPairing: z.enum(['modern-sans', 'resort-editorial']),
  cardStyle: z.enum(['bordered', 'borderless', 'elevated']),
  borderRadius: z.union([z.literal(8), z.literal(16), z.literal(24)]),
  gridGap: z.enum(['sm', 'md', 'lg']),
}).strict().optional();

const blockSchema = z.object({
  id: z.string().min(1).max(120),
  type: z.enum(outletPageBlockTypes),
  unknownType: z.string().max(120).optional(),
  sectionId: z.string().max(120).optional(),
  eyebrow: z.string().max(80).optional(),
  showEyebrow: z.boolean().optional(),
  title: z.string().max(255).optional(),
  body: z.string().max(2000).optional(),
  image: optionalUrl,
  imageUrl: optionalUrl,
  assetId: z.string().max(2100).optional(),
  cta: z.string().max(120).optional(),
  buttonLink: z.string().max(500).optional(),
  productIds: z.array(databaseUuidSchema).max(12).optional(),
  productMode: z.enum(['auto_top', 'manual']).optional(),
  productColumns: z.union([z.literal(2), z.literal(3), z.literal(4)]).optional(),
  productShowPrice: z.boolean().optional(),
  productShowDescription: z.boolean().optional(),
  productShowBookingTag: z.boolean().optional(),
  galleryLayout: z.enum(['collage', 'swipe', 'carousel']).optional(),
  videoUrl: z.string().max(1000).optional(),
  voucherCode: z.string().max(80).optional(),
  voucherDiscount: z.string().max(120).optional(),
  quickActions: quickActionsSchema,
  faqItems: z.array(faqItemSchema).max(12).optional(),
  colSpan: z.number().int().min(1).max(GRID_COLS).optional(),
  heightMode: z.enum(['auto', 'compact', 'tall']).optional(),
  minHeightPx: z.number().int().min(16).max(960).optional(),
  aspectRatio: z.enum(['auto', '1:1', '4:3', '16:9', '3:4']).optional(),
  padding: z.enum(['sm', 'md', 'lg']).optional(),
  style: styleSchema,
  surface: surfaceSchema,
  mobile: mobileOverrideSchema,
  x: z.number().int().min(0).max(GRID_COLS - 1),
  y: z.number().int().min(0),
  w: z.number().int().min(1).max(GRID_COLS),
  h: z.number().int().min(1),
  overrides: overridesSchema,
}).strict().superRefine((block, ctx) => {
  if (block.x + block.w > GRID_COLS) {
    ctx.addIssue({
      code: 'custom',
      message: `Block runs past the right edge of the ${GRID_COLS}-column grid`,
      path: ['w'],
    });
  }
});

const heroSchema = z.object({
  id: z.string().min(1).max(120),
  type: z.literal('hero'),
  eyebrow: z.string().max(80).optional(),
  showEyebrow: z.boolean().optional(),
  title: z.string().max(255),
  body: z.string().max(2000),
  imageUrl: optionalUrl,
  assetId: z.string().max(2100).optional(),
  cta: z.string().max(120).optional(),
  buttonLink: z.string().max(500).optional(),
  overlayOpacity: z.number().min(0).max(1).optional(),
  imagePosition: z.string().max(80).optional(),
  focalX: z.number().min(0).max(100).optional(),
  focalY: z.number().min(0).max(100).optional(),
  minHeightPx: z.number().int().min(180).max(720).optional(),
  textAlign: z.enum(['left', 'center', 'right']).optional(),
  surface: surfaceSchema,
});

const documentSchema = z.object({
  version: z.number().int().positive(),
  hero: heroSchema,
  sections: z.array(sectionSchema).max(24).optional(),
  blocks: z.array(blockSchema).max(50),
  gallery: z.array(z.object({
    url: mediaUrlSchema,
    alt: z.string().max(255).optional(),
    assetId: z.string().max(2100).optional(),
  }).strict()).max(50),
  brandColour: z.string().regex(/^#[0-9a-fA-F]{6}$/),
  fontFamily: z.string().trim().min(2).max(120),
  theme: themeSchema,
  featuredIds: z.array(databaseUuidSchema).max(12),
  seoTitle: z.string().max(255),
  seoDescription: z.string().max(500),
}).strict();

const DEFAULT_HERO_BODY = 'Discover local food, culture and experiences from this outlet.';

function stringValue(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value : fallback;
}

function arrayValue<T>(value: unknown): T[] {
  return Array.isArray(value) ? value as T[] : [];
}

function clampInt(value: unknown, min: number, max: number, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.max(min, Math.min(max, Math.round(value)));
}

function stableDefaultBlock(
  type: OutletPageBlockType,
  title: string,
  x: number,
  y: number,
  w: number,
  h: number,
  extra: Partial<OutletPageBlock> = {},
): OutletPageBlock {
  return {
    id: `default-${type}`,
    type,
    sectionId: 'section-main',
    title,
    showEyebrow: false,
    colSpan: w,
    heightMode: 'auto',
    padding: 'md',
    x,
    y,
    w,
    h,
    ...extra,
  };
}

/** Starter questions for managers to edit. There is no outlet data here, so each answer has to be true for every outlet. */
export const DEFAULT_FAQ_ITEMS: readonly OutletBlockFaqItem[] = [
  { id: 'faq-1', question: 'How do I order?', answer: 'Choose what you want on this page, then pay in MYLawatan.' },
  { id: 'faq-2', question: 'How do I pick up my order?', answer: 'Show your QR at the outlet. The team scans it and hands you your order.' },
  { id: 'faq-3', question: 'Do I need to book?', answer: "If an item needs a date, you choose it on the item's page." },
  { id: 'faq-4', question: 'How do I contact this outlet?', answer: 'Tap Chat at the top of this page.' },
];

let blockCounter = 0;

export function createOutletPageBlock(type: OutletPageBlockType, seed?: number): OutletPageBlock {
  const titles: Record<OutletPageBlockType, string> = {
    intro: 'Welcome to this outlet',
    text: 'Tell travellers your story',
    image: 'Featured photo',
    image_text: 'Photo & story',
    product_grid: 'Featured experiences',
    gallery: 'Photo gallery',
    video_embed: 'Short video highlight',
    hours: 'Hours & policies',
    contact: 'Map & location',
    amenities: 'Amenities & facilities',
    voucher_banner: 'Special traveller offer',
    cta: 'Plan your visit',
    quick_actions: 'Quick actions',
    review_highlight: 'What travellers say',
    social_proof: 'Trusted by travellers',
    faq: 'Frequently asked questions',
    spacer: '',
    divider: '',
    announcement_pill: 'Now welcoming guests daily',
    unknown: 'Unsupported section',
  };
  const [w, h] = BLOCK_DEFAULT_SIZE[type] ?? [6, 2];
  blockCounter += 1;
  const suffix = seed !== undefined ? `${seed}-${blockCounter}` : `${Date.now()}-${blockCounter}`;
  const base: OutletPageBlock = {
    id: `${type}-${suffix}`,
    type,
    sectionId: 'section-main',
    title: titles[type],
    showEyebrow: false,
    colSpan: w,
    heightMode: 'auto',
    padding: type === 'spacer' || type === 'divider' ? 'sm' : 'md',
    x: 0,
    y: 0,
    w,
    h,
  };
  if (type === 'spacer') base.minHeightPx = 48;
  if (type === 'image' || type === 'image_text' || type === 'gallery' || type === 'video_embed') {
    base.aspectRatio = '4:3';
    base.minHeightPx = 240;
  }
  if (type === 'product_grid') {
    base.productMode = 'auto_top';
    base.productColumns = 4;
    base.productShowPrice = true;
    base.productShowDescription = false;
    base.productShowBookingTag = false;
  }
  if (type === 'gallery') {
    base.galleryLayout = 'collage';
  }
  if (type === 'faq') {
    base.faqItems = DEFAULT_FAQ_ITEMS.map((item) => ({ ...item }));
  }
  return base;
}

export function createDefaultOutletPageDocument(outletName: string): OutletPageDocument {
  const blocks: OutletPageBlock[] = [
    stableDefaultBlock('intro', 'Welcome to this outlet', 0, 0, 12, 2),
    stableDefaultBlock('gallery', 'A glimpse of the place', 0, 2, 6, 3, { galleryLayout: 'collage', aspectRatio: '4:3', minHeightPx: 240 }),
    stableDefaultBlock('cta', 'Ready to explore?', 6, 2, 6, 3, { cta: 'Explore experiences', buttonLink: '#featured-products' }),
    stableDefaultBlock('hours', 'Opening hours', 0, 5, 6, 2),
    stableDefaultBlock('contact', 'Find this outlet', 6, 5, 6, 2),
    stableDefaultBlock('product_grid', 'Featured experiences', 0, 7, 12, 3, {
      productMode: 'auto_top',
      productColumns: 4,
      productShowPrice: true,
      productShowDescription: false,
      productShowBookingTag: false,
    }),
  ];
  return {
    version: 2,
    hero: {
      id: 'hero',
      type: 'hero',
      showEyebrow: false,
      title: outletName || 'Discover this outlet',
      body: DEFAULT_HERO_BODY,
      textAlign: 'left',
      overlayOpacity: 0.4,
      imagePosition: 'center',
      focalX: 50,
      focalY: 50,
      minHeightPx: 320,
    },
    sections: [
      {
        id: 'section-main',
        layout: 'bento',
        blockIds: blocks.map((b) => b.id),
        paddingY: 'md',
      },
    ],
    blocks,
    gallery: [],
    brandColour: '#0F1B4C',
    fontFamily: 'Plus Jakarta Sans',
    theme: { ...DEFAULT_OUTLET_THEME },
    featuredIds: [],
    seoTitle: outletName ? `${outletName} · Malaysia Tourism` : '',
    seoDescription: '',
  };
}

function sanitizeSurface(raw: unknown, legacyBackgroundColor?: string): OutletBlockSurface | undefined {
  if (raw && typeof raw === 'object') {
    const src = raw as Record<string, unknown>;
    const mode: SurfaceMode = src.mode === 'gradient' || src.mode === 'photo' ? src.mode : 'solid';
    const surface: OutletBlockSurface = { mode };
    if (typeof src.solidColor === 'string') surface.solidColor = normalizeHex(src.solidColor, '#FFFFFF');
    if (typeof src.solidOpacity === 'number' && Number.isFinite(src.solidOpacity)) {
      surface.solidOpacity = Math.max(0, Math.min(1, src.solidOpacity));
    }
    if (typeof src.gradientPreset === 'string' && src.gradientPreset) surface.gradientPreset = src.gradientPreset.slice(0, 80);
    if (typeof src.gradientFrom === 'string') surface.gradientFrom = normalizeHex(src.gradientFrom, '#F5F7FB');
    if (typeof src.gradientTo === 'string') surface.gradientTo = normalizeHex(src.gradientTo, '#E6EEF8');
    if (typeof src.gradientAngle === 'number' && Number.isFinite(src.gradientAngle)) {
      surface.gradientAngle = Math.max(0, Math.min(360, Math.round(src.gradientAngle)));
    }
    if (typeof src.photoUrl === 'string' && src.photoUrl) surface.photoUrl = src.photoUrl;
    if (typeof src.photoAssetId === 'string' && src.photoAssetId) surface.photoAssetId = src.photoAssetId;
    if (src.photoFit === 'cover' || src.photoFit === 'contain') surface.photoFit = src.photoFit as PhotoFitMode;
    if (typeof src.focalX === 'number' && Number.isFinite(src.focalX)) surface.focalX = Math.max(0, Math.min(100, Math.round(src.focalX)));
    if (typeof src.focalY === 'number' && Number.isFinite(src.focalY)) surface.focalY = Math.max(0, Math.min(100, Math.round(src.focalY)));
    if (src.overlayMode === 'none' || src.overlayMode === 'dark' || src.overlayMode === 'light') {
      surface.overlayMode = src.overlayMode as PhotoOverlayMode;
    }
    if (typeof src.overlayOpacity === 'number' && Number.isFinite(src.overlayOpacity)) {
      surface.overlayOpacity = Math.max(0, Math.min(0.85, Number(src.overlayOpacity.toFixed(2))));
    }
    if (src.framing === 'bordered' || src.framing === 'borderless' || src.framing === 'elevated') {
      surface.framing = src.framing as CardFraming;
    }
    if (src.buttonStyle === 'solid' || src.buttonStyle === 'outline' || src.buttonStyle === 'link') {
      surface.buttonStyle = src.buttonStyle as ButtonVisualStyle;
    }
    return surface;
  }
  if (legacyBackgroundColor && /^#[0-9a-fA-F]{6}$/.test(legacyBackgroundColor)) {
    return {
      mode: 'solid',
      solidColor: legacyBackgroundColor.toUpperCase(),
      solidOpacity: 1,
      framing: 'bordered',
      buttonStyle: 'solid',
    };
  }
  return undefined;
}

export function hasPlacement(block: OutletPageBlock): boolean {
  return [block.x, block.y, block.w, block.h].every((value) => typeof value === 'number' && Number.isFinite(value))
    && block.w >= 1
    && block.h >= 1;
}

/**
 * Reflows blocks cleanly into a non-overlapping 12-column Bento grid while
 * preserving reading order and colSpan widths. Deterministic and pure.
 */
export function reflowBlocksTo12Grid(blocks: OutletPageBlock[]): OutletPageBlock[] {
  let cursorX = 0;
  let cursorY = 0;
  let rowMaxH = 0;

  return blocks.map((block) => {
    const minCol = BLOCK_MIN_COL_SPAN[block.type] ?? 3;
    const colSpan = Math.max(minCol, Math.min(GRID_COLS, block.colSpan ?? block.w ?? BLOCK_DEFAULT_SIZE[block.type][0]));
    const h = Math.max(1, block.h || BLOCK_DEFAULT_SIZE[block.type][1]);
    if (cursorX + colSpan > GRID_COLS) {
      cursorY += Math.max(1, rowMaxH);
      cursorX = 0;
      rowMaxH = 0;
    }
    const placed: OutletPageBlock = {
      ...block,
      colSpan,
      x: cursorX,
      y: cursorY,
      w: colSpan,
      h,
    };
    cursorX += colSpan;
    rowMaxH = Math.max(rowMaxH, h);
    return placed;
  });
}

/**
 * Documents written before the grid have no coordinates. Stack those blocks
 * full-width in their stored order, below anything already placed.
 */
export function backfillPlacement(blocks: OutletPageBlock[]): OutletPageBlock[] {
  let nextY = blocks.reduce((low, block) => (hasPlacement(block) ? Math.max(low, block.y + block.h) : low), 0);
  return blocks.map((block) => {
    if (hasPlacement(block)) {
      const colSpan = Math.max(1, Math.min(GRID_COLS, block.colSpan ?? block.w));
      return { ...block, w: colSpan, colSpan };
    }
    const h = BLOCK_DEFAULT_SIZE[block.type]?.[1] ?? 2;
    const placed: OutletPageBlock = { ...block, x: 0, y: nextY, w: GRID_COLS, colSpan: GRID_COLS, h };
    nextY += h;
    return placed;
  });
}

/**
 * Pure, deterministic, idempotent migration engine (`migrateOutletLayout`).
 *
 * Guarantees:
 * 1. Never calls `Math.random()` or `crypto.randomUUID()` (SSR/hydration safe).
 * 2. Migrates legacy v1 8-column layouts (`3x2`, `4x3`, `8x2`, etc.) into
 *    the 12-column elastic Bento grid with per-block `minColSpan` guardrails.
 * 3. Strips legacy fixed pixel height constraints on content blocks (`heightMode: 'auto'`).
 * 4. Migrates legacy `style.backgroundColor` into the 4-state `surface` engine.
 * 5. Handles unknown block types gracefully (`type: 'unknown'`, `unknownType: rawType`)
 *    without crashing rendering or validation.
 * 6. Idempotent: `migrateOutletLayout(migrateOutletLayout(raw))` equals `migrateOutletLayout(raw)`.
 */
export function migrateOutletLayout(
  value: unknown,
  legacy?: LegacyOutletPageFields,
): OutletPageDocument {
  const source = value && typeof value === 'object' ? value as Record<string, unknown> : {};
  const fallback = legacy || {};
  const defaults = createDefaultOutletPageDocument('');
  const rawVersion = typeof source.version === 'number' && Number.isInteger(source.version) ? source.version : 1;
  const isLegacyV1 = rawVersion < 2;

  const sourceBlocks = arrayValue<unknown>(source.blocks ?? fallback.blocks);
  const legacyHero = sourceBlocks.find(
    (block) => Boolean(block && typeof block === 'object' && (block as Record<string, unknown>).type === 'hero'),
  ) as Record<string, unknown> | undefined;

  const rawHero = source.hero && typeof source.hero === 'object' ? source.hero as Record<string, unknown> : undefined;
  const heroUrl = stringValue(rawHero?.imageUrl) || stringValue(source.hero_url ?? fallback.hero_url) || stringValue(legacyHero?.imageUrl ?? legacyHero?.image);

  const hero: HeroBlock = {
    id: stringValue(rawHero?.id ?? legacyHero?.id, 'hero'),
    type: 'hero',
    eyebrow: stringValue(rawHero?.eyebrow) || undefined,
    showEyebrow: Boolean(rawHero?.showEyebrow),
    title: stringValue(rawHero?.title ?? legacyHero?.title, defaults.hero.title),
    body: stringValue(rawHero?.body ?? legacyHero?.body, defaults.hero.body),
    imageUrl: heroUrl || undefined,
    assetId: stringValue(rawHero?.assetId) || undefined,
    cta: stringValue(rawHero?.cta ?? legacyHero?.cta) || undefined,
    buttonLink: stringValue(rawHero?.buttonLink) || undefined,
    overlayOpacity: typeof rawHero?.overlayOpacity === 'number' ? Math.max(0, Math.min(1, rawHero.overlayOpacity)) : 0.4,
    imagePosition: stringValue(rawHero?.imagePosition, 'center'),
    focalX: clampInt(rawHero?.focalX, 0, 100, 50),
    focalY: clampInt(rawHero?.focalY, 0, 100, 50),
    minHeightPx: clampInt(rawHero?.minHeightPx, 180, 720, 320),
    textAlign: rawHero?.textAlign === 'center' || rawHero?.textAlign === 'right' ? rawHero.textAlign : 'left',
    ...(rawHero?.surface ? { surface: sanitizeSurface(rawHero.surface) } : {}),
  };

  // Detect whether legacy numeric coordinates were authored on the 8-col grid.
  const nonHeroRawBlocks = sourceBlocks.filter(
    (item): item is Record<string, unknown> => Boolean(item && typeof item === 'object' && (item as Record<string, unknown>).type !== 'hero'),
  );
  const maxRightEdge = nonHeroRawBlocks.reduce((max, item) => {
    const x = typeof item.x === 'number' ? item.x : 0;
    const w = typeof item.w === 'number' ? item.w : 0;
    return Math.max(max, x + w);
  }, 0);
  const shouldScale8To12 = isLegacyV1 && maxRightEdge > 0 && maxRightEdge <= LEGACY_GRID_COLS;

  const seenIds = new Set<string>();
  const migratedBlocks: OutletPageBlock[] = [];

  nonHeroRawBlocks.forEach((rawBlock, index) => {
    const rawType = stringValue(rawBlock.type);
    if (!rawType) return;
    const isKnown = (outletPageBlockTypes as readonly string[]).includes(rawType);
    const type: OutletPageBlockType = isKnown ? (rawType as OutletPageBlockType) : 'unknown';

    let id = stringValue(rawBlock.id, `migrated-block-${index + 1}`);
    if (seenIds.has(id)) id = `${id}-${index + 1}`;
    seenIds.add(id);

    const minCol = BLOCK_MIN_COL_SPAN[type] ?? 3;
    const rawStyle = rawBlock.style && typeof rawBlock.style === 'object'
      ? rawBlock.style as Record<string, unknown>
      : undefined;
    const legacyBg = typeof rawStyle?.backgroundColor === 'string' ? rawStyle.backgroundColor : undefined;
    const surface = sanitizeSurface(rawBlock.surface, legacyBg);

    const rawHasCoords = typeof rawBlock.x === 'number'
      && typeof rawBlock.y === 'number'
      && typeof rawBlock.w === 'number'
      && typeof rawBlock.h === 'number'
      && rawBlock.w >= 1
      && rawBlock.h >= 1;

    let colSpan: number;
    if (typeof rawBlock.colSpan === 'number' && Number.isInteger(rawBlock.colSpan)) {
      colSpan = Math.max(minCol, Math.min(GRID_COLS, rawBlock.colSpan));
    } else if (rawHasCoords) {
      colSpan = shouldScale8To12
        ? mapLegacyColsTo12(rawBlock.w as number, minCol)
        : Math.max(minCol, Math.min(GRID_COLS, Math.round(rawBlock.w as number)));
    } else {
      colSpan = GRID_COLS;
    }

    const block: OutletPageBlock = {
      id,
      type,
      ...(type === 'unknown' ? { unknownType: stringValue(rawBlock.unknownType, rawType) } : {}),
      sectionId: stringValue(rawBlock.sectionId, 'section-main'),
      showEyebrow: Boolean(rawBlock.showEyebrow),
      ...(typeof rawBlock.eyebrow === 'string' && rawBlock.eyebrow ? { eyebrow: rawBlock.eyebrow } : {}),
      colSpan,
      heightMode: rawBlock.heightMode === 'compact' || rawBlock.heightMode === 'tall' ? rawBlock.heightMode : 'auto',
      padding: rawBlock.padding === 'sm' || rawBlock.padding === 'lg' ? rawBlock.padding : 'md',
      x: rawHasCoords ? Math.max(0, Math.min(GRID_COLS - colSpan, Math.round((rawBlock.x as number) * (shouldScale8To12 ? 1.5 : 1)))) : 0,
      y: rawHasCoords ? Math.max(0, Math.round(rawBlock.y as number)) : 0,
      w: colSpan,
      h: rawHasCoords ? Math.max(1, Math.round(rawBlock.h as number)) : (BLOCK_DEFAULT_SIZE[type]?.[1] ?? 2),
    };

    for (const key of ['title', 'body', 'image', 'imageUrl', 'assetId', 'cta', 'buttonLink', 'videoUrl', 'voucherCode', 'voucherDiscount'] as const) {
      if (typeof rawBlock[key] === 'string' && rawBlock[key]) {
        block[key] = rawBlock[key] as string;
      }
    }
    if (Array.isArray(rawBlock.productIds)) {
      block.productIds = rawBlock.productIds.filter((item): item is string => typeof item === 'string').slice(0, 12);
    }
    if (rawBlock.productMode === 'auto_top' || rawBlock.productMode === 'manual') {
      block.productMode = rawBlock.productMode;
    }
    if (rawBlock.productColumns === 2 || rawBlock.productColumns === 3 || rawBlock.productColumns === 4) {
      block.productColumns = rawBlock.productColumns;
    }
    if (typeof rawBlock.productShowPrice === 'boolean') block.productShowPrice = rawBlock.productShowPrice;
    if (typeof rawBlock.productShowDescription === 'boolean') block.productShowDescription = rawBlock.productShowDescription;
    if (typeof rawBlock.productShowBookingTag === 'boolean') block.productShowBookingTag = rawBlock.productShowBookingTag;
    if (rawBlock.galleryLayout === 'collage' || rawBlock.galleryLayout === 'swipe' || rawBlock.galleryLayout === 'carousel') {
      block.galleryLayout = rawBlock.galleryLayout;
    }
    if (rawBlock.quickActions && typeof rawBlock.quickActions === 'object') {
      const qa = rawBlock.quickActions as Record<string, unknown>;
      const cleaned: OutletBlockQuickActions = {};
      if (typeof qa.whatsapp === 'string' && qa.whatsapp) cleaned.whatsapp = qa.whatsapp;
      if (typeof qa.waze === 'string' && qa.waze) cleaned.waze = qa.waze;
      if (typeof qa.googleMaps === 'string' && qa.googleMaps) cleaned.googleMaps = qa.googleMaps;
      if (typeof qa.phone === 'string' && qa.phone) cleaned.phone = qa.phone;
      if (Object.keys(cleaned).length) block.quickActions = cleaned;
    }
    if (Array.isArray(rawBlock.faqItems)) {
      block.faqItems = rawBlock.faqItems
        .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
        .map((item, faqIndex) => ({
          id: stringValue(item.id, `faq-${faqIndex + 1}`),
          question: stringValue(item.question),
          answer: stringValue(item.answer),
        }))
        .slice(0, 12);
    }
    if (isVisualBlockType(type)) {
      if (typeof rawBlock.minHeightPx === 'number' && Number.isFinite(rawBlock.minHeightPx)) {
        block.minHeightPx = clampInt(rawBlock.minHeightPx, 16, 960, 240);
      } else if (type === 'spacer') {
        block.minHeightPx = 48;
      }
      if (rawBlock.aspectRatio === 'auto' || rawBlock.aspectRatio === '1:1' || rawBlock.aspectRatio === '4:3' || rawBlock.aspectRatio === '16:9' || rawBlock.aspectRatio === '3:4') {
        block.aspectRatio = rawBlock.aspectRatio;
      }
    }
    if (rawStyle) {
      const cleanedStyle: NonNullable<OutletPageBlock['style']> = {};
      if (typeof rawStyle.backgroundColor === 'string' && /^#[0-9a-fA-F]{6}$/.test(rawStyle.backgroundColor)) {
        cleanedStyle.backgroundColor = rawStyle.backgroundColor.toUpperCase();
      }
      if (rawStyle.textAlign === 'left' || rawStyle.textAlign === 'center' || rawStyle.textAlign === 'right') {
        cleanedStyle.textAlign = rawStyle.textAlign;
      }
      if (rawStyle.spacing === 'compact' || rawStyle.spacing === 'medium' || rawStyle.spacing === 'large') {
        cleanedStyle.spacing = rawStyle.spacing;
      }
      if (Object.keys(cleanedStyle).length) block.style = cleanedStyle;
    }
    if (surface) block.surface = surface;
    if (rawBlock.mobile && typeof rawBlock.mobile === 'object') {
      const m = rawBlock.mobile as Record<string, unknown>;
      const mobile: OutletBlockMobileOverride = {};
      if (typeof m.order === 'number' && Number.isInteger(m.order) && m.order >= 0) mobile.order = m.order;
      if (m.span === 'half' || m.span === 'full') mobile.span = m.span;
      if (typeof m.hidden === 'boolean') mobile.hidden = m.hidden;
      if (Object.keys(mobile).length) block.mobile = mobile;
    }
    if (rawBlock.overrides && typeof rawBlock.overrides === 'object') {
      const o = rawBlock.overrides as Record<string, unknown>;
      const overrides: OutletBlockOverrides = {};
      for (const key of ['hours', 'address', 'phone', 'review'] as const) {
        if (typeof o[key] === 'string' && o[key].trim()) overrides[key] = o[key];
      }
      if (Object.keys(overrides).length) block.overrides = overrides;
    }

    migratedBlocks.push(block);
  });

  // Sort legacy blocks in reading order before reflowing if migrating from v1 or missing coords.
  const needsReflow = shouldScale8To12 || nonHeroRawBlocks.some((b) => typeof b.x !== 'number' || typeof b.w !== 'number');
  let finalBlocks: OutletPageBlock[];
  if (needsReflow) {
    const ordered = [...migratedBlocks].sort((a, b) => (a.y - b.y) || (a.x - b.x));
    finalBlocks = reflowBlocksTo12Grid(ordered);
  } else {
    // Verify no overlaps or out-of-bounds on v2 blocks; reflow only if invalid.
    const validLayout = migratedBlocks.every((block) =>
      block.x >= 0
      && block.y >= 0
      && block.x + block.w <= GRID_COLS
      && fits(migratedBlocks, block, GRID_COLS, gridRowCount(migratedBlocks), block.id),
    );
    finalBlocks = validLayout ? migratedBlocks : reflowBlocksTo12Grid(migratedBlocks);
  }

  // Normalize sections so every block belongs to a section.
  const validBlockIds = new Set(finalBlocks.map((b) => b.id));
  const rawSections = arrayValue<unknown>(source.sections);
  const assignedIds = new Set<string>();
  const sections: OutletPageSection[] = [];

  rawSections.forEach((rawSection, idx) => {
    if (!rawSection || typeof rawSection !== 'object') return;
    const s = rawSection as Record<string, unknown>;
    const layout: SectionLayoutMode = s.layout === 'full-bleed' || s.layout === 'split' ? s.layout : 'bento';
    const blockIds = arrayValue<unknown>(s.blockIds)
      .filter((id): id is string => typeof id === 'string' && validBlockIds.has(id) && !assignedIds.has(id));
    blockIds.forEach((id) => assignedIds.add(id));
    sections.push({
      id: stringValue(s.id, `section-${idx + 1}`),
      layout,
      ...(typeof s.title === 'string' && s.title ? { title: s.title } : {}),
      blockIds,
      ...(typeof s.background === 'string' && /^#[0-9a-fA-F]{6}$/.test(s.background) ? { background: s.background.toUpperCase() } : {}),
      paddingY: s.paddingY === 'sm' || s.paddingY === 'lg' ? s.paddingY : 'md',
    });
  });

  const orphanIds = finalBlocks.filter((b) => !assignedIds.has(b.id)).map((b) => b.id);
  if (sections.length === 0) {
    sections.push({
      id: 'section-main',
      layout: 'bento',
      blockIds: finalBlocks.map((b) => b.id),
      paddingY: 'md',
    });
  } else if (orphanIds.length > 0) {
    sections[sections.length - 1] = {
      ...sections[sections.length - 1],
      blockIds: [...sections[sections.length - 1].blockIds, ...orphanIds],
    };
  }

  // Keep each block's sectionId synced with its owning section.
  const sectionIdByBlock = new Map<string, string>();
  sections.forEach((section) => {
    section.blockIds.forEach((id) => sectionIdByBlock.set(id, section.id));
  });
  const syncedBlocks = finalBlocks.map((block) => ({
    ...block,
    sectionId: sectionIdByBlock.get(block.id) || sections[0].id,
  }));

  const gallerySource = arrayValue<unknown>(source.gallery ?? fallback.gallery);
  const gallery = gallerySource.map((item) => {
    if (typeof item === 'string') return { url: item };
    if (item && typeof item === 'object' && typeof (item as Record<string, unknown>).url === 'string') {
      const obj = item as Record<string, unknown>;
      return {
        url: obj.url as string,
        ...(typeof obj.alt === 'string' && obj.alt ? { alt: obj.alt } : {}),
        ...(typeof obj.assetId === 'string' && obj.assetId ? { assetId: obj.assetId } : {}),
      };
    }
    return null;
  }).filter((item): item is GalleryItem => Boolean(item?.url)).slice(0, 50);

  const featuredSource = source.featuredIds ?? source.featured_ids ?? fallback.featured_ids;
  const featuredIds = arrayValue<unknown>(featuredSource).filter((id): id is string => typeof id === 'string').slice(0, 12);

  const rawTheme = source.theme && typeof source.theme === 'object' ? source.theme as Record<string, unknown> : undefined;
  const theme: OutletPageTheme = {
    canvasBackground: normalizeHex(typeof rawTheme?.canvasBackground === 'string' ? rawTheme.canvasBackground : undefined, DEFAULT_OUTLET_THEME.canvasBackground),
    fontPairing: rawTheme?.fontPairing === 'resort-editorial' ? 'resort-editorial' : 'modern-sans',
    cardStyle: rawTheme?.cardStyle === 'borderless' || rawTheme?.cardStyle === 'elevated' ? rawTheme.cardStyle : 'bordered',
    borderRadius: rawTheme?.borderRadius === 8 || rawTheme?.borderRadius === 24 ? rawTheme.borderRadius : 16,
    gridGap: rawTheme?.gridGap === 'sm' || rawTheme?.gridGap === 'lg' ? rawTheme.gridGap : 'md',
  };

  const rawBrand = stringValue(source.brandColour ?? source.brand_colour ?? fallback.brand_colour, '#0F1B4C');
  const brandColour = /^#[0-9a-fA-F]{6}$/.test(rawBrand) ? rawBrand.toUpperCase() : '#0F1B4C';
  const fontFamily = stringValue(source.fontFamily ?? source.font_family ?? fallback.font_family, defaults.fontFamily);

  return {
    version: 2,
    hero,
    sections,
    blocks: syncedBlocks,
    gallery,
    brandColour,
    fontFamily,
    theme,
    featuredIds,
    seoTitle: stringValue(source.seoTitle ?? source.seo_title ?? fallback.seo_title),
    seoDescription: stringValue(source.seoDescription ?? source.seo_description ?? fallback.seo_description),
  };
}

export function normalizeOutletPageDocument(value: unknown, legacy?: LegacyOutletPageFields): OutletPageDocument {
  return migrateOutletLayout(value, legacy);
}

export function validateOutletPageDocument(value: unknown) {
  return documentSchema.safeParse(value);
}

export function documentToLegacyFields(document: OutletPageDocument): Record<string, unknown> {
  return {
    hero_url: document.hero.imageUrl || null,
    brand_colour: document.brandColour,
    font_family: document.fontFamily,
    featured_ids: document.featuredIds,
    seo_title: document.seoTitle || null,
    seo_description: document.seoDescription || null,
    blocks: [{ ...document.hero, image: document.hero.imageUrl }, ...document.blocks],
    gallery: document.gallery,
  };
}

export type OutletPageValidationResult = ReturnType<typeof validateOutletPageDocument>;
