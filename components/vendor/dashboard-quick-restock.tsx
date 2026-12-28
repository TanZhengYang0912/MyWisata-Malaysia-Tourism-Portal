'use client';

import { useState, type ReactNode } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useTranslation } from 'react-i18next';
import { AddIcon } from '@solar-icons/react/linear/add';
import { ArrowRightIcon } from '@solar-icons/react/linear/arrow-right';
import { BoxIcon } from '@solar-icons/react/linear/box';
import { CheckCircleIcon } from '@solar-icons/react/linear/check-circle';
import { MinusIcon } from '@solar-icons/react/linear/minus';
import { RefreshIcon } from '@solar-icons/react/linear/refresh';
import { useActionFeedback } from '@/components/providers/action-feedback';
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog';
import { formatNumber } from '@/lib/i18n/format';
import { DEFAULT_LOCALE, isAppLocale } from '@/lib/i18n/locale';
import type { StockAlert } from '@/lib/vendor-dashboard';
import { useVendorReadOnly } from '@/hooks/use-vendor-read-only';

const MAX_QUANTITY = 999_999; // matches variantUpdateSchema.quantity
const QUICK_ADD = 10;

type RowState = 'saving' | 'saved';

/** Whole units between the reserved quantity (available stock never below zero) and the API maximum. */
export function clampRestockQuantity(value: number, reserved: number, fallback: number) {
  if (!Number.isFinite(value)) return fallback;
  return Math.min(MAX_QUANTITY, Math.max(reserved, Math.round(value)));
}

/**
 * Needs Attention → Low Stock opens this panel in place so staff can set a variant's on-hand quantity
 * without opening the product editor. Saving reuses the existing variant PATCH route, which authorises
 * the vendor (and outlet manager scope) server-side and writes the product's own outlet inventory row.
 * The quantity is an absolute value, so a retry after an unknown result cannot double-count stock.
 * The lower bound is the reserved quantity, so staff cannot push available stock below zero.
 */
export default function DashboardQuickRestock({ vendorId, items, className, children }: { vendorId: string; items: StockAlert[]; className?: string; children: ReactNode }) {
  const router = useRouter();
  const { showFeedback } = useActionFeedback();
  const { t, i18n } = useTranslation('vendor');
  const readOnly = useVendorReadOnly();
  const locale = isAppLocale(i18n.resolvedLanguage) ? i18n.resolvedLanguage : DEFAULT_LOCALE;
  const [open, setOpen] = useState(false);
  const [drafts, setDrafts] = useState<Record<string, number>>({});
  const [rowState, setRowState] = useState<Record<string, RowState>>({});

  function rowKey(item: StockAlert) {
    return `${item.variantId}:${item.outletId}`;
  }

  function handleOpenChange(nextOpen: boolean) {
    setOpen(nextOpen);
    if (!nextOpen) {
      setDrafts({});
      setRowState({});
    }
  }

  function clampQuantity(item: StockAlert, value: number) {
    return clampRestockQuantity(value, item.reserved, item.quantity);
  }

  function setDraft(item: StockAlert, value: number) {
    const key = rowKey(item);
    setDrafts((prev) => ({ ...prev, [key]: clampQuantity(item, value) }));
    setRowState((prev) => {
      if (prev[key] !== 'saved') return prev;
      const next = { ...prev };
      delete next[key];
      return next;
    });
  }

  async function save(item: StockAlert) {
    const key = rowKey(item);
    const quantity = drafts[key] ?? item.quantity;
    // Skip unchanged and in-flight submissions; the server would write the same value again.
    if (quantity === item.quantity || rowState[key] === 'saving') return;
    setRowState((prev) => ({ ...prev, [key]: 'saving' }));
    try {
      const response = await fetch(`/api/vendors/${vendorId}/products/${item.productId}/variants/${item.variantId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          outletId: item.outletId,
          quantity,
          expectedReserved: item.reserved,
          ...(item.updatedAt ? { expectedUpdatedAt: item.updatedAt } : {}),
        }),
      });
      if (!response.ok) {
        const payload = await response.json().catch(() => ({}));
        setRowState((prev) => {
          const next = { ...prev };
          delete next[key];
          return next;
        });
        if (response.status === 409) {
          setDrafts((prev) => {
            const next = { ...prev };
            delete next[key];
            return next;
          });
          router.refresh();
        }
        showFeedback('error', payload.error?.message || t('ui.dashboard.home.restock.failed'));
        return;
      }
      setRowState((prev) => ({ ...prev, [key]: 'saved' }));
      showFeedback('success', t('ui.dashboard.home.restock.saved', { name: item.productName }));
      router.refresh();
    } catch {
      // Network failure: the result is unknown, but the write is an absolute value, so retrying is safe.
      setRowState((prev) => {
        const next = { ...prev };
        delete next[key];
        return next;
      });
      showFeedback('error', t('ui.dashboard.home.restock.failed'));
    }
  }

  if (readOnly) return <div className={className}>{children}</div>;

  return (
    <>
      <style>{`@keyframes qr-sheet-in{from{opacity:0;transform:translate3d(20px,0,0)}to{opacity:1;transform:translate3d(0,0,0)}}@keyframes qr-saved-flash{0%,35%{background-color:color-mix(in srgb,var(--nature-green) 14%,transparent)}100%{background-color:transparent}}`}</style>
      <button type="button" onClick={() => setOpen(true)} aria-haspopup="dialog" aria-expanded={open} className={className}>
        {children}
      </button>
      <Dialog open={open} onOpenChange={handleOpenChange}>
        <DialogContent
          aria-describedby={undefined}
          className="left-auto right-0 top-0 flex h-dvh w-full max-w-full translate-x-0 translate-y-0 flex-col gap-0 rounded-none border-l border-border bg-card p-0 text-foreground shadow-[0_16px_40px_-12px_rgba(15,23,42,0.18)] animate-[qr-sheet-in_220ms_cubic-bezier(0.2,0,0,1)] motion-reduce:animate-none sm:w-[440px] sm:max-w-[440px] sm:rounded-l-[24px] dark:shadow-none"
        >
          <div className="flex shrink-0 items-center gap-3 border-b border-border/60 px-6 py-5 pr-14">
            <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-amber-500/12 text-amber-700 dark:bg-amber-500/15 dark:text-amber-300" aria-hidden="true">
              <BoxIcon size={18} />
            </span>
            <div className="flex min-w-0 items-center gap-2.5">
              <DialogTitle className="truncate text-lg font-semibold leading-6 tracking-[-0.01em] text-foreground">
                {t('ui.dashboard.home.attention.lowStock.title')}
              </DialogTitle>
              <span className="inline-flex h-6 min-w-6 shrink-0 items-center justify-center rounded-full bg-secondary px-2 text-xs font-semibold tabular-nums text-primary transition-transform duration-150 dark:bg-secondary dark:text-secondary-foreground">
                {formatNumber(items.length, locale)}
              </span>
            </div>
          </div>

          <div className="thin-scrollbar min-h-0 flex-1 overflow-y-auto px-6 py-2">
            {items.length ? (
              <ul className="divide-y divide-border/60">
                {items.map((item) => {
                  const key = rowKey(item);
                  const draft = drafts[key] ?? item.quantity;
                  const state = rowState[key];
                  const isSaving = state === 'saving';
                  const isUnchanged = draft === item.quantity;
                  const label = item.variantName ? `${item.productName} · ${item.variantName}` : item.productName;
                  return (
                    <li
                      key={key}
                      className={`-mx-3 flex flex-col gap-2.5 rounded-2xl px-3 py-3.5 transition-[background-color] duration-200 ease-[cubic-bezier(0.2,0,0,1)] hover:bg-muted/45 ${
                        state === 'saved' ? 'animate-[qr-saved-flash_650ms_cubic-bezier(0.2,0,0,1)] motion-reduce:animate-none' : ''
                      }`}
                    >
                      <div className="min-w-0">
                        <p className="truncate text-sm font-semibold text-foreground" title={label}>{label}</p>
                        <p
                          className={`mt-0.5 text-xs tabular-nums ${
                            item.available <= item.threshold
                              ? 'font-medium text-amber-700 dark:text-amber-300'
                              : 'text-muted-foreground'
                          }`}
                        >
                          {t('ui.dashboard.home.restock.status', {
                            available: formatNumber(item.available, locale),
                            threshold: formatNumber(item.threshold, locale),
                          })}
                        </p>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          onClick={() => setDraft(item, draft - 1)}
                          disabled={isSaving || draft <= item.reserved}
                          aria-label={t('ui.dashboard.home.restock.decrease', { name: label })}
                          className="inline-flex size-9 shrink-0 cursor-pointer items-center justify-center rounded-full bg-secondary/85 text-primary transition-[background-color,box-shadow,transform] duration-150 ease-[cubic-bezier(0.2,0,0,1)] enabled:hover:bg-secondary enabled:active:scale-[0.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-card disabled:cursor-not-allowed disabled:opacity-40 motion-reduce:transform-none dark:bg-secondary dark:text-secondary-foreground dark:enabled:hover:bg-secondary/80"
                        >
                          <MinusIcon size={16} aria-hidden="true" />
                        </button>
                        <input
                          type="number"
                          inputMode="numeric"
                          min={item.reserved}
                          max={MAX_QUANTITY}
                          step={1}
                          value={draft}
                          disabled={isSaving}
                          onChange={(event) => setDraft(item, event.currentTarget.valueAsNumber)}
                          onKeyDown={(event) => { if (event.key === 'Enter') void save(item); }}
                          aria-label={t('ui.dashboard.home.restock.quantity', { name: label })}
                          className="h-9 w-20 rounded-full border border-input bg-card px-2.5 text-center text-sm font-semibold tabular-nums text-foreground transition-[background-color,border-color,box-shadow] duration-150 ease-[cubic-bezier(0.2,0,0,1)] [appearance:textfield] focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/15 disabled:cursor-not-allowed disabled:opacity-50 dark:border-border dark:bg-secondary [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
                        />
                        <button
                          type="button"
                          onClick={() => setDraft(item, draft + 1)}
                          disabled={isSaving || draft >= MAX_QUANTITY}
                          aria-label={t('ui.dashboard.home.restock.increase', { name: label })}
                          className="inline-flex size-9 shrink-0 cursor-pointer items-center justify-center rounded-full bg-secondary/85 text-primary transition-[background-color,box-shadow,transform] duration-150 ease-[cubic-bezier(0.2,0,0,1)] enabled:hover:bg-secondary enabled:active:scale-[0.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-card disabled:cursor-not-allowed disabled:opacity-40 motion-reduce:transform-none dark:bg-secondary dark:text-secondary-foreground dark:enabled:hover:bg-secondary/80"
                        >
                          <AddIcon size={16} aria-hidden="true" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setDraft(item, draft + QUICK_ADD)}
                          disabled={isSaving || draft >= MAX_QUANTITY}
                          className="inline-flex h-9 shrink-0 cursor-pointer items-center justify-center rounded-full bg-secondary/85 px-3 text-xs font-semibold tabular-nums text-primary transition-[background-color,box-shadow,transform] duration-150 ease-[cubic-bezier(0.2,0,0,1)] enabled:hover:bg-secondary enabled:active:scale-[0.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-card disabled:cursor-not-allowed disabled:opacity-40 motion-reduce:transform-none dark:bg-secondary dark:text-secondary-foreground dark:enabled:hover:bg-secondary/80"
                        >
                          {t('ui.dashboard.home.restock.addMany', { amount: QUICK_ADD })}
                        </button>
                        <button
                          type="button"
                          onClick={() => void save(item)}
                          disabled={isSaving || isUnchanged}
                          aria-busy={isSaving}
                          className="relative ml-auto inline-flex h-9 shrink-0 cursor-pointer items-center justify-center rounded-full bg-primary px-4 text-sm font-semibold text-primary-foreground shadow-[0_1px_2px_rgba(1,0,102,0.08)] transition-[background-color,box-shadow,transform,opacity] duration-150 ease-[cubic-bezier(0.2,0,0,1)] enabled:hover:bg-primary/90 enabled:hover:shadow-[0_4px_12px_-4px_rgba(1,0,102,0.28)] enabled:active:scale-[0.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-card disabled:cursor-not-allowed disabled:opacity-40 motion-reduce:transform-none dark:shadow-none"
                        >
                          <span className={`inline-flex items-center gap-1.5 transition-opacity duration-150 ${isSaving ? 'opacity-0' : 'opacity-100'}`}>
                            {state === 'saved' ? <CheckCircleIcon size={14} className="shrink-0" aria-hidden="true" /> : null}
                            <span>{state === 'saved' ? t('ui.dashboard.home.restock.savedShort') : t('ui.dashboard.home.restock.save')}</span>
                          </span>
                          {isSaving && (
                            <span className="absolute inset-0 flex items-center justify-center" aria-hidden="true">
                              <RefreshIcon size={14} className="animate-spin motion-reduce:animate-none" />
                            </span>
                          )}
                        </button>
                      </div>
                    </li>
                  );
                })}
              </ul>
            ) : (
              <div className="flex flex-col items-center justify-center gap-2.5 py-16 text-center">
                <span className="flex size-11 items-center justify-center rounded-full bg-emerald-500/12 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300" aria-hidden="true">
                  <CheckCircleIcon size={22} />
                </span>
                <p className="text-sm font-medium text-muted-foreground">{t('ui.dashboard.home.allCaughtUp')}</p>
              </div>
            )}
          </div>

          <div className="shrink-0 border-t border-border/60 bg-card/95 px-6 py-4">
            <Link
              href="/vendor/products"
              onClick={() => handleOpenChange(false)}
              className="group inline-flex min-h-10 w-full items-center justify-center gap-2 rounded-full bg-secondary/85 px-4 text-sm font-semibold text-primary transition-[background-color,box-shadow,transform] duration-150 ease-[cubic-bezier(0.2,0,0,1)] hover:bg-secondary hover:shadow-[0_4px_14px_-6px_rgba(1,0,102,0.18)] active:scale-[0.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-card motion-reduce:transform-none dark:bg-secondary dark:text-secondary-foreground dark:hover:bg-secondary/80 dark:shadow-none"
            >
              {t('ui.dashboard.home.restock.viewProducts')}
              <ArrowRightIcon size={14} className="transition-transform duration-150 ease-[cubic-bezier(0.2,0,0,1)] group-hover:translate-x-0.5 motion-reduce:transform-none" aria-hidden="true" />
            </Link>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
