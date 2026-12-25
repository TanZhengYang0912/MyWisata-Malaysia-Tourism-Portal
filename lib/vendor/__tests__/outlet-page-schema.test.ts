import { describe, expect, it } from 'vitest';
import {
  BLOCK_DEFAULT_SIZE,
  BLOCK_MIN_COL_SPAN,
  createDefaultOutletPageDocument,
  createOutletPageBlock,
  isContentBlockType,
  isVisualBlockType,
  migrateOutletLayout,
  normalizeOutletPageDocument,
  outletPageBlockTypes,
  validateOutletPageDocument,
} from '@/lib/vendor/outlet-page-schema';
import {
  applyStudioTemplate,
  STUDIO_TEMPLATES,
} from '@/lib/vendor/outlet-page-templates';
import {
  GRID_COLS,
  formatColSpanLabel,
  mapLegacyColsTo12,
  resolveMobileColSpan,
  resolveTabletColSpan,
  snapAspectRatio,
} from '@/lib/vendor/outlet-grid';
import {
  computeRelativeLuminance,
  resolveBodyFontCss,
  resolveHeadingFontCss,
  resolveSurfaceContrast,
} from '@/lib/vendor/outlet-surface';
import {
  countStudioPhotoReferences,
  getPhotoUploadSlotVariant,
  reduceHotelPhotos,
} from '@/lib/vendor/hotel-photo-reducer';
import {
  createHistory,
  isDocumentDirty,
  MAX_HISTORY_STEPS,
} from '@/components/vendor/outlet-builder-history';

describe('outlet page document schema', () => {
  it('normalizes legacy blocks without losing Hero title or image', () => {
    const document = normalizeOutletPageDocument({
      blocks: [{ id: 'hero-1', type: 'hero', title: 'Taste Johor', body: 'Local food', image: 'https://example.com/hero.jpg' }],
      hero_url: 'https://example.com/hero.jpg',
    });

    expect(document.hero.title).toBe('Taste Johor');
    expect(document.hero.body).toBe('Local food');
    expect(document.hero.imageUrl).toBe('https://example.com/hero.jpg');
  });

  it('creates real default blocks for an empty page', () => {
    const document = createDefaultOutletPageDocument('City Square');

    expect(document.hero.title).toBe('City Square');
    expect(document.blocks.map((block) => block.type)).toEqual([
      'intro',
      'gallery',
      'cta',
      'hours',
      'contact',
      'product_grid',
    ]);
    expect(new Set(document.blocks.map((block) => block.id)).size).toBe(document.blocks.length);
  });

  it('rejects invalid page colours and malformed image URLs', () => {
    const document = createDefaultOutletPageDocument('City Square');
    const result = validateOutletPageDocument({
      ...document,
      brandColour: 'blue',
      hero: { ...document.hero, imageUrl: 'not-a-url' },
    });

    expect(result.success).toBe(false);
  });

  it('gives every default block a non-overlapping in-bounds placement', () => {
    const document = createDefaultOutletPageDocument('City Square');

    for (const block of document.blocks) {
      expect(block.x).toBeGreaterThanOrEqual(0);
      expect(block.y).toBeGreaterThanOrEqual(0);
      expect(block.x + block.w).toBeLessThanOrEqual(GRID_COLS);
      expect(block.h).toBeGreaterThanOrEqual(1);
    }

    for (const a of document.blocks) {
      for (const b of document.blocks) {
        if (a.id === b.id) continue;
        const overlaps = a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
        expect(overlaps).toBe(false);
      }
    }
  });

  it('back-fills coordinates for legacy blocks as a full-width stack in order', () => {
    const document = normalizeOutletPageDocument({
      blocks: [
        { id: 'a', type: 'text', title: 'First' },
        { id: 'b', type: 'contact', title: 'Second' },
      ],
    });

    expect(document.blocks.map((block) => block.id)).toEqual(['a', 'b']);
    expect(document.blocks[0]).toMatchObject({ x: 0, y: 0, w: GRID_COLS, h: BLOCK_DEFAULT_SIZE.text[1] });
    expect(document.blocks[1]).toMatchObject({ x: 0, y: BLOCK_DEFAULT_SIZE.text[1], w: GRID_COLS });
  });

  it('keeps coordinates that are already present in v2 and stacks only the ones missing them', () => {
    const document = normalizeOutletPageDocument({
      version: 2,
      blocks: [
        { id: 'a', type: 'text', title: 'Placed', x: 0, y: 0, w: 6, h: 2, colSpan: 6 },
        { id: 'b', type: 'cta', title: 'Legacy' },
      ],
    });

    expect(document.blocks[0]).toMatchObject({ x: 0, y: 0, w: 6, colSpan: 6 });
    expect(document.blocks[1].colSpan).toBe(GRID_COLS);
  });

  it('rejects placements that run past the right edge of the 12-column grid', () => {
    const document = createDefaultOutletPageDocument('City Square');
    const result = validateOutletPageDocument({
      ...document,
      blocks: [{ ...document.blocks[0], x: 10, w: 4, colSpan: 4 }],
    });

    expect(result.success).toBe(false);
  });

  it('round-trips per-block overrides through validation', () => {
    const document = createDefaultOutletPageDocument('City Square');
    const result = validateOutletPageDocument({
      ...document,
      blocks: document.blocks.map((block) =>
        block.type === 'contact' ? { ...block, overrides: { phone: '+60 4-261 0000' } } : block,
      ),
    });

    expect(result.success).toBe(true);
    if (result.success) {
      const contact = result.data.blocks.find((block) => block.type === 'contact');
      expect(contact?.overrides).toEqual({ phone: '+60 4-261 0000' });
    }
  });

  it('leaves no gap in the public projection when product_grid is filtered out', () => {
    const document = createDefaultOutletPageDocument('City Square');
    const publicBlocks = document.blocks.filter((block) => block.type !== 'product_grid');
    const lastPublicRow = Math.max(...publicBlocks.map((block) => block.y + block.h));

    for (let y = 0; y < lastPublicRow; y += 1) {
      for (let x = 0; x < GRID_COLS; x += 1) {
        const covering = publicBlocks.filter(
          (block) => x >= block.x && x < block.x + block.w && y >= block.y && y < block.y + block.h,
        );
        expect(covering.length).toBe(1);
      }
    }
  });
});

describe('Outlet Studio 2.0 migration, contrast, gallery reducer & history', () => {
  it('is deterministic and idempotent across repeated migrations', () => {
    const legacy = {
      version: 1,
      hero: { id: 'hero', title: 'Pine Beach', body: 'Retreat', imageUrl: 'https://example.com/cover.jpg' },
      blocks: [
        { id: 'intro', type: 'text', title: 'About', body: 'Hello', x: 0, y: 0, w: 4, h: 2, style: { backgroundColor: '#0F1B4C' } },
        { type: 'cta', title: 'Book', x: 4, y: 0, w: 1, h: 2, minHeightPx: 140 },
        { id: 'pic', type: 'image', imageUrl: 'https://example.com/a.jpg', x: 0, y: 2, w: 4, h: 3, minHeightPx: 320 },
        { id: 'future', type: 'unrecognized_widget', title: 'Unknown' },
      ],
    };

    const pass1 = migrateOutletLayout(legacy);
    const pass1Again = migrateOutletLayout(legacy);
    const pass2 = migrateOutletLayout(pass1);

    expect(pass1).toEqual(pass1Again);
    expect(pass2).toEqual(pass1);
    expect(pass1.version).toBe(2);
    expect(validateOutletPageDocument(pass1).success).toBe(true);

    const intro = pass1.blocks.find((b) => b.id === 'intro')!;
    const cta = pass1.blocks.find((b) => b.type === 'cta')!;
    const pic = pass1.blocks.find((b) => b.id === 'pic')!;
    const unknown = pass1.blocks.find((b) => b.id === 'future')!;

    expect(intro.colSpan).toBe(6);
    expect(intro.surface).toMatchObject({ mode: 'solid', solidColor: '#0F1B4C' });
    expect(isContentBlockType('cta')).toBe(true);
    expect(cta.colSpan).toBeGreaterThanOrEqual(BLOCK_MIN_COL_SPAN.cta);
    expect(cta.minHeightPx).toBeUndefined();
    expect(isVisualBlockType('image')).toBe(true);
    expect(pic.minHeightPx).toBe(320);
    expect(unknown.type).toBe('unknown');
    expect(unknown.unknownType).toBe('unrecognized_widget');
    expect(() => migrateOutletLayout(null)).not.toThrow();
  });

  it('computes 12-col responsive spans and WCAG luminance contrast cleanly', () => {
    expect(mapLegacyColsTo12(4, 3)).toBe(6);
    expect(formatColSpanLabel(6)).toBe('Half · 6 cols');
    expect(resolveTabletColSpan(12)).toBe(6);
    expect(resolveMobileColSpan(6)).toBe(2);
    expect(resolveMobileColSpan(8, 'half')).toBe(1);
    expect(snapAspectRatio(400, 300)).toBe('4:3');
    expect(computeRelativeLuminance('#FFFFFF')).toBeGreaterThan(0.9);
    expect(resolveSurfaceContrast({ mode: 'solid', solidColor: '#0F1B4C' })).toBe('dark');
    expect(resolveSurfaceContrast({ mode: 'solid', solidColor: '#FAF8F5' })).toBe('light');
    expect(resolveSurfaceContrast({ mode: 'photo', photoUrl: 'https://example.com/a.jpg', overlayMode: 'dark', overlayOpacity: 0.45 })).toBe('dark');
  });

  it('maintains atomic Cover invariant, Zero Orphan Holes, and Studio reference count', () => {
    const promoted = reduceHotelPhotos(['a.jpg', 'b.jpg', 'c.jpg'], { type: 'SET_COVER', index: 2 });
    expect(promoted).toEqual(['c.jpg', 'a.jpg', 'b.jpg']);
    expect(reduceHotelPhotos(promoted, { type: 'DELETE', index: 0 })).toEqual(['a.jpg', 'b.jpg']);
    expect(getPhotoUploadSlotVariant(0)).toBe('empty');
    expect(getPhotoUploadSlotVariant(3)).toBe('inline-tile');
    expect(getPhotoUploadSlotVariant(4)).toBe('compact-strip');
    expect(getPhotoUploadSlotVariant(20)).toBe('full');

    const doc = createDefaultOutletPageDocument('Pine Beach');
    doc.hero.imageUrl = 'https://example.com/cover.jpg';
    doc.blocks[0].surface = { mode: 'photo', photoUrl: 'https://example.com/cover.jpg' };
    expect(countStudioPhotoReferences(doc, 'https://example.com/cover.jpg')).toBe(2);
  });

  it('caps history at 50 steps, coalesces within 500ms, flushes on blur, and clears dirty on undo', () => {
    const base = { title: 'Initial' };
    const history = createHistory(base);
    history.commit({ title: 'A' }, 'title', 1000);
    history.commit({ title: 'AB' }, 'title', 1200);
    expect(history.pastCount).toBe(1);
    history.endCoalescedCommit();
    history.commit({ title: 'ABC' }, 'title', 1300);
    expect(history.pastCount).toBe(2);
    history.undo();
    history.undo();
    expect(isDocumentDirty(history.state, base)).toBe(false);
    for (let i = 0; i < 60; i += 1) history.commit({ title: `s-${i}` });
    expect(history.pastCount).toBe(MAX_HISTORY_STEPS);
  });

  it('accepts seeded Postgres non-RFC4122 UUIDs, relative media paths, all 5 templates, and all block types', () => {
    const seededProductId = '86b47061-ed39-38d0-0138-1e4a238cd42b';
    const baseDoc = createDefaultOutletPageDocument('Alibaba');
    const seededDoc = {
      ...baseDoc,
      hero: { ...baseDoc.hero, imageUrl: '/images/outlets/alibaba-cover.jpg' },
      featuredIds: [seededProductId],
      gallery: [{ url: '/images/outlets/gallery-1.jpg', alt: 'Lobby' }],
      blocks: baseDoc.blocks.map((block) =>
        block.type === 'product_grid'
          ? { ...block, productMode: 'manual' as const, productIds: [seededProductId] }
          : block,
      ),
    };
    expect(validateOutletPageDocument(seededDoc).success).toBe(true);

    for (const tpl of STUDIO_TEMPLATES) {
      const replaced = applyStudioTemplate(
        tpl.id,
        {
          outletName: 'Alibaba',
          coverPhotoUrl: '/images/outlets/cover.jpg',
          galleryUrls: ['/images/outlets/cover.jpg'],
          city: 'Kuala Terengganu',
          state: 'Terengganu',
          productIds: [seededProductId],
        },
        null,
        'replace',
      );
      expect(validateOutletPageDocument(replaced).success, `template replace failed: ${tpl.id}`).toBe(true);

      const remixed = applyStudioTemplate(
        tpl.id,
        {
          outletName: 'Alibaba',
          coverPhotoUrl: '/images/outlets/cover.jpg',
          productIds: [seededProductId],
        },
        replaced,
        'remix',
      );
      expect(validateOutletPageDocument(remixed).success, `template remix failed: ${tpl.id}`).toBe(true);
    }

    for (const blockType of outletPageBlockTypes) {
      const block = createOutletPageBlock(blockType);
      const docWithBlock = migrateOutletLayout({ ...baseDoc, blocks: [block] });
      expect(validateOutletPageDocument(docWithBlock).success, `block validation failed: ${blockType}`).toBe(true);
    }

    expect(resolveHeadingFontCss('resort-editorial')).toContain('--font-fraunces');
    expect(resolveHeadingFontCss('modern-sans')).toContain('--font-plus-jakarta-sans');
    expect(resolveBodyFontCss('Fraunces', 'resort-editorial')).toContain('--font-plus-jakarta-sans');
  });
});

describe('starter FAQ', () => {
  const context = { outletName: 'Kopi House' };
  const starters = () => [
    createOutletPageBlock('faq', 1).faqItems,
    ...STUDIO_TEMPLATES.flatMap((template) => applyStudioTemplate(template.id, context).blocks.map((block) => block.faqItems)),
  ].filter((items) => items?.length);

  it('asks the shop questions and never invents parking, walk-ins or a rescheduling rule', () => {
    expect(starters().length).toBeGreaterThan(1);
    for (const items of starters()) {
      expect(items?.map((item) => item.question)).toEqual(['How do I order?', 'How do I pick up my order?', 'Do I need to book?', 'How do I contact this outlet?']);
      expect(JSON.stringify(items)).not.toMatch(/parking|walk-ins|WhatsApp|24 hours|reception/i);
    }
  });

  it('gives each block its own copy to edit', () => {
    expect(createOutletPageBlock('faq', 1).faqItems?.[0]).not.toBe(createOutletPageBlock('faq', 2).faqItems?.[0]);
  });
});
