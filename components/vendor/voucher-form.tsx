'use client';
// P2 — Member 2: Voucher creation form (B3)

import { useState, useEffect, type ReactNode } from 'react';
import { CloseIcon } from '@solar-icons/react/linear/close';
import { StarsMinimalisticIcon } from '@solar-icons/react/linear/stars-minimalistic';
import { useForm } from 'react-hook-form';
import { vendorFormResolver } from '@/lib/validation/form-messages';
import { z } from 'zod';
import { voucherCreateSchema } from '@/lib/validation/vendor-schemas';
import { Button } from '@/components/ui/button';
import { useActionFeedback } from '@/components/providers/action-feedback';
import { fetchAllPages } from '@/lib/export-csv';
import { localDateTimeToIso, optionalNumber, optionalSelect } from '@/lib/vendor/voucher-form-values';
import ActionConfirmationDialog from '@/components/vendor/action-confirmation-dialog';
import { useTranslation } from 'react-i18next';
import { formatMYR, formatNumber } from '@/lib/i18n/format';
import { DEFAULT_LOCALE, isAppLocale } from '@/lib/i18n/locale';
import { getMalaysiaDateTimeRangeDefaults } from '@/lib/datetime/date-input';
import { requestErrorMessage } from '@/lib/request-error-message';

interface Props {
  vendorId: string;
  initialOutletId?: string;
  isOutletManager?: boolean;
  embedded?: boolean;
  onSuccess?: () => void;
  onClose?: () => void;
}

type VoucherFormInput = z.input<typeof voucherCreateSchema>;
type VoucherFormData = z.output<typeof voucherCreateSchema>;

const controlBaseClass =
  'h-10 w-full rounded-lg border border-input bg-card px-3 text-sm text-foreground outline-none transition-[border-color,box-shadow] duration-150 placeholder:text-muted-foreground/75 hover:border-border focus-visible:border-primary focus-visible:ring-[3px] focus-visible:ring-primary/12 aria-invalid:border-destructive aria-invalid:focus-visible:ring-destructive/15 dark:border-border dark:hover:border-primary/40';

function SectionTitle({ children }: { children: ReactNode }) {
  return (
    <h3 className="text-[11px] font-semibold uppercase tracking-[0.07em] text-muted-foreground">
      {children}
    </h3>
  );
}

function FieldLabel({
  children,
  required = false,
  htmlFor,
}: {
  children: ReactNode;
  required?: boolean;
  htmlFor?: string;
}) {
  return (
    <label htmlFor={htmlFor} className="mb-1.5 block text-[13px] font-medium text-foreground">
      {children}
      {required && <span className="ml-0.5 text-destructive/80" aria-hidden="true">*</span>}
    </label>
  );
}

function FieldError({ message }: { message?: string }) {
  if (!message) return null;
  return <p className="mt-1.5 text-xs text-destructive" role="alert">{message}</p>;
}

export default function VoucherForm({
  vendorId,
  initialOutletId,
  isOutletManager = false,
  embedded = false,
  onSuccess,
  onClose,
}: Props) {
  const { showFeedback } = useActionFeedback();
  const { t, i18n } = useTranslation('vendor');
  const locale = isAppLocale(i18n.resolvedLanguage) ? i18n.resolvedLanguage : DEFAULT_LOCALE;
  const [serverError, setServerError] = useState<string | null>(null);
  const [outlets, setOutlets] = useState<{ id: string; name: string }[]>([]);
  const [products, setProducts] = useState<{ id: string; name: string }[]>([]);
  const [generatingCode, setGeneratingCode] = useState(false);
  const [pendingData, setPendingData] = useState<VoucherFormData | null>(null);
  const [confirming, setConfirming] = useState(false);
  const validityDefaults = getMalaysiaDateTimeRangeDefaults();
  const { register, handleSubmit, watch, setValue, setError, formState: { errors, isSubmitting } } = useForm<VoucherFormInput, unknown, VoucherFormData>({
    resolver: vendorFormResolver(voucherCreateSchema, t),
    defaultValues: {
      voucherType: 'fixed',
      minSpend: undefined,
      redemptionMode: 'online',
      isClaimable: true,
      validFrom: validityDefaults.from,
      validUntil: validityDefaults.to,
      ...(initialOutletId ? { outletId: initialOutletId } : {}),
    },
  });

  function fieldError(field: keyof VoucherFormInput) {
    const message = errors[field]?.message;
    return typeof message === 'string' ? message : undefined;
  }

  function controlClass(field: keyof VoucherFormInput, extra = '') {
    return `${controlBaseClass} ${fieldError(field) ? 'border-destructive focus-visible:ring-destructive/15' : ''} ${extra}`.trim();
  }

  useEffect(() => {
    Promise.all([
      fetch(`/api/vendors/${vendorId}/outlets?page=1&pageSize=100&sort=name`, { cache: 'no-store' }),
      fetchAllPages<{ id: string; name: string }>(`/api/vendors/${vendorId}/products`, new URLSearchParams({ view: 'listing_metadata', status: 'active', sort: 'name' })),
    ]).then(async ([outletResponse, activeProducts]) => {
      const outletPayload = await outletResponse.json();
      if (!outletResponse.ok) throw new Error(outletPayload.error?.message || t('ui.vouchers.loadOutletsFailed'));
      setOutlets(outletPayload.data?.items ?? []);
      setProducts(activeProducts);
    }).catch((error) => setServerError(error instanceof Error && error.message !== 'export_failed' ? error.message : t('ui.vouchers.loadOptionsFailed')));
  }, [t, vendorId]);

  const choosesOutlet = isOutletManager && outlets.length > 1;
  const presetOutletId = initialOutletId ?? (isOutletManager && outlets.length === 1 ? outlets[0].id : undefined);

  useEffect(() => {
    // The owner's select shows "All outlets" when its value is set before the outlet options exist.
    if (presetOutletId && (isOutletManager || outlets.length)) setValue('outletId', presetOutletId, { shouldValidate: true });
  }, [isOutletManager, outlets, presetOutletId, setValue]);

  async function generateCode() {
    setGeneratingCode(true);
    try {
      const response = await fetch(`/api/vendors/${vendorId}/vouchers/generate-code`, { method: 'POST' });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error?.message || t('voucher.form.generateCodeFailed'));
      setValue('code', payload.data.code, { shouldDirty: true, shouldValidate: true });
      showFeedback('success', t('voucher.form.codeGenerated'));
    } catch (error) {
      const message = requestErrorMessage(error, t('voucher.form.generateCodeFailed'));
      setServerError(message);
      showFeedback('error', message);
    } finally {
      setGeneratingCode(false);
    }
  }

  async function submitVoucher(data: VoucherFormData) {
    setConfirming(true);
    setServerError(null);
    try {
      const payload = {
        ...data,
        validFrom: data.validFrom ? new Date(data.validFrom).toISOString() : undefined,
        validUntil: data.validUntil ? new Date(data.validUntil).toISOString() : undefined,
      };
      const res = await fetch(`/api/vendors/${vendorId}/vouchers`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });

      const result = await res.json();
      if (!res.ok) {
        const message = result.error?.message ?? t('voucher.form.saveFailed');
        const fieldErrors = result.error?.details?.fieldErrors as Record<string, string[]> | undefined;
        Object.entries(fieldErrors ?? {}).forEach(([field, messages]) => {
          if (field in errors || field in { code: true, name: true, voucherType: true, discountValue: true, minSpend: true, maxUses: true, perCustomerLimit: true, validFrom: true, validUntil: true, redemptionMode: true, outletId: true, productId: true, buyQuantity: true, freeQuantity: true }) {
            setError(field as keyof VoucherFormInput, { type: 'server', message: messages[0] });
          }
        });
        if (result.error?.code === 'CODE_TAKEN') setError('code', { type: 'server', message });
        setServerError(message);
        showFeedback('error', message);
        // Close the confirmation so the message and the field it names are visible.
        setPendingData(null);
        return;
      }
      showFeedback('success', t(isOutletManager ? 'ui.vouchers.awaitingVendorApproval' : 'voucher.form.created'));
      setPendingData(null);
      onSuccess?.();
    } catch {
      setPendingData(null);
      setServerError(t('voucher.form.network'));
      showFeedback('error', t('voucher.form.saveRetry'));
    } finally {
      setConfirming(false);
    }
  }

  function onSubmit(data: VoucherFormData) {
    if (isOutletManager && !data.outletId) {
      setError('outletId', { type: 'required', message: t('voucher.form.outletRequired') }, { shouldFocus: true });
      onInvalid();
      return;
    }
    setPendingData(data);
  }

  function onInvalid() {
    setServerError(t('voucher.form.fixFields'));
    showFeedback('error', t('voucher.form.fixFields'));
  }

  // "Fix the highlighted fields" is out of date once nothing is highlighted any more.
  const visibleError = serverError === t('voucher.form.fixFields') && Object.keys(errors).length === 0 ? null : serverError;
  // eslint-disable-next-line react-hooks/incompatible-library
  const voucherType = watch('voucherType');
  const discountValue = watch('discountValue');
  const buyQuantity = watch('buyQuantity');
  const freeQuantity = watch('freeQuantity');
  const minSpend = watch('minSpend');
  const maxUses = watch('maxUses');
  const perCustomerLimit = watch('perCustomerLimit');
  const selectedOutlet = watch('outletId');
  const selectedValidFrom = watch('validFrom');
  const redemptionMode = watch('redemptionMode');

  const numericDiscount = Number(discountValue);
  const numericMinSpend = Number(minSpend);
  const hasMinSpend = Number.isFinite(numericMinSpend) && numericMinSpend > 0;
  const assignedOutletName = outlets.find((outlet) => outlet.id === (selectedOutlet || presetOutletId))?.name;

  const discountHighlight = voucherType === 'bogo'
    ? (Number(buyQuantity) > 0 && Number(freeQuantity) > 0
      ? t('voucher.form.buyGet', { buy: Number(buyQuantity), free: Number(freeQuantity) })
      : t('voucher.form.buyXGetY'))
    : Number.isFinite(numericDiscount) && numericDiscount > 0
      ? voucherType === 'percent'
        ? t('voucher.form.percentOff', { value: formatNumber(numericDiscount, locale) })
        : t('voucher.form.amountOff', { value: formatMYR(numericDiscount, locale, { minimumFractionDigits: 2 }) })
      : null;

  const summaryParts = [
    redemptionMode === 'both'
      ? t('voucher.form.onlineOrInStore')
      : redemptionMode === 'in_store'
        ? t('voucher.form.inStoreOnly')
        : t('voucher.form.onlineCheckout'),
    hasMinSpend
      ? t('voucher.form.summaryMinSpend', { amount: formatMYR(numericMinSpend, locale, { minimumFractionDigits: 2 }) })
      : t('voucher.form.noMinimum'),
    maxUses
      ? t('voucher.form.totalUses', { count: formatNumber(Number(maxUses), locale) })
      : t('voucher.form.unlimitedTotalUses'),
    perCustomerLimit
      ? t('voucher.form.perCustomer', { count: formatNumber(Number(perCustomerLimit), locale) })
      : null,
    selectedOutlet
      ? (assignedOutletName ?? t('voucher.form.outletRestricted'))
      : isOutletManager ? null : t('voucher.form.allOutlets'),
  ].filter(Boolean);

  const pendingSummary = pendingData
    ? `${pendingData.code} · ${pendingData.voucherType === 'bogo' ? t('voucher.form.buyGet', { buy: pendingData.buyQuantity, free: pendingData.freeQuantity }) : pendingData.voucherType === 'percent' ? t('voucher.form.percentOff', { value: formatNumber(Number(pendingData.discountValue || 0), locale) }) : t('voucher.form.amountOff', { value: formatMYR(Number(pendingData.discountValue || 0), locale, { minimumFractionDigits: 2 }) })}`
    : '';

  return (
    <form
      onSubmit={handleSubmit(onSubmit, onInvalid)}
      className={embedded ? 'flex min-h-0 flex-1 flex-col' : 'space-y-6'}
    >
      {!embedded && (
        <div className="flex items-center justify-between gap-4 border-b border-border pb-4">
          <div>
            <h2 className="text-lg font-bold tracking-[-0.015em] text-foreground">{t('voucher.form.create')}</h2>
            {isOutletManager && (
              <p className="mt-1 text-xs text-muted-foreground">
                {choosesOutlet ? t('voucher.form.chooseOutlet') : assignedOutletName ? `${t('voucher.form.assignedOutlet')} · ${assignedOutletName}` : t('voucher.form.assignedOutlet')}
              </p>
            )}
          </div>
          {onClose && (
            <button
              type="button"
              onClick={onClose}
              aria-label={t('actions.close')}
              className="vp-btn-secondary group inline-flex size-9 shrink-0 cursor-pointer items-center justify-center outline-none"
            >
              <CloseIcon size={17} className="transition-transform duration-150 group-hover:rotate-90 motion-reduce:transform-none" aria-hidden="true" />
            </button>
          )}
        </div>
      )}

      <div className={embedded ? 'min-h-0 flex-1 space-y-6 overflow-y-auto overscroll-contain px-5 py-5 sm:px-6' : 'space-y-6'}>
        {visibleError && (
          <div className="rounded-xl border border-destructive/25 bg-destructive/[0.06] px-4 py-3 text-sm text-destructive" role="alert">
            {visibleError}
          </div>
        )}

        <section className="space-y-4">
          <SectionTitle>{t('voucher.form.sections.basics')}</SectionTitle>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <FieldLabel required>{t('voucher.form.code')}</FieldLabel>
              <div className="relative">
                <input
                  {...register('code')}
                  aria-invalid={Boolean(fieldError('code'))}
                  aria-describedby={fieldError('code') ? 'voucher-code-error' : undefined}
                  className={controlClass('code', 'pr-20 font-mono uppercase tracking-[0.04em]')}
                  placeholder={t('voucher.form.exampleCode')}
                />
                <button
                  type="button"
                  disabled={generatingCode}
                  onClick={() => void generateCode()}
                  className="vp-btn-secondary absolute inset-y-1.5 right-1.5 inline-flex cursor-pointer items-center gap-1 px-2.5 text-xs font-semibold outline-none disabled:pointer-events-none disabled:opacity-50"
                >
                  <StarsMinimalisticIcon size={13} aria-hidden="true" />
                  <span>{generatingCode ? '…' : t('voucher.form.auto')}</span>
                </button>
              </div>
              <span id="voucher-code-error"><FieldError message={fieldError('code')} /></span>
            </div>

            <div>
              <FieldLabel required>{t('voucher.form.name')}</FieldLabel>
              <input
                {...register('name')}
                aria-invalid={Boolean(fieldError('name'))}
                className={controlClass('name')}
                placeholder={t('voucher.form.exampleName')}
              />
              <FieldError message={fieldError('name')} />
            </div>
          </div>

          <div>
            <FieldLabel>{t('strictMigration.redemptionModeRequired')}</FieldLabel>
            <select {...register('redemptionMode')} aria-invalid={Boolean(fieldError('redemptionMode'))} className={controlClass('redemptionMode')}>
              <option value="online">{t('voucher.form.onlineCheckout')}</option>
              <option value="both">{t('voucher.form.onlineOrInStore')}</option>
              <option value="in_store">{t('voucher.form.inStoreOnly')}</option>
            </select>
            <FieldError message={fieldError('redemptionMode')} />
          </div>
        </section>

        <section className="space-y-4 border-t border-border pt-5">
          <SectionTitle>{t('voucher.form.sections.discount')}</SectionTitle>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <FieldLabel required>{t('voucher.form.type')}</FieldLabel>
              <select {...register('voucherType')} aria-invalid={Boolean(fieldError('voucherType'))} className={controlClass('voucherType')}>
                <option value="fixed">{t('voucher.form.fixedAmount')}</option>
                <option value="percent">{t('voucher.form.percentage')}</option>
                <option value="bogo">{t('voucher.form.buyXGetY')}</option>
              </select>
              <FieldError message={fieldError('voucherType')} />
            </div>

            <div className={voucherType === 'bogo' ? 'hidden' : ''}>
              <FieldLabel required>{t('voucher.form.discountValue')}</FieldLabel>
              <div className="relative">
                {voucherType === 'fixed' && (
                  <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-xs font-semibold text-muted-foreground" aria-hidden="true">
                    {t('voucher.form.currencyPrefix')}
                  </span>
                )}
                <input
                  {...register('discountValue', { setValueAs: optionalNumber })}
                  aria-invalid={Boolean(fieldError('discountValue'))}
                  className={controlClass('discountValue', voucherType === 'fixed' ? 'pl-10 tabular-nums' : 'pr-9 tabular-nums')}
                  type="number"
                  step="0.01"
                  placeholder={voucherType === 'fixed' ? '0.00' : '10'}
                />
                {voucherType === 'percent' && (
                  <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-xs font-semibold text-muted-foreground" aria-hidden="true">
                    %
                  </span>
                )}
              </div>
              <FieldError message={fieldError('discountValue')} />
            </div>
          </div>

          {voucherType === 'bogo' && (
            <div className="space-y-3">
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <FieldLabel required>{t('voucher.form.buyQuantity')}</FieldLabel>
                  <input
                    {...register('buyQuantity', { setValueAs: optionalNumber })}
                    aria-invalid={Boolean(fieldError('buyQuantity'))}
                    className={controlClass('buyQuantity', 'tabular-nums')}
                    type="number"
                    min="1"
                    placeholder="1"
                  />
                  <FieldError message={fieldError('buyQuantity')} />
                </div>
                <div>
                  <FieldLabel required>{t('voucher.form.freeQuantity')}</FieldLabel>
                  <input
                    {...register('freeQuantity', { setValueAs: optionalNumber })}
                    aria-invalid={Boolean(fieldError('freeQuantity'))}
                    className={controlClass('freeQuantity', 'tabular-nums')}
                    type="number"
                    min="1"
                    placeholder="1"
                  />
                  <FieldError message={fieldError('freeQuantity')} />
                </div>
              </div>
              <p className="text-xs leading-5 text-muted-foreground">{t('voucher.form.bogoExample')}</p>
            </div>
          )}

          <div>
            <FieldLabel required={voucherType === 'bogo'}>
              {t('voucher.form.applicableProduct')}{voucherType === 'bogo' ? '' : ` ${t('voucher.form.optional')}`}
            </FieldLabel>
            <select {...register('productId', { setValueAs: optionalSelect })} aria-invalid={Boolean(fieldError('productId'))} className={controlClass('productId')}>
              <option value="">{t('voucher.form.allProducts')}</option>
              {products.map((product) => <option key={product.id} value={product.id}>{product.name}</option>)}
            </select>
            <FieldError message={fieldError('productId')} />
          </div>
        </section>

        <section className="space-y-4 border-t border-border pt-5">
          <SectionTitle>{t('voucher.form.sections.limits')}</SectionTitle>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <div>
              <FieldLabel>{t('voucher.form.minSpend')}</FieldLabel>
              <div className="relative">
                <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-xs font-semibold text-muted-foreground" aria-hidden="true">
                  {t('voucher.form.currencyPrefix')}
                </span>
                <input
                  {...register('minSpend', { setValueAs: optionalNumber })}
                  aria-invalid={Boolean(fieldError('minSpend'))}
                  className={controlClass('minSpend', 'pl-10 tabular-nums')}
                  type="number"
                  step="0.01"
                  min="0"
                  placeholder={t('voucher.form.noMinimum')}
                />
              </div>
              <FieldError message={fieldError('minSpend')} />
            </div>

            <div>
              <FieldLabel>{t('voucher.form.maxUses')}</FieldLabel>
              <input
                {...register('maxUses', { setValueAs: optionalNumber })}
                aria-invalid={Boolean(fieldError('maxUses'))}
                className={controlClass('maxUses', 'tabular-nums')}
                type="number"
                min="1"
                placeholder={t('voucher.form.unlimited')}
              />
              <FieldError message={fieldError('maxUses')} />
            </div>

            <div>
              <FieldLabel>{t('voucher.form.perCustomerLimit')}</FieldLabel>
              <input
                {...register('perCustomerLimit', { setValueAs: optionalNumber })}
                aria-invalid={Boolean(fieldError('perCustomerLimit'))}
                className={controlClass('perCustomerLimit', 'tabular-nums')}
                type="number"
                min="1"
                placeholder={t('voucher.form.unlimited')}
              />
              <FieldError message={fieldError('perCustomerLimit')} />
            </div>
          </div>
        </section>

        <section className="space-y-4 border-t border-border pt-5">
          <SectionTitle>{t('voucher.form.sections.validity')}</SectionTitle>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <FieldLabel>{t('voucher.form.validFrom')}</FieldLabel>
              <input
                {...register('validFrom', { setValueAs: localDateTimeToIso })}
                aria-invalid={Boolean(fieldError('validFrom'))}
                className={controlClass('validFrom', 'tabular-nums')}
                type="datetime-local"
              />
              <FieldError message={fieldError('validFrom')} />
            </div>
            <div>
              <FieldLabel>{t('voucher.form.validUntil')}</FieldLabel>
              <input
                {...register('validUntil', { setValueAs: localDateTimeToIso })}
                aria-invalid={Boolean(fieldError('validUntil'))}
                className={controlClass('validUntil', 'tabular-nums')}
                type="datetime-local"
                min={selectedValidFrom || undefined}
              />
              <FieldError message={fieldError('validUntil')} />
            </div>
          </div>
        </section>

        {isOutletManager && !choosesOutlet ? (
          <div>
            <input
              type="hidden"
              aria-label={t('voucher.form.assignedOutlet')}
              {...register('outletId', { setValueAs: optionalSelect })}
              value={presetOutletId ?? ''}
              readOnly
            />
            <FieldError message={fieldError('outletId')} />
          </div>
        ) : (
          <section className="space-y-4 border-t border-border pt-5">
            <SectionTitle>{t('voucher.form.sections.where')}</SectionTitle>
            <div>
              <FieldLabel htmlFor="voucher-outlet" required={choosesOutlet}>{t(choosesOutlet ? 'voucher.csv.outlet' : 'strictMigration.specificOutletOptional')}</FieldLabel>
              <select id="voucher-outlet" {...register('outletId', { setValueAs: optionalSelect })} aria-required={choosesOutlet} aria-invalid={Boolean(fieldError('outletId'))} className={controlClass('outletId')}>
                <option value="">{t(choosesOutlet ? 'voucher.form.chooseOutlet' : 'voucher.form.allOutlets')}</option>
                {outlets.map((outlet) => <option key={outlet.id} value={outlet.id}>{outlet.name}</option>)}
              </select>
              <FieldError message={fieldError('outletId')} />
            </div>
          </section>
        )}
      </div>

      <div className={embedded ? 'shrink-0 border-t border-border bg-card px-5 py-4 sm:px-6' : 'border-t border-border pt-4'}>
        <p className="mb-3.5 text-xs leading-5 text-muted-foreground" aria-live="polite">
          {discountHighlight && (
            <>
              <span className="font-semibold tabular-nums text-primary">{discountHighlight}</span>
              <span className="mx-1.5 text-muted-foreground/60" aria-hidden="true">·</span>
            </>
          )}
          <span>{summaryParts.join(' · ')}</span>
        </p>

        <div className="flex items-center justify-end gap-2.5">
          {onClose && (
            <Button type="button" variant="outline" onClick={onClose} className="min-h-10 px-4 text-sm font-semibold">
              {t('actions.cancel')}
            </Button>
          )}
          <Button type="submit" disabled={isSubmitting} className="min-h-10 px-5 text-sm font-semibold">
            {isSubmitting ? t('actions.saving') : t('voucher.form.create')}
          </Button>
        </div>
      </div>

      <ActionConfirmationDialog
        open={Boolean(pendingData)}
        title={t('voucher.form.confirmTitle')}
        description={`${pendingSummary}. ${t(isOutletManager ? 'ui.vouchers.awaitingVendorApproval' : 'voucher.form.confirmDescription')}`}
        confirmLabel={t(isOutletManager ? 'voucher.form.submitForReview' : 'voucher.form.create')}
        tone="primary"
        busy={confirming}
        onCancel={() => { if (!confirming) setPendingData(null); }}
        onConfirm={() => { if (pendingData) void submitVoucher(pendingData); }}
      />
    </form>
  );
}
