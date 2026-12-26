'use client';

import { useState, type ReactNode } from 'react';
import { AltArrowRightIcon } from '@solar-icons/react/linear/alt-arrow-right';
import { CheckCircleIcon } from '@solar-icons/react/linear/check-circle';
import { ClockCircleIcon } from '@solar-icons/react/linear/clock-circle';
import { CloseCircleIcon } from '@solar-icons/react/linear/close-circle';
import { ShieldWarningIcon } from '@solar-icons/react/linear/shield-warning';
import { UnderlineTabs } from '@/components/vendor/vendor-primitives';
import { useTranslation } from 'react-i18next';
import { localizeVendorFallback } from '@/lib/vendor/localize-fallback';
import { formatDate, formatMYR, formatNumber } from '@/lib/i18n/format';
import { DEFAULT_LOCALE, isAppLocale } from '@/lib/i18n/locale';
import CenteredDetailModal from '@/components/ui/centered-detail-modal';
import CompactThumbnail from '@/components/vendor/compact-thumbnail';
import { VendorMobileRecordCard } from '@/components/vendor/mobile-record-card';
import type { DashboardPaymentSummary } from '@/lib/vendor/dashboard-metrics';
import type { TFunction } from 'i18next';

export interface RecentItem { id: string; product_name: string; quantity: number; line_total: number; fulfil_status: string; outlet_name: string; outlet_id?: string; outlet_location?: string }
export interface RecentOrder { order_id: string; display_id?: string | null; created_at: string; product_name: string; productType?: string | null; coverUrl?: string | null; outlet_name: string; outlet_id?: string; outlet_location?: string; order_total: number; order_amount: number; quantity: number; item_count: number; fulfil_status: string; order_status: string; payment: DashboardPaymentSummary; items: RecentItem[] }

function paymentStatusTranslationKey(status: string) {
  if (['succeeded', 'pending', 'failed', 'processing', 'mixed', 'not_recorded', 'refunded', 'cancelled'].includes(status)) return status;
  return 'other';
}

function paymentSourceLabel(t: TFunction<'vendor'>, payment: DashboardPaymentSummary) {
  const mode = t(`transactions.paymentModes.${payment.mode}`);
  if (payment.mode === 'demo' && payment.provider === 'demo') return mode;
  if (payment.mode === 'mixed' || payment.mode === 'unknown') return mode;
  return t('transactions.paymentDetails', { provider: t(`transactions.paymentProviders.${payment.provider}`), mode });
}

type OrderTab = 'all' | 'pending' | 'unverified' | 'fulfilled';

type PaymentState = 'paid' | 'failed' | 'refunded' | 'cancelled' | 'unverified';

/** Money given back or an order that was never paid is settled, not waiting to be verified. */
function paymentState(order: RecentOrder): PaymentState {
  if (order.order_status === 'refunded' || order.payment.status === 'refunded') return 'refunded';
  if (order.payment.status === 'succeeded') return 'paid';
  if (order.payment.status === 'failed') return 'failed';
  if (order.payment.status === 'cancelled' || order.order_status === 'cancelled') return 'cancelled';
  return 'unverified';
}

const PAYMENT_STATE_KEY: Record<PaymentState, string> = {
  paid: 'ui.dashboard.home.orders.paid',
  failed: 'transactions.paymentStatuses.failed',
  refunded: 'ui.status.refunded',
  cancelled: 'ui.status.cancelled',
  unverified: 'ui.dashboard.home.orders.unverified',
};

function PaymentGlyph({ state, size }: { state: PaymentState; size: number }) {
  if (state === 'failed') return <CloseCircleIcon size={size} className="shrink-0 text-red-600 dark:text-red-400" aria-hidden="true" />;
  if (state === 'unverified') return <ShieldWarningIcon size={size} className="shrink-0 text-amber-700 dark:text-amber-300" aria-hidden="true" />;
  if (state === 'cancelled') return <CloseCircleIcon size={size} className="shrink-0 text-muted-foreground" aria-hidden="true" />;
  return <CheckCircleIcon size={size} className="shrink-0 text-muted-foreground" aria-hidden="true" />;
}

function matchesTab(order: RecentOrder, tab: OrderTab) {
  if (tab === 'pending') return order.fulfil_status === 'pending' || order.fulfil_status === 'ready';
  if (tab === 'unverified') return ['unverified', 'failed'].includes(paymentState(order));
  if (tab === 'fulfilled') return order.fulfil_status === 'fulfilled';
  return true;
}

function FulfilmentGlyph({ status }: { status: string }) {
  if (status === 'fulfilled') return <CheckCircleIcon size={14} className="shrink-0 text-muted-foreground" aria-hidden="true" />;
  if (status === 'cancelled') return <CloseCircleIcon size={14} className="shrink-0 text-muted-foreground" aria-hidden="true" />;
  return <ClockCircleIcon size={14} className="shrink-0 text-muted-foreground" aria-hidden="true" />;
}

function fulfilmentLabelKey(status: string) {
  if (status === 'fulfilled') return 'ui.dashboard.home.orders.fulfilled';
  if (status === 'cancelled') return 'ui.dashboard.home.orders.cancelled';
  return 'ui.dashboard.home.orders.pending';
}

export default function RecentTransactions({ items: rawItems, title }: { items: RecentOrder[]; title?: ReactNode }) {
  const { t, i18n } = useTranslation('vendor');
  const items = rawItems.map((order) => ({ ...order, outlet_name: localizeVendorFallback(order.outlet_name, t), items: order.items.map((line) => ({ ...line, outlet_name: localizeVendorFallback(line.outlet_name, t) })) }));
  const locale = isAppLocale(i18n.resolvedLanguage) ? i18n.resolvedLanguage : DEFAULT_LOCALE;
  const [selected, setSelected] = useState<RecentOrder | null>(null);
  const [tab, setTab] = useState<OrderTab>('all');
  const tabs: OrderTab[] = ['all', 'pending', 'unverified', 'fulfilled'];
  const visible = items.filter((item) => matchesTab(item, tab));
  const productSummary = (item: RecentOrder) => item.item_count > 1
    ? t('transactions.productAndMore', { name: item.product_name, count: item.item_count - 1 })
    : item.product_name;
  const reference = (item: RecentOrder) => item.display_id || `#${item.order_id.slice(0, 8)}`;

  return <>
    <style>{`@keyframes rt-fade-in{from{opacity:0}to{opacity:1}}@keyframes rt-modal-in{from{opacity:0;transform:translate3d(0,8px,0) scale(0.98)}to{opacity:1;transform:translate3d(0,0,0) scale(1)}}`}</style>
    <div className={`${items.length ? 'mb-3' : 'mb-2'} flex min-h-10 flex-wrap items-center justify-between gap-3`}>
      {title}
      {items.length > 0 && (
        <UnderlineTabs
          ariaLabel={t('ui.dashboard.home.orders.title')}
          size="sm"
          borderless
          value={tab}
          onChange={setTab}
          options={tabs.map((value) => ({
            value,
            label: t(`ui.dashboard.home.orders.${value}`),
            count: items.filter((item) => matchesTab(item, value)).length,
          }))}
        />
      )}
    </div>
    {items.length === 0 ? (
      <div className="py-10 text-center text-sm text-muted-foreground">{t('transactions.empty')}</div>
    ) : (
      <div key={tab} className="vp-panel-enter">
        <div data-mobile-recent-orders-list className="grid gap-3 py-2 sm:grid-cols-2 xl:hidden">
          {visible.length === 0 ? (
            <p className="col-span-full py-8 text-center text-sm text-muted-foreground">{t('ui.dashboard.home.orders.empty')}</p>
          ) : visible.map((item) => {
            const isSelected = selected?.order_id === item.order_id;
            const payment = paymentState(item);
            const paymentLabel = t(PAYMENT_STATE_KEY[payment]);
            const sourceLabel = paymentSourceLabel(t, item.payment);
            return (
              <VendorMobileRecordCard
                key={item.order_id}
                onClick={() => setSelected(item)}
                className={isSelected ? 'border-primary/40 bg-primary/[0.03] dark:bg-primary/10' : undefined}
                header={
                  <div className="flex min-w-0 flex-1 items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="truncate font-mono text-sm font-semibold tabular-nums text-foreground">{reference(item)}</p>
                      <p className="mt-0.5 text-xs tabular-nums text-muted-foreground">{formatDate(item.created_at, locale)}</p>
                    </div>
                    <div className="shrink-0 text-right">
                      <p className="inline-flex items-center gap-1 text-xs font-medium text-foreground">
                        <PaymentGlyph state={payment} size={13} />
                        <span>{paymentLabel}</span>
                      </p>
                      {sourceLabel && sourceLabel !== paymentLabel && (
                        <p className="mt-0.5 text-[11px] text-muted-foreground">{sourceLabel}</p>
                      )}
                    </div>
                  </div>
                }
                footer={
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 text-xs font-medium text-foreground">
                      <FulfilmentGlyph status={item.fulfil_status} />
                      <span>{t(fulfilmentLabelKey(item.fulfil_status))}</span>
                    </span>
                    <div className="flex items-center gap-2">
                      <span className="text-sm font-semibold tabular-nums text-foreground">
                        {formatMYR(Number(item.order_amount), locale, { minimumFractionDigits: 2 })}
                      </span>
                      <AltArrowRightIcon size={15} className="text-muted-foreground" aria-hidden="true" />
                    </div>
                  </div>
                }
              >
                <div className="flex items-center gap-2.5 rounded-xl bg-[var(--vp-soft,#f3f4f6)] p-2.5 dark:bg-white/[0.04]">
                  <CompactThumbnail
                    src={item.coverUrl}
                    alt={item.product_name}
                    kind={item.productType === 'food' ? 'food' : ['activity', 'experience', 'service'].includes(item.productType ?? '') ? 'experience' : 'product'}
                    size="sm"
                  />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium text-foreground" title={productSummary(item)}>{productSummary(item)}</p>
                    <p className="mt-0.5 flex items-center gap-1.5 text-xs text-muted-foreground">
                      <span className="shrink-0">
                        {t('transactions.quantityAndLines', { quantity: formatNumber(item.quantity, locale), count: formatNumber(item.item_count, locale), lineLabel: t(item.item_count === 1 ? 'transactions.line' : 'transactions.lines') })}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span className="truncate">{item.outlet_name}</span>
                    </p>
                  </div>
                </div>
              </VendorMobileRecordCard>
            );
          })}
        </div>
        <div className="hidden overflow-x-auto xl:block">
        <table className="w-full min-w-[880px] text-left text-sm">
          <thead>
            <tr className="border-b border-border/60 text-[13px] text-muted-foreground">
              <th scope="col" className="py-2.5 pr-3 font-medium">{t('ui.dashboard.home.orders.order')}</th>
              <th scope="col" className="px-3 py-2.5 font-medium">{t('ui.dashboard.home.orders.date')}</th>
              <th scope="col" className="px-3 py-2.5 font-medium">{t('ui.dashboard.home.orders.items')}</th>
              <th scope="col" className="px-3 py-2.5 font-medium">{t('ui.dashboard.home.orders.outlet')}</th>
              <th scope="col" className="px-3 py-2.5 font-medium">{t('ui.dashboard.home.orders.payment')}</th>
              <th scope="col" className="px-3 py-2.5 font-medium">{t('transactions.fulfilment')}</th>
              <th scope="col" className="px-3 py-2.5 text-right font-medium">{t('ui.dashboard.home.orders.total')}</th>
              <th scope="col" className="w-11 py-2.5"><span className="sr-only">{t('transactions.action')}</span></th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border/60">
            {visible.map((item) => {
              const isSelected = selected?.order_id === item.order_id;
              const payment = paymentState(item);
              const paymentLabel = t(PAYMENT_STATE_KEY[payment]);
              const sourceLabel = paymentSourceLabel(t, item.payment);
              return (
                <tr
                  key={item.order_id}
                  onClick={() => setSelected(item)}
                  className={`group cursor-pointer transition-colors duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] has-[button:focus-visible]:bg-muted/50 ${isSelected ? 'bg-secondary/50' : 'hover:bg-muted/45'}`}
                >
                  <td className="py-3 pr-3 font-mono text-[13px] font-semibold text-foreground">{reference(item)}</td>
                  <td className="whitespace-nowrap px-3 py-3 tabular-nums text-muted-foreground">{formatDate(item.created_at, locale)}</td>
                  <td className="px-3 py-3">
                    <div className="flex min-w-0 items-center gap-3">
                      <CompactThumbnail src={item.coverUrl} alt={item.product_name} kind={item.productType === 'food' ? 'food' : ['activity', 'experience', 'service'].includes(item.productType ?? '') ? 'experience' : 'product'} size="sm" />
                      <div className="min-w-0">
                        <p className="max-w-[16rem] truncate font-medium text-foreground" title={productSummary(item)}>{productSummary(item)}</p>
                        <p className="mt-0.5 text-xs text-muted-foreground">{t('transactions.quantityAndLines', { quantity: formatNumber(item.quantity, locale), count: formatNumber(item.item_count, locale), lineLabel: t(item.item_count === 1 ? 'transactions.line' : 'transactions.lines') })}</p>
                      </div>
                    </div>
                  </td>
                  <td className="px-3 py-3"><p className="max-w-[10rem] truncate text-foreground" title={item.outlet_name}>{item.outlet_name}</p></td>
                  <td className="px-3 py-3">
                    <p className="flex items-center gap-1.5 text-foreground">
                      <PaymentGlyph state={payment} size={14} />
                      {paymentLabel}
                    </p>
                    {sourceLabel && sourceLabel !== paymentLabel && <p className="mt-0.5 text-xs text-muted-foreground">{sourceLabel}</p>}
                  </td>
                  <td className="px-3 py-3"><p className="flex items-center gap-1.5 text-foreground"><FulfilmentGlyph status={item.fulfil_status} />{t(fulfilmentLabelKey(item.fulfil_status))}</p></td>
                  <td className="px-3 py-3 text-right">
                    <p className="font-semibold tabular-nums text-foreground">{formatMYR(Number(item.order_amount), locale, { minimumFractionDigits: 2 })}</p>
                    {Number(item.order_total) !== Number(item.order_amount) && <p className="mt-0.5 text-xs tabular-nums text-muted-foreground"><span>{t('transactions.itemsSubtotal')}</span> <span>{formatMYR(Number(item.order_total), locale, { minimumFractionDigits: 2 })}</span></p>}
                  </td>
                  <td className="py-3 text-right">
                    <button
                      type="button"
                      onClick={(event) => { event.stopPropagation(); setSelected(item); }}
                      aria-label={t('ui.dashboard.home.orders.openOrder', { order: reference(item) })}
                      className="inline-flex size-9 cursor-pointer items-center justify-center rounded-full text-muted-foreground transition-[color,background-color,transform] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] group-hover:bg-secondary/80 group-hover:text-primary hover:bg-secondary hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-card active:scale-[0.94] motion-reduce:transform-none dark:group-hover:bg-secondary dark:group-hover:text-secondary-foreground"
                    >
                      <AltArrowRightIcon size={16} className="transition-transform duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] group-hover:translate-x-1 motion-reduce:transform-none" aria-hidden="true" />
                    </button>
                  </td>
                </tr>
              );
            })}
            {!visible.length && <tr><td colSpan={8} className="py-8 text-center text-sm text-muted-foreground">{t('ui.dashboard.home.orders.empty')}</td></tr>}
          </tbody>
        </table>
        </div>
      </div>
    )}
    {selected && (
      <CenteredDetailModal
        eyebrow={t('transactions.recentOrder')}
        title={selected.display_id || `#${selected.order_id.slice(0, 8)}`}
        closeLabel={t('transactions.close')}
        onClose={() => setSelected(null)}
        overlayClassName="animate-[rt-fade-in_180ms_cubic-bezier(0.2,0,0,1)] motion-reduce:animate-none"
        className="rounded-[24px] border border-border animate-[rt-modal-in_200ms_cubic-bezier(0.2,0,0,1)] motion-reduce:animate-none"
      >
        <div className="mt-5 rounded-2xl bg-muted/50 p-4">
          <p className="flex flex-wrap gap-x-1.5 text-sm font-semibold text-foreground"><span>{t('transactions.paymentStatus')}</span><span>{t(`transactions.paymentStatuses.${paymentStatusTranslationKey(selected.payment.status)}`)}</span></p>
          <p className="mt-1 flex flex-wrap gap-x-1.5 text-sm text-muted-foreground"><span>{t('transactions.paymentSource')}</span><span>{paymentSourceLabel(t, selected.payment)}</span></p>
          <div className="mt-2.5 flex items-center gap-2 text-sm text-muted-foreground">
            <span>{t('transactions.fulfilment')}</span>
            <span className="inline-flex items-center gap-1.5 font-medium text-foreground">
              <FulfilmentGlyph status={selected.fulfil_status} />
              {t(fulfilmentLabelKey(selected.fulfil_status))}
            </span>
          </div>
        </div>
        <div className="mt-4 divide-y divide-border/60 rounded-2xl bg-muted/35 px-4">
          {selected.items.map((item) => (
            <div key={item.id} className="py-3.5">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="font-semibold text-foreground">{formatNumber(item.quantity, locale)}× {item.product_name}</p>
                  <p className="mt-1 text-xs text-muted-foreground">{item.outlet_name}</p>
                  {item.outlet_id && <p className="mt-1 font-mono text-xs text-muted-foreground">{t('strictMigration.outletMeta', { location: item.outlet_location, id: item.outlet_id.slice(0, 8).toUpperCase() })}</p>}
                </div>
                <p className="shrink-0 font-semibold tabular-nums text-foreground">{formatMYR(Number(item.line_total), locale, { minimumFractionDigits: 2 })}</p>
              </div>
              <div className="mt-2.5">
                <span className="inline-flex items-center gap-1.5 text-xs font-medium text-foreground">
                  <FulfilmentGlyph status={item.fulfil_status} />
                  {t(fulfilmentLabelKey(item.fulfil_status))}
                </span>
              </div>
            </div>
          ))}
        </div>
        <div className="mt-4 rounded-2xl bg-secondary/60 p-4 dark:bg-secondary/50">
          <p className="text-xs font-medium text-muted-foreground">{t('transactions.vendorTotal')}</p>
          <p className="mt-1 text-2xl font-semibold tabular-nums text-foreground">{formatMYR(Number(selected.order_amount), locale, { minimumFractionDigits: 2 })}</p>
          <p className="mt-2 flex flex-wrap gap-x-1.5 text-xs tabular-nums text-muted-foreground"><span>{t('transactions.itemsSubtotal')}</span><span>{formatMYR(Number(selected.order_total), locale, { minimumFractionDigits: 2 })}</span></p>
          <p className="mt-1.5 text-xs text-muted-foreground">{t('strictMigration.orderStatusValue', { status: i18n.exists(`ui.status.${selected.order_status}`, { ns: 'vendor' }) ? t(`ui.status.${selected.order_status}`) : selected.order_status })}</p>
        </div>
      </CenteredDetailModal>
    )}
  </>;
}
