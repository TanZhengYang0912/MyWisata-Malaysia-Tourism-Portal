'use client';

import { useState } from 'react';
import { useDraggable } from '@dnd-kit/core';
import { useTranslation } from 'react-i18next';
import { useStudioLabel } from '@/lib/vendor/studio-labels';
import { DocumentTextIcon } from '@solar-icons/react/linear/document-text';
import { GalleryWideIcon } from '@solar-icons/react/linear/gallery-wide';
import { GalleryAddIcon } from '@solar-icons/react/linear/gallery-add';
import { MapPointWaveIcon } from '@solar-icons/react/linear/map-point-wave';
import { ChatSquareLikeIcon } from '@solar-icons/react/linear/chat-square-like';
import { CursorIcon } from '@solar-icons/react/linear/cursor';
import { BoxIcon } from '@solar-icons/react/linear/box';
import { SaleIcon } from '@solar-icons/react/linear/sale';
import { AddCircleIcon } from '@solar-icons/react/linear/add-circle';
import { Shop2Icon } from '@solar-icons/react/linear/shop-2';
import { TicketIcon } from '@solar-icons/react/linear/ticket';
import { VideoFramePlayVerticalIcon } from '@solar-icons/react/linear/video-frame-play-vertical';
import { PhoneCallingRoundedIcon } from '@solar-icons/react/linear/phone-calling-rounded';
import { StarShineIcon } from '@solar-icons/react/linear/star-shine';
import { QuestionCircleIcon } from '@solar-icons/react/linear/question-circle';
import { MaximizeSquareMinimalisticIcon } from '@solar-icons/react/linear/maximize-square-minimalistic';
import { MinusCircleIcon } from '@solar-icons/react/linear/minus-circle';
import { BellIcon } from '@solar-icons/react/linear/bell';
import { SortVerticalIcon } from '@solar-icons/react/linear/sort-vertical';
import type { NavIcon } from '@/components/shared/nav-icon';
import { ColorPickerPopover } from '@/components/outlet-studio/color-picker-popover';
import {
  DEFAULT_OUTLET_THEME,
  type OutletPageBlockType,
  type OutletPageDocument,
  type OutletPageTheme,
} from '@/lib/vendor/outlet-page-schema';
import {
  SECTION_PRESETS,
  STUDIO_TEMPLATES,
  type SectionPresetDefinition,
  type StudioTemplateId,
} from '@/lib/vendor/outlet-page-templates';

export type PaletteSidebarTab = 'blocks' | 'templates' | 'theme';

export interface BuilderPaletteItem {
  type: OutletPageBlockType | 'hero';
  label: string;
  icon: NavIcon;
}

export interface BuilderPaletteGroup {
  id: string;
  label: string;
  items: BuilderPaletteItem[];
  defaultOpen?: boolean;
}

export const BUILDER_PALETTE: BuilderPaletteItem[] = [
  { type: 'hero', label: 'Hero banner', icon: GalleryWideIcon },
  { type: 'image', label: 'Photo card', icon: GalleryAddIcon },
  { type: 'image_text', label: 'Photo & story', icon: GalleryAddIcon },
  { type: 'gallery', label: 'Gallery', icon: GalleryWideIcon },
  { type: 'text', label: 'Rich text', icon: DocumentTextIcon },
  { type: 'video_embed', label: 'Short video', icon: VideoFramePlayVerticalIcon },
  { type: 'product_grid', label: 'Product showcase', icon: BoxIcon },
  { type: 'voucher_banner', label: 'Voucher banner', icon: TicketIcon },
  { type: 'cta', label: 'Smart CTA', icon: CursorIcon },
  { type: 'quick_actions', label: 'Quick action bar', icon: PhoneCallingRoundedIcon },
  { type: 'hours', label: 'Hours & policies', icon: Shop2Icon },
  { type: 'amenities', label: 'Amenities', icon: StarShineIcon },
  { type: 'contact', label: 'Map & location', icon: MapPointWaveIcon },
  { type: 'review_highlight', label: 'Traveller reviews', icon: ChatSquareLikeIcon },
  { type: 'social_proof', label: 'Social proof', icon: SaleIcon },
  { type: 'faq', label: 'FAQ accordion', icon: QuestionCircleIcon },
  { type: 'spacer', label: 'Spacer', icon: MaximizeSquareMinimalisticIcon },
  { type: 'divider', label: 'Divider', icon: MinusCircleIcon },
  { type: 'announcement_pill', label: 'Announcement pill', icon: BellIcon },
];

export const BUILDER_PALETTE_GROUPS: BuilderPaletteGroup[] = [
  {
    id: 'story-media',
    label: 'Story & Media',
    defaultOpen: true,
    items: BUILDER_PALETTE.filter((item) =>
      ['hero', 'image', 'image_text', 'gallery', 'text', 'video_embed'].includes(item.type),
    ),
  },
  {
    id: 'commerce',
    label: 'Commerce',
    defaultOpen: true,
    items: BUILDER_PALETTE.filter((item) =>
      ['product_grid', 'voucher_banner', 'cta', 'quick_actions'].includes(item.type),
    ),
  },
  {
    id: 'destination-trust',
    label: 'Destination & Trust',
    defaultOpen: true,
    items: BUILDER_PALETTE.filter((item) =>
      ['hours', 'amenities', 'contact', 'review_highlight', 'social_proof', 'faq'].includes(item.type),
    ),
  },
  {
    id: 'utilities',
    label: 'Utilities',
    defaultOpen: true,
    items: BUILDER_PALETTE.filter((item) =>
      ['spacer', 'divider', 'announcement_pill'].includes(item.type),
    ),
  },
];

interface Props {
  activeTab: PaletteSidebarTab;
  onTabChange: (tab: PaletteSidebarTab) => void;
  document: OutletPageDocument;
  onAddBlock: (type: OutletPageBlockType) => void;
  onSelectHero: () => void;
  onBeginDrag?: (type: OutletPageBlockType) => void;
  onApplyTemplate: (templateId: StudioTemplateId, mode: 'remix' | 'replace') => void;
  onInsertSectionPreset: (preset: SectionPresetDefinition) => void;
  onUpdateTheme: (updates: Partial<OutletPageTheme>) => void;
  onUpdateDocumentMeta: (updates: Partial<Pick<OutletPageDocument, 'brandColour' | 'fontFamily' | 'seoTitle' | 'seoDescription'>>) => void;
  onCommitEnd?: () => void;
}

function DraggablePaletteRow({
  item,
  label,
  onClick,
  onBeginDrag,
}: {
  item: BuilderPaletteItem;
  label: string;
  onClick: () => void;
  onBeginDrag?: (type: OutletPageBlockType) => void;
}) {
  const isHero = item.type === 'hero';
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({
    id: `palette:${item.type}`,
    disabled: isHero,
    data: {
      source: 'palette',
      blockType: item.type,
    },
  });
  const Icon = item.icon;

  return (
    <button
      ref={setNodeRef}
      type="button"
      onClick={onClick}
      draggable={!isHero}
      onDragStart={(event) => {
        if (isHero) return;
        event.dataTransfer.setData('outlet-block-type', item.type);
        onBeginDrag?.(item.type as OutletPageBlockType);
      }}
      className={`group flex h-9 w-full items-center gap-2.5 rounded-lg px-2 text-left text-[13px] font-medium text-[#111827] dark:text-foreground transition hover:bg-[#F3F5F8] dark:hover:bg-secondary active:bg-[#E8ECF4] ${
        isDragging ? 'opacity-45' : ''
      }`}
      {...(!isHero ? listeners : {})}
      {...(!isHero ? attributes : {})}
    >
      <span className="grid size-6 shrink-0 place-items-center text-[#4B5563] dark:text-muted-foreground transition group-hover:text-[#0F1B4C]">
        <Icon size={16} aria-hidden="true" />
      </span>
      <span className="min-w-0 flex-1 truncate">{label}</span>
      {!isHero && (
        <span className="flex items-center gap-1 opacity-0 transition group-hover:opacity-100 group-focus-visible:opacity-100">
          <SortVerticalIcon size={13} className="text-[#9CA3AF]" aria-hidden="true" />
          <AddCircleIcon size={14} className="text-[#0F1B4C]" aria-hidden="true" />
        </span>
      )}
    </button>
  );
}

export default function OutletBuilderPalette({
  activeTab,
  onTabChange,
  document,
  onAddBlock,
  onSelectHero,
  onBeginDrag,
  onApplyTemplate,
  onInsertSectionPreset,
  onUpdateTheme,
  onUpdateDocumentMeta,
  onCommitEnd,
}: Props) {
  const { t, i18n } = useTranslation('vendor');
  const label = useStudioLabel();
  const [pendingTemplateId, setPendingTemplateId] = useState<StudioTemplateId | null>(null);
  const theme = document.theme ?? DEFAULT_OUTLET_THEME;

  const itemLabel = (type: string, fallback: string) => {
    const key = `builder.palette.items.${type}.label`;
    return i18n.exists(key, { ns: 'vendor' }) ? t(key) : label(fallback);
  };

  return (
    <aside
      aria-label={t('builder.palette.title')}
      className="flex h-full w-full flex-col bg-[#FFFFFF] dark:bg-card"
    >
      {/* Flat 3-Tab Header */}
      <div className="grid shrink-0 grid-cols-3 border-b border-[#EEF0F4] dark:border-border px-2 pt-1.5">
        {([
          { id: 'blocks', label: 'Blocks' },
          { id: 'templates', label: 'Templates' },
          { id: 'theme', label: 'Theme' },
        ] as const).map((tab) => {
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => onTabChange(tab.id)}
              className={`relative pb-2.5 pt-2 text-xs font-semibold transition ${
                active ? 'text-[#0F1B4C]' : 'text-[#6B7280] dark:text-muted-foreground hover:text-[#111827] dark:hover:text-foreground'
              }`}
            >
              {label(tab.label)}
              {active && (
                <span className="absolute inset-x-2 bottom-0 h-[2px] rounded-full bg-[#0F1B4C]" />
              )}
            </button>
          );
        })}
      </div>

      {/* Scrollable Body */}
      <div className="min-h-0 flex-1 overflow-y-auto px-3 py-3">
        {activeTab === 'blocks' && (
          <div className="divide-y divide-[#EEF0F4]">
            {BUILDER_PALETTE_GROUPS.map((group) => (
              <section key={group.id} className="py-3 first:pt-0 last:pb-2">
                <h3 className="mb-1.5 px-2 text-[10px] font-semibold uppercase tracking-[0.14em] text-[#6B7280] dark:text-muted-foreground">
                  {label(group.label)}
                </h3>
                <div className="space-y-0.5">
                  {group.items.map((item) => (
                    <DraggablePaletteRow
                      key={item.type}
                      item={item}
                      label={itemLabel(item.type, item.label)}
                      onBeginDrag={onBeginDrag}
                      onClick={() => {
                        if (item.type === 'hero') onSelectHero();
                        else onAddBlock(item.type);
                      }}
                    />
                  ))}
                </div>
              </section>
            ))}
          </div>
        )}

        {activeTab === 'templates' && (
          <div className="space-y-5">
            <section className="space-y-2.5">
              <div className="px-1">
                <h3 className="text-[10px] font-semibold uppercase tracking-[0.14em] text-[#6B7280] dark:text-muted-foreground">
                  {t('studio.palette.storefrontTemplates')}
                </h3>
                <p className="mt-1 text-[11px] leading-4 text-[#6B7280] dark:text-muted-foreground">
                  {t('studio.palette.storefrontTemplatesDesc')}
                </p>
              </div>
              <div className="divide-y divide-[#EEF0F4]">
                {STUDIO_TEMPLATES.map((tpl) => {
                  const isPending = pendingTemplateId === tpl.id;
                  return (
                    <div key={tpl.id} className="py-3 first:pt-1">
                      <button
                        type="button"
                        onClick={() => {
                          if (document.blocks.length === 0) {
                            onApplyTemplate(tpl.id, 'replace');
                          } else {
                            setPendingTemplateId(isPending ? null : tpl.id);
                          }
                        }}
                        className="group w-full rounded-lg p-1.5 text-left transition hover:bg-[#F3F5F8] dark:hover:bg-secondary"
                      >
                        {/* Mini wireframe preview reflecting template theme */}
                        <div
                          className="mb-2 space-y-1.5 rounded-lg border border-[#E5E7EB] dark:border-border p-2.5 shadow-[inset_0_1px_0_rgba(255,255,255,0.6)] transition group-hover:border-[#0F1B4C]/35"
                          style={{ backgroundColor: tpl.theme.canvasBackground }}
                        >
                          {tpl.previewBars.map((row, rowIndex) => (
                            <div key={rowIndex} className="grid grid-cols-12 gap-1">
                              {row.map((span, colIndex) => (
                                <span
                                  key={colIndex}
                                  style={{
                                    gridColumn: `span ${span} / span ${span}`,
                                    borderRadius: `${Math.max(3, Math.round(tpl.theme.borderRadius / 4))}px`,
                                  }}
                                  className={`transition ${
                                    rowIndex === 0
                                      ? 'h-4 bg-[#0F1B4C]'
                                      : tpl.theme.cardStyle === 'elevated'
                                        ? 'h-2.5 bg-white dark:bg-card shadow-xs ring-1 ring-[#0F1B4C]/10'
                                        : tpl.theme.cardStyle === 'borderless'
                                          ? 'h-2.5 bg-[#E2E8F0]/80'
                                          : 'h-2.5 border border-[#D1D5DB] dark:border-border bg-white dark:bg-card'
                                  }`}
                                />
                              ))}
                            </div>
                          ))}
                        </div>
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-semibold text-[#111827] dark:text-foreground">{label(tpl.name)}</span>
                          <span className="text-[10px] font-medium text-[#6B7280] dark:text-muted-foreground">{label(tpl.badge)}</span>
                        </div>
                        <p className="mt-0.5 text-[11px] leading-4 text-[#6B7280] dark:text-muted-foreground">{label(tpl.tagline)}</p>
                      </button>

                      {isPending && (
                        <div className="mt-2 space-y-1.5 border-l-2 border-[#0F1B4C] pl-2.5">
                          <button
                            type="button"
                            onClick={() => {
                              onApplyTemplate(tpl.id, 'remix');
                              setPendingTemplateId(null);
                            }}
                            className="flex h-8 w-full items-center justify-center rounded-lg bg-[#0F1B4C] px-2.5 text-xs font-semibold text-white transition hover:bg-[#19296B]"
                          >
                            {t('studio.palette.remixMyContent')}
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              onApplyTemplate(tpl.id, 'replace');
                              setPendingTemplateId(null);
                            }}
                            className="flex h-8 w-full items-center justify-center rounded-lg border border-[#D1D5DB] dark:border-border bg-white dark:bg-card px-2.5 text-xs font-medium text-[#111827] dark:text-foreground transition hover:bg-[#F3F5F8] dark:hover:bg-secondary"
                          >
                            {t('studio.palette.startFreshWithTemplate')}
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </section>

            <section className="border-t border-[#EEF0F4] dark:border-border pt-4">
              <h3 className="mb-2 px-1 text-[10px] font-semibold uppercase tracking-[0.14em] text-[#6B7280] dark:text-muted-foreground">
                {t('studio.palette.sectionPresets')}
              </h3>
              <div className="space-y-1">
                {SECTION_PRESETS.map((preset) => (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() => onInsertSectionPreset(preset)}
                    className="group flex w-full items-start justify-between gap-2 rounded-lg px-2 py-2 text-left transition hover:bg-[#F3F5F8] dark:hover:bg-secondary"
                  >
                    <div className="min-w-0">
                      <p className="text-xs font-semibold text-[#111827] dark:text-foreground">{label(preset.name)}</p>
                      <p className="mt-0.5 text-[11px] leading-4 text-[#6B7280] dark:text-muted-foreground">{label(preset.description)}</p>
                    </div>
                    <AddCircleIcon size={15} className="mt-0.5 shrink-0 text-[#9CA3AF] group-hover:text-[#0F1B4C]" aria-hidden="true" />
                  </button>
                ))}
              </div>
            </section>
          </div>
        )}

        {activeTab === 'theme' && (
          <div className="divide-y divide-[#EEF0F4]">
            <section className="space-y-3 pb-4">
              <h3 className="text-[10px] font-semibold uppercase tracking-[0.14em] text-[#6B7280] dark:text-muted-foreground">
                {t('studio.palette.canvasAndBrand')}
              </h3>
              <div className="space-y-1.5">
                <span className="block text-xs font-medium text-[#374151] dark:text-foreground">{t('studio.palette.pageBackground')}</span>
                <ColorPickerPopover
                  label={t('studio.palette.canvasBackground')}
                  value={theme.canvasBackground}
                  onChange={(hex) => onUpdateTheme({ canvasBackground: hex })}
                  onChangeEnd={onCommitEnd}
                />
              </div>
              <div className="space-y-1.5 pt-1">
                <span className="block text-xs font-medium text-[#374151] dark:text-foreground">{t('builder.brandColour')}</span>
                <ColorPickerPopover
                  label={t('studio.palette.brandAccent')}
                  value={document.brandColour}
                  onChange={(hex) => onUpdateDocumentMeta({ brandColour: hex })}
                  onChangeEnd={onCommitEnd}
                />
              </div>
            </section>

            <section className="space-y-3 py-4">
              <h3 className="text-[10px] font-semibold uppercase tracking-[0.14em] text-[#6B7280] dark:text-muted-foreground">
                {t('studio.palette.typography')}
              </h3>
              <div className="grid grid-cols-1 gap-1.5">
                {([
                  {
                    id: 'modern-sans',
                    name: 'Modern Sans',
                    family: 'Plus Jakarta Sans',
                    sample: 'Clean geometric hospitality',
                    previewFont: 'var(--font-plus-jakarta-sans), "Plus Jakarta Sans", system-ui, sans-serif',
                  },
                  {
                    id: 'resort-editorial',
                    name: 'Resort Editorial Serif',
                    family: 'Fraunces',
                    sample: 'Warm luxury editorial headings',
                    previewFont: 'var(--font-fraunces), "Fraunces", Georgia, serif',
                  },
                ] as const).map((pair) => {
                  const active = theme.fontPairing === pair.id;
                  return (
                    <button
                      key={pair.id}
                      type="button"
                      onClick={() => onUpdateTheme({ fontPairing: pair.id })}
                      className={`rounded-lg border px-3 py-2.5 text-left transition ${
                        active
                          ? 'border-[#0F1B4C] bg-[#F3F5F8] dark:bg-secondary ring-1 ring-[#0F1B4C]/15'
                          : 'border-[#E5E7EB] dark:border-border bg-white dark:bg-card hover:border-[#0F1B4C]/40'
                      }`}
                    >
                      <p
                        className="text-[13px] font-bold tracking-tight text-[#111827] dark:text-foreground"
                        style={{ fontFamily: pair.previewFont }}
                      >
                        {label(pair.name)}
                      </p>
                      <p className="mt-0.5 text-[11px] text-[#6B7280] dark:text-muted-foreground">{label(pair.sample)}</p>
                    </button>
                  );
                })}
              </div>
            </section>

            <section className="space-y-3 py-4">
              <h3 className="text-[10px] font-semibold uppercase tracking-[0.14em] text-[#6B7280] dark:text-muted-foreground">
                {t('studio.palette.cardsAndRhythm')}
              </h3>
              <div>
                <span className="mb-1.5 block text-xs font-medium text-[#374151] dark:text-foreground">{t('studio.palette.cardFraming')}</span>
                <div className="grid grid-cols-3 gap-1 rounded-lg bg-[#F3F5F8] dark:bg-secondary p-1">
                  {(['bordered', 'borderless', 'elevated'] as const).map((style) => (
                    <button
                      key={style}
                      type="button"
                      onClick={() => onUpdateTheme({ cardStyle: style })}
                      className={`h-7 rounded-md text-[11px] font-semibold capitalize transition ${
                        theme.cardStyle === style
                          ? 'bg-white dark:bg-card text-[#0F1B4C] shadow-sm'
                          : 'text-[#6B7280] dark:text-muted-foreground hover:text-[#111827] dark:hover:text-foreground'
                      }`}
                    >
                      {label(style)}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <span className="mb-1.5 block text-xs font-medium text-[#374151] dark:text-foreground">{t('studio.palette.cornerRadius')}</span>
                <div className="grid grid-cols-3 gap-1 rounded-lg bg-[#F3F5F8] dark:bg-secondary p-1">
                  {([8, 16, 24] as const).map((radius) => (
                    <button
                      key={radius}
                      type="button"
                      onClick={() => onUpdateTheme({ borderRadius: radius })}
                      className={`h-7 rounded-md text-[11px] font-semibold tabular-nums transition ${
                        theme.borderRadius === radius
                          ? 'bg-white dark:bg-card text-[#0F1B4C] shadow-sm'
                          : 'text-[#6B7280] dark:text-muted-foreground hover:text-[#111827] dark:hover:text-foreground'
                      }`}
                    >
                      {radius}{t('studio.palette.pxUnit')}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <span className="mb-1.5 block text-xs font-medium text-[#374151] dark:text-foreground">{t('studio.palette.gridGap')}</span>
                <div className="grid grid-cols-3 gap-1 rounded-lg bg-[#F3F5F8] dark:bg-secondary p-1">
                  {([
                    { id: 'sm', label: 'S' },
                    { id: 'md', label: 'M' },
                    { id: 'lg', label: 'L' },
                  ] as const).map((gap) => (
                    <button
                      key={gap.id}
                      type="button"
                      onClick={() => onUpdateTheme({ gridGap: gap.id })}
                      className={`h-7 rounded-md text-[11px] font-semibold transition ${
                        theme.gridGap === gap.id
                          ? 'bg-white dark:bg-card text-[#0F1B4C] shadow-sm'
                          : 'text-[#6B7280] dark:text-muted-foreground hover:text-[#111827] dark:hover:text-foreground'
                      }`}
                    >
                      {gap.label}
                    </button>
                  ))}
                </div>
              </div>
            </section>

            <section className="space-y-3 pt-4">
              <h3 className="text-[10px] font-semibold uppercase tracking-[0.14em] text-[#6B7280] dark:text-muted-foreground">
                {t('studio.palette.searchAndSeo')}
              </h3>
              <label className="block space-y-1 text-xs font-medium text-[#374151] dark:text-foreground">
                <span>{t('builder.seoTitle')}</span>
                <input
                  value={document.seoTitle}
                  onChange={(event) => onUpdateDocumentMeta({ seoTitle: event.target.value })}
                  onBlur={onCommitEnd}
                  className="studio-input"
                />
              </label>
              <label className="block space-y-1 text-xs font-medium text-[#374151] dark:text-foreground">
                <span>{t('builder.seoDescription')}</span>
                <textarea
                  value={document.seoDescription}
                  onChange={(event) => onUpdateDocumentMeta({ seoDescription: event.target.value })}
                  onBlur={onCommitEnd}
                  rows={3}
                  className="studio-textarea min-h-[84px] resize-none"
                />
              </label>
            </section>
          </div>
        )}
      </div>
    </aside>
  );
}
