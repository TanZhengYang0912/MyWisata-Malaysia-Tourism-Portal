'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { ArrowRightIcon } from '@solar-icons/react/linear/arrow-right';
import { Bag4Icon } from '@solar-icons/react/linear/bag-4';
import { BagCheckIcon } from '@solar-icons/react/linear/bag-check';
import { CheckCircleIcon } from '@solar-icons/react/linear/check-circle';
import { ClockCircleIcon } from '@solar-icons/react/linear/clock-circle';
import { useTranslation } from 'react-i18next';
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog';
import OrderQuickAction from '@/components/vendor/order-quick-action';
import { formatDate, formatNumber } from '@/lib/i18n/format';
import { DEFAULT_LOCALE, isAppLocale } from '@/lib/i18n/locale';
import type { DashboardPendingItem } from '@/lib/vendor-dashboard';

/**
 * Needs Attention → Orders to Fulfil opens this panel in place so staff can mark items ready or fulfilled
 * without leaving the dashboard. Every action goes through the existing fulfil API (server-side vendor,
 * outlet and state checks); a successful action refreshes the dashboard, so the list and counts update.
 */
export default function DashboardQuickFulfil({ vendorId, items, className, children }: { vendorId: string; items: DashboardPendingItem[]; className?: string; children: ReactNode }) {
  const { t, i18n } = useTranslation('vendor');
  const locale = isAppLocale(i18n.resolvedLanguage) ? i18n.resolvedLanguage : DEFAULT_LOCALE;
  const [open, setOpen] = useState(false);
  const [rowState, setRowState] = useState<Record<string, 'ready' | 'exiting'>>({});
  const timersRef = useRef<Record<string, ReturnType<typeof setTimeout>>>({});

  useEffect(() => {
    const timers = timersRef.current;
    return () => {
      Object.values(timers).forEach(clearTimeout);
    };
  }, []);

  function handleOpenChange(nextOpen: boolean) {
    setOpen(nextOpen);
    if (!nextOpen) {
      Object.values(timersRef.current).forEach(clearTimeout);
      timersRef.current = {};
      setRowState({});
    }
  }

  function handleItemSuccess(itemId: string, nextStatus: 'ready' | 'fulfilled') {
    if (timersRef.current[itemId]) clearTimeout(timersRef.current[itemId]);
    if (nextStatus === 'fulfilled') {
      setRowState((prev) => ({ ...prev, [itemId]: 'exiting' }));
      return;
    }
    setRowState((prev) => ({ ...prev, [itemId]: 'ready' }));
    timersRef.current[itemId] = setTimeout(() => {
      setRowState((prev) => {
        if (prev[itemId] !== 'ready') return prev;
        const next = { ...prev };
        delete next[itemId];
        return next;
      });
    }, 650);
  }

  const remainingCount = items.filter((item) => rowState[item.id] !== 'exiting').length;

  return (
    <>
      <style>{`@keyframes qf-sheet-in{from{opacity:0;transform:translate3d(20px,0,0)}to{opacity:1;transform:translate3d(0,0,0)}}`}</style>
      <button type="button" onClick={() => setOpen(true)} aria-haspopup="dialog" aria-expanded={open} className={className}>
        {children}
      </button>
      <Dialog open={open} onOpenChange={handleOpenChange}>
        <DialogContent
          aria-describedby={undefined}
          className="left-auto right-0 top-0 flex h-dvh w-full max-w-full translate-x-0 translate-y-0 flex-col gap-0 rounded-none border-l border-border bg-card p-0 text-foreground shadow-[0_16px_40px_-12px_rgba(15,23,42,0.18)] animate-[qf-sheet-in_220ms_cubic-bezier(0.2,0,0,1)] motion-reduce:animate-none sm:w-[440px] sm:max-w-[440px] sm:rounded-l-[24px] dark:shadow-none"
        >
          <div className="flex shrink-0 items-center gap-3 border-b border-border/60 px-6 py-5 pr-14">
            <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-emerald-500/12 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300" aria-hidden="true">
              <Bag4Icon size={18} />
            </span>
            <div className="flex min-w-0 items-center gap-2.5">
              <DialogTitle className="truncate text-lg font-semibold leading-6 tracking-[-0.01em] text-foreground">
                {t('ui.dashboard.home.attention.orders.title')}
              </DialogTitle>
              <span className="inline-flex h-6 min-w-6 shrink-0 items-center justify-center rounded-full bg-secondary px-2 text-xs font-semibold tabular-nums text-primary transition-transform duration-150 dark:bg-secondary dark:text-secondary-foreground">
                {formatNumber(remainingCount, locale)}
              </span>
            </div>
          </div>

          <div className="thin-scrollbar min-h-0 flex-1 overflow-y-auto px-6 py-2">
            {items.length ? (
              <ul className="divide-y divide-border/60">
                {items.map((item) => {
                  const feedback = rowState[item.id];
                  const isReady = item.fulfilStatus === 'ready';
                  return (
                    <li
                      key={item.id}
                      className={`-mx-3 flex items-center justify-between gap-3 rounded-2xl px-3 py-3.5 transition-[opacity,transform,background-color] duration-200 ease-[cubic-bezier(0.2,0,0,1)] motion-reduce:transform-none ${
                        feedback === 'exiting'
                          ? 'pointer-events-none translate-x-4 opacity-0'
                          : feedback === 'ready'
                            ? 'bg-emerald-500/10'
                            : 'hover:bg-muted/45'
                      }`}
                    >
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-semibold text-foreground" title={item.productName}>
                          <span className="tabular-nums">{formatNumber(item.quantity, locale)}×</span> {item.productName}
                        </p>
                        <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-muted-foreground">
                          <span className="inline-flex items-center gap-1 font-medium text-foreground/85">
                            {isReady ? (
                              <BagCheckIcon size={13} className="shrink-0 text-primary dark:text-secondary-foreground" aria-hidden="true" />
                            ) : (
                              <ClockCircleIcon size={13} className="shrink-0 text-muted-foreground" aria-hidden="true" />
                            )}
                            <span className="font-mono">{item.orderReference}</span>
                          </span>
                          <span className="truncate">{item.outletName}</span>
                          <span className="shrink-0 tabular-nums">{formatDate(item.createdAt, locale, { timeZone: 'Asia/Kuala_Lumpur' })}</span>
                        </div>
                      </div>
                      <OrderQuickAction
                        vendorId={vendorId}
                        itemId={item.id}
                        status={item.fulfilStatus}
                        orderStatus={item.orderStatus}
                        fulfilmentContext={item}
                        confirmReady={false}
                        onSuccess={(nextStatus) => handleItemSuccess(item.id, nextStatus)}
                      />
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
              href="/vendor/orders"
              onClick={() => handleOpenChange(false)}
              className="group inline-flex min-h-10 w-full items-center justify-center gap-2 rounded-full bg-secondary/85 px-4 text-sm font-semibold text-primary transition-[background-color,box-shadow,transform] duration-150 ease-[cubic-bezier(0.2,0,0,1)] hover:bg-secondary hover:shadow-[0_4px_14px_-6px_rgba(1,0,102,0.18)] active:scale-[0.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-card motion-reduce:transform-none dark:bg-secondary dark:text-secondary-foreground dark:hover:bg-secondary/80 dark:shadow-none"
            >
              {t('ui.dashboard.viewOrders')}
              <ArrowRightIcon size={14} className="transition-transform duration-150 ease-[cubic-bezier(0.2,0,0,1)] group-hover:translate-x-0.5 motion-reduce:transform-none" aria-hidden="true" />
            </Link>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
