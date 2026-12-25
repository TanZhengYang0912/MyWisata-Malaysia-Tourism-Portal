import {
  DEFAULT_OUTLET_THEME,
  reflowBlocksTo12Grid,
  type OutletPageBlock,
  type OutletPageDocument,
  type OutletPageSection,
  type OutletPageTheme,
} from '@/lib/vendor/outlet-page-schema';
import { AUTO_COVER_ASSET_ID } from '@/lib/vendor/outlet-cover';

export type StudioTemplateId =
  | 'resort-editorial'
  | 'bento-grid-pro'
  | 'deal-booking-first'
  | 'gallery-showcase'
  | 'start-from-scratch';

export interface StudioTemplateDefinition {
  id: StudioTemplateId;
  name: string;
  tagline: string;
  badge: string;
  previewBars: number[][];
  theme: OutletPageTheme;
}

export interface StudioTemplateContext {
  outletName: string;
  coverPhotoUrl?: string;
  galleryUrls?: string[];
  about?: string;
  phone?: string;
  address?: string;
  city?: string;
  state?: string;
  productIds?: string[];
}

export interface SectionPresetDefinition {
  id: string;
  name: string;
  description: string;
  layout: OutletPageSection['layout'];
  buildBlocks: (seed: number, context: StudioTemplateContext) => OutletPageBlock[];
}

export const STUDIO_TEMPLATES: StudioTemplateDefinition[] = [
  {
    id: 'resort-editorial',
    name: 'Resort Editorial',
    tagline: 'Calm serif storytelling paired with generous photo framing and stay details.',
    badge: 'Hospitality',
    previewBars: [[12], [7, 5], [12], [6, 6]],
    theme: {
      canvasBackground: '#FAF8F5',
      fontPairing: 'resort-editorial',
      cardStyle: 'bordered',
      borderRadius: 16,
      gridGap: 'lg',
    },
  },
  {
    id: 'bento-grid-pro',
    name: 'Bento Grid Pro',
    tagline: 'Balanced 12-column Bento layout highlighting offers, gallery, and quick actions.',
    badge: 'Popular',
    previewBars: [[12], [6, 6], [4, 4, 4], [12]],
    theme: {
      canvasBackground: '#F6F7F9',
      fontPairing: 'modern-sans',
      cardStyle: 'bordered',
      borderRadius: 16,
      gridGap: 'md',
    },
  },
  {
    id: 'deal-booking-first',
    name: 'Deal & Booking First',
    tagline: 'Puts vouchers, featured experiences, and direct WhatsApp booking right up top.',
    badge: 'Conversion',
    previewBars: [[12], [8, 4], [12], [6, 6]],
    theme: {
      canvasBackground: '#F6F7F9',
      fontPairing: 'modern-sans',
      cardStyle: 'elevated',
      borderRadius: 16,
      gridGap: 'md',
    },
  },
  {
    id: 'gallery-showcase',
    name: 'Gallery Showcase',
    tagline: 'Visual-first storefront celebrating photography, atmosphere, and guest reviews.',
    badge: 'Visual',
    previewBars: [[12], [8, 4], [6, 6], [12]],
    theme: {
      canvasBackground: '#FFFFFF',
      fontPairing: 'resort-editorial',
      cardStyle: 'borderless',
      borderRadius: 24,
      gridGap: 'md',
    },
  },
  {
    id: 'start-from-scratch',
    name: 'Start from Scratch',
    tagline: 'Clean canvas with a ready Hero and one story block so you can build freely.',
    badge: 'Minimal',
    previewBars: [[12], [12]],
    theme: { ...DEFAULT_OUTLET_THEME },
  },
];

function buildTemplateBlocks(
  templateId: StudioTemplateId,
  context: StudioTemplateContext,
): { sections: OutletPageSection[]; blocks: OutletPageBlock[] } {
  const area = [context.city, context.state].filter(Boolean).join(', ') || 'Malaysia';
  const storyBody = context.about?.trim()
    || `Welcome to ${context.outletName} in ${area}. Enjoy curated local hospitality, signature experiences, and warm service.`;
  const photo0 = context.coverPhotoUrl || context.galleryUrls?.[0];
  const photo1 = context.galleryUrls?.[1] || photo0;

  if (templateId === 'start-from-scratch') {
    const blocks = reflowBlocksTo12Grid([
      {
        id: 'tpl-story',
        type: 'text',
        sectionId: 'section-main',
        title: `About ${context.outletName}`,
        body: storyBody,
        showEyebrow: false,
        colSpan: 12,
        heightMode: 'auto',
        padding: 'md',
        x: 0,
        y: 0,
        w: 12,
        h: 2,
      },
    ]);
    return {
      sections: [{ id: 'section-main', layout: 'bento', blockIds: blocks.map((b) => b.id), paddingY: 'md' }],
      blocks,
    };
  }

  if (templateId === 'resort-editorial') {
    const raw: OutletPageBlock[] = [
      {
        id: 'tpl-announcement',
        type: 'announcement_pill',
        sectionId: 'section-story',
        title: `Direct reservations & local experiences in ${area}`,
        showEyebrow: false,
        colSpan: 12,
        heightMode: 'auto',
        padding: 'sm',
        surface: { mode: 'solid', solidColor: '#F3ECE1', solidOpacity: 1, buttonStyle: 'solid' },
        x: 0, y: 0, w: 12, h: 1,
      },
      {
        id: 'tpl-intro',
        type: 'intro',
        sectionId: 'section-story',
        title: 'The experience',
        body: storyBody,
        showEyebrow: false,
        colSpan: 7,
        heightMode: 'auto',
        padding: 'lg',
        surface: { mode: 'solid', solidColor: '#FFFFFF', solidOpacity: 1, buttonStyle: 'solid' },
        x: 0, y: 1, w: 7, h: 3,
      },
      {
        id: 'tpl-photo',
        type: 'image',
        sectionId: 'section-story',
        title: `${context.outletName} atmosphere`,
        imageUrl: photo1,
        showEyebrow: false,
        colSpan: 5,
        heightMode: 'auto',
        aspectRatio: '4:3',
        minHeightPx: 260,
        padding: 'sm',
        x: 7, y: 1, w: 5, h: 3,
      },
      {
        id: 'tpl-products',
        type: 'product_grid',
        sectionId: 'section-offers',
        title: 'Curated stays & experiences',
        body: 'Reserve directly with real-time availability.',
        productMode: 'auto_top',
        productColumns: 4,
        productShowPrice: true,
        productShowDescription: false,
        productShowBookingTag: false,
        showEyebrow: false,
        colSpan: 12,
        heightMode: 'auto',
        padding: 'md',
        x: 0, y: 4, w: 12, h: 3,
      },
      {
        id: 'tpl-amenities',
        type: 'amenities',
        sectionId: 'section-details',
        title: 'Amenities & facilities',
        showEyebrow: false,
        colSpan: 6,
        heightMode: 'auto',
        padding: 'md',
        x: 0, y: 7, w: 6, h: 2,
      },
      {
        id: 'tpl-hours',
        type: 'hours',
        sectionId: 'section-details',
        title: 'Hours & policies',
        showEyebrow: false,
        colSpan: 6,
        heightMode: 'auto',
        padding: 'md',
        x: 6, y: 7, w: 6, h: 2,
      },
      {
        id: 'tpl-contact',
        type: 'contact',
        sectionId: 'section-details',
        title: 'Map & location',
        showEyebrow: false,
        colSpan: 6,
        heightMode: 'auto',
        padding: 'md',
        x: 0, y: 9, w: 6, h: 2,
      },
      {
        id: 'tpl-review',
        type: 'review_highlight',
        sectionId: 'section-details',
        title: 'Traveller impressions',
        showEyebrow: false,
        colSpan: 6,
        heightMode: 'auto',
        padding: 'md',
        surface: { mode: 'solid', solidColor: '#0F1B4C', solidOpacity: 1, buttonStyle: 'solid' },
        x: 6, y: 9, w: 6, h: 2,
      },
    ];
    const blocks = reflowBlocksTo12Grid(raw);
    return {
      sections: [
        { id: 'section-story', layout: 'bento', blockIds: ['tpl-announcement', 'tpl-intro', 'tpl-photo'], paddingY: 'md' },
        { id: 'section-offers', layout: 'bento', blockIds: ['tpl-products'], paddingY: 'md' },
        { id: 'section-details', layout: 'bento', blockIds: ['tpl-amenities', 'tpl-hours', 'tpl-contact', 'tpl-review'], paddingY: 'md' },
      ],
      blocks,
    };
  }

  if (templateId === 'deal-booking-first') {
    const raw: OutletPageBlock[] = [
      {
        id: 'tpl-quick-actions',
        type: 'quick_actions',
        sectionId: 'section-action',
        title: 'Reach us directly',
        quickActions: {
          phone: context.phone || undefined,
          googleMaps: [context.outletName, context.address, context.city, context.state].filter(Boolean).join(', '),
        },
        showEyebrow: false,
        colSpan: 12,
        heightMode: 'auto',
        padding: 'sm',
        x: 0, y: 0, w: 12, h: 1,
      },
      {
        id: 'tpl-voucher',
        type: 'voucher_banner',
        sectionId: 'section-action',
        title: 'Direct booking offer',
        body: 'Claim our latest traveller voucher before you reserve.',
        cta: 'View experiences',
        buttonLink: '#featured-products',
        showEyebrow: false,
        colSpan: 8,
        heightMode: 'auto',
        padding: 'md',
        surface: { mode: 'solid', solidColor: '#0F1B4C', solidOpacity: 1, buttonStyle: 'solid' },
        x: 0, y: 1, w: 8, h: 2,
      },
      {
        id: 'tpl-cta',
        type: 'cta',
        sectionId: 'section-action',
        title: 'Plan your visit',
        body: 'Instant confirmation on MYLawatan.',
        cta: 'Book now',
        buttonLink: '#featured-products',
        showEyebrow: false,
        colSpan: 4,
        heightMode: 'auto',
        padding: 'md',
        surface: { mode: 'solid', solidColor: '#EDF2FA', solidOpacity: 1, buttonStyle: 'solid' },
        x: 8, y: 1, w: 4, h: 2,
      },
      {
        id: 'tpl-products',
        type: 'product_grid',
        sectionId: 'section-catalog',
        title: 'Most booked at this outlet',
        productMode: 'auto_top',
        productColumns: 4,
        productShowPrice: true,
        productShowDescription: false,
        productShowBookingTag: false,
        showEyebrow: false,
        colSpan: 12,
        heightMode: 'auto',
        padding: 'md',
        x: 0, y: 3, w: 12, h: 3,
      },
      {
        id: 'tpl-faq',
        type: 'faq',
        sectionId: 'section-trust',
        title: 'Before you visit',
        faqItems: [
          { id: 'faq-1', question: 'How do I redeem my booking?', answer: 'Show your MYLawatan booking confirmation at reception upon arrival.' },
          { id: 'faq-2', question: 'Can I reschedule my visit?', answer: 'Contact our team via chat or WhatsApp at least 24 hours ahead.' },
        ],
        showEyebrow: false,
        colSpan: 6,
        heightMode: 'auto',
        padding: 'md',
        x: 0, y: 6, w: 6, h: 2,
      },
      {
        id: 'tpl-contact',
        type: 'contact',
        sectionId: 'section-trust',
        title: 'Location & directions',
        showEyebrow: false,
        colSpan: 6,
        heightMode: 'auto',
        padding: 'md',
        x: 6, y: 6, w: 6, h: 2,
      },
    ];
    const blocks = reflowBlocksTo12Grid(raw);
    return {
      sections: [
        { id: 'section-action', layout: 'bento', blockIds: ['tpl-quick-actions', 'tpl-voucher', 'tpl-cta'], paddingY: 'md' },
        { id: 'section-catalog', layout: 'bento', blockIds: ['tpl-products'], paddingY: 'md' },
        { id: 'section-trust', layout: 'bento', blockIds: ['tpl-faq', 'tpl-contact'], paddingY: 'md' },
      ],
      blocks,
    };
  }

  if (templateId === 'gallery-showcase') {
    const raw: OutletPageBlock[] = [
      {
        id: 'tpl-gallery',
        type: 'gallery',
        sectionId: 'section-gallery',
        title: 'Inside the space',
        galleryLayout: 'collage',
        aspectRatio: '16:9',
        minHeightPx: 300,
        showEyebrow: false,
        colSpan: 8,
        heightMode: 'auto',
        padding: 'md',
        x: 0, y: 0, w: 8, h: 3,
      },
      {
        id: 'tpl-story',
        type: 'text',
        sectionId: 'section-gallery',
        title: 'Our story',
        body: storyBody,
        showEyebrow: false,
        colSpan: 4,
        heightMode: 'auto',
        padding: 'md',
        surface: { mode: 'solid', solidColor: '#FAF8F5', solidOpacity: 1, buttonStyle: 'solid' },
        x: 8, y: 0, w: 4, h: 3,
      },
      {
        id: 'tpl-review',
        type: 'review_highlight',
        sectionId: 'section-info',
        title: 'Guest highlights',
        showEyebrow: false,
        colSpan: 6,
        heightMode: 'auto',
        padding: 'md',
        x: 0, y: 3, w: 6, h: 2,
      },
      {
        id: 'tpl-contact',
        type: 'contact',
        sectionId: 'section-info',
        title: 'Visit us',
        showEyebrow: false,
        colSpan: 6,
        heightMode: 'auto',
        padding: 'md',
        x: 6, y: 3, w: 6, h: 2,
      },
      {
        id: 'tpl-products',
        type: 'product_grid',
        sectionId: 'section-info',
        title: 'Explore experiences',
        productMode: 'auto_top',
        productColumns: 4,
        productShowPrice: true,
        productShowDescription: false,
        productShowBookingTag: false,
        showEyebrow: false,
        colSpan: 12,
        heightMode: 'auto',
        padding: 'md',
        x: 0, y: 5, w: 12, h: 3,
      },
    ];
    const blocks = reflowBlocksTo12Grid(raw);
    return {
      sections: [
        { id: 'section-gallery', layout: 'bento', blockIds: ['tpl-gallery', 'tpl-story'], paddingY: 'md' },
        { id: 'section-info', layout: 'bento', blockIds: ['tpl-review', 'tpl-contact', 'tpl-products'], paddingY: 'md' },
      ],
      blocks,
    };
  }

  // Default: bento-grid-pro
  const raw: OutletPageBlock[] = [
    {
      id: 'tpl-intro',
      type: 'intro',
      sectionId: 'section-main',
      title: `Welcome to ${context.outletName}`,
      body: storyBody,
      showEyebrow: false,
      colSpan: 6,
      heightMode: 'auto',
      padding: 'md',
      x: 0, y: 0, w: 6, h: 2,
    },
    {
      id: 'tpl-cta',
      type: 'cta',
      sectionId: 'section-main',
      title: 'Ready to explore?',
      body: 'Browse curated rooms, dining, and activities from this outlet.',
      cta: 'Explore experiences',
      buttonLink: '#featured-products',
      showEyebrow: false,
      colSpan: 6,
      heightMode: 'auto',
      padding: 'md',
      surface: { mode: 'solid', solidColor: '#0F1B4C', solidOpacity: 1, buttonStyle: 'solid' },
      x: 6, y: 0, w: 6, h: 2,
    },
    {
      id: 'tpl-hours',
      type: 'hours',
      sectionId: 'section-main',
      title: 'Hours & policies',
      showEyebrow: false,
      colSpan: 4,
      heightMode: 'auto',
      padding: 'md',
      x: 0, y: 2, w: 4, h: 2,
    },
    {
      id: 'tpl-contact',
      type: 'contact',
      sectionId: 'section-main',
      title: 'Map & location',
      showEyebrow: false,
      colSpan: 4,
      heightMode: 'auto',
      padding: 'md',
      x: 4, y: 2, w: 4, h: 2,
    },
    {
      id: 'tpl-review',
      type: 'review_highlight',
      sectionId: 'section-main',
      title: 'Traveller reviews',
      showEyebrow: false,
      colSpan: 4,
      heightMode: 'auto',
      padding: 'md',
      x: 8, y: 2, w: 4, h: 2,
    },
    {
      id: 'tpl-products',
      type: 'product_grid',
      sectionId: 'section-main',
      title: 'Featured experiences',
      productMode: 'auto_top',
      productColumns: 4,
      productShowPrice: true,
      productShowDescription: false,
      productShowBookingTag: false,
      showEyebrow: false,
      colSpan: 12,
      heightMode: 'auto',
      padding: 'md',
      x: 0, y: 4, w: 12, h: 3,
    },
  ];
  const blocks = reflowBlocksTo12Grid(raw);
  return {
    sections: [{ id: 'section-main', layout: 'bento', blockIds: blocks.map((b) => b.id), paddingY: 'md' }],
    blocks,
  };
}

/**
 * Applies a curated template to a document.
 * In `remix` mode, preserves the merchant's existing real content (hero title/body/image,
 * story copy, photos, selected products, overrides, FAQ, quick actions, gallery, SEO)
 * while applying the new template's layout, Bento proportions, surfaces, and theme.
 */
export function applyStudioTemplate(
  templateId: StudioTemplateId,
  context: StudioTemplateContext,
  existing?: OutletPageDocument | null,
  mode: 'replace' | 'remix' = 'remix',
): OutletPageDocument {
  const def = STUDIO_TEMPLATES.find((t) => t.id === templateId) ?? STUDIO_TEMPLATES[1];
  const { sections, blocks: templateBlocks } = buildTemplateBlocks(templateId, context);

  const existingByType = new Map<string, OutletPageBlock>();
  if (mode === 'remix' && existing) {
    for (const block of existing.blocks) {
      if (!existingByType.has(block.type)) existingByType.set(block.type, block);
    }
  }

  const existingStory = existingByType.get('intro') || existingByType.get('text');
  const existingPhoto = existingByType.get('image') || existingByType.get('image_text');

  const mergedBlocks = templateBlocks.map((block) => {
    if (mode !== 'remix' || !existing) return block;
    const match = existingByType.get(block.type);
    const merged: OutletPageBlock = { ...block };
    if (match) {
      if (match.title) merged.title = match.title;
      if (match.body) merged.body = match.body;
      if (match.imageUrl || match.image) {
        merged.imageUrl = match.imageUrl || match.image;
        merged.image = merged.imageUrl;
      }
      if (match.cta) merged.cta = match.cta;
      if (match.buttonLink) merged.buttonLink = match.buttonLink;
      if (match.productIds?.length) merged.productIds = [...match.productIds];
      if (match.overrides) merged.overrides = { ...match.overrides };
      if (match.faqItems?.length) merged.faqItems = [...match.faqItems];
      if (match.quickActions) merged.quickActions = { ...match.quickActions };
      if (match.voucherCode) merged.voucherCode = match.voucherCode;
      if (match.voucherDiscount) merged.voucherDiscount = match.voucherDiscount;
    } else if ((block.type === 'intro' || block.type === 'text') && existingStory) {
      if (existingStory.title) merged.title = existingStory.title;
      if (existingStory.body) merged.body = existingStory.body;
    } else if ((block.type === 'image' || block.type === 'image_text') && existingPhoto) {
      merged.imageUrl = existingPhoto.imageUrl || existingPhoto.image || merged.imageUrl;
    }
    return merged;
  });

  const gallery = existing?.gallery?.length
    ? existing.gallery
    : (context.galleryUrls ?? []).filter(Boolean).map((url) => ({ url, alt: `${context.outletName} photo` }));

  const keepsCover = mode === 'remix' && Boolean(existing?.hero.imageUrl);
  const heroImageUrl = keepsCover
    ? existing?.hero.imageUrl
    : (context.coverPhotoUrl || gallery[0]?.url);

  return {
    version: 2,
    hero: {
      id: 'hero',
      type: 'hero',
      showEyebrow: existing?.hero.showEyebrow ?? false,
      eyebrow: existing?.hero.eyebrow,
      title: (mode === 'remix' && existing?.hero.title?.trim()) ? existing.hero.title : context.outletName || 'Discover this outlet',
      body: (mode === 'remix' && existing?.hero.body?.trim())
        ? existing.hero.body
        : (context.about?.trim() || `Experience ${context.outletName} with curated local hospitality and direct booking.`),
      imageUrl: heroImageUrl || undefined,
      assetId: keepsCover ? existing?.hero.assetId : AUTO_COVER_ASSET_ID,
      cta: existing?.hero.cta || 'Explore experiences',
      buttonLink: existing?.hero.buttonLink || '#featured-products',
      overlayOpacity: existing?.hero.overlayOpacity ?? 0.4,
      imagePosition: existing?.hero.imagePosition ?? 'center',
      focalX: existing?.hero.focalX ?? 50,
      focalY: existing?.hero.focalY ?? 50,
      minHeightPx: existing?.hero.minHeightPx ?? 320,
      textAlign: existing?.hero.textAlign ?? 'left',
    },
    sections,
    blocks: mergedBlocks,
    gallery,
    brandColour: existing?.brandColour || '#0F1B4C',
    fontFamily: def.theme.fontPairing === 'resort-editorial' ? 'Fraunces' : 'Plus Jakarta Sans',
    theme: { ...def.theme },
    featuredIds: existing?.featuredIds?.length ? existing.featuredIds : (context.productIds ?? []).slice(0, 12),
    seoTitle: existing?.seoTitle || (context.outletName ? `${context.outletName} · Malaysia Tourism` : ''),
    seoDescription: existing?.seoDescription || '',
  };
}

export const SECTION_PRESETS: SectionPresetDefinition[] = [
  {
    id: 'story-photo-split',
    name: 'Story + Photo Split',
    description: 'Side-by-side 6 + 6 editorial copy and featured photo.',
    layout: 'split',
    buildBlocks: (seed, ctx) => [
      {
        id: `preset-text-${seed}-1`,
        type: 'text',
        title: `Inside ${ctx.outletName}`,
        body: ctx.about?.trim() || 'Share what makes this destination memorable for travellers.',
        showEyebrow: false,
        colSpan: 6,
        heightMode: 'auto',
        padding: 'md',
        x: 0, y: 0, w: 6, h: 2,
      },
      {
        id: `preset-img-${seed}-2`,
        type: 'image',
        title: `${ctx.outletName} view`,
        imageUrl: ctx.coverPhotoUrl || ctx.galleryUrls?.[0],
        showEyebrow: false,
        colSpan: 6,
        heightMode: 'auto',
        aspectRatio: '4:3',
        minHeightPx: 240,
        padding: 'sm',
        x: 6, y: 0, w: 6, h: 2,
      },
    ],
  },
  {
    id: 'booking-voucher-strip',
    name: 'Voucher + CTA Strip',
    description: '8 + 4 conversion band pairing a voucher offer with a booking button.',
    layout: 'bento',
    buildBlocks: (seed) => [
      {
        id: `preset-voucher-${seed}-1`,
        type: 'voucher_banner',
        title: 'Exclusive traveller voucher',
        body: 'Apply this offer when booking directly through MYLawatan.',
        cta: 'Claim & browse',
        buttonLink: '#featured-products',
        showEyebrow: false,
        colSpan: 8,
        heightMode: 'auto',
        padding: 'md',
        surface: { mode: 'solid', solidColor: '#0F1B4C', solidOpacity: 1, buttonStyle: 'solid' },
        x: 0, y: 0, w: 8, h: 2,
      },
      {
        id: `preset-cta-${seed}-2`,
        type: 'cta',
        title: 'Ready to book?',
        body: 'Instant confirmation and local support.',
        cta: 'Reserve now',
        buttonLink: '#featured-products',
        showEyebrow: false,
        colSpan: 4,
        heightMode: 'auto',
        padding: 'md',
        surface: { mode: 'solid', solidColor: '#EDF2FA', solidOpacity: 1, buttonStyle: 'solid' },
        x: 8, y: 0, w: 4, h: 2,
      },
    ],
  },
  {
    id: 'trust-trio',
    name: 'Trust Trio (4 + 4 + 4)',
    description: 'Three equal cards for Hours, Map & Location, and Traveller Reviews.',
    layout: 'bento',
    buildBlocks: (seed) => [
      {
        id: `preset-hours-${seed}-1`,
        type: 'hours',
        title: 'Hours & policies',
        showEyebrow: false,
        colSpan: 4,
        heightMode: 'auto',
        padding: 'md',
        x: 0, y: 0, w: 4, h: 2,
      },
      {
        id: `preset-contact-${seed}-2`,
        type: 'contact',
        title: 'Map & location',
        showEyebrow: false,
        colSpan: 4,
        heightMode: 'auto',
        padding: 'md',
        x: 4, y: 0, w: 4, h: 2,
      },
      {
        id: `preset-reviews-${seed}-3`,
        type: 'review_highlight',
        title: 'Traveller reviews',
        showEyebrow: false,
        colSpan: 4,
        heightMode: 'auto',
        padding: 'md',
        x: 8, y: 0, w: 4, h: 2,
      },
    ],
  },
];
