"use client";

import NextImage from "next/image";

import { useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useStudioLabel } from "@/lib/vendor/studio-labels";
import { GalleryAddIcon } from "@solar-icons/react/linear/gallery-add";
import { StarIcon } from "@solar-icons/react/linear/star";
import { TrashBinTrashIcon } from "@solar-icons/react/linear/trash-bin-trash";
import { AddCircleIcon } from "@solar-icons/react/linear/add-circle";
import { isBrokenOutletLink, normalizeOutletLink } from "@/lib/vendor/outlet-link";
import type {
  BlockHeightMode,
  BlockPaddingSize,
  GalleryItem,
  GalleryLayoutMode,
  HeroBlock,
  OutletBlockOverrides,
  OutletPageBlock,
  OutletPageBlockType,
  OutletPageTheme,
  SectionLayoutMode,
} from "@/lib/vendor/outlet-page-schema";
import {
  BLOCK_MIN_COL_SPAN,
  DEFAULT_OUTLET_THEME,
  isVisualBlockType,
} from "@/lib/vendor/outlet-page-schema";
import {
  ASPECT_RATIO_PRESETS,
  SEMANTIC_WIDTH_PRESETS,
  type AspectRatioPreset,
} from "@/lib/vendor/outlet-grid";
import {
  GRADIENT_SURFACE_PRESETS,
  resolveSurfaceContrast,
  type ButtonVisualStyle,
  type CardFraming,
  type OutletBlockSurface,
  type PhotoFitMode,
  type PhotoOverlayMode,
  type SurfaceMode,
} from "@/lib/vendor/outlet-surface";
import { ColorPickerPopover } from "@/components/outlet-studio/color-picker-popover";
import AiWritingAssistant from "@/components/vendor/ai-writing-assistant";
import { resolveBlockContent } from "@/components/outlet/outlet-block-renderer";
import type { OutletRendererOutlet } from "@/components/outlet/outlet-block-types";
import {
  canonicalCategorySlug,
  getOptionalDiscoveryCategoryLabelKey,
} from "@/lib/customer/discovery-categories";
import { formatMYR } from "@/lib/i18n/format";
import { getBuilderBlockLabel } from "@/components/vendor/outlet-builder-ui";

export type HeroAiDraft = {
  title: string;
  body: string;
  cta?: string;
  seoDescription?: string;
};
type HeroAiField = keyof HeroAiDraft;

interface ProductOption {
  id: string;
  name: string;
  base_price: number;
  category?: string | null;
  category_slug?: string | null;
}

interface Props {
  vendorId: string;
  block?: OutletPageBlock | null;
  blocks: OutletPageBlock[];
  sectionLayout?: SectionLayoutMode;
  hero?: HeroBlock | null;
  /** The page cover, known also while another block is selected. */
  coverUrl?: string;
  gallery: GalleryItem[];
  products: ProductOption[];
  mediaUrls: string[];
  theme?: OutletPageTheme;
  onSelectBlock?: (blockId: string) => void;
  onUpdateBlock: (updates: Partial<OutletPageBlock>) => void;
  onUpdateHero: (updates: Record<string, unknown>) => void;
  onUpdateGallery: (gallery: GalleryItem[]) => void;
  onUpdateTheme?: (updates: Partial<OutletPageTheme>) => void;
  onOpenMediaPicker?: (
    target:
      | { kind: "hero" }
      | { kind: "block"; blockId: string }
      | { kind: "surface"; blockId: string }
      | { kind: "gallery"; index?: number },
  ) => void;
  onCommitEnd?: () => void;
  heroAiDraft?: HeroAiDraft | null;
  seoDescription?: string;
  heroAiBusy?: boolean;
  heroAiError?: string | null;
  onGenerateHeroAi?: () => void;
  onApplyHeroAi?: (picked: Partial<HeroAiDraft>) => void;
  onDiscardHeroAi?: () => void;
  outlet: OutletRendererOutlet;
}

function HeroAiDraftReview({
  draft,
  current,
  busy,
  error,
  onGenerate,
  onApply,
  onDiscard,
}: {
  draft: HeroAiDraft | null | undefined;
  current: Partial<HeroAiDraft>;
  busy?: boolean;
  error?: string | null;
  onGenerate: () => void;
  onApply?: (picked: Partial<HeroAiDraft>) => void;
  onDiscard?: () => void;
}) {
  const { t } = useTranslation("vendor");
  const [skipped, setSkipped] = useState<Set<HeroAiField>>(() => new Set());
  const [reviewedDraft, setReviewedDraft] = useState(draft);
  if (draft !== reviewedDraft) {
    setReviewedDraft(draft);
    setSkipped(new Set());
  }
  const labels: Record<HeroAiField, string> = {
    title: t("builder.inspector.title"),
    body: t("builder.inspector.supportingCopy"),
    cta: t("builder.inspector.buttonLabel"),
    seoDescription: t("builder.seoDescription"),
  };
  const rows = draft
    ? (Object.keys(labels) as HeroAiField[])
        .map((field) => ({
          field,
          before: (current[field] ?? "").trim(),
          after: (draft[field] ?? "").trim(),
        }))
        .filter((row) => row.after && row.after !== row.before)
    : [];
  const picked = rows.filter((row) => !skipped.has(row.field));
  const apply =
    onApply && picked.length > 0
      ? () =>
          onApply(
            Object.fromEntries(
              picked.map((row) => [row.field, row.after]),
            ) as Partial<HeroAiDraft>,
          )
      : undefined;

  return (
    <AiWritingAssistant
      compact
      label={t("assistant.heroLabel")}
      buttonLabel={t("assistant.generate")}
      busy={busy}
      error={error}
      onGenerate={onGenerate}
      onApply={apply}
      onDiscard={onDiscard}
      draft={
        draft &&
        (rows.length === 0 ? (
          <p className="text-xs text-[#4B5563] dark:text-muted-foreground">
            {t("builder.inspector.aiNoChanges")}
          </p>
        ) : (
          <ul className="divide-y divide-[#EEF0F4]">
            {rows.map((row) => (
              <li key={row.field} className="py-2 first:pt-0 last:pb-0">
                <label className="flex cursor-pointer items-start gap-2.5">
                  <input
                    type="checkbox"
                    className="mt-1 size-4 shrink-0 accent-[#0F1B4C]"
                    checked={!skipped.has(row.field)}
                    onChange={(event) =>
                      setSkipped((prev) => {
                        const next = new Set(prev);
                        if (event.target.checked) next.delete(row.field);
                        else next.add(row.field);
                        return next;
                      })
                    }
                  />
                  <span className="min-w-0 flex-1">
                    <span className="block text-xs font-semibold text-[#6B7280] dark:text-muted-foreground">
                      {labels[row.field]}
                    </span>
                    {row.before && (
                      <span className="block break-words text-xs text-[#9CA3AF] line-through">
                        {row.before}
                      </span>
                    )}
                    <span className="block break-words text-xs text-[#111827] dark:text-foreground">
                      {row.after}
                    </span>
                  </span>
                </label>
              </li>
            ))}
          </ul>
        ))
      }
    />
  );
}

/**
 * Interactive Visual Focal Point crosshair picker (`0–100%` X/Y).
 */
function FocalPointPicker({
  imageUrl,
  focalX = 50,
  focalY = 50,
  onChange,
  onChangeEnd,
}: {
  imageUrl: string;
  focalX?: number;
  focalY?: number;
  onChange: (x: number, y: number) => void;
  onChangeEnd?: () => void;
}) {
  const { t } = useTranslation("vendor");
  const boxRef = useRef<HTMLDivElement>(null);
  const draggingRef = useRef(false);

  const updatePoint = (clientX: number, clientY: number) => {
    const box = boxRef.current;
    if (!box) return;
    const rect = box.getBoundingClientRect();
    const x = Math.round(Math.max(0, Math.min(100, ((clientX - rect.left) / rect.width) * 100)));
    const y = Math.round(Math.max(0, Math.min(100, ((clientY - rect.top) / rect.height) * 100)));
    onChange(x, y);
  };

  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between text-[11px] font-medium text-[#6B7280] dark:text-muted-foreground">
        <span>{t("studio.inspector.focalPoint")}</span>
        <span className="font-mono tabular-nums">
          {t("studio.inspector.focalPointMeta", { x: focalX, y: focalY })}
        </span>
      </div>
      <div
        ref={boxRef}
        role="slider"
        aria-label={t("studio.inspector.imageFocalPoint")}
        aria-valuenow={focalX}
        tabIndex={0}
        onPointerDown={(event) => {
          event.currentTarget.setPointerCapture(event.pointerId);
          draggingRef.current = true;
          updatePoint(event.clientX, event.clientY);
        }}
        onPointerMove={(event) => {
          if (!draggingRef.current) return;
          updatePoint(event.clientX, event.clientY);
        }}
        onPointerUp={() => {
          draggingRef.current = false;
          onChangeEnd?.();
        }}
        onPointerCancel={() => {
          draggingRef.current = false;
          onChangeEnd?.();
        }}
        className="relative aspect-[16/9] w-full cursor-crosshair overflow-hidden rounded-lg border border-[#D1D5DB] dark:border-border bg-[#F3F5F8] dark:bg-secondary"
      >
        <NextImage unoptimized width={800} height={800}
          src={imageUrl}
          alt=""
          className="pointer-events-none h-full w-full object-cover select-none"
          style={{ objectPosition: `${focalX}% ${focalY}%` }}
        />
        <span
          className="pointer-events-none absolute size-5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white bg-[#0F1B4C]/80 shadow-md"
          style={{ left: `${focalX}%`, top: `${focalY}%` }}
        >
          <span className="absolute left-1/2 top-1/2 size-1.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-white" />
        </span>
      </div>
    </div>
  );
}

/**
 * Next overrides object after editing one field.
 */
export function overrideUpdate(
  current: OutletBlockOverrides | undefined,
  key: keyof OutletBlockOverrides,
  value: string,
): OutletBlockOverrides | undefined {
  const next = { ...current };
  if (value.trim()) next[key] = value;
  else delete next[key];
  return Object.keys(next).length ? next : undefined;
}

const OVERRIDE_FIELDS: Partial<
  Record<
    OutletPageBlockType,
    { key: keyof OutletBlockOverrides; label: string }[]
  >
> = {
  hours: [{ key: "hours", label: "Opening hours" }],
  contact: [
    { key: "address", label: "Address" },
    { key: "phone", label: "Phone" },
  ],
  review_highlight: [{ key: "review", label: "Review quote" }],
};

function LinkField({
  label,
  value,
  onChange,
  onCommitEnd,
  placeholder,
}: {
  label: string;
  value?: string;
  onChange: (value: string) => void;
  onCommitEnd?: () => void;
  placeholder: string;
}) {
  const { t } = useTranslation("vendor");
  const errorId = useId();
  const [editing, setEditing] = useState(false);
  const isBroken = !editing && isBrokenOutletLink(value);
  return (
    <label className="block space-y-1 text-xs font-medium text-[#374151] dark:text-foreground">
      <span>{label}</span>
      <input
        value={value || ""}
        onChange={(event) => onChange(event.target.value)}
        onFocus={() => setEditing(true)}
        onBlur={() => {
          setEditing(false);
          const link = normalizeOutletLink(value);
          if (link && link !== value) onChange(link);
          onCommitEnd?.();
        }}
        placeholder={placeholder}
        aria-invalid={isBroken || undefined}
        aria-describedby={isBroken ? errorId : undefined}
        className="studio-input"
      />
      {isBroken && <span id={errorId} role="alert" className="block text-destructive">{t("builder.inspector.linkInvalid")}</span>}
    </label>
  );
}

export default function OutletBuilderInspector({
  block,
  blocks,
  sectionLayout = "bento",
  hero,
  coverUrl,
  gallery,
  products,
  theme = DEFAULT_OUTLET_THEME,
  onSelectBlock,
  onUpdateBlock,
  onUpdateHero,
  onUpdateGallery,
  onUpdateTheme,
  onOpenMediaPicker,
  onCommitEnd,
  heroAiDraft,
  seoDescription,
  heroAiBusy,
  heroAiError,
  onGenerateHeroAi,
  onApplyHeroAi,
  onDiscardHeroAi,
  outlet,
}: Props) {
  const { t } = useTranslation(["vendor", "customer"]);
  const label = useStudioLabel();
  const [inspectorTab, setInspectorTab] = useState<"content" | "style">("content");

  const productGroups = Array.from(
    products.reduce((groups, product) => {
      const normalizedSlug = product.category_slug?.trim().toLowerCase();
      const key =
        canonicalCategorySlug(normalizedSlug) ||
        normalizedSlug ||
        product.category?.trim().toLowerCase() ||
        "uncategorized";
      const existing = groups.get(key);
      if (existing) existing.products.push(product);
      else {
        const labelKey = getOptionalDiscoveryCategoryLabelKey(
          product.category_slug,
        );
        groups.set(key, {
          label: labelKey
            ? t(labelKey, { ns: "customer" })
            : product.category || t("builder.inspector.uncategorized"),
          products: [product],
        });
      }
      return groups;
    }, new Map<string, { label: string; products: ProductOption[] }>()),
  );
  const categoryOrder = ["accommodation", "food", "activity", "retail"];
  productGroups.sort(([left], [right]) => {
    const leftIndex = categoryOrder.indexOf(left);
    const rightIndex = categoryOrder.indexOf(right);
    return (
      (leftIndex < 0 ? categoryOrder.length : leftIndex) -
      (rightIndex < 0 ? categoryOrder.length : rightIndex)
    );
  });

  const panelClassName =
    "studio-inspector flex h-full min-h-0 flex-col bg-[#FFFFFF] dark:bg-card text-[#111827] dark:text-foreground";

  // ---------------------------------------------------------------------------
  // 1. UNSELECTED STATE: Page Overview & Quick Theme Controls
  // ---------------------------------------------------------------------------
  if (!hero && !block) {
    return (
      <aside
        className={panelClassName}
        aria-label={t("builder.inspector.editSelected")}
      >
        <div className="border-b border-[#EEF0F4] dark:border-border px-4 py-3">
          <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-[#6B7280] dark:text-muted-foreground">
            {t("studio.inspector.pageOverview")}
          </p>
          <p className="mt-0.5 text-sm font-semibold text-[#111827] dark:text-foreground">{outlet.name}</p>
        </div>

        <div className="min-h-0 flex-1 divide-y divide-[#EEF0F4] overflow-y-auto px-4 py-3">
          <section className="space-y-2 pb-4">
            <p className="text-[11px] font-semibold uppercase tracking-[0.12em] text-[#6B7280] dark:text-muted-foreground">
              {t("studio.inspector.layersCount", { count: blocks.length + 1 })}
            </p>
            <div className="space-y-1">
              <button
                type="button"
                onClick={() => onSelectBlock?.("hero")}
                className="flex h-8 w-full items-center justify-between rounded-lg px-2 text-left text-xs font-medium text-[#111827] dark:text-foreground hover:bg-[#F3F5F8] dark:hover:bg-secondary"
              >
                <span className="truncate">{t("studio.inspector.heroBanner")}</span>
                <span className="text-[10px] text-[#6B7280] dark:text-muted-foreground">{t("studio.inspector.topBadge")}</span>
              </button>
              {blocks.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => onSelectBlock?.(item.id)}
                  className="flex h-8 w-full items-center justify-between rounded-lg px-2 text-left text-xs text-[#374151] dark:text-foreground hover:bg-[#F3F5F8] dark:hover:bg-secondary"
                >
                  <span className="truncate">
                    {item.title?.trim() || label(getBuilderBlockLabel(item.type))}
                  </span>
                  <span className="shrink-0 font-mono text-[10px] tabular-nums text-[#9CA3AF]">
                    {item.colSpan ?? item.w}c
                  </span>
                </button>
              ))}
            </div>
          </section>

          {onUpdateTheme && (
            <section className="space-y-3 py-4">
              <p className="text-[11px] font-semibold uppercase tracking-[0.12em] text-[#6B7280] dark:text-muted-foreground">
                {t("studio.inspector.quickTheme")}
              </p>
              <div className="space-y-1.5">
                <span className="block text-xs font-medium text-[#374151] dark:text-foreground">{t("studio.inspector.canvasSurface")}</span>
                <ColorPickerPopover
                  label={t("studio.inspector.canvasBackground")}
                  value={theme.canvasBackground}
                  onChange={(hex) => onUpdateTheme({ canvasBackground: hex })}
                  onChangeEnd={onCommitEnd}
                />
              </div>
              <div>
                <span className="mb-1.5 block text-xs font-medium text-[#374151] dark:text-foreground">{t("studio.inspector.cardCorners")}</span>
                <div className="grid grid-cols-3 gap-1 rounded-lg bg-[#F3F5F8] dark:bg-secondary p-1">
                  {([8, 16, 24] as const).map((radius) => (
                    <button
                      key={radius}
                      type="button"
                      onClick={() => onUpdateTheme({ borderRadius: radius })}
                      className={`h-7 rounded-md text-[11px] font-semibold tabular-nums transition ${
                        theme.borderRadius === radius
                          ? "bg-white dark:bg-card text-[#0F1B4C] shadow-sm"
                          : "text-[#6B7280] dark:text-muted-foreground"
                      }`}
                    >
                      {radius}{t("studio.inspector.pxUnit")}
                    </button>
                  ))}
                </div>
              </div>
            </section>
          )}

          <p className="pt-4 text-xs leading-5 text-[#6B7280] dark:text-muted-foreground">
            {t("studio.inspector.emptyHint")}
          </p>
        </div>
      </aside>
    );
  }

  // ---------------------------------------------------------------------------
  // 2. HERO INSPECTOR
  // ---------------------------------------------------------------------------
  if (hero) {
    return (
      <aside
        className={panelClassName}
        aria-label={t("builder.inspector.editSelected")}
      >
        <div className="border-b border-[#EEF0F4] dark:border-border px-4 pt-3">
          <p className="text-[10px] font-semibold uppercase tracking-[0.14em] text-[#6B7280] dark:text-muted-foreground">
            {t("studio.inspector.selected")}
          </p>
          <p className="mt-0.5 text-sm font-semibold text-[#111827] dark:text-foreground">{t("studio.inspector.heroBanner")}</p>
          <div className="mt-2 grid grid-cols-2 gap-2">
            {(["content", "style"] as const).map((tab) => (
              <button
                key={tab}
                type="button"
                onClick={() => setInspectorTab(tab)}
                className={`relative pb-2 text-xs font-semibold capitalize transition ${
                  inspectorTab === tab ? "text-[#0F1B4C]" : "text-[#6B7280] dark:text-muted-foreground hover:text-[#111827] dark:hover:text-foreground"
                }`}
              >
                {label(tab)}
                {inspectorTab === tab && (
                  <span className="absolute inset-x-0 bottom-0 h-[2px] rounded-full bg-[#0F1B4C]" />
                )}
              </button>
            ))}
          </div>
        </div>

        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-4 py-4">
          {inspectorTab === "content" ? (
            <>
              {onGenerateHeroAi && (
                <HeroAiDraftReview
                  draft={heroAiDraft}
                  current={{
                    title: hero.title,
                    body: hero.body,
                    cta: hero.cta,
                    seoDescription,
                  }}
                  busy={heroAiBusy}
                  error={heroAiError}
                  onGenerate={onGenerateHeroAi}
                  onApply={onApplyHeroAi}
                  onDiscard={onDiscardHeroAi}
                />
              )}

              <label className="flex items-center justify-between gap-2 text-xs font-medium text-[#374151] dark:text-foreground">
                <span>{t("studio.inspector.showEyebrowBadge")}</span>
                <input
                  type="checkbox"
                  checked={Boolean(hero.showEyebrow)}
                  onChange={(event) => onUpdateHero({ showEyebrow: event.target.checked })}
                  className="accent-[#0F1B4C]"
                />
              </label>

              {hero.showEyebrow && (
                <label className="block space-y-1 text-xs font-medium text-[#374151] dark:text-foreground">
                  <span>{t("studio.inspector.eyebrowBadge")}</span>
                  <input
                    value={hero.eyebrow || ""}
                    onChange={(event) => onUpdateHero({ eyebrow: event.target.value })}
                    onBlur={onCommitEnd}
                    placeholder={t("studio.inspector.eyebrowExamplePlaceholder")}
                    className="studio-input"
                  />
                </label>
              )}

              <label className="block space-y-1 text-xs font-medium text-[#374151] dark:text-foreground">
                <span>{t("builder.inspector.title")}</span>
                <input
                  value={hero.title}
                  onChange={(event) => onUpdateHero({ title: event.target.value })}
                  onBlur={onCommitEnd}
                  className="studio-input"
                />
              </label>

              <label className="block space-y-1 text-xs font-medium text-[#374151] dark:text-foreground">
                <span>{t("builder.inspector.supportingCopy")}</span>
                <textarea
                  value={hero.body}
                  onChange={(event) => onUpdateHero({ body: event.target.value })}
                  onBlur={onCommitEnd}
                  rows={3}
                  className="studio-textarea min-h-[84px] resize-none"
                />
              </label>

              <div className="space-y-2 border-t border-[#EEF0F4] dark:border-border pt-4">
                <span className="block text-xs font-medium text-[#374151] dark:text-foreground">
                  {t("builder.inspector.heroImage")}
                </span>
                <button
                  type="button"
                  onClick={() => onOpenMediaPicker?.({ kind: "hero" })}
                  className="flex h-10 w-full items-center justify-center gap-2 rounded-lg border border-[#D1D5DB] dark:border-border bg-white dark:bg-card px-3 text-xs font-semibold text-[#0F1B4C] transition hover:border-[#0F1B4C] hover:bg-[#F3F5F8] dark:hover:bg-secondary"
                >
                  <GalleryAddIcon size={15} aria-hidden="true" />
                  {label(hero.imageUrl ? "Change photo (Shop library)" : "Choose from Shop library")}
                </button>
                <label className="block space-y-1 text-[11px] font-medium text-[#6B7280] dark:text-muted-foreground">
                  <span>{t("builder.inspector.imageUrl")}</span>
                  <input
                    value={hero.imageUrl || ""}
                    onChange={(event) => onUpdateHero({ imageUrl: event.target.value, assetId: undefined })}
                    onBlur={onCommitEnd}
                    placeholder={t("builder.inspector.imageUrlPlaceholder")}
                    className="studio-input"
                  />
                </label>
              </div>

              <div className="space-y-3 border-t border-[#EEF0F4] dark:border-border pt-4">
                <label className="block space-y-1 text-xs font-medium text-[#374151] dark:text-foreground">
                  <span>{t("builder.inspector.buttonLabel")}</span>
                  <input
                    value={hero.cta || ""}
                    onChange={(event) => onUpdateHero({ cta: event.target.value })}
                    onBlur={onCommitEnd}
                    placeholder={t("builder.inspector.explorePlaceholder")}
                    className="studio-input"
                  />
                </label>
                <LinkField
                  label={t("builder.inspector.buttonLink")}
                  value={hero.buttonLink}
                  onChange={(buttonLink) => onUpdateHero({ buttonLink })}
                  onCommitEnd={onCommitEnd}
                  placeholder={t("studio.inspector.featuredProductsAnchorPlaceholder")}
                />
              </div>
            </>
          ) : (
            <>
              <div className="space-y-1.5">
                <span className="block text-xs font-medium text-[#374151] dark:text-foreground">
                  {t("builder.inspector.textAlignment")}
                </span>
                <div className="grid grid-cols-3 gap-1 rounded-lg bg-[#F3F5F8] dark:bg-secondary p-1">
                  {(["left", "center", "right"] as const).map((align) => (
                    <button
                      key={align}
                      type="button"
                      onClick={() => onUpdateHero({ textAlign: align })}
                      className={`h-7 rounded-md text-xs font-semibold capitalize transition ${
                        (hero.textAlign || "left") === align
                          ? "bg-white dark:bg-card text-[#0F1B4C] shadow-sm"
                          : "text-[#6B7280] dark:text-muted-foreground"
                      }`}
                    >
                      {label(align)}
                    </button>
                  ))}
                </div>
              </div>

              <label className="block space-y-1 text-xs font-medium text-[#374151] dark:text-foreground">
                <span className="flex items-center justify-between">
                  <span>{t("studio.inspector.heroHeight")}</span>
                  <span className="font-mono tabular-nums text-[#6B7280] dark:text-muted-foreground">
                    {hero.minHeightPx ?? 320}{t("studio.inspector.pxUnit")}
                  </span>
                </span>
                <input
                  type="range"
                  min={200}
                  max={640}
                  step={8}
                  value={hero.minHeightPx ?? 320}
                  onChange={(event) =>
                    onUpdateHero({ minHeightPx: Number(event.target.value) })
                  }
                  onMouseUp={onCommitEnd}
                  className="w-full accent-[#0F1B4C]"
                />
              </label>

              {hero.imageUrl && (
                <FocalPointPicker
                  imageUrl={hero.imageUrl}
                  focalX={hero.focalX ?? 50}
                  focalY={hero.focalY ?? 50}
                  onChange={(focalX, focalY) => onUpdateHero({ focalX, focalY })}
                  onChangeEnd={onCommitEnd}
                />
              )}

              <label className="block space-y-1 text-xs font-medium text-[#374151] dark:text-foreground">
                <span className="flex items-center justify-between">
                  <span>{t("studio.inspector.overlayScrim")}</span>
                  <span className="font-mono tabular-nums text-[#6B7280] dark:text-muted-foreground">
                    {Math.round((hero.overlayOpacity ?? 0.4) * 100)}%
                  </span>
                </span>
                <input
                  type="range"
                  min={0}
                  max={80}
                  step={5}
                  value={Math.round((hero.overlayOpacity ?? 0.4) * 100)}
                  onChange={(event) =>
                    onUpdateHero({
                      overlayOpacity: Number(event.target.value) / 100,
                    })
                  }
                  onMouseUp={onCommitEnd}
                  className="w-full accent-[#0F1B4C]"
                />
              </label>
            </>
          )}
        </div>
      </aside>
    );
  }

  // ---------------------------------------------------------------------------
  // 3. BLOCK INSPECTOR
  // ---------------------------------------------------------------------------
  if (!block) return null;

  const update = (key: keyof OutletPageBlock, value: string) =>
    onUpdateBlock({ [key]: value || undefined });
  const isPhoto = block.type === "image" || block.type === "image_text";
  const isPhotoStory = block.type === "image_text";
  const isVisual = isVisualBlockType(block.type);
  const minCol = BLOCK_MIN_COL_SPAN[block.type] ?? 3;
  const effectiveColSpan =
    sectionLayout === "full-bleed"
      ? 12
      : sectionLayout === "split"
        ? 6
        : (block.colSpan ?? block.w ?? 6);
  const surface: OutletBlockSurface = block.surface ?? {
    mode: "solid",
    solidColor: block.style?.backgroundColor || "#FFFFFF",
    solidOpacity: 1,
    buttonStyle: "solid",
  };
  const contrastSurface = resolveSurfaceContrast(
    surface,
    block.style?.backgroundColor,
  );

  const patchSurface = (updates: Partial<OutletBlockSurface>) => {
    const next: OutletBlockSurface = { ...surface, ...updates };
    onUpdateBlock({
      surface: next,
      style: {
        ...block.style,
        backgroundColor:
          next.mode === "solid" ? next.solidColor || "#FFFFFF" : undefined,
      },
    });
  };

  return (
    <aside
      className={panelClassName}
      aria-label={t("builder.inspector.editSelected")}
    >
      {/* Header + Content / Style 2-Tab Switcher */}
      <div className="border-b border-[#EEF0F4] dark:border-border px-4 pt-3">
        <p className="text-[10px] font-semibold uppercase tracking-[0.14em] text-[#6B7280] dark:text-muted-foreground">
          {t("studio.inspector.selectedBlock")}
        </p>
        <p className="mt-0.5 text-sm font-semibold text-[#111827] dark:text-foreground">
          {label(getBuilderBlockLabel(block.type))}
        </p>
        <div className="mt-2 grid grid-cols-2 gap-2">
          {(["content", "style"] as const).map((tab) => (
            <button
              key={tab}
              type="button"
              onClick={() => setInspectorTab(tab)}
              className={`relative pb-2 text-xs font-semibold capitalize transition ${
                inspectorTab === tab
                  ? "text-[#0F1B4C]"
                  : "text-[#6B7280] dark:text-muted-foreground hover:text-[#111827] dark:hover:text-foreground"
              }`}
            >
              {label(tab)}
              {inspectorTab === tab && (
                <span className="absolute inset-x-0 bottom-0 h-[2px] rounded-full bg-[#0F1B4C]" />
              )}
            </button>
          ))}
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4">
        {inspectorTab === "content" ? (
          <div className="space-y-4">
            {/* Opt-in Eyebrow Badge (off by default) */}
            {!["spacer", "divider", "announcement_pill"].includes(block.type) && (
              <div className="space-y-2 border-b border-[#EEF0F4] dark:border-border pb-3.5">
                <label className="flex items-center justify-between gap-2 text-xs font-medium text-[#374151] dark:text-foreground">
                  <span>{t("studio.inspector.eyebrowBadge")}</span>
                  <input
                    type="checkbox"
                    checked={Boolean(block.showEyebrow)}
                    onChange={(event) =>
                      onUpdateBlock({ showEyebrow: event.target.checked })
                    }
                    className="accent-[#0F1B4C]"
                  />
                </label>
                {block.showEyebrow && (
                  <input
                    value={block.eyebrow || ""}
                    onChange={(event) => update("eyebrow", event.target.value)}
                    onBlur={onCommitEnd}
                    placeholder={t("studio.inspector.optionalShortBadge")}
                    className="studio-input"
                  />
                )}
              </div>
            )}

            {/* Photo layout mode */}
            {isPhoto && (
              <label className="block space-y-1 text-xs font-medium text-[#374151] dark:text-foreground">
                <span>{t("builder.inspector.photoLayout")}</span>
                <select
                  aria-label={t("builder.inspector.photoLayout")}
                  value={block.type}
                  onChange={(event) =>
                    onUpdateBlock({
                      type: event.target.value as OutletPageBlock["type"],
                    })
                  }
                  className="studio-input"
                >
                  <option value="image">{t("builder.inspector.imageOnly")}</option>
                  <option value="image_text">{t("builder.inspector.imageStory")}</option>
                </select>
              </label>
            )}

            {/* Title & Copy */}
            {(!isPhoto || isPhotoStory) &&
              !["spacer", "divider"].includes(block.type) && (
                <label className="block space-y-1 text-xs font-medium text-[#374151] dark:text-foreground">
                  <span>{t("builder.inspector.title")}</span>
                  <input
                    value={block.title || ""}
                    onChange={(event) => update("title", event.target.value)}
                    onBlur={onCommitEnd}
                    className="studio-input"
                  />
                </label>
              )}

            {(!isPhoto || isPhotoStory) &&
              !["spacer", "divider", "announcement_pill", "quick_actions", "faq"].includes(
                block.type,
              ) && (
                <label className="block space-y-1 text-xs font-medium text-[#374151] dark:text-foreground">
                  <span>{t("builder.inspector.supportingCopy")}</span>
                  <textarea
                    value={block.body || ""}
                    onChange={(event) => update("body", event.target.value)}
                    onBlur={onCommitEnd}
                    rows={4}
                    className="studio-textarea min-h-[96px] resize-none"
                  />
                </label>
              )}

            {/* Photo Media Picker */}
            {isPhoto && (
              <div className="space-y-2.5 border-t border-[#EEF0F4] dark:border-border pt-3.5">
                <button
                  type="button"
                  onClick={() =>
                    onOpenMediaPicker?.({ kind: "block", blockId: block.id })
                  }
                  className="flex h-10 w-full items-center justify-center gap-2 rounded-lg border border-[#D1D5DB] dark:border-border bg-white dark:bg-card px-3 text-xs font-semibold text-[#0F1B4C] transition hover:border-[#0F1B4C] hover:bg-[#F3F5F8] dark:hover:bg-secondary"
                >
                  <GalleryAddIcon size={15} aria-hidden="true" />
                  {label(block.imageUrl || block.image
                    ? "Change photo (Shop library)"
                    : "Choose from Shop library")}
                </button>
                <label className="block space-y-1 text-[11px] font-medium text-[#6B7280] dark:text-muted-foreground">
                  <span>{t("builder.inspector.imageUrl")}</span>
                  <input
                    value={block.imageUrl || block.image || ""}
                    onChange={(event) =>
                      onUpdateBlock({
                        imageUrl: event.target.value,
                        image: event.target.value,
                      })
                    }
                    onBlur={onCommitEnd}
                    placeholder={t("builder.inspector.imageUrlPaste")}
                    className="studio-input"
                  />
                </label>
              </div>
            )}

            {/* Short Video Embed */}
            {block.type === "video_embed" && (
              <LinkField
                label={t("studio.inspector.videoUrlLabel")}
                value={block.videoUrl}
                onChange={(videoUrl) => update("videoUrl", videoUrl)}
                onCommitEnd={onCommitEnd}
                placeholder="https://www.youtube.com/watch?v=..."
              />
            )}

            {/* Voucher Banner Fields */}
            {block.type === "voucher_banner" && (
              <div className="space-y-3 border-t border-[#EEF0F4] dark:border-border pt-3.5">
                <label className="block space-y-1 text-xs font-medium text-[#374151] dark:text-foreground">
                  <span>{t("studio.inspector.voucherCodeOverride")}</span>
                  <input
                    value={block.voucherCode || ""}
                    onChange={(event) => update("voucherCode", event.target.value)}
                    onBlur={onCommitEnd}
                    placeholder={t("studio.inspector.voucherCodePlaceholder")}
                    className="studio-input font-mono"
                  />
                </label>
                <label className="block space-y-1 text-xs font-medium text-[#374151] dark:text-foreground">
                  <span>{t("studio.inspector.discountLabel")}</span>
                  <input
                    value={block.voucherDiscount || ""}
                    onChange={(event) => update("voucherDiscount", event.target.value)}
                    onBlur={onCommitEnd}
                    placeholder={t("studio.inspector.discountLabelPlaceholder")}
                    className="studio-input"
                  />
                </label>
              </div>
            )}

            {/* CTA & Link Fields */}
            {["cta", "voucher_banner", "announcement_pill"].includes(block.type) && (
              <div className="space-y-3 border-t border-[#EEF0F4] dark:border-border pt-3.5">
                {block.type !== "announcement_pill" && (
                  <label className="block space-y-1 text-xs font-medium text-[#374151] dark:text-foreground">
                    <span>{t("builder.inspector.buttonLabel")}</span>
                    <input
                      value={block.cta || ""}
                      onChange={(event) => update("cta", event.target.value)}
                      onBlur={onCommitEnd}
                      placeholder={t("builder.inspector.explorePlaceholder")}
                      className="studio-input"
                    />
                  </label>
                )}
                <LinkField
                  label={t("builder.inspector.buttonLink")}
                  value={block.buttonLink}
                  onChange={(buttonLink) => update("buttonLink", buttonLink)}
                  onCommitEnd={onCommitEnd}
                  placeholder={t("studio.inspector.featuredProductsAnchorPlaceholder")}
                />
              </div>
            )}

            {/* Quick Action Bar */}
            {block.type === "quick_actions" && (
              <div className="space-y-3 border-t border-[#EEF0F4] dark:border-border pt-3.5">
                <label className="block space-y-1 text-xs font-medium text-[#374151] dark:text-foreground">
                  <span>{t("studio.inspector.whatsappLabel")}</span>
                  <input
                    value={block.quickActions?.whatsapp || ""}
                    onChange={(event) =>
                      onUpdateBlock({
                        quickActions: {
                          ...block.quickActions,
                          whatsapp: event.target.value || undefined,
                        },
                      })
                    }
                    onBlur={onCommitEnd}
                    placeholder="+60123456789"
                    className="studio-input"
                  />
                </label>
                <label className="block space-y-1 text-xs font-medium text-[#374151] dark:text-foreground">
                  <span>{t("studio.inspector.wazeLabel")}</span>
                  <input
                    value={block.quickActions?.waze || ""}
                    onChange={(event) =>
                      onUpdateBlock({
                        quickActions: {
                          ...block.quickActions,
                          waze: event.target.value || undefined,
                        },
                      })
                    }
                    onBlur={onCommitEnd}
                    placeholder={t("studio.inspector.autoUsesAddress")}
                    className="studio-input"
                  />
                </label>
                <label className="block space-y-1 text-xs font-medium text-[#374151] dark:text-foreground">
                  <span>{t("studio.inspector.googleMapsLabel")}</span>
                  <input
                    value={block.quickActions?.googleMaps || ""}
                    onChange={(event) =>
                      onUpdateBlock({
                        quickActions: {
                          ...block.quickActions,
                          googleMaps: event.target.value || undefined,
                        },
                      })
                    }
                    onBlur={onCommitEnd}
                    placeholder={t("studio.inspector.autoUsesAddress")}
                    className="studio-input"
                  />
                </label>
                <label className="block space-y-1 text-xs font-medium text-[#374151] dark:text-foreground">
                  <span>{t("studio.inspector.phoneNumber")}</span>
                  <input
                    value={block.quickActions?.phone || ""}
                    onChange={(event) =>
                      onUpdateBlock({
                        quickActions: {
                          ...block.quickActions,
                          phone: event.target.value || undefined,
                        },
                      })
                    }
                    onBlur={onCommitEnd}
                    placeholder={outlet.phone || "+60..."}
                    className="studio-input"
                  />
                </label>
              </div>
            )}

            {/* Product Showcase Controls */}
            {block.type === "product_grid" && (
              <div className="space-y-3 border-t border-[#EEF0F4] dark:border-border pt-3.5">
                <div>
                  <span className="mb-1.5 block text-xs font-medium text-[#374151] dark:text-foreground">
                    {t("studio.inspector.sourceMode")}
                  </span>
                  <div className="grid grid-cols-2 gap-1 rounded-lg bg-[#F3F5F8] dark:bg-secondary p-1">
                    {([
                      { id: "auto_top", label: "Auto top" },
                      { id: "manual", label: "Manual pick" },
                    ] as const).map((mode) => (
                      <button
                        key={mode.id}
                        type="button"
                        onClick={() => onUpdateBlock({ productMode: mode.id })}
                        className={`h-7 rounded-md text-xs font-semibold transition ${
                          (block.productMode ?? "auto_top") === mode.id
                            ? "bg-white dark:bg-card text-[#0F1B4C] shadow-sm"
                            : "text-[#6B7280] dark:text-muted-foreground"
                        }`}
                      >
                        {label(mode.label)}
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <span className="mb-1.5 block text-xs font-medium text-[#374151] dark:text-foreground">
                    {t("studio.inspector.columns")}
                  </span>
                  <div className="grid grid-cols-3 gap-1 rounded-lg bg-[#F3F5F8] dark:bg-secondary p-1">
                    {([2, 3, 4] as const).map((cols) => (
                      <button
                        key={cols}
                        type="button"
                        onClick={() => onUpdateBlock({ productColumns: cols })}
                        className={`h-7 rounded-md text-xs font-semibold tabular-nums transition ${
                          (block.productColumns ?? 4) === cols
                            ? "bg-white dark:bg-card text-[#0F1B4C] shadow-sm"
                            : "text-[#6B7280] dark:text-muted-foreground"
                        }`}
                      >
                        {t("studio.inspector.colsCount", { count: cols })}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="space-y-2">
                  <span className="block text-xs font-medium text-[#374151] dark:text-foreground">
                    {t("studio.inspector.visibleFields")}
                  </span>
                  <label className="flex items-center justify-between text-xs text-[#374151] dark:text-foreground">
                    <span>{t("studio.inspector.showPrice")}</span>
                    <input
                      type="checkbox"
                      checked={block.productShowPrice !== false}
                      onChange={(event) =>
                        onUpdateBlock({ productShowPrice: event.target.checked })
                      }
                      className="accent-[#0F1B4C]"
                    />
                  </label>
                  <label className="flex items-center justify-between text-xs text-[#374151] dark:text-foreground">
                    <span>{t("studio.inspector.showDescription")}</span>
                    <input
                      type="checkbox"
                      checked={block.productShowDescription === true}
                      onChange={(event) =>
                        onUpdateBlock({
                          productShowDescription: event.target.checked,
                        })
                      }
                      className="accent-[#0F1B4C]"
                    />
                  </label>
                  <label className="flex items-center justify-between text-xs text-[#374151] dark:text-foreground">
                    <span>{t("studio.inspector.showBookingTag")}</span>
                    <input
                      type="checkbox"
                      checked={block.productShowBookingTag === true}
                      onChange={(event) =>
                        onUpdateBlock({
                          productShowBookingTag: event.target.checked,
                        })
                      }
                      className="accent-[#0F1B4C]"
                    />
                  </label>
                </div>

                {(block.productMode === "manual" ||
                  (block.productIds && block.productIds.length > 0)) && (
                  <div>
                    <p className="text-xs font-medium text-[#374151] dark:text-foreground">
                      {t("builder.inspector.productsFromOutlet")}
                    </p>
                    <div className="mt-2 max-h-56 space-y-2.5 overflow-y-auto rounded-lg border border-[#E5E7EB] dark:border-border p-2">
                      {productGroups.map(([categoryKey, group]) => (
                        <section key={categoryKey}>
                          <h4 className="sticky top-0 z-[1] flex items-center justify-between bg-white dark:bg-card px-1 py-1 text-[10px] font-semibold uppercase tracking-wide text-[#6B7280] dark:text-muted-foreground">
                            <span className="truncate">{group.label}</span>
                            <span className="font-mono tabular-nums">
                              {group.products.length}
                            </span>
                          </h4>
                          <div className="space-y-0.5">
                            {group.products.map((product) => (
                              <label
                                key={product.id}
                                className="flex items-start gap-2 rounded-md px-1.5 py-1.5 text-xs hover:bg-[#F3F5F8] dark:hover:bg-secondary"
                              >
                                <input
                                  type="checkbox"
                                  className="mt-0.5 accent-[#0F1B4C]"
                                  checked={
                                    block.productIds?.includes(product.id) || false
                                  }
                                  onChange={() => {
                                    const current = block.productIds || [];
                                    onUpdateBlock({
                                      productMode: "manual",
                                      productIds: current.includes(product.id)
                                        ? current.filter((id) => id !== product.id)
                                        : [...current, product.id].slice(0, 12),
                                    });
                                  }}
                                />
                                <span className="min-w-0 flex-1 break-words text-[#111827] dark:text-foreground">
                                  {product.name}
                                </span>
                                <span className="shrink-0 font-mono text-[10px] tabular-nums text-[#6B7280] dark:text-muted-foreground">
                                  {formatMYR(Number(product.base_price))}
                                </span>
                              </label>
                            ))}
                          </div>
                        </section>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* Gallery Controls */}
            {block.type === "gallery" && (
              <div className="space-y-3 border-t border-[#EEF0F4] dark:border-border pt-3.5">
                <div>
                  <span className="mb-1.5 block text-xs font-medium text-[#374151] dark:text-foreground">
                    {t("studio.inspector.galleryDisplay")}
                  </span>
                  <div className="grid grid-cols-3 gap-1 rounded-lg bg-[#F3F5F8] dark:bg-secondary p-1">
                    {(["collage", "swipe", "carousel"] as GalleryLayoutMode[]).map(
                      (mode) => (
                        <button
                          key={mode}
                          type="button"
                          onClick={() => onUpdateBlock({ galleryLayout: mode })}
                          className={`h-7 rounded-md text-xs font-semibold capitalize transition ${
                            (block.galleryLayout ?? "collage") === mode
                              ? "bg-white dark:bg-card text-[#0F1B4C] shadow-sm"
                              : "text-[#6B7280] dark:text-muted-foreground"
                          }`}
                        >
                          {label(mode)}
                        </button>
                      ),
                    )}
                  </div>
                </div>

                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-medium text-[#374151] dark:text-foreground">
                      {t("common:format.total", { text: t("builder.inspector.galleryImages"), total: gallery.length })}
                    </span>
                    {gallery.length < 50 && (
                      <button
                        type="button"
                        onClick={() => onOpenMediaPicker?.({ kind: "gallery" })}
                        className="inline-flex items-center gap-1 text-xs font-semibold text-[#0F1B4C] hover:underline"
                      >
                        <AddCircleIcon size={14} aria-hidden="true" />
                        {t("studio.inspector.addPhoto")}
                      </button>
                    )}
                  </div>
                  <div className="grid grid-cols-3 gap-2">
                    {gallery.map((item, index) => (
                      <div
                        key={`${item.url}-${index}`}
                        className="group relative aspect-[4/3] overflow-hidden rounded-lg border border-[#E5E7EB] dark:border-border bg-[#F3F5F8] dark:bg-secondary"
                      >
                        <NextImage unoptimized width={800} height={600}
                          src={item.url}
                          alt={item.alt || ""}
                          className="h-full w-full object-cover"
                        />
                        {/* Hotels take their cover from the hotel profile. */}
                        {outlet.stay ? null : item.url === coverUrl ? (
                          <span className="pointer-events-none absolute left-1 top-1 max-w-[calc(100%-36px)] rounded-md bg-[#0F1B4C]/90 px-1.5 py-0.5 text-[10px] font-semibold leading-tight text-white">
                            {t("hotelProfile.coverPhoto")}
                          </span>
                        ) : (
                          <button
                            type="button"
                            aria-label={t("hotelProfile.setAsCover")}
                            title={t("hotelProfile.setAsCover")}
                            onClick={() => {
                              onUpdateHero({ imageUrl: item.url, assetId: item.assetId });
                              onCommitEnd?.();
                            }}
                            className="absolute left-1 top-1 grid size-6 place-items-center rounded-md bg-white/95 text-[#0F1B4C] opacity-0 shadow transition focus-visible:opacity-100 group-hover:opacity-100 [@media(hover:none)]:opacity-100"
                          >
                            <StarIcon size={12} aria-hidden="true" />
                          </button>
                        )}
                        <button
                          type="button"
                          aria-label={t("builder.inspector.removeImage")}
                          onClick={() =>
                            onUpdateGallery(
                              gallery.filter((_, idx) => idx !== index),
                            )
                          }
                          className="absolute right-1 top-1 grid size-6 place-items-center rounded-md bg-white/95 text-[#DC2626] opacity-0 shadow transition focus-visible:opacity-100 group-hover:opacity-100 [@media(hover:none)]:opacity-100"
                        >
                          <TrashBinTrashIcon size={12} aria-hidden="true" />
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            )}

            {/* FAQ Accordion Editor */}
            {block.type === "faq" && (
              <div className="space-y-3 border-t border-[#EEF0F4] dark:border-border pt-3.5">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-medium text-[#374151] dark:text-foreground">
                    {t("studio.inspector.questionsCount", { count: block.faqItems?.length ?? 0 })}
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      const next = [
                        ...(block.faqItems ?? []),
                        {
                          id: `faq-${Date.now()}`,
                          question: "New question",
                          answer: "Add a helpful answer for travellers.",
                        },
                      ].slice(0, 12);
                      onUpdateBlock({ faqItems: next });
                    }}
                    className="inline-flex items-center gap-1 text-xs font-semibold text-[#0F1B4C] hover:underline"
                  >
                    <AddCircleIcon size={14} aria-hidden="true" />
                    {t("studio.inspector.addItem")}
                  </button>
                </div>
                <div className="divide-y divide-[#EEF0F4]">
                  {(block.faqItems ?? []).map((item, index) => (
                    <div key={item.id} className="space-y-2 py-3 first:pt-0">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[11px] font-semibold text-[#6B7280] dark:text-muted-foreground">
                          Q{index + 1}
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            onUpdateBlock({
                              faqItems: (block.faqItems ?? []).filter(
                                (f) => f.id !== item.id,
                              ),
                            })
                          }
                          className="text-[11px] font-medium text-[#DC2626] hover:underline"
                        >
                          {t("studio.inspector.remove")}
                        </button>
                      </div>
                      <input
                        value={item.question}
                        onChange={(event) =>
                          onUpdateBlock({
                            faqItems: (block.faqItems ?? []).map((f) =>
                              f.id === item.id
                                ? { ...f, question: event.target.value }
                                : f,
                            ),
                          })
                        }
                        onBlur={onCommitEnd}
                        className="studio-input"
                      />
                      <textarea
                        value={item.answer}
                        onChange={(event) =>
                          onUpdateBlock({
                            faqItems: (block.faqItems ?? []).map((f) =>
                              f.id === item.id
                                ? { ...f, answer: event.target.value }
                                : f,
                            ),
                          })
                        }
                        onBlur={onCommitEnd}
                        rows={2}
                        className="studio-textarea min-h-[64px] resize-none"
                      />
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Spacer Height */}
            {block.type === "spacer" && (
              <label className="block space-y-1 text-xs font-medium text-[#374151] dark:text-foreground">
                <span className="flex items-center justify-between">
                  <span>{t("studio.inspector.spacerHeight")}</span>
                  <span className="font-mono tabular-nums text-[#6B7280] dark:text-muted-foreground">
                    {block.minHeightPx ?? 48}{t("studio.inspector.pxUnit")}
                  </span>
                </span>
                <input
                  type="range"
                  min={16}
                  max={160}
                  step={8}
                  value={block.minHeightPx ?? 48}
                  onChange={(event) =>
                    onUpdateBlock({ minHeightPx: Number(event.target.value) })
                  }
                  onMouseUp={onCommitEnd}
                  className="w-full accent-[#0F1B4C]"
                />
              </label>
            )}

            {/* Live Data Copy Overrides */}
            {OVERRIDE_FIELDS[block.type]?.map(({ key, label: fieldName }) => {
              const live = resolveBlockContent({}, outlet, {
                scheduleUnavailable: t("customer:ui.outlet.scheduleBeforeBooking"),
                closed: t("customer:ui.outlet.closed"),
                day: (day) =>
                  t(`customer:ui.labels.days.${day.slice(0, 3).toLowerCase()}`),
                verifiedReview: t("customer:ui.outlet.verifiedGuestsRecommend"),
              })[key];
              const custom = Boolean(block.overrides?.[key]);
              return (
                <div key={key} className="space-y-1 border-t border-[#EEF0F4] dark:border-border pt-3.5">
                  <label className="block space-y-1 text-xs font-medium text-[#374151] dark:text-foreground">
                    <span>{t("studio.inspector.customizeDisplayCopy")} {label(fieldName)}</span>
                    <input
                      value={block.overrides?.[key] || ""}
                      placeholder={live || t("builder.inspector.notSetOnOutlet")}
                      onChange={(event) =>
                        onUpdateBlock({
                          overrides: overrideUpdate(
                            block.overrides,
                            key,
                            event.target.value,
                          ),
                        })
                      }
                      onBlur={onCommitEnd}
                      className="studio-input"
                    />
                  </label>
                  <p className="flex items-center gap-2 text-[11px] text-[#6B7280] dark:text-muted-foreground">
                    {custom
                      ? t("builder.inspector.custom")
                      : t("builder.inspector.usingOutletData")}
                    {custom && (
                      <button
                        type="button"
                        onClick={() =>
                          onUpdateBlock({
                            overrides: overrideUpdate(block.overrides, key, ""),
                          })
                        }
                        className="font-semibold text-[#0F1B4C] hover:underline"
                      >
                        {t("builder.inspector.resetToOutlet")}
                      </button>
                    )}
                  </p>
                </div>
              );
            })}
          </div>
        ) : (
          /* ================================================================= */
          /* STYLE TAB: Layout, Surface (4-State), Framing, Button, Mobile     */
          /* ================================================================= */
          <div className="divide-y divide-[#EEF0F4]">
            {/* 1. Layout Controls */}
            <section className="space-y-3 pb-4">
              <p className="text-[10px] font-semibold uppercase tracking-[0.14em] text-[#6B7280] dark:text-muted-foreground">
                {t("studio.inspector.layoutAndSpacing")}
              </p>

              {/* Semantic Width Presets (1/4 · 1/3 · 1/2 · 2/3 · Full) */}
              <div>
                <div className="mb-1.5 flex items-center justify-between text-xs font-medium text-[#374151] dark:text-foreground">
                  <span>{t("studio.inspector.width")}</span>
                  <span className="font-mono text-[11px] tabular-nums text-[#6B7280] dark:text-muted-foreground">
                    {effectiveColSpan} / {label("12 cols")}
                  </span>
                </div>
                <div className="grid grid-cols-5 gap-1 rounded-lg bg-[#F3F5F8] dark:bg-secondary p-1">
                  {SEMANTIC_WIDTH_PRESETS.map((preset) => {
                    const disabled = preset.cols < minCol;
                    const active = effectiveColSpan === preset.cols;
                    return (
                      <button
                        key={preset.cols}
                        type="button"
                        disabled={disabled}
                        onClick={() =>
                          onUpdateBlock({ colSpan: preset.cols, w: preset.cols })
                        }
                        className={`h-7 rounded-md text-[11px] font-semibold tabular-nums transition ${
                          active
                            ? "bg-white dark:bg-card text-[#0F1B4C] shadow-sm"
                            : disabled
                              ? "cursor-not-allowed text-[#9CA3AF]/60"
                              : "text-[#4B5563] dark:text-muted-foreground hover:text-[#111827] dark:hover:text-foreground"
                        }`}
                      >
                        {label(preset.shortLabel)}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Height Mode / Visual Aspect Ratio */}
              {isVisual && block.type !== "spacer" ? (
                <>
                  <div>
                    <span className="mb-1.5 block text-xs font-medium text-[#374151] dark:text-foreground">
                      {t("studio.inspector.aspectRatio")}
                    </span>
                    <div className="grid grid-cols-5 gap-1 rounded-lg bg-[#F3F5F8] dark:bg-secondary p-1">
                      {ASPECT_RATIO_PRESETS.map((ratio: AspectRatioPreset) => (
                        <button
                          key={ratio}
                          type="button"
                          onClick={() => onUpdateBlock({ aspectRatio: ratio })}
                          className={`h-7 rounded-md text-[11px] font-semibold tabular-nums transition ${
                            (block.aspectRatio ?? "auto") === ratio
                              ? "bg-white dark:bg-card text-[#0F1B4C] shadow-sm"
                              : "text-[#4B5563] dark:text-muted-foreground"
                          }`}
                        >
                          {ratio === "auto" ? label("Auto") : ratio}
                        </button>
                      ))}
                    </div>
                  </div>
                  <label className="block space-y-1 text-xs font-medium text-[#374151] dark:text-foreground">
                    <span className="flex items-center justify-between">
                      <span>{t("studio.inspector.minHeight")}</span>
                      <span className="font-mono tabular-nums text-[#6B7280] dark:text-muted-foreground">
                        {block.minHeightPx ?? 240}{t("studio.inspector.pxUnit")}
                      </span>
                    </span>
                    <input
                      type="range"
                      min={160}
                      max={640}
                      step={8}
                      value={block.minHeightPx ?? 240}
                      onChange={(event) =>
                        onUpdateBlock({ minHeightPx: Number(event.target.value) })
                      }
                      onMouseUp={onCommitEnd}
                      className="w-full accent-[#0F1B4C]"
                    />
                  </label>
                </>
              ) : (
                block.type !== "spacer" &&
                block.type !== "divider" && (
                  <div>
                    <span className="mb-1.5 block text-xs font-medium text-[#374151] dark:text-foreground">
                      {t("studio.inspector.heightDensity")}
                    </span>
                    <div className="grid grid-cols-3 gap-1 rounded-lg bg-[#F3F5F8] dark:bg-secondary p-1">
                      {(["auto", "compact", "tall"] as BlockHeightMode[]).map(
                        (mode) => (
                          <button
                            key={mode}
                            type="button"
                            onClick={() => onUpdateBlock({ heightMode: mode })}
                            className={`h-7 rounded-md text-xs font-semibold capitalize transition ${
                              (block.heightMode ?? "auto") === mode
                                ? "bg-white dark:bg-card text-[#0F1B4C] shadow-sm"
                                : "text-[#6B7280] dark:text-muted-foreground"
                            }`}
                          >
                            {label(mode)}
                          </button>
                        ),
                      )}
                    </div>
                  </div>
                )
              )}

              {/* Alignment + Padding */}
              {block.type !== "spacer" && block.type !== "divider" && (
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <span className="mb-1.5 block text-xs font-medium text-[#374151] dark:text-foreground">
                      {t("studio.inspector.align")}
                    </span>
                    <div className="grid grid-cols-3 gap-0.5 rounded-lg bg-[#F3F5F8] dark:bg-secondary p-0.5">
                      {(["left", "center", "right"] as const).map((align) => (
                        <button
                          key={align}
                          type="button"
                          onClick={() =>
                            onUpdateBlock({
                              style: { ...block.style, textAlign: align },
                            })
                          }
                          className={`h-7 rounded-md text-[11px] font-semibold uppercase transition ${
                            (block.style?.textAlign ?? "left") === align
                              ? "bg-white dark:bg-card text-[#0F1B4C] shadow-sm"
                              : "text-[#6B7280] dark:text-muted-foreground"
                          }`}
                        >
                          {align[0]}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div>
                    <span className="mb-1.5 block text-xs font-medium text-[#374151] dark:text-foreground">
                      {t("studio.inspector.padding")}
                    </span>
                    <div className="grid grid-cols-3 gap-0.5 rounded-lg bg-[#F3F5F8] dark:bg-secondary p-0.5">
                      {([
                        { id: "sm", label: "S" },
                        { id: "md", label: "M" },
                        { id: "lg", label: "L" },
                      ] as { id: BlockPaddingSize; label: string }[]).map(
                        (pad) => (
                          <button
                            key={pad.id}
                            type="button"
                            onClick={() => onUpdateBlock({ padding: pad.id })}
                            className={`h-7 rounded-md text-[11px] font-semibold transition ${
                              (block.padding ?? "md") === pad.id
                                ? "bg-white dark:bg-card text-[#0F1B4C] shadow-sm"
                                : "text-[#6B7280] dark:text-muted-foreground"
                            }`}
                          >
                            {pad.label}
                          </button>
                        ),
                      )}
                    </div>
                  </div>
                </div>
              )}
            </section>

            {/* 2. 4-State Surface & Background Engine */}
            {block.type !== "spacer" && block.type !== "divider" && (
              <section className="space-y-3 py-4">
                <div className="flex items-center justify-between">
                  <p className="text-[10px] font-semibold uppercase tracking-[0.14em] text-[#6B7280] dark:text-muted-foreground">
                    {t("studio.inspector.surfaceAndBackground")}
                  </p>
                  <span
                    className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                      contrastSurface === "dark"
                        ? "bg-[#0F1B4C] text-white"
                        : "bg-[#F3F5F8] dark:bg-secondary text-[#374151] dark:text-foreground"
                    }`}
                  >
                    {label(contrastSurface === "dark" ? "Dark surface · White text" : "Light surface")}
                  </span>
                </div>

                {/* Mode selector: Solid | Gradient | Photo */}
                <div className="grid grid-cols-3 gap-1 rounded-lg bg-[#F3F5F8] dark:bg-secondary p-1">
                  {(["solid", "gradient", "photo"] as SurfaceMode[]).map(
                    (mode) => (
                      <button
                        key={mode}
                        type="button"
                        onClick={() => patchSurface({ mode })}
                        className={`h-7 rounded-md text-xs font-semibold capitalize transition ${
                          surface.mode === mode
                            ? "bg-white dark:bg-card text-[#0F1B4C] shadow-sm"
                            : "text-[#6B7280] dark:text-muted-foreground"
                        }`}
                      >
                        {label(mode)}
                      </button>
                    ),
                  )}
                </div>

                {/* Solid Controls */}
                {surface.mode === "solid" && (
                  <ColorPickerPopover
                    label={t("studio.inspector.surfaceColor")}
                    value={surface.solidColor || "#FFFFFF"}
                    opacity={surface.solidOpacity ?? 1}
                    showOpacity
                    onChange={(hex, opacity) =>
                      patchSurface({
                        mode: "solid",
                        solidColor: hex,
                        solidOpacity: opacity ?? 1,
                      })
                    }
                    onChangeEnd={onCommitEnd}
                  />
                )}

                {/* Gradient Controls */}
                {surface.mode === "gradient" && (
                  <div className="space-y-3">
                    <div className="grid grid-cols-3 gap-1.5">
                      {GRADIENT_SURFACE_PRESETS.map((preset) => {
                        const active = surface.gradientPreset === preset.id;
                        return (
                          <button
                            key={preset.id}
                            type="button"
                            onClick={() =>
                              patchSurface({
                                mode: "gradient",
                                gradientPreset: preset.id,
                                gradientFrom: preset.from,
                                gradientTo: preset.to,
                                gradientAngle: preset.angle,
                              })
                            }
                            className={`flex h-9 items-end rounded-lg border p-1.5 text-left transition ${
                              active
                                ? "border-[#0F1B4C] ring-2 ring-[#0F1B4C]/25"
                                : "border-[#E5E7EB] dark:border-border"
                            }`}
                            style={{
                              backgroundImage: `linear-gradient(${preset.angle}deg, ${preset.from}, ${preset.to})`,
                            }}
                          >
                            <span className="truncate rounded bg-white/80 px-1 text-[9px] font-semibold text-[#111827] dark:text-foreground">
                              {label(preset.label)}
                            </span>
                          </button>
                        );
                      })}
                    </div>

                    <div className="space-y-2">
                      <span className="block text-[11px] font-medium text-[#6B7280] dark:text-muted-foreground">
                        {t("studio.inspector.startColor")}
                      </span>
                      <ColorPickerPopover
                        label={t("studio.inspector.gradientStart")}
                        value={surface.gradientFrom || "#F5F7FB"}
                        onChange={(hex) =>
                          patchSurface({
                            mode: "gradient",
                            gradientPreset: undefined,
                            gradientFrom: hex,
                          })
                        }
                        onChangeEnd={onCommitEnd}
                      />
                      <span className="block pt-1 text-[11px] font-medium text-[#6B7280] dark:text-muted-foreground">
                        {t("studio.inspector.endColor")}
                      </span>
                      <ColorPickerPopover
                        label={t("studio.inspector.gradientEnd")}
                        value={surface.gradientTo || "#E6EEF8"}
                        onChange={(hex) =>
                          patchSurface({
                            mode: "gradient",
                            gradientPreset: undefined,
                            gradientTo: hex,
                          })
                        }
                        onChangeEnd={onCommitEnd}
                      />
                    </div>

                    <label className="block space-y-1 text-xs font-medium text-[#374151] dark:text-foreground">
                      <span className="flex items-center justify-between">
                        <span>{t("studio.inspector.angle")}</span>
                        <span className="font-mono tabular-nums text-[#6B7280] dark:text-muted-foreground">
                          {surface.gradientAngle ?? 135}°
                        </span>
                      </span>
                      <input
                        type="range"
                        min={0}
                        max={360}
                        step={15}
                        value={surface.gradientAngle ?? 135}
                        onChange={(event) =>
                          patchSurface({
                            mode: "gradient",
                            gradientAngle: Number(event.target.value),
                          })
                        }
                        onMouseUp={onCommitEnd}
                        className="w-full accent-[#0F1B4C]"
                      />
                    </label>
                  </div>
                )}

                {/* Photo Surface Controls */}
                {surface.mode === "photo" && (
                  <div className="space-y-3">
                    <button
                      type="button"
                      onClick={() =>
                        onOpenMediaPicker?.({
                          kind: "surface",
                          blockId: block.id,
                        })
                      }
                      className="flex h-9 w-full items-center justify-center gap-2 rounded-lg border border-[#D1D5DB] dark:border-border bg-white dark:bg-card px-3 text-xs font-semibold text-[#0F1B4C] transition hover:border-[#0F1B4C]"
                    >
                      <GalleryAddIcon size={14} aria-hidden="true" />
                      {label(surface.photoUrl
                        ? "Change background photo"
                        : "Choose background photo")}
                    </button>

                    <div className="grid grid-cols-2 gap-1 rounded-lg bg-[#F3F5F8] dark:bg-secondary p-1">
                      {([
                        { id: "cover", label: "Fill (Cover)" },
                        { id: "contain", label: "Fit (Contain)" },
                      ] as { id: PhotoFitMode; label: string }[]).map((fit) => (
                        <button
                          key={fit.id}
                          type="button"
                          onClick={() =>
                            patchSurface({ mode: "photo", photoFit: fit.id })
                          }
                          className={`h-7 rounded-md text-[11px] font-semibold transition ${
                            (surface.photoFit ?? "cover") === fit.id
                              ? "bg-white dark:bg-card text-[#0F1B4C] shadow-sm"
                              : "text-[#6B7280] dark:text-muted-foreground"
                          }`}
                        >
                          {label(fit.label)}
                        </button>
                      ))}
                    </div>

                    {surface.photoUrl && (
                      <FocalPointPicker
                        imageUrl={surface.photoUrl}
                        focalX={surface.focalX ?? 50}
                        focalY={surface.focalY ?? 50}
                        onChange={(focalX, focalY) =>
                          patchSurface({ mode: "photo", focalX, focalY })
                        }
                        onChangeEnd={onCommitEnd}
                      />
                    )}

                    <div>
                      <span className="mb-1.5 block text-xs font-medium text-[#374151] dark:text-foreground">
                        {t("studio.inspector.overlayScrim")}
                      </span>
                      <div className="grid grid-cols-3 gap-1 rounded-lg bg-[#F3F5F8] dark:bg-secondary p-1">
                        {(["none", "dark", "light"] as PhotoOverlayMode[]).map(
                          (overlay) => (
                            <button
                              key={overlay}
                              type="button"
                              onClick={() =>
                                patchSurface({
                                  mode: "photo",
                                  overlayMode: overlay,
                                })
                              }
                              className={`h-7 rounded-md text-xs font-semibold capitalize transition ${
                                (surface.overlayMode ?? "dark") === overlay
                                  ? "bg-white dark:bg-card text-[#0F1B4C] shadow-sm"
                                  : "text-[#6B7280] dark:text-muted-foreground"
                              }`}
                            >
                              {label(overlay)}
                            </button>
                          ),
                        )}
                      </div>
                    </div>

                    {(surface.overlayMode ?? "dark") !== "none" && (
                      <label className="block space-y-1 text-xs font-medium text-[#374151] dark:text-foreground">
                        <span className="flex items-center justify-between">
                          <span>{t("studio.inspector.scrimStrength")}</span>
                          <span className="font-mono tabular-nums text-[#6B7280] dark:text-muted-foreground">
                            {Math.round((surface.overlayOpacity ?? 0.45) * 100)}%
                          </span>
                        </span>
                        <input
                          type="range"
                          min={0}
                          max={80}
                          step={5}
                          value={Math.round((surface.overlayOpacity ?? 0.45) * 100)}
                          onChange={(event) =>
                            patchSurface({
                              mode: "photo",
                              overlayOpacity: Number(event.target.value) / 100,
                            })
                          }
                          onMouseUp={onCommitEnd}
                          className="w-full accent-[#0F1B4C]"
                        />
                      </label>
                    )}
                  </div>
                )}

                {/* Framing & Button Style */}
                <div className="space-y-3 pt-1">
                  <div>
                    <span className="mb-1.5 block text-xs font-medium text-[#374151] dark:text-foreground">
                      {t("studio.inspector.cardFraming")}
                    </span>
                    <div className="grid grid-cols-3 gap-1 rounded-lg bg-[#F3F5F8] dark:bg-secondary p-1">
                      {(["bordered", "borderless", "elevated"] as CardFraming[]).map(
                        (framing) => (
                          <button
                            key={framing}
                            type="button"
                            onClick={() => patchSurface({ framing })}
                            className={`h-7 rounded-md text-[11px] font-semibold capitalize transition ${
                              (surface.framing ?? theme.cardStyle) === framing
                                ? "bg-white dark:bg-card text-[#0F1B4C] shadow-sm"
                                : "text-[#6B7280] dark:text-muted-foreground"
                            }`}
                          >
                            {label(framing)}
                          </button>
                        ),
                      )}
                    </div>
                  </div>

                  {["cta", "voucher_banner"].includes(block.type) && (
                    <div>
                      <span className="mb-1.5 block text-xs font-medium text-[#374151] dark:text-foreground">
                        {t("studio.inspector.buttonStyle")}
                      </span>
                      <div className="grid grid-cols-3 gap-1 rounded-lg bg-[#F3F5F8] dark:bg-secondary p-1">
                        {(["solid", "outline", "link"] as ButtonVisualStyle[]).map(
                          (style) => (
                            <button
                              key={style}
                              type="button"
                              onClick={() => patchSurface({ buttonStyle: style })}
                              className={`h-7 rounded-md text-[11px] font-semibold capitalize transition ${
                                (surface.buttonStyle ?? "solid") === style
                                  ? "bg-white dark:bg-card text-[#0F1B4C] shadow-sm"
                                  : "text-[#6B7280] dark:text-muted-foreground"
                              }`}
                            >
                              {label(style)}
                            </button>
                          ),
                        )}
                      </div>
                    </div>
                  )}
                </div>
              </section>
            )}

            {/* 3. Mobile Responsive Override */}
            <section className="space-y-3 pt-4">
              <p className="text-[10px] font-semibold uppercase tracking-[0.14em] text-[#6B7280] dark:text-muted-foreground">
                {t("studio.inspector.mobileOverride")}
              </p>
              <div>
                <span className="mb-1.5 block text-xs font-medium text-[#374151] dark:text-foreground">
                  {t("studio.inspector.mobileWidth")}
                </span>
                <div className="grid grid-cols-3 gap-1 rounded-lg bg-[#F3F5F8] dark:bg-secondary p-1">
                  {([
                    { id: undefined, label: "Auto" },
                    { id: "half" as const, label: "1/2" },
                    { id: "full" as const, label: "Full" },
                  ]).map((opt) => (
                    <button
                      key={opt.label}
                      type="button"
                      onClick={() =>
                        onUpdateBlock({
                          mobile: { ...block.mobile, span: opt.id },
                        })
                      }
                      className={`h-7 rounded-md text-xs font-semibold transition ${
                        block.mobile?.span === opt.id
                          ? "bg-white dark:bg-card text-[#0F1B4C] shadow-sm"
                          : "text-[#6B7280] dark:text-muted-foreground"
                      }`}
                    >
                      {label(opt.label)}
                    </button>
                  ))}
                </div>
              </div>
              <label className="flex items-center justify-between text-xs font-medium text-[#374151] dark:text-foreground">
                <span>{t("studio.inspector.hideOnMobile")}</span>
                <input
                  type="checkbox"
                  checked={Boolean(block.mobile?.hidden)}
                  onChange={(event) =>
                    onUpdateBlock({
                      mobile: { ...block.mobile, hidden: event.target.checked },
                    })
                  }
                  className="accent-[#0F1B4C]"
                />
              </label>
            </section>
          </div>
        )}
      </div>
    </aside>
  );
}

export type { OutletPageBlockType };
