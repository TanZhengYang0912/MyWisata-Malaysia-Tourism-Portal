'use client';

import { useState, type FormEvent } from 'react';
import { useForm } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { useActionFeedback } from '@/components/providers/action-feedback';
import { vendorFormResolver } from '@/lib/validation/form-messages';
import { slotPriceFormSchema, type SlotPriceForm } from '@/lib/validation/vendor-schemas';

interface Props {
  vendorId: string;
  slot: { id: string; price_override: number | null };
  /** Listing name, session time and outlet, so the shop sees which session it is pricing. */
  title: string;
  time: string;
  onSaved: () => void;
  onClose: () => void;
}

export default function SlotPriceDialog({ vendorId, slot, title, time, onSaved, onClose }: Props) {
  const { t } = useTranslation('vendor');
  const { t: tCommon } = useTranslation('common');
  const { showFeedback } = useActionFeedback();
  const [serverError, setServerError] = useState<string | null>(null);
  const [opener] = useState(() => (typeof document === 'undefined' ? null : document.activeElement));
  const { register, handleSubmit, setError, formState: { errors, isSubmitting } } = useForm<SlotPriceForm>({
    resolver: vendorFormResolver(slotPriceFormSchema, t),
    defaultValues: { priceOverride: slot.price_override === null ? null : Number(slot.price_override) },
  });

  async function onSubmit(data: SlotPriceForm) {
    setServerError(null);
    try {
      const response = await fetch(`/api/vendors/${vendorId}/slots/${slot.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(data),
      });
      if (!response.ok) {
        setServerError(t('slotPrice.saveFailed'));
        return;
      }
      showFeedback('success', t(data.priceOverride === null ? 'slotPrice.cleared' : 'slotPrice.saved'));
      onSaved();
    } catch {
      setServerError(tCommon('errors.network'));
    }
  }

  const save = handleSubmit(onSubmit);

  /** A half-typed number such as "1e" reads as empty, which would silently remove the special price. */
  function submit(event: FormEvent<HTMLFormElement>) {
    const field = event.currentTarget.elements.namedItem('priceOverride') as HTMLInputElement;
    if (field.validity.badInput) {
      event.preventDefault();
      setError('priceOverride', { message: t('formErrors.number') });
      return;
    }
    void save(event);
  }

  return (
    <Dialog open onOpenChange={(open) => { if (!open && !isSubmitting) onClose(); }}>
      <DialogContent
        hideCloseButton
        className="vp-slot-form max-h-[90dvh] overflow-y-auto rounded-3xl sm:max-w-md"
        onCloseAutoFocus={(event) => { event.preventDefault(); if (opener instanceof HTMLElement) opener.focus(); }}
      >
        <form onSubmit={submit} noValidate className="space-y-4 max-lg:[&_button]:min-h-11 max-lg:[&_input]:min-h-11">
          <div>
            <DialogTitle className="text-xl font-semibold">{t('slotPrice.title')}</DialogTitle>
            <DialogDescription className="mt-1 text-sm text-muted-foreground">{title} · {time}</DialogDescription>
          </div>
          {serverError && (
            <p role="alert" className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700 dark:border-red-500/30 dark:bg-red-500/10 dark:text-red-200">{serverError}</p>
          )}
          <div>
            <label htmlFor="slot-price" className="mb-1 block text-sm font-medium text-foreground">{t('slotForm.priceOverride')}</label>
            <Input
              id="slot-price"
              type="number"
              inputMode="decimal"
              min="0"
              step="0.01"
              autoFocus
              placeholder={t('slotPrice.normal')}
              aria-describedby="slot-price-help"
              aria-invalid={Boolean(errors.priceOverride)}
              {...register('priceOverride', {
                setValueAs: (value: string | number | null) => (value === '' || value === null ? null : Number(value)),
              })}
            />
            {errors.priceOverride && <p role="alert" className="mt-1 text-xs text-red-600 dark:text-red-300">{errors.priceOverride.message}</p>}
            <p id="slot-price-help" className="mt-1.5 text-xs text-muted-foreground">{t('slotPrice.help')}</p>
          </div>
          <div className="flex justify-end gap-3 border-t border-border pt-4">
            <Button type="button" variant="outline" onClick={onClose} disabled={isSubmitting}>{tCommon('actions.cancel')}</Button>
            <Button type="submit" disabled={isSubmitting}>{t(isSubmitting ? 'slotForm.saving' : 'slotPrice.save')}</Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
