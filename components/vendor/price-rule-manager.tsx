'use client';

import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { useActionFeedback } from '@/components/providers/action-feedback';
import { useTranslation } from 'react-i18next';
import { firstFormIssue } from '@/lib/validation/form-messages';
import { priceRuleCreateSchema } from '@/lib/validation/vendor-schemas';
import { fetchAllPages } from '@/lib/export-csv';
import { formatDate, formatMYR } from '@/lib/i18n/format';
import { DEFAULT_LOCALE, isAppLocale } from '@/lib/i18n/locale';
import { outletShortName } from '@/lib/outlet-display';
import { getProductDetailsLayoutClasses } from '@/lib/vendor/product-details-layout';

type PriceRule = { id: string; rule_type: string; label: string; multiplier: number | null; fixed_amount: number | null; min_quantity: number | null; valid_from: string | null; valid_until: string | null; priority: number; is_active: boolean; outlet_id?: string | null; bundle_product_ids?: string[] | null; outlets?: { name: string } | null };
const FIELD_LABEL_KEYS: Record<string, string> = {
  label: 'pricing.labelPlaceholder', multiplier: 'pricing.multiplier', fixedAmount: 'pricing.fixedAmount', validFrom: 'pricing.validFrom',
  validUntil: 'pricing.validUntil', minQuantity: 'pricing.minimumQuantity', priority: 'pricing.priority',
};

type ProductOption = { id: string; name: string };

const RULE_TYPE_KEYS: Record<string, string> = {
  peak: 'pricing.peak', off_peak: 'pricing.offPeak', group_size: 'pricing.groupSize', tiered: 'pricing.tiered',
  bundle: 'pricing.bundle', date_range: 'pricing.dateRange', weekend: 'pricing.weekend',
};
const SEASONAL_TYPES = ['peak', 'off_peak', 'date_range'];
const QUANTITY_TYPES = ['group_size', 'tiered'];

const CONTROL_CLASS =
  'h-10 w-full rounded-xl border border-border bg-background px-3.5 text-sm font-normal text-foreground outline-none transition-colors placeholder:text-muted-foreground/70 focus-visible:border-primary focus-visible:ring-2 focus-visible:ring-primary/15';

export default function PriceRuleManager({
  vendorId,
  productId,
  outletId,
  readOnly = false,
  hideTitle = false,
}: {
  vendorId: string;
  productId: string;
  /** Outlet a manager is looking at: new rules are for it, and only its rules are listed. */
  outletId?: string;
  readOnly?: boolean;
  hideTitle?: boolean;
}) {
  const { t, i18n } = useTranslation('vendor');
  const locale = isAppLocale(i18n.language) ? i18n.language : DEFAULT_LOCALE;
  const { showFeedback } = useActionFeedback();
  const layout = getProductDetailsLayoutClasses();
  const [rules, setRules] = useState<PriceRule[]>([]);
  const [ruleType, setRuleType] = useState('peak');
  const [label, setLabel] = useState('');
  const [multiplier, setMultiplier] = useState('1.2');
  const [fixedAmount, setFixedAmount] = useState('');
  const [minQuantity, setMinQuantity] = useState('');
  const [validFrom, setValidFrom] = useState('');
  const [validUntil, setValidUntil] = useState('');
  const [priority, setPriority] = useState('0');
  const [bundleProductIds, setBundleProductIds] = useState<string[]>([]);
  const [productOptions, setProductOptions] = useState<ProductOption[]>([]);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');

  // A bundle can use any listing on sale, not only those on the list page behind this one.
  const needsProductOptions = ruleType === 'bundle' && !readOnly;
  useEffect(() => {
    if (!needsProductOptions) return;
    let isCurrent = true;
    fetchAllPages<ProductOption>(`/api/vendors/${vendorId}/products`, new URLSearchParams({ view: 'listing_metadata', status: 'active', sort: 'name' }))
      .then((items) => { if (isCurrent) setProductOptions(items.filter((item) => item.id !== productId)); })
      .catch(() => { if (isCurrent) setMessage(t('ui.products.loadFailed')); });
    return () => { isCurrent = false; };
  }, [needsProductOptions, productId, t, vendorId]);

  async function load() {
    const response = await fetch(`/api/vendors/${vendorId}/products/${productId}/price-rules`, { cache: 'no-store' });
    const payload = await response.json();
    if (response.ok) setRules((payload.data || []).filter((rule: PriceRule) => rule.is_active));
  }

  // The fetch synchronizes this client panel with the latest server-side rules.
  // eslint-disable-next-line react-hooks/set-state-in-effect, react-hooks/exhaustive-deps
  useEffect(() => { void load(); }, [vendorId, productId]);

  async function addRule() {
    if (!label.trim()) { setMessage(t('pricing.labelRequired')); return; }
    if (!(Number(multiplier) > 0) && !(Number(fixedAmount) > 0)) { setMessage(t('pricing.amountRequired')); return; }
    if (SEASONAL_TYPES.includes(ruleType) && (!validFrom || !validUntil)) { setMessage(t('pricing.datesRequired')); return; }
    if (validFrom && validUntil && validUntil < validFrom) { setMessage(t('pricing.datesOrder')); return; }
    if (QUANTITY_TYPES.includes(ruleType) && !(Number(minQuantity) >= 2)) { setMessage(t('pricing.quantityRequired')); return; }
    const values = { ruleType, label: label.trim(), multiplier: multiplier ? Number(multiplier) : undefined, fixedAmount: fixedAmount ? Number(fixedAmount) : undefined, validFrom: validFrom || undefined, validUntil: validUntil || undefined, minQuantity: minQuantity ? Number(minQuantity) : undefined, bundleProductIds: ruleType === 'bundle' ? bundleProductIds : undefined, priority: Number(priority) || 0, outletId };
    const issue = firstFormIssue(priceRuleCreateSchema, values, t);
    if (issue) { setMessage(FIELD_LABEL_KEYS[issue.field] ? `${t(FIELD_LABEL_KEYS[issue.field])}: ${issue.message}` : issue.message); return; }
    setBusy(true); setMessage('');
    try {
      const response = await fetch(`/api/vendors/${vendorId}/products/${productId}/price-rules`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(values) });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) { const errorMessage = payload.error?.message || t('pricing.addFailed'); setMessage(errorMessage); showFeedback('error', errorMessage); return; }
      setLabel(''); setFixedAmount(''); setMinQuantity(''); setValidFrom(''); setValidUntil(''); setBundleProductIds([]); setMessage(t('pricing.added')); showFeedback('success', t('pricing.added')); void load();
    } catch {
      setMessage(t('pricing.addFailed')); showFeedback('error', t('pricing.addFailed'));
    } finally {
      setBusy(false);
    }
  }

  async function disableRule(ruleId: string) {
    setBusy(true);
    try {
      const response = await fetch(`/api/vendors/${vendorId}/products/${productId}/price-rules/${ruleId}`, { method: 'DELETE' });
      if (!response.ok) { const payload = await response.json(); const errorMessage = payload.error?.message || t('pricing.disableFailed'); setMessage(errorMessage); showFeedback('error', errorMessage); return; }
      setMessage(t('pricing.disabled')); showFeedback('success', t('pricing.disabled')); void load();
    } catch { setMessage(t('pricing.disableFailed')); showFeedback('error', t('pricing.disableTryAgain')); }
    finally { setBusy(false); }
  }

  // An owner reads the rules of every outlet, each with its name.
  const shownRules = readOnly || !outletId ? rules : rules.filter((rule) => !rule.outlet_id || rule.outlet_id === outletId);

  return (
    <div className={layout.pricing}>
      {!hideTitle && (
        <div className="mb-4">
          <p className="text-sm font-semibold text-foreground">{t('pricing.title')}</p>
          <p className="mt-1 text-xs text-muted-foreground">{t('pricing.description')}</p>
        </div>
      )}

      {!readOnly && <div className="grid gap-4 sm:grid-cols-2">
        <label htmlFor="pricing-rule-type" className="grid gap-1.5 text-xs font-medium text-foreground">
          {t('pricing.title')}
          <select id="pricing-rule-type" value={ruleType} onChange={(event) => setRuleType(event.target.value)} className={CONTROL_CLASS}>
            <option value="peak">{t('pricing.peak')}</option>
            <option value="off_peak">{t('pricing.offPeak')}</option>
            <option value="group_size">{t('pricing.groupSize')}</option>
            <option value="tiered">{t('pricing.tiered')}</option>
            <option value="bundle">{t('pricing.bundle')}</option>
            <option value="date_range">{t('pricing.dateRange')}</option>
            <option value="weekend">{t('pricing.weekend')}</option>
          </select>
        </label>
        <label htmlFor="pricing-rule-label" className="grid gap-1.5 text-xs font-medium text-foreground">
          {t('pricing.labelPlaceholder')}
          <input id="pricing-rule-label" value={label} onChange={(event) => setLabel(event.target.value)} placeholder={t('pricing.labelPlaceholder')} className={CONTROL_CLASS} />
        </label>
        <label htmlFor="pricing-rule-multiplier" className="grid gap-1.5 text-xs font-medium text-foreground">
          {t('pricing.multiplier')}
          <input id="pricing-rule-multiplier" value={multiplier} onChange={(event) => setMultiplier(event.target.value)} type="number" min="0.01" step="0.01" placeholder={t('pricing.multiplier')} className={CONTROL_CLASS} />
        </label>
        <label htmlFor="pricing-rule-fixed-amount" className="grid gap-1.5 text-xs font-medium text-foreground">
          {t('pricing.fixedAmount')}
          <input id="pricing-rule-fixed-amount" value={fixedAmount} onChange={(event) => setFixedAmount(event.target.value)} type="number" min="0" step="0.01" placeholder={t('pricing.fixedAmount')} className={CONTROL_CLASS} />
        </label>
        <label htmlFor="pricing-rule-valid-from" className="grid gap-1.5 text-xs font-medium text-foreground">
          {t('pricing.validFrom')}
          <input id="pricing-rule-valid-from" value={validFrom} onChange={(event) => setValidFrom(event.target.value)} type="date" className={CONTROL_CLASS} />
        </label>
        <label htmlFor="pricing-rule-valid-until" className="grid gap-1.5 text-xs font-medium text-foreground">
          {t('pricing.validUntil')}
          <input id="pricing-rule-valid-until" value={validUntil} min={validFrom || undefined} onChange={(event) => setValidUntil(event.target.value)} type="date" className={CONTROL_CLASS} />
        </label>
        <label htmlFor="pricing-rule-minimum-quantity" className="grid gap-1.5 text-xs font-medium text-foreground">
          {t('pricing.minimumQuantity')}
          <input id="pricing-rule-minimum-quantity" value={minQuantity} onChange={(event) => setMinQuantity(event.target.value)} type="number" min="1" placeholder={t('pricing.minimumQuantity')} className={CONTROL_CLASS} />
        </label>
        <label htmlFor="pricing-rule-priority" className="grid gap-1.5 text-xs font-medium text-foreground">
          {t('pricing.priority')}
          <input id="pricing-rule-priority" value={priority} onChange={(event) => setPriority(event.target.value)} type="number" min="-1000" max="1000" placeholder={t('pricing.priority')} className={CONTROL_CLASS} />
        </label>

        {ruleType === 'bundle' && (
          <div className="rounded-xl border border-border bg-card p-3.5 sm:col-span-2">
            <p className="text-xs font-semibold text-foreground">{t('pricing.bundleProducts')}</p>
            <p className="mt-1 text-xs text-muted-foreground">{t('pricing.bundleProductsHint')}</p>
            <div className="mt-2.5 grid max-h-28 gap-1.5 overflow-y-auto sm:grid-cols-2">
              {productOptions.length ? productOptions.map((product) => (
                <label key={product.id} className="flex cursor-pointer items-center gap-2 rounded-lg px-2 py-1.5 text-xs text-foreground hover:bg-muted/50">
                  <input type="checkbox" checked={bundleProductIds.includes(product.id)} onChange={() => setBundleProductIds((current) => current.includes(product.id) ? current.filter((id) => id !== product.id) : [...current, product.id])} />
                  <span className="truncate">{product.name}</span>
                </label>
              )) : <span className="text-xs text-muted-foreground">{t('pricing.noProducts')}</span>}
            </div>
          </div>
        )}
      </div>}

      {!readOnly && <div className="mt-5 flex flex-wrap items-center gap-3">
        <Button type="button" onClick={addRule} disabled={busy || (ruleType === 'bundle' && bundleProductIds.length === 0)} className="h-9 rounded-full px-4 text-xs font-semibold">
          {busy ? t('pricing.adding') : t('pricing.add')}
        </Button>
        {message && <p className="text-xs text-muted-foreground" role="status">{message}</p>}
      </div>}

      {shownRules.length > 0 && (
        <ul className="mt-5 divide-y divide-[#EAECF0] border-t border-[#EAECF0] pt-2 dark:divide-border dark:border-border">
          {shownRules.map((rule) => (
            <li key={rule.id} className="flex flex-col gap-1.5 py-2.5 text-xs sm:flex-row sm:items-center sm:justify-between">
              <div className="min-w-0">
                <span className="font-semibold text-foreground">{rule.label}</span>
                {readOnly && rule.outlets?.name && <span className="ml-2 text-foreground">{outletShortName(rule.outlets.name)}</span>}
                <span className="ml-2 text-muted-foreground">{RULE_TYPE_KEYS[rule.rule_type] ? t(RULE_TYPE_KEYS[rule.rule_type]) : rule.rule_type} <span aria-hidden="true">·</span> {t('pricing.priorityValue', { value: rule.priority ?? 0 })} <span aria-hidden="true">·</span> {rule.fixed_amount ? formatMYR(rule.fixed_amount) : rule.multiplier ? `×${rule.multiplier}` : t('pricing.configured')}{rule.valid_from || rule.valid_until ? ` · ${[rule.valid_from, rule.valid_until].map((date) => date ? formatDate(`${date}T00:00:00+08:00`, locale) : '…').join(' – ')}` : ''}{rule.min_quantity ? ` · ≥ ${rule.min_quantity}` : ''}{rule.rule_type === 'bundle' && rule.bundle_product_ids?.length ? ` · ${t('pricing.bundleItems', { count: rule.bundle_product_ids.length })}` : ''}</span>
              </div>
              {!readOnly && rule.outlet_id !== null && <button type="button" disabled={busy} onClick={() => disableRule(rule.id)} className="inline-flex w-fit cursor-pointer items-center rounded-full px-2.5 py-1 font-semibold text-rose-600 transition-[background-color,scale] duration-150 hover:bg-rose-50 active:scale-[0.96] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-500/20 motion-reduce:active:scale-100 dark:text-rose-400 dark:hover:bg-rose-500/15">{t('pricing.disable')}</button>}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
