'use client';
// P2 — Member 2: Booking slot creation/edit form (B3)

import { useEffect, useRef, useState } from 'react';
import { useForm } from 'react-hook-form';
import { vendorFormResolver } from '@/lib/validation/form-messages';
import { slotFormSchema, type SlotCreate, type SlotFormInput } from '@/lib/validation/vendor-schemas';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { useActionFeedback } from '@/components/providers/action-feedback';
import { useTranslation } from 'react-i18next';

interface Props {
  vendorId: string;
  outlets: { id: string; name: string }[];
  products: { id: string; name: string; outlet_id: string; outlet_ids?: string[]; requires_booking: boolean; status: string; default_capacity?: number | null }[];
  /** Listing the person came from, so it does not have to be chosen again. */
  initialProductId?: string;
  onSuccess?: () => void;
  onClose?: () => void;
}

const DEFAULT_CAPACITY = 10;
const SERVER_MESSAGE_KEYS: Record<string, string> = { SLOT_EXISTS: 'slotForm.alreadyExists', SLOT_IN_PAST: 'slotForm.inPast' };

export default function SlotForm({ vendorId, outlets, products, initialProductId, onSuccess, onClose }: Props) {
  const { t } = useTranslation('vendor');
  const { t: tCommon } = useTranslation('common');
  const { showFeedback } = useActionFeedback();
  const [serverError, setServerError] = useState<string | null>(null);

  const { register, handleSubmit, formState: { errors, isSubmitting }, watch, getValues, setValue } = useForm<SlotFormInput, unknown, SlotCreate>({
    resolver: vendorFormResolver(slotFormSchema, t),
    defaultValues: { capacity: DEFAULT_CAPACITY },
  });

  // eslint-disable-next-line react-hooks/incompatible-library
  const selectedOutletId = watch('outletId');
  const selectedStartsAt = watch('startsAt');

  const selectableProducts = products.filter((product) =>
    (product.outlet_ids?.includes(selectedOutletId) ?? product.outlet_id === selectedOutletId) && product.requires_booking && product.status === 'active',
  );
  const hasNoBookableProducts = Boolean(selectedOutletId) && selectableProducts.length === 0;

  const selectedProductId = watch('productId');
  const selectedCapacity = products.find((product) => product.id === selectedProductId)?.default_capacity;

  const initialProduct = products.find((product) => product.id === initialProductId && product.requires_booking && product.status === 'active');

  // Outlets and listings arrive after the form opens.
  useEffect(() => {
    const outletId = initialProduct?.outlet_id ?? (outlets.length === 1 ? outlets[0].id : undefined);
    if (outletId && !getValues('outletId')) setValue('outletId', outletId);
  }, [outlets, initialProduct?.outlet_id, getValues, setValue]);

  // The listing can only be shown as chosen once its outlet's options are on the page.
  useEffect(() => {
    if (initialProduct && (initialProduct.outlet_ids?.includes(selectedOutletId) ?? selectedOutletId === initialProduct.outlet_id) && !getValues('productId')) setValue('productId', initialProduct.id);
  }, [initialProduct, selectedOutletId, getValues, setValue]);

  // The listing already says how many people fit; a fixed number here would let a shop oversell.
  // A ref, not dirtyFields: typing the default number on the way to another one (10 -> 100) clears "dirty".
  const capacityEdited = useRef(false);
  useEffect(() => {
    if (!capacityEdited.current) setValue('capacity', selectedCapacity ?? DEFAULT_CAPACITY);
  }, [selectedCapacity, setValue]);

  async function onSubmit(data: SlotCreate) {
    setServerError(null);
    try {
      const res = await fetch(`/api/vendors/${vendorId}/slots`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(data),
      });
      
      const result = await res.json();
      if (!res.ok) {
        const messageKey = SERVER_MESSAGE_KEYS[result.error?.code];
        const message = messageKey ? t(messageKey) : result.error?.message ?? t('slotForm.saveFailed');
        setServerError(message);
        showFeedback('error', message);
        return;
      }
      showFeedback('success', t('slotForm.created'));
      onSuccess?.();
    } catch {
      setServerError(tCommon('errors.network'));
      showFeedback('error', t('slotForm.saveNetworkError'));
    }
  }

  return (
    <form onSubmit={handleSubmit(onSubmit, () => setServerError(null))} className="space-y-4 max-lg:[&_input]:min-h-11 max-lg:[&_select]:min-h-11 max-lg:[&_button]:min-h-11">
      <div className="flex justify-between items-center mb-4">
        <h2 className="text-xl font-semibold">{t('slotForm.title')}</h2>
        {onClose && (
          <button
            type="button"
            onClick={onClose}
            aria-label={tCommon('actions.close')}
            className="inline-flex size-8 max-lg:size-11 cursor-pointer items-center justify-center rounded-full text-muted-foreground transition-[background-color,color,scale] duration-150 hover:bg-muted hover:text-foreground active:scale-[0.92] motion-reduce:active:scale-100"
          >
            ✕
          </button>
        )}
      </div>

      {serverError && (
        <div className="bg-red-50 dark:bg-red-500/10 border border-red-200 dark:border-red-500/30 text-red-700 dark:text-red-200 text-sm rounded-lg px-4 py-3">
          {serverError}
        </div>
      )}

      <div className="space-y-4">
        <div>
          <label htmlFor="slot-outletId" className="block text-sm font-medium text-gray-700 dark:text-foreground mb-1">{t('slotForm.outletRequired')}</label>
          <select id="slot-outletId" {...register('outletId')} className="w-full border border-gray-300 dark:border-border rounded-lg px-3 py-2 text-sm">
            <option value="">{t('slotForm.selectOutlet')}</option>
            {outlets.map(o => <option key={o.id} value={o.id}>{o.name}</option>)}
          </select>
          {errors.outletId && <p className="text-red-500 text-xs mt-1">{errors.outletId.message}</p>}
        </div>

        <div>
          <label htmlFor="slot-productId" className="block text-sm font-medium text-gray-700 dark:text-foreground mb-1">{t('slotForm.productRequired')}</label>
          <select id="slot-productId" {...register('productId')} className="w-full border border-gray-300 dark:border-border rounded-lg px-3 py-2 text-sm" disabled={!selectedOutletId}>
            <option value="">{t('slotForm.selectProduct')}</option>
            {selectableProducts.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
          {hasNoBookableProducts && <p role="status" className="text-muted-foreground text-xs mt-1">{t('slotForm.noBookableProducts')}</p>}
          {errors.productId && <p className="text-red-500 text-xs mt-1">{errors.productId.message}</p>}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label htmlFor="slot-startsAt" className="block text-sm font-medium text-gray-700 dark:text-foreground mb-1">{t('slotForm.startsAt')}</label>
            <Input id="slot-startsAt" {...register('startsAt')} type="datetime-local" />
            {errors.startsAt && <p className="text-red-500 text-xs mt-1">{errors.startsAt.message}</p>}
          </div>
          <div>
            <label htmlFor="slot-endsAt" className="block text-sm font-medium text-gray-700 dark:text-foreground mb-1">{t('slotForm.endsAt')}</label>
            <Input id="slot-endsAt" {...register('endsAt')} type="datetime-local" min={selectedStartsAt || undefined} />
            {errors.endsAt && <p className="text-red-500 text-xs mt-1">{errors.endsAt.message}</p>}
          </div>
        </div>

        <div className="grid grid-cols-2 gap-4">
          <div>
            <label htmlFor="slot-capacity" className="block text-sm font-medium text-gray-700 dark:text-foreground mb-1">{t('slotForm.capacity')}</label>
            <Input id="slot-capacity" {...register('capacity', { valueAsNumber: true, onChange: () => { capacityEdited.current = true; } })} type="number" min="1" />
            {errors.capacity && <p className="text-red-500 text-xs mt-1">{errors.capacity.message}</p>}
          </div>
          <div>
            <label htmlFor="slot-priceOverride" className="block text-sm font-medium text-gray-700 dark:text-foreground mb-1">{t('slotForm.priceOverride')}</label>
            <Input
              id="slot-priceOverride"
              {...register('priceOverride', {
                setValueAs: (value: string | number | undefined) => (value === '' || value === undefined ? undefined : Number(value)),
              })}
              type="number"
              step="0.01"
              placeholder={t('slotForm.optional')}
            />
            {errors.priceOverride && <p className="text-red-500 text-xs mt-1">{errors.priceOverride.message}</p>}
          </div>
        </div>
      </div>

      <div className="flex justify-end gap-3 pt-4 border-t border-gray-100 dark:border-border">
        {onClose && (
          <Button type="button" variant="outline" onClick={onClose}>{tCommon('actions.cancel')}</Button>
        )}
        <Button type="submit" disabled={isSubmitting || hasNoBookableProducts}>
          {isSubmitting ? t('slotForm.saving') : t('slotForm.add')}
        </Button>
      </div>
    </form>
  );
}
