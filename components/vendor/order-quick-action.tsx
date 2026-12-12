'use client';

import { useState } from 'react';
import Link from 'next/link';
import { CheckCircleIcon } from '@solar-icons/react/linear/check-circle';
import { QrCodeIcon } from '@solar-icons/react/linear/qr-code';
import { RefreshIcon } from '@solar-icons/react/linear/refresh';
import { useRouter } from 'next/navigation';
import { useActionFeedback } from '@/components/providers/action-feedback';
import ActionConfirmationDialog from '@/components/vendor/action-confirmation-dialog';
import { useTranslation } from 'react-i18next';
import {
  getItemFulfilmentAction,
  requiresFulfilmentConfirmation,
  requiresQrScanBeforeFulfilment,
  type FulfilmentContext,
} from '@/lib/vendor/order-actions';

/** `confirmReady={false}` skips the dialog for the low-risk "mark ready" step (quick panels); fulfilment always confirms. */
export default function OrderQuickAction({ vendorId, itemId, status, orderStatus, fulfilmentContext, confirmReady = true, onSuccess }: { vendorId: string; itemId: string; status: string; orderStatus: string; fulfilmentContext?: FulfilmentContext; confirmReady?: boolean; onSuccess?: (nextStatus: 'ready' | 'fulfilled') => void }) {
  const router = useRouter();
  const { showFeedback } = useActionFeedback();
  const { t } = useTranslation('vendor');
  const [loading, setLoading] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const nextStatus = getItemFulfilmentAction(orderStatus, status, fulfilmentContext);
  if (!nextStatus) {
    if (requiresQrScanBeforeFulfilment(orderStatus, status, fulfilmentContext)) {
      return (
        <Link
          href="/vendor/scanner"
          aria-label={t('ui.orders.scanToFulfil')}
          className="group inline-flex min-h-9 shrink-0 items-center justify-center gap-1.5 rounded-full bg-secondary/90 px-3.5 py-1.5 text-xs font-semibold text-primary shadow-[0_1px_2px_rgba(1,0,102,0.05)] transition-[background-color,color,box-shadow,transform] duration-150 ease-[cubic-bezier(0.2,0,0,1)] hover:bg-primary/[0.14] hover:shadow-[0_4px_12px_-4px_rgba(1,0,102,0.18)] active:scale-[0.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-card motion-reduce:transform-none dark:bg-secondary dark:text-secondary-foreground dark:shadow-none dark:hover:bg-primary/25"
        >
          <QrCodeIcon size={14} className="shrink-0" aria-hidden="true" />
          <span>{t('ui.orders.scanToFulfil')}</span>
        </Link>
      );
    }
    return <span className="text-xs text-muted-foreground">{t('order.noAction')}</span>;
  }

  async function updateStatus() {
    setLoading(true);
    const response = await fetch(`/api/vendors/${vendorId}/orders/${itemId}/fulfil`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ status: nextStatus }),
    });
    setLoading(false);
    if (response.ok) {
      if (nextStatus === 'ready' || nextStatus === 'fulfilled') onSuccess?.(nextStatus);
      showFeedback('success', nextStatus === 'ready' ? t('order.itemMarkedReady') : t('order.itemFulfilled'));
      router.refresh();
    } else {
      const payload = await response.json().catch(() => ({}));
      showFeedback('error', payload.error?.message || t('order.updateFailed'));
    }
  }

  const actionLabel = nextStatus === 'ready' ? t('order.markReady') : t('order.fulfil');
  const description = nextStatus === 'ready' ? t('ui.orders.confirmItemMarkReadyDescription') : t('ui.orders.confirmItemFulfilDescription');
  const toneClass =
    nextStatus === 'fulfilled'
      ? 'bg-emerald-500/12 text-emerald-700 hover:bg-emerald-500/20 hover:shadow-[0_4px_12px_-4px_rgba(16,185,129,0.24)] dark:bg-emerald-500/15 dark:text-emerald-300 dark:hover:bg-emerald-500/25'
      : 'bg-secondary/90 text-primary hover:bg-primary/[0.14] hover:shadow-[0_4px_12px_-4px_rgba(1,0,102,0.18)] dark:bg-secondary dark:text-secondary-foreground dark:hover:bg-primary/25';

  return <>
    <button
      type="button"
      onClick={() => { if (requiresFulfilmentConfirmation(nextStatus, confirmReady)) setConfirmOpen(true); else void updateStatus(); }}
      disabled={loading}
      aria-label={actionLabel}
      aria-busy={loading}
      className={`group relative inline-flex min-h-9 shrink-0 cursor-pointer items-center justify-center rounded-full px-3.5 py-1.5 text-xs font-semibold shadow-[0_1px_2px_rgba(1,0,102,0.05)] transition-[background-color,color,box-shadow,transform,opacity] duration-150 ease-[cubic-bezier(0.2,0,0,1)] active:scale-[0.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-card disabled:cursor-not-allowed disabled:opacity-70 motion-reduce:transform-none dark:shadow-none ${toneClass}`}
    >
      <span className={`inline-flex items-center gap-1.5 transition-opacity duration-150 ${loading ? 'opacity-0' : 'opacity-100'}`}>
        <CheckCircleIcon size={14} className="shrink-0 transition-transform duration-150 ease-[cubic-bezier(0.2,0,0,1)] group-hover:scale-110 motion-reduce:transform-none" aria-hidden="true" />
        <span>{actionLabel}</span>
      </span>
      {loading && (
        <span className="absolute inset-0 flex items-center justify-center" aria-hidden="true">
          <RefreshIcon size={14} className="animate-spin motion-reduce:animate-none" />
        </span>
      )}
    </button>
    <ActionConfirmationDialog open={confirmOpen} title={nextStatus === 'ready' ? t('ui.orders.confirmMarkReadyTitle') : t('ui.orders.confirmFulfilTitle')} description={description} confirmLabel={actionLabel} busy={loading} onCancel={() => { if (!loading) setConfirmOpen(false); }} onConfirm={() => { setConfirmOpen(false); void updateStatus(); }} />
  </>;
}
