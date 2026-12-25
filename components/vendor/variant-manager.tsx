'use client';
// P2 — Member 2: Variant manager (B2)

import { firstFormIssue } from '@/lib/validation/form-messages';
import { variantCreateSchema } from '@/lib/validation/vendor-schemas';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useActionFeedback } from '@/components/providers/action-feedback';
import { useAppDialog } from '@/components/providers/app-dialog';
import { useTranslation } from 'react-i18next';
import { formatMYR } from '@/lib/i18n/format';

interface VariantData {
  id: string;
  name: string;
  price_offset: number;
  is_default: boolean;
  is_active?: boolean;
  sku: string | null;
  inventory: { outlet_id?: string; quantity: number; reserved: number; updated_at?: string | null }[];
}

interface Props {
  vendorId: string;
  productId: string;
  variants: VariantData[];
  onUpdate: () => void;
  requiresBooking: boolean;
  selectedOutletId?: string;
  readOnly?: boolean;
  /** Other outlets sell this listing too: only the stock can be changed here. */
  stockOnly?: boolean;
  /** Render the title as a section-level H2 so embedded detail pages avoid duplicate headings. */
  asSectionHeader?: boolean;
}

const SERVER_MESSAGE_KEYS: Record<string, string> = { VARIANT_EXISTS: 'variants.nameTaken', LAST_VARIANT: 'variants.lastVariant', SHARED_LISTING_CONTENT: 'ui.products.sharedContent' };

const INPUT_CLASS =
  'h-10 rounded-xl border border-border bg-background px-3.5 text-sm text-foreground shadow-none focus-visible:border-primary focus-visible:ring-2 focus-visible:ring-primary/15';

export default function VariantManager({
  vendorId,
  productId,
  variants,
  onUpdate,
  requiresBooking,
  selectedOutletId,
  readOnly = false,
  stockOnly = false,
  asSectionHeader = false,
}: Props) {
  const { t } = useTranslation('vendor');
  const { t: tCommon } = useTranslation('common');
  const { showFeedback } = useActionFeedback();
  const { alert, confirm, prompt } = useAppDialog();
  const optionsLocked = readOnly || stockOnly;
  const [adding, setAdding] = useState(false);
  const [newName, setNewName] = useState('');
  const [newPriceOffset, setNewPriceOffset] = useState('');
  const [formError, setFormError] = useState('');
  const [busy, setBusy] = useState(false);
  const activeVariants = variants.filter((variant) => variant.is_active !== false);
  const archivedVariants = variants.filter((variant) => variant.is_active === false);

  function failureMessage(payload: { error?: { code?: string; message?: string } }, fallback: string) {
    const key = SERVER_MESSAGE_KEYS[payload.error?.code ?? ''];
    return key ? t(key) : payload.error?.message || fallback;
  }

  /** One change at a time: a second click while the first is saving would create the row twice. */
  async function runOnce(action: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    try { await action(); } finally { setBusy(false); }
  }

  function inventoryFor(variant: VariantData) {
    if (selectedOutletId) {
      return variant.inventory?.find((inventory) => inventory.outlet_id === selectedOutletId)
        ?? variant.inventory?.find((inventory) => !inventory.outlet_id);
    }
    return variant.inventory?.[0];
  }

  async function handleAdd() {
    const priceOffset = Number(newPriceOffset) || 0;
    if (!newName.trim()) { setFormError(t('variants.nameRequired')); return; }
    const values = { name: newName.trim(), priceOffset, isDefault: activeVariants.length === 0 };
    const issue = firstFormIssue(variantCreateSchema, values, t);
    if (issue) { setFormError(issue.message); return; }
    setFormError('');
    try {
      const response = await fetch(`/api/vendors/${vendorId}/products/${productId}/variants`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(values),
      });
      if (!response.ok) { const payload = await response.json().catch(() => ({})); setFormError(failureMessage(payload, t('variants.addFailed'))); return; }
      setNewName(''); setNewPriceOffset(''); setAdding(false); showFeedback('success', t('variants.added')); onUpdate();
    } catch { showFeedback('error', t('variants.addTryAgain')); }
  }

  async function handleSetDefault(variantId: string) {
    try {
      const response = await fetch(`/api/vendors/${vendorId}/products/${productId}/variants/${variantId}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ isDefault: true }) });
      if (!response.ok) { const payload = await response.json().catch(() => ({})); showFeedback('error', failureMessage(payload, t('variants.defaultFailed'))); return; }
      showFeedback('success', t('variants.defaultUpdated')); onUpdate();
    } catch { showFeedback('error', t('variants.defaultTryAgain')); }
  }

  async function handleDelete(variantId: string) {
    if (!(await confirm(t('variants.archiveConfirm')))) return;
    try {
      const response = await fetch(`/api/vendors/${vendorId}/products/${productId}/variants/${variantId}`, { method: 'DELETE' });
      if (!response.ok) { const payload = await response.json().catch(() => ({})); showFeedback('error', failureMessage(payload, t('variants.archiveFailed'))); return; }
      showFeedback('success', t('variants.archived')); onUpdate();
    } catch { showFeedback('error', t('variants.archiveTryAgain')); }
  }

  async function handleRestore(variantId: string) {
    try {
      const response = await fetch(`/api/vendors/${vendorId}/products/${productId}/variants/${variantId}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ isActive: true }) });
      if (!response.ok) { showFeedback('error', failureMessage(await response.json().catch(() => ({})), t('variants.restoreFailed'))); return; }
      showFeedback('success', t('variants.restored')); onUpdate();
    } catch { showFeedback('error', t('variants.restoreFailed')); }
  }

  async function handleInventoryUpdate(variant: VariantData) {
    const current = inventoryFor(variant);
    const outletId = current?.outlet_id ?? selectedOutletId;
    const newQty = await prompt(t('variants.quantityPrompt'), String(current?.quantity ?? 0));
    if (newQty === null) return;
    if (!/^\d+$/.test(newQty.trim())) { await alert(t('variants.invalidQuantity')); return; }
    const qty = Number(newQty.trim());
    if (current && qty === current.quantity) return;

    try {
      const response = await fetch(`/api/vendors/${vendorId}/products/${productId}/variants/${variant.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        // The expected values make the server refuse a count typed over stock that sold meanwhile.
        body: JSON.stringify({
          quantity: qty,
          ...(outletId ? { outletId } : {}),
          ...(current ? { expectedReserved: current.reserved } : {}),
          ...(current?.updated_at ? { expectedUpdatedAt: current.updated_at } : {}),
        }),
      });
      if (!response.ok) {
        const payload = await response.json().catch(() => ({}));
        showFeedback('error', payload.error?.message || t('variants.inventoryFailed'));
        if (response.status === 409) onUpdate();
        return;
      }
      showFeedback('success', t('variants.inventoryUpdated')); onUpdate();
    } catch { showFeedback('error', t('variants.inventoryTryAgain')); }
  }

  return (
    <div className={asSectionHeader ? 'space-y-4' : 'mt-5 space-y-4'}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-baseline gap-2.5">
          {asSectionHeader ? (
            <h2 className="text-base font-semibold tracking-[-0.01em] text-foreground">{t('productDetails.variantsInventory')}</h2>
          ) : (
            <h3 className="text-sm font-semibold text-foreground">{t('variants.title')}</h3>
          )}
          <span className="text-xs font-medium tabular-nums text-muted-foreground">{activeVariants.length}</span>
        </div>
        {!optionsLocked && !adding && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => setAdding(true)}
            className="h-9 rounded-full border-border bg-background px-3.5 text-xs font-semibold text-foreground hover:bg-secondary hover:text-primary"
          >
            <span aria-hidden="true">+</span> {t('variants.add')}
          </Button>
        )}
      </div>

      {stockOnly && !readOnly && <p className="text-xs text-muted-foreground">{t('ui.products.sharedContent')}</p>}

      {!optionsLocked && adding && (
        <div className="grid gap-3 rounded-xl bg-muted/40 p-4 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto_auto] sm:items-end">
          <label htmlFor="variant-name" className="grid gap-1.5 text-xs font-medium text-foreground">
            {t('variants.name')}
            <Input id="variant-name" placeholder={t('variants.namePlaceholder')} value={newName} onChange={e => setNewName(e.target.value)} className={INPUT_CLASS} />
          </label>
          <label htmlFor="variant-price-offset" className="grid gap-1.5 text-xs font-medium text-foreground">
            {t('variants.priceOffset')}
            <Input id="variant-price-offset" placeholder={t('variants.priceOffsetPlaceholder')} type="number" step="0.01" value={newPriceOffset} onChange={e => setNewPriceOffset(e.target.value)} className={INPUT_CLASS} />
          </label>
          <Button type="button" size="sm" onClick={() => void runOnce(handleAdd)} disabled={busy} className="h-10 rounded-full px-4">{tCommon('actions.save')}</Button>
          <Button type="button" size="sm" variant="ghost" onClick={() => { setAdding(false); setFormError(''); }} className="h-10 rounded-full px-3.5 text-muted-foreground">{tCommon('actions.cancel')}</Button>
          {formError && <p role="alert" className="text-xs text-rose-600 sm:col-span-4 dark:text-rose-400">{formError}</p>}
        </div>
      )}

      {activeVariants.length > 0 ? (
        <div className="overflow-x-auto border-t border-[#F1F3F7] dark:border-border">
          <table className="min-w-[540px] w-full text-left text-sm" aria-label={t('variants.title')}>
            <thead className="border-b border-[#F1F3F7] text-[11px] font-semibold uppercase tracking-[0.06em] text-muted-foreground dark:border-border">
              <tr>
                <th className="py-3 pr-4 font-semibold">{t('variants.name')}</th>
                <th className="px-4 py-3 text-right font-semibold">{t('variants.priceOffset')}</th>
                {!requiresBooking && <th className="px-4 py-3 text-right font-semibold">{t('variants.inventory')}</th>}
                <th className="py-3 pl-4 font-semibold"><span className="sr-only">{t('variants.title')}</span></th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#F1F3F7] dark:divide-border/70">
              {activeVariants.map(v => (
                <tr key={v.id} className="transition-colors hover:bg-[#F8FAFC] dark:hover:bg-secondary/35">
                  <td className="py-3.5 pr-4">
                    <div className="flex items-center gap-2">
                      <span className="font-medium text-foreground">{v.name}</span>
                      {v.is_default && <span className="rounded-full bg-primary/[0.08] px-2 py-0.5 text-[10px] font-semibold text-primary dark:bg-primary/20">{t('variants.default')}</span>}
                    </div>
                  </td>
                  <td className="px-4 py-3.5 text-right tabular-nums text-foreground">{v.price_offset > 0 ? '+' : v.price_offset < 0 ? '−' : ''}{formatMYR(Math.abs(v.price_offset))}</td>
                  {!requiresBooking && (
                    <td className="px-4 py-3.5 text-right tabular-nums">
                      {readOnly ? <span className="font-medium text-foreground">{inventoryFor(v)?.quantity ?? 0}</span> : <button type="button" disabled={busy} onClick={() => void runOnce(() => handleInventoryUpdate(v))} className="inline-flex cursor-pointer items-center rounded-full px-2 py-0.5 font-semibold text-primary transition-[background-color,scale] duration-150 hover:bg-primary/10 active:scale-[0.95] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/30 motion-reduce:active:scale-100">{inventoryFor(v)?.quantity ?? 0}</button>}
                      <span className="ml-1.5 text-xs text-muted-foreground">{t('variants.reservedQuantity', { quantity: inventoryFor(v)?.reserved ?? 0 })}</span>
                    </td>
                  )}
                  <td className="space-x-1.5 py-3.5 pl-4 text-right">
                    {!optionsLocked && !v.is_default && <button type="button" disabled={busy} onClick={() => void runOnce(() => handleSetDefault(v.id))} className="inline-flex cursor-pointer items-center rounded-full px-2.5 py-1 text-xs font-medium text-primary transition-[background-color,scale] duration-150 hover:bg-primary/10 active:scale-[0.96] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/30 motion-reduce:active:scale-100">{t('variants.setDefault')}</button>}
                    {!optionsLocked && activeVariants.length > 1 && <button type="button" disabled={busy} onClick={() => void runOnce(() => handleDelete(v.id))} className="inline-flex cursor-pointer items-center rounded-full px-2.5 py-1 text-xs font-medium text-rose-600 transition-[background-color,scale] duration-150 hover:bg-rose-50 active:scale-[0.96] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-500/20 motion-reduce:active:scale-100 dark:text-rose-400 dark:hover:bg-rose-500/15">{t('variants.archive')}</button>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="border-t border-[#F1F3F7] pt-4 text-sm text-muted-foreground dark:border-border">
          {t('productDetails.unitsAvailable', { count: '0' })}
        </div>
      )}

      {archivedVariants.length > 0 && (
        <div>
          <h3 className="text-xs font-semibold text-muted-foreground">{t('variants.archivedTitle')}</h3>
          <ul className="mt-1 divide-y divide-border/70 text-sm">
            {archivedVariants.map((variant) => (
              <li key={variant.id} className="flex min-h-11 items-center justify-between gap-3 py-1.5 text-muted-foreground">
                <span className="min-w-0 break-words">{variant.name}</span>
                {!optionsLocked && <button type="button" disabled={busy} onClick={() => void runOnce(() => handleRestore(variant.id))} className="shrink-0 cursor-pointer rounded-full px-2.5 py-1 text-xs font-medium text-primary hover:bg-primary/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/30">{t('variants.restore')}</button>}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
