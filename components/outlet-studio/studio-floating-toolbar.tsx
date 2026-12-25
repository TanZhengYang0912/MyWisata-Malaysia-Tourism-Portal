"use client";

import { useCallback, useEffect } from "react";
import { useTranslation } from "react-i18next";
import { useStudioLabel } from "@/lib/vendor/studio-labels";
import { createPortal } from "react-dom";
import { autoUpdate, flip, hide, offset, shift, useFloating } from "@floating-ui/react";
import { CopyIcon } from "@solar-icons/react/linear/copy";
import { TrashBinTrashIcon } from "@solar-icons/react/linear/trash-bin-trash";
import { AltArrowUpIcon } from "@solar-icons/react/linear/alt-arrow-up";
import { AltArrowDownIcon } from "@solar-icons/react/linear/alt-arrow-down";
import { EyeClosedIcon } from "@solar-icons/react/linear/eye-closed";
import { EyeIcon } from "@solar-icons/react/linear/eye";
import { formatColSpanLabel } from "@/lib/vendor/outlet-grid";
import type { BuilderViewport } from "@/components/vendor/outlet-builder-ui";

interface StudioFloatingToolbarProps {
  anchorElement: HTMLElement | null;
  portalContainer: HTMLElement | null;
  hidden: boolean;
  viewport: BuilderViewport;
  blockLabel: string;
  colSpan: number;
  mobileSpan?: "half" | "full";
  hiddenOnMobile?: boolean;
  canMoveUp: boolean;
  canMoveDown: boolean;
  onMoveUp: () => void;
  onMoveDown: () => void;
  onCycleWidth: () => void;
  onToggleMobileSpan?: () => void;
  onToggleMobileHidden?: () => void;
  onDuplicate: () => void;
  onDelete: () => void;
}

/**
 * Floating block action bar rendered via `createPortal` into the Studio's
 * overlay layer and positioned with `@floating-ui/react` (`offset(8)`, `flip()`,
 * `shift()`, `hide()`, `autoUpdate`). Automatically hides when the anchor block
 * is hidden, detached, scrolled off-screen, or during drag/resize gestures so it
 * never jumps to `(0, 0)` over the top bar.
 */
export function StudioFloatingToolbar({
  anchorElement,
  portalContainer,
  hidden,
  viewport,
  blockLabel,
  colSpan,
  mobileSpan,
  hiddenOnMobile,
  canMoveUp,
  canMoveDown,
  onMoveUp,
  onMoveDown,
  onCycleWidth,
  onToggleMobileSpan,
  onToggleMobileHidden,
  onDuplicate,
  onDelete,
}: StudioFloatingToolbarProps) {
  const { t } = useTranslation("vendor");
  const studioLabel = useStudioLabel();
  const { refs, floatingStyles, middlewareData, isPositioned } = useFloating({
    placement: "top-end",
    strategy: "fixed",
    whileElementsMounted: autoUpdate,
    middleware: [
      offset(8),
      flip({ padding: { top: 64, right: 16, bottom: 16, left: 16 } }),
      shift({ padding: { top: 64, right: 16, bottom: 16, left: 16 } }),
      hide(),
    ],
  });

  useEffect(() => {
    refs.setReference(anchorElement);
  }, [anchorElement, refs]);

  const setFloatingRef = useCallback(
    (node: HTMLDivElement | null) => {
      refs.setFloating(node);
    },
    [refs],
  );

  if (
    hidden ||
    !anchorElement ||
    !anchorElement.isConnected ||
    !portalContainer ||
    typeof document === "undefined"
  ) {
    return null;
  }

  const rect = anchorElement.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) {
    return null;
  }

  const referenceHidden = Boolean(middlewareData.hide?.referenceHidden);

  return createPortal(
    <div
      ref={setFloatingRef}
      style={{
        ...floatingStyles,
        visibility: !isPositioned || referenceHidden ? "hidden" : "visible",
        pointerEvents: !isPositioned || referenceHidden ? "none" : "auto",
      }}
      data-no-dnd="true"
      onPointerDown={(event) => event.stopPropagation()}
      onClick={(event) => event.stopPropagation()}
      className="z-40 flex items-center gap-0.5 rounded-xl border border-white/12 bg-[#0F1B4C] p-1 text-xs text-white shadow-[0_14px_34px_-8px_rgba(15,27,76,0.5)] backdrop-blur-md"
      role="toolbar"
      aria-label={t('studio.canvas.blockActions', { block: blockLabel })}
    >
      <span className="max-w-[120px] truncate px-2 text-[11px] font-semibold tracking-tight text-white/95">
        {blockLabel}
      </span>
      <span className="mx-0.5 h-4 w-px bg-white/15" aria-hidden="true" />
      <button
        type="button"
        disabled={!canMoveUp}
        onClick={onMoveUp}
        title={t("studio.toolbar.moveUp")}
        aria-label={t("studio.toolbar.moveBlockUp")}
        className="grid size-7 place-items-center rounded-lg text-white/80 transition hover:bg-white/14 hover:text-white disabled:cursor-not-allowed disabled:opacity-30"
      >
        <AltArrowUpIcon size={14} aria-hidden="true" />
      </button>
      <button
        type="button"
        disabled={!canMoveDown}
        onClick={onMoveDown}
        title={t("studio.toolbar.moveDown")}
        aria-label={t("studio.toolbar.moveBlockDown")}
        className="grid size-7 place-items-center rounded-lg text-white/80 transition hover:bg-white/14 hover:text-white disabled:cursor-not-allowed disabled:opacity-30"
      >
        <AltArrowDownIcon size={14} aria-hidden="true" />
      </button>

      {viewport === "mobile" ? (
        <>
          {onToggleMobileSpan && (
            <button
              type="button"
              onClick={onToggleMobileSpan}
              title={t("studio.toolbar.toggleMobileWidth")}
              className="mx-0.5 h-7 rounded-lg bg-white/12 px-2 text-[11px] font-semibold tabular-nums text-white transition hover:bg-white/22"
            >
              {mobileSpan === "half" ? t("studio.toolbar.halfWidth") : t("studio.toolbar.fullWidth")}
            </button>
          )}
          {onToggleMobileHidden && (
            <button
              type="button"
              onClick={onToggleMobileHidden}
              title={hiddenOnMobile ? t("studio.toolbar.showOnMobile") : t("studio.toolbar.hideOnMobile")}
              aria-label={hiddenOnMobile ? t("studio.toolbar.showOnMobile") : t("studio.toolbar.hideOnMobile")}
              className={`grid size-7 place-items-center rounded-lg transition ${
                hiddenOnMobile
                  ? "bg-white text-[#0F1B4C]"
                  : "text-white/80 hover:bg-white/14 hover:text-white"
              }`}
            >
              {hiddenOnMobile ? <EyeIcon size={14} aria-hidden="true" /> : <EyeClosedIcon size={14} aria-hidden="true" />}
            </button>
          )}
        </>
      ) : (
        <button
          type="button"
          onClick={onCycleWidth}
          title={t("studio.toolbar.cycleWidth")}
          className="mx-0.5 h-7 rounded-lg bg-white/12 px-2.5 text-[11px] font-semibold tabular-nums text-white transition hover:bg-white/22"
        >
          {formatColSpanLabel(colSpan).split(' · ').map(studioLabel).join(' · ')}
        </button>
      )}

      <span className="mx-0.5 h-4 w-px bg-white/15" aria-hidden="true" />
      <button
        type="button"
        onClick={onDuplicate}
        title={t("studio.toolbar.duplicateShortcut")}
        aria-label={t("studio.toolbar.duplicateBlock")}
        className="grid size-7 place-items-center rounded-lg text-white/80 transition hover:bg-white/14 hover:text-white"
      >
        <CopyIcon size={14} aria-hidden="true" />
      </button>
      <button
        type="button"
        onClick={onDelete}
        title={t("studio.toolbar.deleteShortcut")}
        aria-label={t("studio.toolbar.deleteBlock")}
        className="grid size-7 place-items-center rounded-lg text-white/80 transition hover:bg-[#EF4444]/25 hover:text-[#FCA5A5]"
      >
        <TrashBinTrashIcon size={14} aria-hidden="true" />
      </button>
    </div>,
    portalContainer,
  );
}
