// Placement math and 12-column elastic Bento helpers for Outlet Studio 2.0.
// Desktop uses 12 columns (supports 3+3+3+3, 4+4+4, 6+6, 8+4, 12);
// Tablet maps to 6 columns; Mobile maps to 2 columns (full = 2, half = 1).

export interface GridRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export type ResizeHandle = 'east' | 'south' | 'south-east';
export type ViewportKind = 'desktop' | 'tablet' | 'mobile';
export type AspectRatioPreset = 'auto' | '1:1' | '4:3' | '16:9' | '3:4';

export const ASPECT_RATIO_PRESETS: AspectRatioPreset[] = ['auto', '1:1', '4:3', '16:9', '3:4'];

interface GridBounds {
  left: number;
  top: number;
  width: number;
}

/** 12-column elastic Bento grid on Desktop. */
export const GRID_COLS = 12;
export const LEGACY_GRID_COLS = 8;
/** Nominal row unit used only for legacy geometry and drag calculations. */
export const GRID_ROW_PX = 92;
/** Shortest grid we ever render, so an empty page still looks like a canvas. */
export const GRID_MIN_ROWS = 6;
/** Spare rows kept below the lowest block so there is always somewhere to drop. */
export const GRID_TRAILING_ROWS = 3;

export interface SemanticWidthPreset {
  id: 'quarter' | 'third' | 'half' | 'two-thirds' | 'full';
  label: string;
  shortLabel: string;
  cols: number;
}

export const SEMANTIC_WIDTH_PRESETS: SemanticWidthPreset[] = [
  { id: 'quarter', label: '1/4 · 3 cols', shortLabel: '1/4', cols: 3 },
  { id: 'third', label: '1/3 · 4 cols', shortLabel: '1/3', cols: 4 },
  { id: 'half', label: 'Half · 6 cols', shortLabel: '1/2', cols: 6 },
  { id: 'two-thirds', label: '2/3 · 8 cols', shortLabel: '2/3', cols: 8 },
  { id: 'full', label: 'Full · 12 cols', shortLabel: 'Full', cols: 12 },
];

/** Preserved for legacy callers/tests alongside semantic 12-col widths. */
export const GRID_SIZE_PRESETS: [number, number][] = [
  [3, 2], [4, 2], [4, 3], [6, 2], [6, 3], [8, 2], [8, 3], [12, 2], [12, 3],
];

export function formatColSpanLabel(colSpan: number): string {
  const clamped = Math.max(1, Math.min(GRID_COLS, Math.round(colSpan)));
  const preset = SEMANTIC_WIDTH_PRESETS.find((item) => item.cols === clamped);
  if (preset) return preset.label;
  return `${clamped} cols`;
}

export function snapToSemanticColSpan(rawCols: number, minCols = 3): number {
  const clamped = Math.max(minCols, Math.min(GRID_COLS, Math.round(rawCols)));
  return clamped;
}

export function snapAspectRatio(widthPx: number, heightPx: number): AspectRatioPreset {
  if (widthPx <= 0 || heightPx <= 0) return 'auto';
  const ratio = widthPx / heightPx;
  const targets: Array<{ preset: AspectRatioPreset; value: number }> = [
    { preset: '16:9', value: 16 / 9 },
    { preset: '4:3', value: 4 / 3 },
    { preset: '1:1', value: 1 },
    { preset: '3:4', value: 3 / 4 },
  ];
  for (const target of targets) {
    if (Math.abs(ratio - target.value) <= 0.1) return target.preset;
  }
  return 'auto';
}

export function resolveTabletColSpan(desktopColSpan: number): number {
  const clamped = Math.max(1, Math.min(GRID_COLS, desktopColSpan));
  if (clamped >= 9) return 6;
  if (clamped >= 6) return 6;
  if (clamped >= 4) return 3;
  return 3;
}

export function resolveMobileColSpan(
  desktopColSpan: number,
  mobileSpanOverride?: 'half' | 'full',
): number {
  if (mobileSpanOverride === 'half') return 1;
  if (mobileSpanOverride === 'full') return 2;
  // Desktop >= 6 cols spans full mobile width; compact cards (<= 4 cols) can stay half-width or full.
  return desktopColSpan >= 6 ? 2 : 1;
}

export function resolvePublicBentoSpans(
  layout: 'full-bleed' | 'bento' | 'split',
  originalBlockCount: number,
  sectionBlocks: Array<{ colSpan?: number; w: number }>,
): number[] {
  if (layout === 'full-bleed') {
    return sectionBlocks.map(() => GRID_COLS);
  }
  if (layout === 'split') {
    return sectionBlocks.length === 1
      ? [GRID_COLS]
      : sectionBlocks.map(() => 6);
  }

  const rawSpans = sectionBlocks.map((block) =>
    Math.max(1, Math.min(GRID_COLS, block.colSpan ?? block.w ?? GRID_COLS)),
  );
  const hasFilteredSiblings = sectionBlocks.length < originalBlockCount;
  if (!hasFilteredSiblings) {
    return rawSpans;
  }

  // Re-pack rows and expand any row left incomplete after gallery/product_grid
  // blocks were stripped in public mode so no orphan empty gap remains.
  const rows: number[][] = [];
  let currentRow: number[] = [];
  let currentSum = 0;

  rawSpans.forEach((span, index) => {
    if (currentRow.length > 0 && currentSum + span > GRID_COLS) {
      rows.push(currentRow);
      currentRow = [index];
      currentSum = span;
    } else {
      currentRow.push(index);
      currentSum += span;
    }
  });
  if (currentRow.length > 0) {
    rows.push(currentRow);
  }

  const resolved = [...rawSpans];
  for (const rowIndices of rows) {
    const rowSum = rowIndices.reduce((acc, idx) => acc + rawSpans[idx], 0);
    if (rowSum >= GRID_COLS) continue;
    if (rowIndices.length === 1) {
      resolved[rowIndices[0]] = GRID_COLS;
      continue;
    }
    let assigned = 0;
    rowIndices.forEach((idx, pos) => {
      if (pos === rowIndices.length - 1) {
        resolved[idx] = Math.max(1, GRID_COLS - assigned);
      } else {
        const scaled = Math.max(1, Math.round((rawSpans[idx] / rowSum) * GRID_COLS));
        resolved[idx] = scaled;
        assigned += scaled;
      }
    });
  }

  return resolved;
}

/** Maps a legacy 8-column width (1..8) into an equivalent 12-column Bento span. */
export function mapLegacyColsTo12(legacyW: number, minColSpan = 3): number {
  const safe = Math.max(1, Math.min(LEGACY_GRID_COLS, Math.round(legacyW)));
  const scaled = Math.round((safe / LEGACY_GRID_COLS) * GRID_COLS);
  // Snap cleanly to natural Bento columns (3, 4, 6, 8, 9, 12)
  const candidates = [3, 4, 6, 8, 9, 12].filter((c) => c >= minColSpan);
  if (!candidates.length) return GRID_COLS;
  return candidates.reduce((best, candidate) =>
    Math.abs(candidate - scaled) < Math.abs(best - scaled) ? candidate : best,
  candidates[0]);
}

export function rectsOverlap(a: GridRect, b: GridRect): boolean {
  return a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
}

/** Is `rect` in-bounds and free of collisions with every other rect (excluding `exceptId`)? */
export function fits(
  rects: (GridRect & { id: string })[],
  rect: GridRect,
  cols: number,
  rows: number,
  exceptId?: string,
): boolean {
  if (rect.x < 0 || rect.y < 0 || rect.x + rect.w > cols || rect.y + rect.h > rows) return false;
  return !rects.some((placed) => placed.id !== exceptId && rectsOverlap(placed, rect));
}

/** Row-major scan for the first free (x, y) that fits a `w×h` block, or null if none. */
export function firstFreeSlot(
  rects: (GridRect & { id: string })[],
  w: number,
  h: number,
  cols: number,
  rows: number,
): { x: number; y: number } | null {
  for (let y = 0; y <= rows - h; y += 1) {
    for (let x = 0; x <= cols - w; x += 1) {
      if (fits(rects, { x, y, w, h }, cols, rows)) return { x, y };
    }
  }
  return null;
}

/** Pointer position → grid cell, clamped so a `w×h` block stays in-bounds. */
export function cellFromPointer(
  gridEl: HTMLElement,
  clientX: number,
  clientY: number,
  rowPx: number,
  cols: number,
  rows: number,
  w: number,
  h: number,
): { x: number; y: number } {
  const rect = gridEl.getBoundingClientRect();
  const colPx = rect.width / cols;
  const rawX = Math.round((clientX - rect.left) / colPx);
  const rawY = Math.round((clientY - rect.top) / rowPx);
  return {
    x: Math.max(0, Math.min(cols - w, rawX)),
    y: Math.max(0, Math.min(rows - h, rawY)),
  };
}

/** Pointer position → a snapped size for a right, bottom, or corner handle. */
export function rectFromResizePointer(
  bounds: GridBounds,
  clientX: number,
  clientY: number,
  original: GridRect,
  rowPx: number,
  cols: number,
  handle: ResizeHandle,
  minW = 1,
  minH = 1,
): GridRect {
  const colPx = bounds.width / cols;
  const maxW = Math.max(minW, cols - original.x);
  const rawW = Math.round((clientX - bounds.left) / colPx) - original.x;
  const rawH = Math.round((clientY - bounds.top) / rowPx) - original.y;
  const w = handle === 'south' ? original.w : Math.max(minW, Math.min(maxW, rawW));
  const h = handle === 'east' ? original.h : Math.max(minH, rawH);

  return {
    x: original.x,
    y: original.y,
    w,
    h: Math.max(minH, h),
  };
}

/** How many rows to render: enough for every block plus room to drop more. */
export function gridRowCount(rects: GridRect[]): number {
  const lowest = rects.reduce((low, rect) => Math.max(low, rect.y + rect.h), 0);
  return Math.max(GRID_MIN_ROWS, lowest + GRID_TRAILING_ROWS);
}

/**
 * Row-then-column order. This is the order the DOM is emitted in, which is
 * also what responsive layouts follow unless mobile order overrides it.
 */
export function readingOrder<T extends GridRect>(rects: T[]): T[] {
  return [...rects].sort((a, b) => (a.y - b.y) || (a.x - b.x));
}

/**
 * Tile width (in 12-col units) → how many columns of cards fit inside a showcase/gallery block.
 */
export function density(w: number, h: number): { columns: number; items: number } {
  const columns = w >= 10 ? 4 : w >= 8 ? 3 : w >= 5 ? 2 : 1;
  return { columns, items: columns * Math.max(1, Math.min(h, 3)) };
}
