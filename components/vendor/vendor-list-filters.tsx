"use client";

import { useId, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { CloseIcon } from "@solar-icons/react/linear/close";
import { MagnifierIcon } from "@solar-icons/react/linear/magnifier";
import { Tuning2Icon } from "@solar-icons/react/linear/tuning-2";
import { UnderlineTabs, type UnderlineTabOption } from "@/components/vendor/vendor-primitives";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { cn } from "@/components/utils";

interface VendorListFiltersProps<TTab extends string = string> {
  query: string;
  onQueryChange: (query: string) => void;
  placeholder: string;
  sort?: string;
  defaultSort?: string;
  sortOptions?: { value: string; label: string }[];
  onSortChange?: (sort: string) => void;
  chips: { key: string; label: string; onRemove: () => void }[];
  onClearAll: () => void;
  drawerTitle: string;
  drawerDescription?: string;
  children?: ReactNode;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  onApply?: () => void;
  resultCountLabel?: string;
  /** Blocks Apply while the draft filters are invalid (for example an inverted date range). */
  applyDisabled?: boolean;
  trailing?: ReactNode;
  /** Optional status/category UnderlineTabs integrated cleanly above the search row. */
  tabs?: {
    options: ReadonlyArray<UnderlineTabOption<TTab>>;
    value: TTab;
    onChange: (value: TTab) => void;
    ariaLabel: string;
  };
  /** When true, styles as the top toolbar inside a table card with a bottom divider. */
  embedded?: boolean;
  className?: string;
}

export function VendorListFilters<TTab extends string = string>({
  query,
  onQueryChange,
  placeholder,
  sort,
  sortOptions,
  onSortChange,
  chips,
  onClearAll,
  drawerTitle,
  drawerDescription,
  children,
  open,
  onOpenChange,
  onApply,
  resultCountLabel,
  applyDisabled = false,
  trailing,
  tabs,
  embedded = false,
  className,
}: VendorListFiltersProps<TTab>) {
  const { t } = useTranslation("vendor");
  const [internalOpen, setInternalOpen] = useState(false);
  const isOpen = open ?? internalOpen;
  const titleId = useId();
  const descriptionId = useId();
  const changeOpen = (nextOpen: boolean) => {
    if (open === undefined) setInternalOpen(nextOpen);
    onOpenChange?.(nextOpen);
  };

  const hasSort = Boolean(sortOptions && sortOptions.length > 0 && onSortChange);
  const hasDrawer = children !== undefined && children !== null;
  const hasUtilityActions = hasDrawer || hasSort || Boolean(trailing);
  const singleBaseline = Boolean(embedded && tabs);
  // Search, filters and sort leave no room for the tabs beside them below 2xl.
  const sharesRow = singleBaseline && !hasSort;

  return (
    <Dialog open={isOpen} onOpenChange={changeOpen}>
      <div
        className={cn(
          "min-w-0",
          embedded && "mb-2.5 border-b border-border",
          embedded && !singleBaseline && "pb-4",
          className,
        )}
      >
        <div
          className={cn(
            singleBaseline
              ? cn(
                  "flex flex-col gap-3 sm:gap-3.5",
                  sharesRow
                    ? "xl:flex-row xl:items-end xl:justify-between xl:gap-6"
                    : "2xl:flex-row 2xl:items-end 2xl:justify-between 2xl:gap-6",
                )
              : "space-y-3.5",
          )}
        >
          {tabs && (
            <div className={cn("min-w-0", singleBaseline && (sharesRow ? "xl:flex-1" : "2xl:flex-1"))}>
              <UnderlineTabs
                options={tabs.options}
                value={tabs.value}
                onChange={tabs.onChange}
                ariaLabel={tabs.ariaLabel}
                borderless={singleBaseline}
                tabClassName={singleBaseline ? "xl:py-3.5" : undefined}
              />
            </div>
          )}

          <div
            className={cn(
              "flex flex-wrap items-center gap-2 sm:flex-nowrap",
              singleBaseline && "pb-3 sm:pb-3.5 xl:shrink-0 xl:pb-2.5",
            )}
          >
            <div
              className={cn(
                "relative min-w-0 w-full basis-full sm:basis-auto sm:min-w-[180px] sm:flex-1",
                singleBaseline
                  ? trailing
                    ? "sm:max-w-[260px] xl:w-[276px] xl:flex-none 2xl:w-[296px]"
                    : "sm:max-w-[280px] xl:w-[292px] xl:flex-none"
                  : "sm:max-w-sm lg:max-w-[340px]",
              )}
            >
              <MagnifierIcon
                size={14}
                aria-hidden="true"
                className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-muted-foreground/80"
              />
              <input
                type="search"
                enterKeyHint="search"
                value={query}
                onChange={(event) => onQueryChange(event.target.value)}
                placeholder={placeholder}
                aria-label={placeholder}
                className={cn(
                  "vp-toolbar-search h-9 w-full pl-9 text-sm outline-none placeholder:text-muted-foreground/80 [&::-webkit-search-cancel-button]:hidden",
                  query ? "pr-8" : "pr-3.5",
                )}
              />
              {query && (
                <button
                  type="button"
                  data-vp-no-lift="true"
                  onClick={() => onQueryChange("")}
                  aria-label={t("ui.listFilters.clear")}
                  className="absolute right-2 top-1/2 inline-flex size-6 -translate-y-1/2 cursor-pointer items-center justify-center rounded-full text-muted-foreground outline-none transition-colors hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-primary/35"
                >
                  <CloseIcon size={13} className="vp-ico-close" aria-hidden="true" />
                </button>
              )}
            </div>

            {hasUtilityActions && (
              <>
                <span aria-hidden="true" className="hidden h-4 w-px shrink-0 bg-border sm:block" />
                <div className={cn("vp-action-group flex shrink-0 flex-wrap items-center gap-1 sm:flex-nowrap", !singleBaseline && "sm:ml-auto")}>
                  {hasDrawer && (
                    <DialogTrigger asChild>
                      <button
                        type="button"
                        className={cn(
                          "inline-flex h-8.5 shrink-0 cursor-pointer items-center gap-1.5 px-2.5 text-xs font-medium outline-none sm:h-9 sm:px-3 sm:text-sm",
                          chips.length > 0 ? "vp-toolbar-trigger-active" : "vp-toolbar-trigger",
                        )}
                      >
                        <Tuning2Icon size={14} className="vp-ico-tilt" aria-hidden="true" />
                        <span>{t("ui.listFilters.filters")}</span>
                        {chips.length > 0 && (
                          <span className="inline-flex h-4.5 min-w-4.5 items-center justify-center rounded-full bg-primary px-1.5 text-[11px] font-semibold tabular-nums text-primary-foreground">
                            {chips.length}
                          </span>
                        )}
                      </button>
                    </DialogTrigger>
                  )}

                  {hasSort && (
                    <select
                      value={sort ?? sortOptions![0]?.value ?? ""}
                      onChange={(event) => onSortChange!(event.target.value)}
                      aria-label={t("ui.listFilters.sortBy")}
                      className="vp-toolbar-select h-8.5 shrink-0 cursor-pointer pl-2.5 text-xs font-medium outline-none sm:h-9 sm:pl-3 sm:text-sm"
                    >
                      {sortOptions!.map((option) => (
                        <option key={option.value} value={option.value}>
                          {option.label}
                        </option>
                      ))}
                    </select>
                  )}

                  {trailing}
                </div>
              </>
            )}
          </div>
        </div>

        {chips.length > 0 && (
          <div className={cn("vp-action-group flex flex-wrap items-center gap-2", singleBaseline ? "pb-3" : "mt-3")}>
            {chips.map((chip) => (
              <button
                key={chip.key}
                type="button"
                aria-label={t("ui.listFilters.removeFilter", { label: chip.label })}
                onClick={chip.onRemove}
                className="vp-chip-in group inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-full border border-primary/20 bg-primary/[0.05] pl-3 pr-2 text-xs font-semibold text-primary transition-colors hover:bg-primary/[0.09] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/35"
              >
                <span>{chip.label}</span>
                <CloseIcon size={13} className="vp-ico-close" aria-hidden="true" />
              </button>
            ))}
            <button
              type="button"
              onClick={onClearAll}
              className="cursor-pointer px-1 py-1 text-xs font-semibold text-muted-foreground transition-colors hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/35"
            >
              {t("ui.listFilters.clear")}
            </button>
          </div>
        )}
      </div>

      {hasDrawer && (
        <DialogContent
          hideCloseButton
          overlayClassName="vp-inspector-overlay"
          data-vp-filter-sheet=""
          aria-labelledby={titleId}
          aria-describedby={drawerDescription ? descriptionId : undefined}
          className="fixed z-50 flex flex-col gap-0 overflow-hidden p-0 outline-none"
        >
          <DialogHeader className="flex shrink-0 flex-row items-start justify-between gap-3 space-y-0 border-b border-border px-5 py-4 text-left">
            <div className="min-w-0 space-y-1">
              <div className="flex min-w-0 items-center gap-2">
                <DialogTitle id={titleId} className="text-[15px] font-semibold tracking-[-0.015em] text-foreground">
                  {drawerTitle}
                </DialogTitle>
                {chips.length > 0 && (
                  <span className="inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-primary/[0.08] px-1.5 text-[11px] font-semibold tabular-nums text-primary">
                    {chips.length}
                  </span>
                )}
              </div>
              {drawerDescription && (
                <DialogDescription id={descriptionId} className="text-xs leading-5 text-muted-foreground">
                  {drawerDescription}
                </DialogDescription>
              )}
            </div>
            <button
              type="button"
              onClick={() => changeOpen(false)}
              aria-label={t("actions.close")}
              className="vp-filter-close inline-flex shrink-0 cursor-pointer items-center justify-center outline-none"
            >
              <CloseIcon size={15} className="vp-ico-close" aria-hidden="true" />
            </button>
          </DialogHeader>
          <div className="thin-scrollbar min-h-0 flex-1 space-y-5 overflow-y-auto px-5 py-4.5">{children}</div>
          <div className="vp-filter-footer flex shrink-0 items-center justify-between gap-3 px-5 py-3.5">
            <button
              type="button"
              onClick={onClearAll}
              className="vp-filter-clear cursor-pointer px-3 py-2 text-[13px] font-medium outline-none"
            >
              {t("ui.listFilters.clear")}
            </button>
            <button
              type="button"
              disabled={applyDisabled}
              onClick={() => (onApply ? onApply() : changeOpen(false))}
              className="vp-btn-primary inline-flex h-10 min-w-[132px] cursor-pointer items-center justify-center px-5 text-[13px] font-semibold outline-none disabled:pointer-events-none disabled:opacity-45"
            >
              {resultCountLabel ?? t("ui.listFilters.showResults")}
            </button>
          </div>
        </DialogContent>
      )}
    </Dialog>
  );
}
