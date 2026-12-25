import { describe, expect, it } from 'vitest';
import en from '@/app/i18n/locales/en/vendor.json';
import ms from '@/app/i18n/locales/ms/vendor.json';
import zh from '@/app/i18n/locales/zh-CN/vendor.json';
import { getBuilderBlockLabel } from '@/components/vendor/outlet-builder-ui';
import { GRADIENT_SURFACE_PRESETS, SOLID_SURFACE_PRESETS } from '@/lib/vendor/outlet-surface';
import { SECTION_PRESETS, STUDIO_TEMPLATES } from '@/lib/vendor/outlet-page-templates';
import type { OutletPageBlockType } from '@/lib/vendor/outlet-page-schema';
import { studioLabelKey } from '../studio-labels';

const BLOCKS = ['intro', 'text', 'image', 'image_text', 'product_grid', 'gallery', 'video_embed', 'hours', 'contact', 'amenities', 'voucher_banner', 'cta', 'quick_actions', 'review_highlight', 'social_proof', 'faq', 'spacer', 'divider', 'announcement_pill', 'unknown'] as OutletPageBlockType[];

describe('outlet page editor labels', () => {
  it('has a text in every language for each block, template and colour', () => {
    const labels = [
      ...BLOCKS.map(getBuilderBlockLabel),
      ...STUDIO_TEMPLATES.flatMap((item) => [item.name, item.tagline]),
      ...SECTION_PRESETS.flatMap((item) => [item.name, item.description]),
      ...[...SOLID_SURFACE_PRESETS, ...GRADIENT_SURFACE_PRESETS].map((item) => item.label),
    ];
    for (const label of labels) {
      const key = studioLabelKey(label).replace('studio.labels.', '');
      for (const [language, resource] of Object.entries({ en, ms, zh })) {
        expect((resource.studio.labels as Record<string, string>)[key], `${language}: ${label}`).toBeTruthy();
      }
    }
  });
});
