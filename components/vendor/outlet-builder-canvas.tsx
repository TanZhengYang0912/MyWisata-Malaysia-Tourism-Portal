'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSortable, SortableContext, rectSortingStrategy } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { useDroppable } from '@dnd-kit/core';
import { Trans, useTranslation } from 'react-i18next';
import { useStudioLabel } from '@/lib/vendor/studio-labels';
import { AddCircleIcon } from '@solar-icons/react/linear/add-circle';
import { TrashBinTrashIcon } from '@solar-icons/react/linear/trash-bin-trash';
import { RestartIcon } from '@solar-icons/react/linear/restart';
import { EyeClosedIcon } from '@solar-icons/react/linear/eye-closed';
import { OutletBlockRenderer, OutletHeroRenderer } from '@/components/outlet/outlet-block-renderer';
import { PreviewViewportFrame } from '@/components/outlet-studio/preview-viewport-frame';
import { StudioFloatingToolbar } from '@/components/outlet-studio/studio-floating-toolbar';
import type {
  OutletRendererOutlet,
  OutletRendererProduct,
  OutletRendererVoucher,
} from '@/components/outlet/outlet-block-types';
import {
  getBuilderBlockLabel,
  type BuilderViewport,
} from '@/components/vendor/outlet-builder-ui';
import {
  GRID_COLS,
  formatColSpanLabel,
  resolveMobileColSpan,
  resolveTabletColSpan,
  snapAspectRatio,
  type AspectRatioPreset,
} from '@/lib/vendor/outlet-grid';
import {
  BLOCK_MIN_COL_SPAN,
  DEFAULT_OUTLET_THEME,
  isVisualBlockType,
  type BlockHeightMode,
  type OutletPageBlock,
  type OutletPageBlockType,
  type OutletPageDocument,
  type OutletPageSection,
  type SectionLayoutMode,
} from '@/lib/vendor/outlet-page-schema';
import { computeRelativeLuminance } from '@/lib/vendor/outlet-surface';
import { BUILDER_PALETTE } from '@/components/vendor/outlet-builder-palette';

interface Props {
  document: OutletPageDocument;
  outlet: OutletRendererOutlet;
  products: OutletRendererProduct[];
  vouchers?: OutletRendererVoucher[];
  shopPhotos?: string[];
  view: BuilderViewport;
  selectedBlockId: string | null;
  portalContainer: HTMLElement | null;
  isDraggingGlobal: boolean;
  quickInsertOpen: boolean;
  onQuickInsertOpenChange: (open: boolean) => void;
  onSelect: (blockId: string | null) => void;
  onInsert: (
    type: OutletPageBlockType,
    options?: { sectionId?: string; targetBlockId?: string; placement?: 'before' | 'after' | 'left' | 'right' },
  ) => void;
  onMoveBlockStep: (blockId: string, direction: 'up' | 'down', viewport: BuilderViewport) => void;
  onResizeBlock: (
    blockId: string,
    updates: {
      colSpan?: number;
      minHeightPx?: number;
      aspectRatio?: AspectRatioPreset;
      heightMode?: BlockHeightMode;
    },
  ) => void;
  onResizeHero: (minHeightPx: number) => void;
  onDelete: (blockId: string) => void;
  onDuplicate: (blockId: string) => void;
  onEditHero: (updates: Record<string, unknown>) => void;
  onEditBlock: (blockId: string, updates: Partial<OutletPageBlock>) => void;
  onEndInlineEdit: () => void;
  onOpenMediaPicker: (target: { kind: 'hero' } | { kind: 'block'; blockId: string }) => void;
  onDropImageFile?: (blockId: string, file: File) => void;
  onUpdateSectionLayout: (sectionId: string, layout: SectionLayoutMode) => void;
  onAddSection: () => void;
  onDeleteSection: (sectionId: string) => void;
  onSyncMobileWithDesktop: () => void;
}

type MagneticDropHint = {
  blockId: string;
  zone: 'left' | 'right' | 'top' | 'bottom';
};

type ActiveResizeState = {
  blockId: string;
  handle: 'east' | 'south' | 'south-east';
  colSpan: number;
  minHeightPx?: number;
  aspectRatio?: AspectRatioPreset;
  heightMode?: BlockHeightMode;
  label: string;
};

const WIDTH_CYCLE = [4, 6, 8, 12];

function SortableCanvasBlock({
  block,
  sectionLayout,
  outlet,
  products,
  vouchers,
  shopPhotos,
  gallery,
  featuredIds,
  theme,
  view,
  selected,
  isResizing,
  activeResize,
  magneticHint,
  canMoveUp,
  canMoveDown,
  onRegisterNode,
  onSelect,
  onEditBlock,
  onEndInlineEdit,
  onEditingChange,
  onStartResize,
  onOpenMediaPicker,
  onDropImageFile,
  onNativeDragOver,
  onNativeDrop,
  onNativeDragLeave,
}: {
  block: OutletPageBlock;
  sectionLayout: SectionLayoutMode;
  outlet: OutletRendererOutlet;
  products: OutletRendererProduct[];
  vouchers?: OutletRendererVoucher[];
  shopPhotos?: string[];
  gallery: OutletPageDocument['gallery'];
  featuredIds: string[];
  theme: NonNullable<OutletPageDocument['theme']>;
  view: BuilderViewport;
  selected: boolean;
  isResizing: boolean;
  activeResize: ActiveResizeState | null;
  magneticHint: MagneticDropHint | null;
  canMoveUp: boolean;
  canMoveDown: boolean;
  onRegisterNode: (id: string, node: HTMLDivElement | null) => void;
  onSelect: (id: string) => void;
  onEditBlock: (updates: Partial<OutletPageBlock>) => void;
  onEndInlineEdit: () => void;
  onEditingChange: (editing: boolean) => void;
  onStartResize: (
    event: React.PointerEvent<HTMLButtonElement>,
    block: OutletPageBlock,
    handle: 'east' | 'south' | 'south-east',
  ) => void;
  onOpenMediaPicker: () => void;
  onDropImageFile?: (blockId: string, file: File) => void;
  onNativeDragOver: (event: React.DragEvent<HTMLDivElement>, blockId: string) => void;
  onNativeDrop: (event: React.DragEvent<HTMLDivElement>, blockId: string) => void;
  onNativeDragLeave: () => void;
}) {
  const { t } = useTranslation('vendor');
  const label = useStudioLabel();
  const [inlineEditing, setInlineEditing] = useState(false);
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: block.id,
    disabled: inlineEditing || isResizing,
    data: {
      source: 'canvas',
      blockId: block.id,
      sectionId: block.sectionId,
    },
  });

  const bindNodeRef = useCallback(
    (node: HTMLDivElement | null) => {
      setNodeRef(node);
      onRegisterNode(block.id, node);
    },
    [block.id, onRegisterNode, setNodeRef],
  );

  const colSpan = activeResize?.blockId === block.id
    ? activeResize.colSpan
    : (block.colSpan ?? block.w ?? 6);
  const previewBlock: OutletPageBlock = activeResize?.blockId === block.id
    ? {
        ...block,
        colSpan: activeResize.colSpan,
        w: activeResize.colSpan,
        ...(activeResize.minHeightPx !== undefined ? { minHeightPx: activeResize.minHeightPx } : {}),
        ...(activeResize.aspectRatio !== undefined ? { aspectRatio: activeResize.aspectRatio } : {}),
        ...(activeResize.heightMode !== undefined ? { heightMode: activeResize.heightMode } : {}),
      }
    : block;

  const canResizeVertically = block.type !== 'divider';
  const hiddenOnMobile = Boolean(block.mobile?.hidden);
  const isActivelyResizingThis = activeResize?.blockId === block.id;

  const effectiveDesktopSpan = isActivelyResizingThis
    ? colSpan
    : sectionLayout === 'full-bleed'
      ? GRID_COLS
      : sectionLayout === 'split'
        ? 6
        : colSpan;
  const effectiveTabletSpan =
    sectionLayout === 'full-bleed'
      ? 6
      : sectionLayout === 'split'
        ? 3
        : resolveTabletColSpan(colSpan);
  const effectiveMobileSpan =
    sectionLayout === 'full-bleed'
      ? 2
      : resolveMobileColSpan(effectiveDesktopSpan, block.mobile?.span);

  let gridColumnStyle = `span ${effectiveDesktopSpan} / span ${effectiveDesktopSpan}`;
  if (sectionLayout === 'full-bleed' && !isActivelyResizingThis) {
    gridColumnStyle = '1 / -1';
  } else if (view === 'mobile') {
    gridColumnStyle = `span ${effectiveMobileSpan} / span ${effectiveMobileSpan}`;
  } else if (view === 'tablet') {
    gridColumnStyle = `span ${effectiveTabletSpan} / span ${effectiveTabletSpan}`;
  }

  // Viewport-aware effective width passed to OutletBlockRenderer so Product Showcase
  // and Gallery clamp columns cleanly on 390px Mobile and 6-col Split cards.
  const renderedBlockCols =
    view === 'mobile'
      ? (effectiveMobileSpan === 1 ? 2 : 4)
      : view === 'tablet'
        ? Math.min(8, effectiveTabletSpan * 2)
        : effectiveDesktopSpan;

  // Use CSS.Translate (NOT CSS.Transform) so mismatched card heights/widths never
  // scale-distort or stretch typography during drag sorting.
  const style: React.CSSProperties = {
    gridColumn: gridColumnStyle,
    alignSelf: previewBlock.heightMode === 'compact' ? 'start' : undefined,
    borderRadius: `${theme.borderRadius}px`,
    transform: CSS.Translate.toString(transform),
    transition: isDragging ? undefined : (transition ?? 'transform 180ms cubic-bezier(0.22, 1, 0.36, 1)'),
  };

  void canMoveUp;
  void canMoveDown;

  return (
    <div
      ref={bindNodeRef}
      style={style}
      onClick={(event) => {
        event.stopPropagation();
        onSelect(block.id);
      }}
      onDragOver={(event) => onNativeDragOver(event, block.id)}
      onDrop={(event) => onNativeDrop(event, block.id)}
      onDragLeave={onNativeDragLeave}
      onDoubleClick={(event) => {
        event.stopPropagation();
        if (block.type === 'image') {
          onOpenMediaPicker();
        }
      }}
      className={`group relative flex min-w-0 flex-col transition-[box-shadow,opacity] duration-150 ${
        isDragging
          ? 'z-10 opacity-35 ring-1 ring-dashed ring-[#0F1B4C]/45'
          : selected
            ? 'z-20 ring-[1.5px] ring-[#0F1B4C] shadow-[0_0_0_4px_rgba(15,27,76,0.08)]'
            : 'hover:ring-1 hover:ring-[#0F1B4C]/30'
      } ${!inlineEditing && !isResizing ? 'cursor-grab active:cursor-grabbing' : ''} ${
        view === 'mobile' && hiddenOnMobile ? 'opacity-45' : ''
      }`}
      {...listeners}
      {...attributes}
    >
      {/* Magnetic drop footprint indicators */}
      {magneticHint?.blockId === block.id && (
        <>
          {magneticHint.zone === 'left' && (
            <div className="pointer-events-none absolute inset-y-0 -left-1.5 z-40 w-1.5 rounded-full bg-[#0F1B4C]" />
          )}
          {magneticHint.zone === 'right' && (
            <div className="pointer-events-none absolute inset-y-0 -right-1.5 z-40 w-1.5 rounded-full bg-[#0F1B4C]" />
          )}
          {magneticHint.zone === 'top' && (
            <div className="pointer-events-none absolute inset-x-0 -top-1.5 z-40 h-1.5 rounded-full bg-[#0F1B4C]" />
          )}
          {magneticHint.zone === 'bottom' && (
            <div className="pointer-events-none absolute inset-x-0 -bottom-1.5 z-40 h-1.5 rounded-full bg-[#0F1B4C]" />
          )}
        </>
      )}

      {/* Hidden on Mobile visual tag so merchants can easily spot & restore */}
      {view === 'mobile' && hiddenOnMobile && (
        <div
          data-no-dnd="true"
          className="pointer-events-auto absolute left-2.5 top-2.5 z-30 inline-flex items-center gap-1 rounded-md bg-[#0F1B4C]/90 px-2 py-0.5 text-[10px] font-semibold text-white"
        >
          <EyeClosedIcon size={12} aria-hidden="true" />
          {t('studio.canvas.hiddenOnMobile')}
        </div>
      )}

      {/* Live human-readable resize readout */}
      {activeResize?.blockId === block.id && (
        <div className="pointer-events-none absolute left-1/2 top-2.5 z-40 -translate-x-1/2 rounded-full bg-[#0F1B4C] px-3 py-1 text-[11px] font-semibold tabular-nums text-white shadow-lg">
          {activeResize.label.split(' · ').map(label).join(' · ')}
        </div>
      )}

      {/* Direct Manipulation Resize Handles (Desktop) */}
      {selected && view === 'desktop' && (
        <>
          <button
            type="button"
            data-no-dnd="true"
            onPointerDown={(event) => onStartResize(event, block, 'east')}
            aria-label={t('studio.canvas.resizeWidth', { block: label(getBuilderBlockLabel(block.type)) })}
            title={t('studio.canvas.dragToResizeWidth')}
            className="absolute -right-[4px] top-1/2 z-40 h-10 w-2 -translate-y-1/2 cursor-ew-resize rounded-full border border-white bg-[#0F1B4C] shadow-md transition hover:scale-y-110 hover:bg-[#19296B]"
          />
          {canResizeVertically && (
            <>
              <button
                type="button"
                data-no-dnd="true"
                onPointerDown={(event) => onStartResize(event, block, 'south')}
                aria-label={t('studio.canvas.resizeHeight', { block: label(getBuilderBlockLabel(block.type)) })}
                title={t('studio.canvas.dragToResizeHeight')}
                className="absolute -bottom-[4px] left-1/2 z-40 h-2 w-12 -translate-x-1/2 cursor-ns-resize rounded-full border border-white bg-[#0F1B4C] shadow-md transition hover:scale-x-110 hover:bg-[#19296B]"
              />
              <button
                type="button"
                data-no-dnd="true"
                onPointerDown={(event) => onStartResize(event, block, 'south-east')}
                aria-label={t('studio.canvas.resizeBoth', { block: label(getBuilderBlockLabel(block.type)) })}
                title={t('studio.canvas.dragCornerToResize')}
                className="absolute -bottom-[5px] -right-[5px] z-40 size-3 cursor-nwse-resize rounded-full border-2 border-white bg-[#0F1B4C] shadow-md transition hover:scale-125"
              />
            </>
          )}
        </>
      )}

      {/* Elastic height wrapper: NEVER overflow-hidden on content blocks */}
      <div
        className={`flex min-w-0 flex-col ${previewBlock.heightMode === 'compact' ? 'h-auto' : 'h-full flex-1'}`}
        style={{ borderRadius: `${theme.borderRadius}px` }}
      >
        <OutletBlockRenderer
          block={previewBlock}
          outlet={shopPhotos?.length ? { ...outlet, shopPhotos } : outlet}
          products={products}
          vouchers={vouchers}
          gallery={gallery}
          featuredIds={featuredIds}
          theme={theme}
          w={renderedBlockCols}
          h={previewBlock.h}
          mode="edit"
          selected={selected}
          hideSelectionRing
          onSelect={onSelect}
          onEditBlock={(updates) => {
            onSelect(block.id);
            onEditBlock(updates);
          }}
          onEditEnd={() => {
            setInlineEditing(false);
            onEditingChange(false);
            onEndInlineEdit();
          }}
          onInlineEditStateChange={(editing: boolean) => {
            setInlineEditing(editing);
            onEditingChange(editing);
          }}
          onOpenMediaPicker={onOpenMediaPicker}
          onDropImageFile={onDropImageFile}
        />
      </div>
    </div>
  );
}

function SectionDropZone({
  section,
  children,
  showGuides,
  canvasIsDark,
  view,
  gridGapClass,
  sectionIndex,
  totalSections,
  onUpdateLayout,
  onDeleteSection,
  onNativeDropEmpty,
}: {
  section: OutletPageSection;
  children: React.ReactNode;
  showGuides: boolean;
  canvasIsDark: boolean;
  view: BuilderViewport;
  gridGapClass: string;
  sectionIndex: number;
  totalSections: number;
  onUpdateLayout: (layout: SectionLayoutMode) => void;
  onDeleteSection: () => void;
  onNativeDropEmpty: (event: React.DragEvent<HTMLDivElement>) => void;
}) {
  const { t } = useTranslation('vendor');
  const label = useStudioLabel();
  const { setNodeRef, isOver } = useDroppable({
    id: `section:${section.id}`,
    data: { source: 'section', sectionId: section.id },
  });

  const gridCols =
    section.layout === 'full-bleed'
      ? 1
      : view === 'mobile'
        ? 2
        : view === 'tablet'
          ? 6
          : GRID_COLS;

  const paddingYClass =
    section.paddingY === 'sm' ? 'py-4' : section.paddingY === 'lg' ? 'py-8' : 'py-6';

  return (
    <section
      ref={setNodeRef}
      onDragOver={(event) => event.preventDefault()}
      onDrop={onNativeDropEmpty}
      className={`group/section relative px-5 sm:px-7 ${paddingYClass} transition-colors ${
        isOver ? (canvasIsDark ? 'bg-white/[0.06]' : 'bg-[#0F1B4C]/[0.04]') : ''
      }`}
      style={section.background ? { backgroundColor: section.background } : undefined}
    >
      {/* Subtle floating section mode pill — revealed only on hover/focus without shifting layout */}
      <div
        data-no-dnd="true"
        onClick={(event) => event.stopPropagation()}
        className="pointer-events-none absolute right-6 top-1.5 z-30 flex items-center gap-1.5 opacity-0 transition-opacity duration-150 group-hover/section:pointer-events-auto group-hover/section:opacity-100 focus-within:pointer-events-auto focus-within:opacity-100"
      >
        <div className="inline-flex items-center gap-0.5 rounded-lg border border-[#E5E7EB] bg-white/95 p-0.5 text-[10px] font-semibold text-[#6B7280] shadow-sm backdrop-blur-sm dark:border-border dark:bg-card/95 dark:text-muted-foreground">
          <span className="px-1.5 text-[#9CA3AF] dark:text-muted-foreground">S{sectionIndex + 1}</span>
          {(['bento', 'split', 'full-bleed'] as const).map((layout) => (
            <button
              key={layout}
              type="button"
              onClick={() => onUpdateLayout(layout)}
              className={`rounded-md px-2 py-0.5 transition ${
                section.layout === layout
                  ? 'bg-[#0F1B4C] text-white dark:bg-primary dark:text-primary-foreground'
                  : 'hover:bg-[#F3F5F8] hover:text-[#111827] dark:hover:bg-secondary dark:hover:text-foreground'
              }`}
            >
              {label(layout === 'bento' ? 'Bento' : layout === 'split' ? 'Split' : 'Full')}
            </button>
          ))}
        </div>
        {totalSections > 1 && (
          <button
            type="button"
            onClick={onDeleteSection}
            title={t('studio.canvas.removeSection')}
            aria-label={t('studio.canvas.removeSection')}
            className="inline-flex h-6 items-center gap-1 rounded-lg border border-[#E5E7EB] bg-white/95 px-2 text-[10px] font-medium text-[#DC2626] shadow-sm hover:bg-[#FEF2F2] dark:border-border dark:bg-card/95 dark:text-red-400 dark:hover:bg-red-950/40"
          >
            <TrashBinTrashIcon size={12} aria-hidden="true" />
            {t('studio.canvas.remove')}
          </button>
        )}
      </div>

      {/* 12-Col / 6-Col / 2-Col Elastic Bento Grid Container */}
      <div
        className={`relative grid ${gridGapClass} items-stretch`}
        style={{
          gridTemplateColumns: `repeat(${gridCols}, minmax(0, 1fr))`,
          gridAutoRows: 'auto',
        }}
      >
        {/* Hairline 12-column guides: completely hidden at rest, fade in ONLY during drag or resize */}
        {section.layout === 'bento' && view === 'desktop' && (
          <div
            aria-hidden="true"
            className={`pointer-events-none absolute inset-0 z-0 grid grid-cols-12 ${gridGapClass} transition-opacity duration-200 ${
              showGuides ? 'opacity-100' : 'opacity-0'
            }`}
          >
            {Array.from({ length: GRID_COLS }).map((_, idx) => (
              <div
                key={idx}
                className={`h-full rounded-lg border border-dashed ${
                  canvasIsDark
                    ? 'border-white/15 bg-white/[0.03]'
                    : 'border-[#0F1B4C]/18 bg-[#0F1B4C]/[0.025]'
                }`}
              />
            ))}
          </div>
        )}

        {children}
      </div>
    </section>
  );
}

export default function OutletBuilderCanvas({
  document,
  outlet,
  products,
  vouchers = [],
  shopPhotos = [],
  view,
  selectedBlockId,
  portalContainer,
  isDraggingGlobal,
  quickInsertOpen,
  onQuickInsertOpenChange,
  onSelect,
  onInsert,
  onMoveBlockStep,
  onResizeBlock,
  onResizeHero,
  onDelete,
  onDuplicate,
  onEditHero,
  onEditBlock,
  onEndInlineEdit,
  onOpenMediaPicker,
  onDropImageFile,
  onUpdateSectionLayout,
  onAddSection,
  onDeleteSection,
  onSyncMobileWithDesktop,
}: Props) {
  const { t } = useTranslation('vendor');
  const label = useStudioLabel();
  const theme = document.theme ?? DEFAULT_OUTLET_THEME;
  const canvasIsDark = computeRelativeLuminance(theme.canvasBackground) < 0.35;
  const blockNodesRef = useRef<Record<string, HTMLDivElement | null>>({});
  const stageRef = useRef<HTMLDivElement>(null);
  const [selectedAnchorNode, setSelectedAnchorNode] = useState<HTMLDivElement | null>(null);
  const [activeResize, setActiveResize] = useState<ActiveResizeState | null>(null);
  const [heroResizeHeight, setHeroResizeHeight] = useState<number | null>(null);
  const [magneticHint, setMagneticHint] = useState<MagneticDropHint | null>(null);
  const [nativeDragActive, setNativeDragActive] = useState(false);
  const [inlineEditingActive, setInlineEditingActive] = useState(false);

  void inlineEditingActive;

  const registerBlockNode = useCallback((id: string, node: HTMLDivElement | null) => {
    if (node) {
      blockNodesRef.current[id] = node;
    } else {
      delete blockNodesRef.current[id];
    }
  }, []);

  const sections = useMemo<OutletPageSection[]>(() => {
    if (document.sections?.length) return document.sections;
    return [
      {
        id: 'section-main',
        layout: 'bento',
        blockIds: document.blocks.map((b) => b.id),
        paddingY: 'md',
      },
    ];
  }, [document.blocks, document.sections]);

  const blocksById = useMemo(
    () => new Map(document.blocks.map((block) => [block.id, block])),
    [document.blocks],
  );

  const hasMobileOverrides = useMemo(
    () => document.blocks.some((b) => b.mobile && (b.mobile.hidden || b.mobile.span || b.mobile.order !== undefined)),
    [document.blocks],
  );

  const selectedBlock = selectedBlockId && selectedBlockId !== document.hero.id
    ? blocksById.get(selectedBlockId) ?? null
    : null;
  const selectedSection = selectedBlock
    ? sections.find((section) => section.blockIds.includes(selectedBlock.id)) ?? null
    : null;
  const selectedSectionLayout: SectionLayoutMode = selectedSection?.layout ?? 'bento';
  const selectedEffectiveDesktopCols = selectedBlock
    ? selectedSectionLayout === 'full-bleed'
      ? GRID_COLS
      : selectedSectionLayout === 'split'
        ? 6
        : (selectedBlock.colSpan ?? selectedBlock.w ?? 6)
    : 6;
  const selectedEffectiveMobileSpan: 'half' | 'full' = selectedBlock
    ? selectedSectionLayout === 'full-bleed'
      ? 'full'
      : resolveMobileColSpan(selectedEffectiveDesktopCols, selectedBlock.mobile?.span) === 1
        ? 'half'
        : 'full'
    : 'full';
  const selectedMoveState = useMemo(() => {
    if (!selectedBlock) return { canMoveUp: false, canMoveDown: false };
    if (view === 'mobile') {
      const sorted = [...document.blocks].sort((a, b) => {
        const oa = a.mobile?.order ?? document.blocks.indexOf(a);
        const ob = b.mobile?.order ?? document.blocks.indexOf(b);
        return oa - ob;
      });
      const idx = sorted.findIndex((b) => b.id === selectedBlock.id);
      return { canMoveUp: idx > 0, canMoveDown: idx >= 0 && idx < sorted.length - 1 };
    }
    const sectionIds = selectedSection?.blockIds ?? [];
    const idx = sectionIds.indexOf(selectedBlock.id);
    return { canMoveUp: idx > 0, canMoveDown: idx >= 0 && idx < sectionIds.length - 1 };
  }, [document.blocks, selectedBlock, selectedSection, view]);

  // Sync floating toolbar anchor node cleanly in an effect (never setState inside a ref callback)
  useEffect(() => {
    const nextNode = selectedBlock ? blockNodesRef.current[selectedBlock.id] ?? null : null;
    setSelectedAnchorNode((prev) => (prev === nextNode ? prev : nextNode));
  }, [selectedBlock, document.blocks, view]);

  const isResizing = Boolean(activeResize) || heroResizeHeight !== null;
  const showGuides = isDraggingGlobal || isResizing || nativeDragActive;

  const gridGapClass =
    theme.gridGap === 'sm' ? 'gap-2.5' : theme.gridGap === 'lg' ? 'gap-7' : 'gap-4';

  function startBlockResize(
    event: React.PointerEvent<HTMLButtonElement>,
    block: OutletPageBlock,
    handle: 'east' | 'south' | 'south-east',
  ) {
    event.preventDefault();
    event.stopPropagation();
    const target = event.currentTarget;
    target.setPointerCapture(event.pointerId);

    const cardNode = blockNodesRef.current[block.id];
    const gridNode = cardNode?.parentElement;
    if (!cardNode || !gridNode) return;

    const startX = event.clientX;
    const startY = event.clientY;
    const gridRect = gridNode.getBoundingClientRect();
    const cardRect = cardNode.getBoundingClientRect();
    const renderScale = gridNode.offsetWidth > 0 ? gridRect.width / gridNode.offsetWidth : 1;
    const ownerSection = sections.find((section) => section.blockIds.includes(block.id));
    const startColSpan =
      ownerSection?.layout === 'full-bleed'
        ? GRID_COLS
        : ownerSection?.layout === 'split'
          ? 6
          : (block.colSpan ?? block.w ?? 6);
    const startHeight = block.minHeightPx ?? Math.round(cardRect.height / Math.max(0.25, renderScale));
    const startHeightMode: BlockHeightMode = block.heightMode ?? 'auto';
    const minCol = BLOCK_MIN_COL_SPAN[block.type] ?? 3;
    const colPx = Math.max(20, gridRect.width / GRID_COLS);
    const isVisual = isVisualBlockType(block.type);

    let latest: ActiveResizeState = {
      blockId: block.id,
      handle,
      colSpan: startColSpan,
      minHeightPx: isVisual ? startHeight : undefined,
      aspectRatio: block.aspectRatio,
      heightMode: startHeightMode,
      label: formatColSpanLabel(startColSpan),
    };
    setActiveResize(latest);

    const onMove = (moveEvent: PointerEvent) => {
      const dx = moveEvent.clientX - startX;
      const dy = (moveEvent.clientY - startY) / Math.max(0.25, renderScale);

      let nextCol = startColSpan;
      if (handle === 'east' || handle === 'south-east') {
        const deltaCols = Math.round(dx / colPx);
        nextCol = Math.max(minCol, Math.min(GRID_COLS, startColSpan + deltaCols));
      }

      let nextHeight = latest.minHeightPx;
      let nextAspect = block.aspectRatio;
      let nextHeightMode: BlockHeightMode = startHeightMode;
      let label = formatColSpanLabel(nextCol);

      if (handle === 'south' || handle === 'south-east') {
        if (isVisual) {
          const minH = block.type === 'spacer' ? 16 : 160;
          const maxH = block.type === 'spacer' ? 160 : 720;
          nextHeight = Math.max(minH, Math.min(maxH, Math.round((startHeight + dy) / 8) * 8));
          if (dy < -16 && nextHeight < startHeight) {
            nextHeightMode = 'compact';
          } else if (dy > 24 && startHeightMode === 'compact') {
            nextHeightMode = 'auto';
          }
          if (block.type === 'spacer') {
            label = `Spacer · ${nextHeight}px`;
          } else {
            const widthPx = (nextCol / GRID_COLS) * gridNode.offsetWidth;
            const snapped = snapAspectRatio(widthPx, nextHeight);
            nextAspect = snapped ?? 'auto';
            label = snapped
              ? `${formatColSpanLabel(nextCol)} · ${snapped}`
              : `${formatColSpanLabel(nextCol)} · ${nextHeight}px`;
          }
        } else {
          if (dy < -16) {
            nextHeightMode = 'compact';
          } else if (dy > 24) {
            nextHeightMode = startHeightMode === 'compact' && dy < 80 ? 'auto' : 'tall';
          } else {
            nextHeightMode = startHeightMode;
          }
          const modeLabel =
            nextHeightMode === 'compact'
              ? 'Compact'
              : nextHeightMode === 'tall'
                ? 'Tall'
                : 'Auto';
          label = `${formatColSpanLabel(nextCol)} · ${modeLabel}`;
        }
      }

      latest = {
        blockId: block.id,
        handle,
        colSpan: nextCol,
        minHeightPx: nextHeight,
        aspectRatio: nextAspect,
        heightMode: nextHeightMode,
        label,
      };
      setActiveResize(latest);
    };

    const onUp = () => {
      target.removeEventListener('pointermove', onMove);
      target.removeEventListener('pointerup', onUp);
      target.removeEventListener('pointercancel', onUp);
      if (target.hasPointerCapture(event.pointerId)) {
        target.releasePointerCapture(event.pointerId);
      }
      onResizeBlock(block.id, {
        colSpan: latest.colSpan,
        ...(isVisual
          ? { minHeightPx: latest.minHeightPx, aspectRatio: latest.aspectRatio }
          : {}),
        ...(handle === 'south' || handle === 'south-east'
          ? { heightMode: latest.heightMode }
          : {}),
      });
      setActiveResize(null);
    };

    target.addEventListener('pointermove', onMove);
    target.addEventListener('pointerup', onUp);
    target.addEventListener('pointercancel', onUp);
  }

  function startHeroResize(event: React.PointerEvent<HTMLButtonElement>) {
    event.preventDefault();
    event.stopPropagation();
    const target = event.currentTarget;
    target.setPointerCapture(event.pointerId);

    const frameNode = target.closest('[data-scale]') as HTMLElement | null;
    const renderScale = Number(frameNode?.dataset.scale || 1) || 1;
    const startY = event.clientY;
    const startHeight = document.hero.minHeightPx ?? 320;
    let latestHeight = startHeight;
    setHeroResizeHeight(latestHeight);

    const onMove = (moveEvent: PointerEvent) => {
      const dy = (moveEvent.clientY - startY) / Math.max(0.25, renderScale);
      latestHeight = Math.max(200, Math.min(640, Math.round((startHeight + dy) / 8) * 8));
      setHeroResizeHeight(latestHeight);
    };

    const onUp = () => {
      target.removeEventListener('pointermove', onMove);
      target.removeEventListener('pointerup', onUp);
      target.removeEventListener('pointercancel', onUp);
      if (target.hasPointerCapture(event.pointerId)) {
        target.releasePointerCapture(event.pointerId);
      }
      onResizeHero(latestHeight);
      setHeroResizeHeight(null);
    };

    target.addEventListener('pointermove', onMove);
    target.addEventListener('pointerup', onUp);
    target.addEventListener('pointercancel', onUp);
  }

  function handleNativeDragOverBlock(event: React.DragEvent<HTMLDivElement>, blockId: string) {
    if (!event.dataTransfer.types.includes('outlet-block-type')) return;
    event.preventDefault();
    event.stopPropagation();
    setNativeDragActive(true);
    const rect = event.currentTarget.getBoundingClientRect();
    const relX = (event.clientX - rect.left) / Math.max(1, rect.width);
    const relY = (event.clientY - rect.top) / Math.max(1, rect.height);
    let zone: MagneticDropHint['zone'] = 'bottom';
    if (relX <= 0.18) zone = 'left';
    else if (relX >= 0.82) zone = 'right';
    else if (relY <= 0.25) zone = 'top';
    else zone = 'bottom';
    setMagneticHint({ blockId, zone });
  }

  function handleNativeDropBlock(event: React.DragEvent<HTMLDivElement>, blockId: string) {
    const type = event.dataTransfer.getData('outlet-block-type') as OutletPageBlockType;
    if (!type) return;
    event.preventDefault();
    event.stopPropagation();
    const zone = magneticHint?.blockId === blockId ? magneticHint.zone : 'bottom';
    const placement = zone === 'left' ? 'left' : zone === 'right' ? 'right' : zone === 'top' ? 'before' : 'after';
    onInsert(type, { targetBlockId: blockId, placement });
    setMagneticHint(null);
    setNativeDragActive(false);
  }

  // Close slash menu on outside click
  useEffect(() => {
    if (!quickInsertOpen) return;
    const close = () => onQuickInsertOpenChange(false);
    window.addEventListener('click', close);
    return () => window.removeEventListener('click', close);
  }, [onQuickInsertOpenChange, quickInsertOpen]);

  return (
    <div
      ref={stageRef}
      aria-label={t('builder.studio')}
      onClick={() => onSelect(null)}
      onDragEnd={() => {
        setNativeDragActive(false);
        setMagneticHint(null);
      }}
      className="min-h-full bg-[#F1F3F6] px-4 py-6 sm:px-8 sm:py-8 dark:bg-muted/30"
    >
      {/* Mobile override indicator bar */}
      {view === 'mobile' && (
        <div
          onClick={(event) => event.stopPropagation()}
          className="mx-auto mb-4 flex max-w-[390px] items-center justify-between gap-2 rounded-xl border border-[#E5E7EB] bg-white px-3.5 py-2 text-xs shadow-xs dark:border-border dark:bg-card"
        >
          <span className="font-medium text-[#374151] dark:text-foreground">
            {hasMobileOverrides ? t('studio.canvas.mobileLayoutCustom') : t('studio.canvas.mobileLayoutAuto')}
          </span>
          {hasMobileOverrides && (
            <button
              type="button"
              onClick={onSyncMobileWithDesktop}
              className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-semibold text-[#0F1B4C] hover:bg-[#F3F5F8] dark:text-primary dark:hover:bg-secondary"
            >
              <RestartIcon size={13} aria-hidden="true" />
              {t('studio.canvas.syncWithDesktop')}
            </button>
          )}
        </div>
      )}

      <PreviewViewportFrame
        viewport={view}
        backgroundColor={theme.canvasBackground}
        fontFamily={document.fontFamily}
        fontPairing={theme.fontPairing}
      >
        <div
          onClick={(event) => event.stopPropagation()}
          className="min-h-[680px]"
        >
          {/* Full-bleed Storefront Hero */}
          <div className="relative">
            <OutletHeroRenderer
              hero={heroResizeHeight ? { ...document.hero, minHeightPx: heroResizeHeight } : document.hero}
              brandColour={document.brandColour}
              theme={theme}
              outlet={shopPhotos?.length ? { ...outlet, shopPhotos } : outlet}
              mode="edit"
              selected={selectedBlockId === document.hero.id}
              onSelect={onSelect}
              onEditHero={(updates) => {
                onSelect(document.hero.id);
                onEditHero(updates);
              }}
              onEditEnd={onEndInlineEdit}
              onOpenMediaPicker={() => onOpenMediaPicker({ kind: 'hero' })}
            />
            {selectedBlockId === document.hero.id && view === 'desktop' && (
              <button
                type="button"
                data-no-dnd="true"
                onPointerDown={startHeroResize}
                aria-label={t('studio.canvas.resizeHeroHeight')}
                title={t('studio.canvas.dragToResizeHeroHeight')}
                className="absolute -bottom-[4px] left-1/2 z-40 h-2 w-14 -translate-x-1/2 cursor-ns-resize rounded-full border border-white bg-[#0F1B4C] shadow-md transition hover:scale-x-110"
              />
            )}
            {heroResizeHeight !== null && (
              <div className="pointer-events-none absolute bottom-3 left-1/2 z-40 -translate-x-1/2 rounded-full bg-[#0F1B4C] px-3 py-1 text-[11px] font-semibold tabular-nums text-white shadow-lg">
                {t('studio.canvas.heroSizeReadout', { height: heroResizeHeight })}
              </div>
            )}
          </div>

          {/* Hybrid Sections */}
          <div className={canvasIsDark ? 'divide-y divide-white/10' : 'divide-y divide-[#EEF0F4]/80'}>
            {sections.map((section, sectionIndex) => {
              let sectionBlocks = section.blockIds
                .map((id) => blocksById.get(id))
                .filter((b): b is OutletPageBlock => Boolean(b));

              if (view === 'mobile') {
                sectionBlocks = [...sectionBlocks].sort((a, b) => {
                  const oa = a.mobile?.order ?? section.blockIds.indexOf(a.id);
                  const ob = b.mobile?.order ?? section.blockIds.indexOf(b.id);
                  return oa - ob;
                });
              }

              return (
                <SectionDropZone
                  key={section.id}
                  section={section}
                  showGuides={showGuides}
                  canvasIsDark={canvasIsDark}
                  view={view}
                  gridGapClass={gridGapClass}
                  sectionIndex={sectionIndex}
                  totalSections={sections.length}
                  onUpdateLayout={(layout) => onUpdateSectionLayout(section.id, layout)}
                  onDeleteSection={() => onDeleteSection(section.id)}
                  onNativeDropEmpty={(event) => {
                    const type = event.dataTransfer.getData('outlet-block-type') as OutletPageBlockType;
                    if (!type) return;
                    event.preventDefault();
                    onInsert(type, { sectionId: section.id });
                    setNativeDragActive(false);
                    setMagneticHint(null);
                  }}
                >
                  <SortableContext
                    items={sectionBlocks.map((b) => b.id)}
                    strategy={rectSortingStrategy}
                  >
                    {sectionBlocks.length === 0 ? (
                      <div
                        style={{ gridColumn: '1 / -1' }}
                        className={`flex flex-col items-center justify-center rounded-xl border border-dashed px-6 py-10 text-center ${
                          canvasIsDark
                            ? 'border-white/20 bg-white/[0.04] text-white/75'
                            : 'border-[#D1D5DB] bg-white/70 text-[#4B5563]'
                        }`}
                      >
                        <p className="text-sm font-medium">
                          <Trans
                            t={t}
                            i18nKey="studio.canvas.emptySection"
                            components={{
                              keycap: <kbd
                                className={`rounded border px-1.5 py-0.5 font-mono text-xs ${
                                  canvasIsDark
                                    ? 'border-white/25 bg-white/10 text-white'
                                    : 'border-[#D1D5DB] bg-white text-[#111827]'
                                }`}
                              />,
                            }}
                          />
                        </p>
                      </div>
                    ) : (
                      sectionBlocks.map((block, idx) => (
                        <SortableCanvasBlock
                          key={block.id}
                          block={block}
                          sectionLayout={section.layout}
                          outlet={outlet}
                          products={products}
                          vouchers={vouchers}
                          shopPhotos={shopPhotos}
                          gallery={document.gallery}
                          featuredIds={document.featuredIds}
                          theme={theme}
                          view={view}
                          selected={selectedBlockId === block.id}
                          isResizing={isResizing}
                          activeResize={activeResize}
                          magneticHint={magneticHint}
                          canMoveUp={idx > 0}
                          canMoveDown={idx < sectionBlocks.length - 1}
                          onRegisterNode={registerBlockNode}
                          onSelect={onSelect}
                          onEditBlock={(updates) => onEditBlock(block.id, updates)}
                          onEndInlineEdit={onEndInlineEdit}
                          onEditingChange={setInlineEditingActive}
                          onStartResize={startBlockResize}
                          onOpenMediaPicker={() => onOpenMediaPicker({ kind: 'block', blockId: block.id })}
                          onDropImageFile={onDropImageFile}
                          onNativeDragOver={handleNativeDragOverBlock}
                          onNativeDrop={handleNativeDropBlock}
                          onNativeDragLeave={() => setMagneticHint(null)}
                        />
                      ))
                    )}
                  </SortableContext>
                </SectionDropZone>
              );
            })}
          </div>

          {/* Bottom Quick-Insert / Slash Trigger & Add Section */}
          <div
            data-no-dnd="true"
            className="relative flex flex-wrap items-center justify-center gap-3 px-6 py-7"
            onClick={(event) => event.stopPropagation()}
          >
            <button
              type="button"
              onClick={() => onQuickInsertOpenChange(!quickInsertOpen)}
              className={`inline-flex h-9 items-center gap-2 rounded-full border border-dashed px-4 text-xs font-semibold transition ${
                canvasIsDark
                  ? 'border-white/25 bg-white/10 text-white hover:border-white/50 hover:bg-white/15'
                  : 'border-[#CBD5E1] bg-white/95 text-[#0F1B4C] hover:border-[#0F1B4C] hover:bg-white'
              }`}
            >
              <AddCircleIcon size={15} aria-hidden="true" />
              {t('studio.canvas.addBlock')}
              <kbd
                className={`rounded px-1.5 py-0.5 font-mono text-[10px] ${
                  canvasIsDark ? 'bg-white/15 text-white/80' : 'bg-[#F3F5F8] text-[#6B7280]'
                }`}
              >
                /
              </kbd>
            </button>
            <button
              type="button"
              onClick={onAddSection}
              className={`inline-flex h-9 items-center gap-1.5 rounded-full border px-3.5 text-xs font-medium transition ${
                canvasIsDark
                  ? 'border-white/20 bg-white/5 text-white/85 hover:border-white/40 hover:bg-white/10'
                  : 'border-[#E5E7EB] bg-white/95 text-[#4B5563] hover:border-[#0F1B4C] hover:text-[#0F1B4C]'
              }`}
            >
              {t('studio.canvas.newSection')}
            </button>

            {quickInsertOpen && (
              <div
                role="menu"
                aria-label={t('studio.canvas.quickInsertBlock')}
                className="absolute bottom-16 left-1/2 z-50 grid w-[340px] max-w-[92vw] -translate-x-1/2 grid-cols-2 gap-1 rounded-xl border border-[#E5E7EB] bg-white p-2 shadow-2xl dark:border-border dark:bg-popover"
              >
                {BUILDER_PALETTE.filter((item) => item.type !== 'hero').map((item) => {
                  const Icon = item.icon;
                  return (
                    <button
                      key={item.type}
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        onInsert(item.type as OutletPageBlockType);
                        onQuickInsertOpenChange(false);
                      }}
                      className="flex h-8 items-center gap-2 rounded-lg px-2 text-left text-xs font-medium text-[#111827] transition hover:bg-[#F3F5F8] hover:text-[#0F1B4C] dark:text-foreground dark:hover:bg-secondary dark:hover:text-foreground"
                    >
                      <Icon size={14} className="shrink-0 text-[#6B7280] dark:text-muted-foreground" aria-hidden="true" />
                      <span className="truncate">{label(item.label)}</span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </PreviewViewportFrame>

      {/* Portal-mounted Floating Toolbar anchored to selected block */}
      {selectedBlock && (
        <StudioFloatingToolbar
          anchorElement={selectedAnchorNode}
          portalContainer={portalContainer}
          hidden={isDraggingGlobal || isResizing}
          viewport={view}
          blockLabel={label(getBuilderBlockLabel(selectedBlock.type))}
          colSpan={selectedEffectiveDesktopCols}
          mobileSpan={selectedEffectiveMobileSpan}
          hiddenOnMobile={selectedBlock.mobile?.hidden}
          canMoveUp={selectedMoveState.canMoveUp}
          canMoveDown={selectedMoveState.canMoveDown}
          onMoveUp={() => onMoveBlockStep(selectedBlock.id, 'up', view)}
          onMoveDown={() => onMoveBlockStep(selectedBlock.id, 'down', view)}
          onCycleWidth={() => {
            const minCol = BLOCK_MIN_COL_SPAN[selectedBlock.type] ?? 3;
            const allowed = WIDTH_CYCLE.filter((cols) => cols >= minCol);
            const current = selectedEffectiveDesktopCols;
            const nextIdx = allowed.findIndex((cols) => cols > current);
            const nextCol = nextIdx >= 0 ? allowed[nextIdx] : allowed[0] ?? 12;
            onResizeBlock(selectedBlock.id, { colSpan: nextCol });
          }}
          onToggleMobileSpan={() => {
            const nextSpan: 'half' | 'full' =
              selectedEffectiveMobileSpan === 'half' ? 'full' : 'half';
            onEditBlock(selectedBlock.id, {
              mobile: { ...selectedBlock.mobile, span: nextSpan },
            });
          }}
          onToggleMobileHidden={() => {
            onEditBlock(selectedBlock.id, {
              mobile: { ...selectedBlock.mobile, hidden: !selectedBlock.mobile?.hidden },
            });
          }}
          onDuplicate={() => onDuplicate(selectedBlock.id)}
          onDelete={() => onDelete(selectedBlock.id)}
        />
      )}
    </div>
  );
}
