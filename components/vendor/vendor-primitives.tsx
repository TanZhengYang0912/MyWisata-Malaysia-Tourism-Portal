'use client';

import { useEffect, useId, useRef, useState, type ComponentProps, type ReactNode } from 'react';
import { usePathname } from 'next/navigation';
import { AltArrowDownIcon } from '@solar-icons/react/linear/alt-arrow-down';
import { CloseIcon } from '@solar-icons/react/linear/close';
import { DownloadMinimalisticIcon } from '@solar-icons/react/linear/download-minimalistic';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useHorizontalSlider } from '@/components/vendor/use-sliding-indicator';
import { cn } from '@/components/utils';

/**
 * Smooth spatial entrance wrapper for every Vendor Portal route so switching
 * sidebar destinations or clicking links glides in cleanly instead of flashing.
 */
export function VendorRouteStage({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  return (
    <div key={pathname} className="vp-route-enter min-w-0">
      {children}
    </div>
  );
}

export interface MetricStripItem {
  key: string;
  label: ReactNode;
  value: ReactNode;
  hint?: ReactNode;
  tone?: 'default' | 'primary' | 'positive' | 'warning' | 'danger';
  active?: boolean;
  onClick?: () => void;
}

const TONE_VALUE_CLASS: Record<NonNullable<MetricStripItem['tone']>, string> = {
  default: 'text-foreground',
  primary: 'text-primary',
  positive: 'text-emerald-700 dark:text-emerald-300',
  warning: 'text-amber-700 dark:text-amber-300',
  danger: 'text-rose-700 dark:text-rose-300',
};

const INSET_LEFT_DIVIDER =
  "before:content-[''] before:pointer-events-none before:absolute before:left-0 before:inset-y-2.5 before:w-px before:bg-border";
const INSET_LEFT_DIVIDER_SM =
  "sm:before:content-[''] sm:before:pointer-events-none sm:before:absolute sm:before:left-0 sm:before:inset-y-2.5 sm:before:w-px sm:before:bg-border";

/**
 * Open borderless typographic summary strip: flush-left alignment with the
 * page title, short inset vertical hairlines, crisp label + tabular figure,
 * optional hover tooltip via `hint`, and a smooth brand bottom active bar.
 */
export function VendorMetricStrip({
  items,
  ariaLabel,
  className,
}: {
  items: MetricStripItem[];
  ariaLabel?: string;
  className?: string;
}) {
  const stripRef = useRef<HTMLElement>(null);
  const activeKey = items.find((item) => item.onClick && item.active)?.key ?? null;
  const slider = useHorizontalSlider(stripRef, '[aria-pressed="true"]', [activeKey, items.length]);

  if (!items.length) return null;

  return (
    <section
      ref={stripRef}
      aria-label={ariaLabel}
      className={cn(
        'relative grid grid-cols-2 items-stretch border-b border-border sm:flex sm:flex-nowrap',
        className,
      )}
    >
      {items.map((item, index) => {
        const toneClass = TONE_VALUE_CLASS[item.tone ?? 'default'];
        const tooltip = typeof item.hint === 'string' ? item.hint : undefined;
        const dividerClass = cn(
          index >= 2 && 'border-t border-border sm:border-t-0',
          index % 2 === 1 ? INSET_LEFT_DIVIDER : index > 0 ? INSET_LEFT_DIVIDER_SM : undefined,
        );
        const mobileColPadding = index % 2 === 0 ? 'pl-0 pr-3' : 'pl-4 pr-0';
        const inner = (
          <>
            <span
              className={cn(
                'text-xs transition-colors duration-150',
                item.active
                  ? 'font-semibold text-primary'
                  : 'font-medium text-muted-foreground group-hover:text-foreground/80',
              )}
            >
              {item.label}
            </span>
            <span
              className={cn(
                'mt-1 text-xl font-bold leading-none tracking-[-0.025em] tabular-nums transition-transform duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] group-hover:translate-x-[1px] motion-reduce:transform-none sm:text-[1.375rem]',
                toneClass,
              )}
            >
              {item.value}
            </span>
          </>
        );

        if (item.onClick) {
          return (
            <button
              key={item.key}
              type="button"
              title={tooltip}
              onClick={item.onClick}
              aria-pressed={item.active}
              data-no-press="true"
              className={cn(
                'group relative flex min-w-0 cursor-pointer flex-col items-start bg-transparent py-2.5 text-left outline-none transition-[background-color,transform] duration-180 ease-[cubic-bezier(0.22,1,0.36,1)] active:scale-[0.988] focus:outline-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary/40 motion-reduce:transform-none sm:flex-1 sm:basis-0 sm:px-4 sm:py-3.5 sm:first:pl-0 sm:last:pr-0 lg:px-5',
                mobileColPadding,
                dividerClass,
                item.active
                  ? 'bg-transparent dark:bg-primary/10'
                  : 'hover:bg-muted/45',
              )}
            >
              {inner}
              {item.active && (
                <span
                  aria-hidden="true"
                  className={cn(
                    'pointer-events-none absolute bottom-0 h-[2px] rounded-full bg-primary',
                    index % 2 === 0 ? 'left-0 right-3' : 'left-4 right-0',
                    slider.ready
                      ? 'sm:hidden'
                      : 'sm:inset-x-4 sm:group-first:left-0 sm:group-last:right-0 lg:inset-x-5 lg:group-first:left-0 lg:group-last:right-0',
                  )}
                />
              )}
            </button>
          );
        }

        return (
          <div
            key={item.key}
            title={tooltip}
            className={cn(
              'relative flex min-w-0 flex-col items-start bg-transparent py-2.5 sm:flex-1 sm:basis-0 sm:px-4 sm:py-3.5 sm:first:pl-0 sm:last:pr-0 lg:px-5',
              mobileColPadding,
              dividerClass,
            )}
          >
            {inner}
          </div>
        );
      })}
      {slider.ready && activeKey && (
        <span
          aria-hidden="true"
          className={cn(
            'pointer-events-none absolute bottom-0 left-0 hidden h-[2px] rounded-full bg-primary sm:block',
            slider.animate && 'vp-glide-bar',
          )}
          style={{
            transform: `translate3d(${slider.left}px, 0, 0)`,
            width: `${Math.max(0, slider.width)}px`,
          }}
        />
      )}
    </section>
  );
}

export interface UnderlineTabOption<T extends string = string> {
  value: T;
  label: ReactNode;
  count?: number;
  icon?: ReactNode;
}

/**
 * Unified Underline Filter Bar used for list/status filters in the Vendor &
 * Outlet Portals. Uses pressed buttons inside a labeled group rather than
 * unassociated tab semantics (use UnderlineSectionTabs for true tabpanels).
 * Features a smoothly gliding spring ink indicator and subtle hover pill wash.
 */
export function UnderlineTabs<T extends string>({
  options,
  value,
  onChange,
  ariaLabel,
  className,
  tabClassName,
  size = 'md',
  borderless = false,
}: {
  options: ReadonlyArray<UnderlineTabOption<T>>;
  value: T;
  onChange: (value: T) => void;
  ariaLabel: string;
  className?: string;
  tabClassName?: string;
  size?: 'sm' | 'md';
  /** Omit the baseline border when embedded directly on top of a container divider. */
  borderless?: boolean;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const slider = useHorizontalSlider(containerRef, '[aria-pressed="true"]', [value, options.length]);

  return (
    <div
      ref={containerRef}
      role="group"
      aria-label={ariaLabel}
      className={cn(
        'relative flex max-w-full items-stretch gap-4 overflow-x-auto whitespace-nowrap [scrollbar-width:none] [&::-webkit-scrollbar]:hidden sm:gap-5 lg:gap-6',
        !borderless &&
          'before:pointer-events-none before:absolute before:inset-x-0 before:bottom-0 before:h-px before:bg-border',
        className,
      )}
    >
      {options.map((option) => {
        const active = option.value === value;
        return (
          <button
            key={option.value || '__all__'}
            type="button"
            aria-pressed={active}
            data-no-press="true"
            onClick={() => onChange(option.value)}
            className={cn(
              'group relative inline-flex shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap border-0 outline-none transition-[color,transform] duration-180 ease-[cubic-bezier(0.22,1,0.36,1)] active:scale-[0.96] motion-reduce:transform-none before:pointer-events-none before:absolute before:-inset-x-2.5 before:inset-y-1 before:-z-10 before:rounded-lg before:bg-muted/80 before:opacity-0 before:transition-opacity before:duration-150 hover:before:opacity-100 after:pointer-events-none after:absolute after:inset-x-0 after:bottom-0 after:h-[2px] after:rounded-full after:transition-opacity after:duration-150 focus:outline-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary/35',
              size === 'sm' ? 'py-1.5 text-xs sm:py-2' : 'py-2 text-[13px] sm:py-2.5 sm:text-sm',
              active
                ? cn('font-semibold text-primary', slider.ready ? 'after:opacity-0' : 'after:bg-primary after:opacity-100')
                : 'font-medium text-muted-foreground hover:text-foreground after:opacity-0',
              tabClassName,
            )}
          >
            {option.icon}
            <span>{option.label}</span>
            {option.count !== undefined && (
              <span
                className={cn(
                  'tabular-nums text-xs transition-colors duration-150',
                  active ? 'font-semibold text-primary/80' : 'font-normal text-muted-foreground/80 group-hover:text-foreground/70',
                )}
              >
                {option.count}
              </span>
            )}
          </button>
        );
      })}
      {slider.ready && (
        <span
          aria-hidden="true"
          className={cn(
            'pointer-events-none absolute bottom-0 left-0 h-[2px] rounded-full bg-primary',
            slider.animate && 'vp-glide-bar',
          )}
          style={{
            transform: `translate3d(${slider.left}px, 0, 0)`,
            width: `${slider.width}px`,
          }}
        />
      )}
    </div>
  );
}

/**
 * Radix-backed section tabs with full roving arrow-key navigation and linked
 * tablist/tab/tabpanel ARIA semantics, styled with the Vendor Portal underline.
 */
export function UnderlineSectionTabs<T extends string>({
  value,
  onValueChange,
  className,
  children,
}: {
  value: T;
  onValueChange: (value: T) => void;
  className?: string;
  children: ReactNode;
}) {
  return (
    <Tabs
      value={value}
      onValueChange={(next) => onValueChange(next as T)}
      className={cn('gap-0', className)}
    >
      {children}
    </Tabs>
  );
}

export function UnderlineSectionTabsList<T extends string>({
  options,
  ariaLabel,
  className,
  tabClassName,
  size = 'md',
  borderless = false,
}: {
  options: ReadonlyArray<UnderlineTabOption<T>>;
  ariaLabel: string;
  className?: string;
  tabClassName?: string;
  size?: 'sm' | 'md';
  borderless?: boolean;
}) {
  const listRef = useRef<HTMLDivElement>(null);
  const slider = useHorizontalSlider(listRef, '[data-state="active"]', [options.length]);

  return (
    <TabsList
      ref={listRef}
      aria-label={ariaLabel}
      className={cn(
        'relative flex h-auto w-full max-w-full items-stretch justify-start gap-4 overflow-x-auto rounded-none bg-transparent p-0 whitespace-nowrap [scrollbar-width:none] [&::-webkit-scrollbar]:hidden sm:gap-5 lg:gap-6',
        !borderless &&
          'before:pointer-events-none before:absolute before:inset-x-0 before:bottom-0 before:h-px before:bg-border',
        className,
      )}
    >
      {options.map((option) => (
        <TabsTrigger
          key={option.value || '__all__'}
          value={option.value}
          data-no-press="true"
          className={cn(
            'group relative h-auto flex-none shrink-0 cursor-pointer items-center gap-1.5 rounded-none border-0 bg-transparent px-0 font-medium text-muted-foreground shadow-none outline-none transition-[color,transform] duration-180 ease-[cubic-bezier(0.22,1,0.36,1)] active:scale-[0.96] motion-reduce:transform-none before:pointer-events-none before:absolute before:-inset-x-2.5 before:inset-y-1 before:-z-10 before:rounded-lg before:bg-muted/80 before:opacity-0 before:transition-opacity before:duration-150 hover:text-foreground hover:before:opacity-100 after:pointer-events-none after:absolute after:inset-x-0 after:bottom-0 after:h-[2px] after:rounded-full after:bg-primary after:opacity-0 after:transition-opacity after:duration-150 focus-visible:border-transparent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/25 focus-visible:rounded-lg data-[state=active]:bg-transparent data-[state=active]:font-semibold data-[state=active]:text-primary data-[state=active]:shadow-none dark:data-[state=active]:bg-transparent dark:data-[state=active]:text-primary',
            slider.ready ? 'data-[state=active]:after:opacity-0' : 'data-[state=active]:after:opacity-100',
            size === 'sm' ? 'py-1.5 text-xs sm:py-2' : 'py-2 text-[13px] sm:py-2.5 sm:text-sm',
            tabClassName,
          )}
        >
          {option.icon}
          <span>{option.label}</span>
          {option.count !== undefined && (
            <span className="tabular-nums text-xs font-normal text-muted-foreground/80 transition-colors duration-150 group-hover:text-foreground/70 group-data-[state=active]:font-semibold group-data-[state=active]:text-primary/80">
              {option.count}
            </span>
          )}
        </TabsTrigger>
      ))}
      {slider.ready && (
        <span
          aria-hidden="true"
          className={cn(
            'pointer-events-none absolute bottom-0 left-0 h-[2px] rounded-full bg-primary',
            slider.animate && 'vp-glide-bar',
          )}
          style={{
            transform: `translate3d(${slider.left}px, 0, 0)`,
            width: `${slider.width}px`,
          }}
        />
      )}
    </TabsList>
  );
}

export function UnderlineSectionTabsContent({
  className,
  ...props
}: ComponentProps<typeof TabsContent>) {
  return <TabsContent className={cn('mt-0', className)} {...props} />;
}

/**
 * Page-level selection checkbox that keeps native indeterminate property and
 * aria-checked="mixed" in sync when only some rows on the page are selected.
 */
export function PageSelectionCheckbox({
  checked,
  indeterminate = false,
  onChange,
  ariaLabel,
  className,
}: {
  checked: boolean;
  indeterminate?: boolean;
  onChange: (checked: boolean) => void;
  ariaLabel: string;
  className?: string;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const isMixed = indeterminate && !checked;

  useEffect(() => {
    if (inputRef.current) {
      inputRef.current.indeterminate = isMixed;
    }
  }, [isMixed]);

  return (
    <input
      ref={inputRef}
      type="checkbox"
      checked={checked}
      aria-checked={isMixed ? 'mixed' : checked}
      onChange={(event) => onChange(event.target.checked)}
      aria-label={ariaLabel}
      className={className}
    />
  );
}

/**
 * Mobile/tablet current-page selection header bar paired with desktop table
 * headers so narrow viewports retain select-all and mixed selection state.
 */
export function MobilePageSelectionBar({
  checked,
  indeterminate = false,
  onChange,
  label,
  selectedCount,
  pageCount,
  className,
}: {
  checked: boolean;
  indeterminate?: boolean;
  onChange: (checked: boolean) => void;
  label: string;
  selectedCount: number;
  pageCount: number;
  className?: string;
}) {
  return (
    <div
      data-mobile-page-selection
      className={cn(
        'flex items-center justify-between gap-3 border-b border-border py-2.5 text-xs font-medium text-muted-foreground xl:hidden',
        className,
      )}
    >
      <label className="inline-flex cursor-pointer items-center gap-2.5 text-foreground">
        <PageSelectionCheckbox
          checked={checked}
          indeterminate={indeterminate}
          onChange={onChange}
          ariaLabel={label}
        />
        <span>{label}</span>
      </label>
      <span className="tabular-nums text-xs text-muted-foreground">
        {selectedCount}/{pageCount}
      </span>
    </div>
  );
}

/**
 * Legacy export preserved as a direct alias to UnderlineTabs so no gray pill
 * segmented tab controls can reappear anywhere in the Vendor Portal.
 */
export function VendorSegmentedPills<T extends string>(props: {
  options: { value: T; label: ReactNode; count?: number; icon?: ReactNode }[];
  value: T;
  onChange: (value: T) => void;
  ariaLabel: string;
  className?: string;
}) {
  return <UnderlineTabs {...props} />;
}

export interface ExportMenuOption {
  key: string;
  label: ReactNode;
  description?: ReactNode;
  onSelect: () => void;
  disabled?: boolean;
}

/**
 * Compact Export dropdown merging overlapping CSV actions (e.g. readable vs raw CSV)
 * into a single clean header button.
 */
export function VendorExportMenu({
  label,
  options,
  disabled = false,
  className,
}: {
  label: ReactNode;
  options: ExportMenuOption[];
  disabled?: boolean;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  return (
    <div ref={containerRef} className={cn('relative inline-flex', className)}>
      <button
        type="button"
        disabled={disabled}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((prev) => !prev)}
        className="vp-btn-secondary group inline-flex h-9 cursor-pointer items-center gap-1.5 px-3 text-xs font-medium outline-none disabled:pointer-events-none disabled:opacity-50 sm:h-10 sm:gap-2 sm:px-4 sm:text-sm"
      >
        <DownloadMinimalisticIcon
          size={15}
          aria-hidden="true"
          className="transition-transform duration-180 ease-[cubic-bezier(0.22,1,0.36,1)] group-hover:translate-y-[1px] motion-reduce:transform-none"
        />
        <span>{label}</span>
        <AltArrowDownIcon
          size={14}
          aria-hidden="true"
          className={cn('text-muted-foreground transition-transform duration-200 ease-[cubic-bezier(0.22,1,0.36,1)]', open && 'rotate-180')}
        />
      </button>
      {open && (
        <div
          role="menu"
          className="vp-pop-in absolute right-0 top-[calc(100%+0.4rem)] z-40 min-w-52 origin-top-right overflow-hidden rounded-xl border border-border bg-card p-1.5 shadow-[0_12px_32px_-12px_rgba(15,23,42,0.16)]"
        >
          {options.map((option) => (
            <button
              key={option.key}
              type="button"
              role="menuitem"
              disabled={option.disabled}
              onClick={() => {
                setOpen(false);
                option.onSelect();
              }}
              className="group flex w-full cursor-pointer flex-col items-start rounded-lg px-3 py-2 text-left text-sm outline-none transition-[background-color,color,transform] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] hover:bg-muted active:scale-[0.985] focus:outline-none focus-visible:ring-2 focus-visible:ring-primary/35 disabled:pointer-events-none disabled:opacity-50 motion-reduce:transform-none"
            >
              <span className="font-medium text-foreground transition-transform duration-150 group-hover:translate-x-[1.5px] motion-reduce:transform-none">{option.label}</span>
              {option.description && (
                <span className="mt-0.5 text-xs text-muted-foreground">{option.description}</span>
              )}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/**
 * Context-preserving right-hand slide-over sheet (desktop) / bottom sheet (mobile)
 * with calm navy-tinted backdrop blur and smooth entrance choreography.
 */
export function VendorSlideOver({
  open,
  onClose,
  title,
  subtitle,
  closeLabel = 'Close',
  headerExtra,
  footer,
  maxWidthClass = 'max-w-lg',
  bodyClassName,
  children,
}: {
  open: boolean;
  onClose: () => void;
  title: ReactNode;
  subtitle?: ReactNode;
  closeLabel?: string;
  headerExtra?: ReactNode;
  footer?: ReactNode;
  maxWidthClass?: string;
  bodyClassName?: string;
  children: ReactNode;
}) {
  const titleId = useId();

  useEffect(() => {
    if (!open) return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      if (document.querySelector('[data-slot="dialog-content"][data-state="open"]')) return;
      onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="vp-scrim-in fixed inset-0 z-[70] flex items-end justify-end bg-primary/20 backdrop-blur-[2px] sm:items-stretch dark:bg-black/55"
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className={cn(
          'vp-drawer-right-in flex max-h-[90dvh] w-full flex-col overflow-hidden rounded-t-[24px] border border-border bg-card shadow-[-12px_0_40px_-14px_rgba(15,23,42,0.16)] sm:h-dvh sm:max-h-dvh sm:rounded-none sm:rounded-l-[24px] sm:border-r-0 sm:border-y-0 dark:shadow-2xl',
          maxWidthClass,
        )}
      >
        <header className="flex shrink-0 items-start justify-between gap-4 border-b border-border px-5 py-4 sm:px-6 sm:py-5">
          <div className="min-w-0 flex-1">
            {headerExtra}
            <h2 id={titleId} className="break-words text-lg font-bold tracking-[-0.015em] text-foreground">
              {title}
            </h2>
            {subtitle && (
              <p className="mt-1 text-xs text-muted-foreground">{subtitle}</p>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={closeLabel}
            className="vp-btn-secondary group inline-flex size-9 shrink-0 cursor-pointer items-center justify-center outline-none"
          >
            <CloseIcon size={17} className="transition-transform duration-150 group-hover:rotate-90 motion-reduce:transform-none" aria-hidden="true" />
          </button>
        </header>
        <div className={cn('min-h-0 flex-1 overflow-y-auto px-5 py-5 sm:px-6', bodyClassName)}>{children}</div>
        {footer && (
          <footer className="shrink-0 border-t border-border bg-card/95 px-5 py-4 sm:px-6">
            {footer}
          </footer>
        )}
      </div>
    </div>
  );
}

/**
 * Floating contextual save bar that glides up from the bottom edge ONLY when
 * unsaved edits exist, eliminating duplicate top/bottom Save buttons.
 */
export function VendorDirtyBar({
  visible,
  label,
  discardLabel,
  saveLabel,
  saving = false,
  onDiscard,
  onSave,
  formId,
}: {
  visible: boolean;
  label: ReactNode;
  discardLabel: ReactNode;
  saveLabel: ReactNode;
  saving?: boolean;
  onDiscard?: () => void;
  onSave?: () => void;
  formId?: string;
}) {
  if (!visible) return null;

  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-5 z-50 flex justify-center px-4 lg:pl-64">
      <div
        role="status"
        aria-live="polite"
        className="vp-sheet-up-in pointer-events-auto flex w-full max-w-xl items-center justify-between gap-3 rounded-full bg-primary px-4 py-2.5 text-primary-foreground shadow-[0_14px_34px_-10px_rgba(1,0,102,0.45)] ring-1 ring-white/15 sm:px-5"
      >
        <span className="flex min-w-0 items-center gap-2.5 text-xs font-semibold sm:text-sm">
          <span className="size-2 shrink-0 rounded-full bg-accent" aria-hidden="true" />
          <span className="truncate">{label}</span>
        </span>
        <div className="flex shrink-0 items-center gap-2">
          {onDiscard && (
            <button
              type="button"
              onClick={onDiscard}
              disabled={saving}
              className="cursor-pointer rounded-full px-3.5 py-2 text-xs font-semibold text-primary-foreground/80 outline-none transition-[background-color,color,transform] duration-150 hover:bg-white/12 hover:text-primary-foreground active:scale-[0.97] focus:outline-none focus-visible:ring-2 focus-visible:ring-white/60 disabled:opacity-50"
            >
              {discardLabel}
            </button>
          )}
          <button
            type={formId ? 'submit' : 'button'}
            form={formId}
            onClick={formId ? undefined : onSave}
            disabled={saving}
            className="cursor-pointer rounded-full bg-card px-4 py-2 text-xs font-bold text-primary shadow-sm outline-none transition-[background-color,transform] duration-150 hover:bg-card/90 active:scale-[0.97] focus:outline-none focus-visible:ring-2 focus-visible:ring-white/70 disabled:opacity-60 sm:text-sm"
          >
            {saveLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
