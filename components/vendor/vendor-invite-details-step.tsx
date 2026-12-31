'use client';

import type { VendorInvitePreview } from '@/lib/recommendations/vendor-invite-preview';
import type { VendorInviteDraft } from '@/components/vendor/vendor-invite-wizard-state';
import {
  BUSINESS_TYPE_TO_CATEGORY_SLUG,
  CATEGORY_SLUG_TO_DEFAULT_BUSINESS_TYPE,
  isVendorBusinessType,
  VENDOR_BUSINESS_TYPE_OPTION_KEYS,
  VENDOR_BUSINESS_TYPES,
  type VendorBusinessType,
} from '@/lib/validation/vendor-schemas';
import { useTranslation } from 'react-i18next';

type VendorInviteDetailsStepProps = {
  preview: VendorInvitePreview;
  draft: VendorInviteDraft;
  update: <Field extends keyof VendorInviteDraft>(field: Field, value: VendorInviteDraft[Field]) => void;
  onContinue: () => void;
};

const inputClass = 'mt-1 w-full rounded-xl border border-border bg-background px-3 py-2.5 font-normal';

export function VendorInviteDetailsStep({ preview, draft, update, onContinue }: VendorInviteDetailsStepProps) {
  const { t } = useTranslation('vendor');
  // Event vendors sell only at events: no category, and no outlet of their own.
  const isEvent = preview.vendorKind === 'event';
  const fallbackCategory = preview.categories.find((category) => category.id === draft.categoryId);
  const selectedBusinessType = isVendorBusinessType(draft.businessType)
    ? draft.businessType
    : fallbackCategory && fallbackCategory.slug in CATEGORY_SLUG_TO_DEFAULT_BUSINESS_TYPE
      ? CATEGORY_SLUG_TO_DEFAULT_BUSINESS_TYPE[fallbackCategory.slug as keyof typeof CATEGORY_SLUG_TO_DEFAULT_BUSINESS_TYPE]
      : '';
  function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    onContinue();
  }

  return (
    <form onSubmit={submit} className="space-y-6 rounded-2xl border border-border bg-card p-6">
      <section aria-labelledby="vendor-brand-heading">
        <div>
          <p className="text-xs font-bold uppercase tracking-[0.18em] text-primary">{t('invite.details.vendorProfile')}</p>
          <h2 id="vendor-brand-heading" className="mt-2 text-xl font-bold text-foreground">{t('invite.details.vendorBrand')}</h2>
        </div>
        <div className="mt-5 space-y-4">
          <label className="block text-sm font-semibold text-foreground">{t('invite.fields.businessName')}
            <input required value={draft.businessName} onChange={(event) => update('businessName', event.target.value)} className={inputClass} />
          </label>
          <label className="block text-sm font-semibold text-foreground">{t('invite.fields.legalBusinessName')}
            <input required value={draft.legalBusinessName} onChange={(event) => update('legalBusinessName', event.target.value)} className={inputClass} />
          </label>
          <label className="block text-sm font-semibold text-foreground">{t('invite.fields.vendorDescription')}
            <textarea value={draft.description} onChange={(event) => update('description', event.target.value)} rows={4} className={inputClass} />
          </label>
          {!isEvent && <fieldset>
            <legend className="text-sm font-semibold text-foreground">{t('invite.fields.category')}</legend>
            <div className="mt-2 grid gap-2 sm:grid-cols-2">
              {VENDOR_BUSINESS_TYPES.map((businessType: VendorBusinessType) => {
                const parentSlug = BUSINESS_TYPE_TO_CATEGORY_SLUG[businessType];
                const parentCategory = preview.categories.find((category) => category.slug === parentSlug);
                const checked = selectedBusinessType === businessType;
                return (
                  <label key={businessType} className={`rounded-xl border p-3 text-sm font-semibold transition-colors ${parentCategory ? 'cursor-pointer' : 'cursor-not-allowed opacity-50'} ${checked ? 'border-primary bg-primary/[0.06] text-primary' : 'border-border bg-background text-foreground hover:bg-secondary'}`}>
                    <input
                      type="radio"
                      name="category"
                      value={businessType}
                      checked={checked}
                      required
                      disabled={!parentCategory}
                      onChange={() => {
                        if (!parentCategory) return;
                        update('businessType', businessType);
                        update('categoryId', parentCategory.id);
                      }}
                      className="peer sr-only"
                    />
                    <span className="block rounded-lg peer-focus-visible:ring-2 peer-focus-visible:ring-primary peer-focus-visible:ring-offset-2">{t(VENDOR_BUSINESS_TYPE_OPTION_KEYS[businessType])}</span>
                  </label>
                );
              })}
            </div>
          </fieldset>}
        </div>
      </section>

      <section aria-labelledby="first-outlet-heading" className="border-t border-border pt-6">
        <div>
          <p className="text-xs font-bold uppercase tracking-[0.18em] text-primary">{t('invite.details.location')}</p>
          <h2 id="first-outlet-heading" className="mt-2 text-xl font-bold text-foreground">{isEvent ? t('invite.event.contactTitle') : t('invite.details.firstOutlet')}</h2>
          {isEvent && <p className="mt-2 text-sm text-muted-foreground">{t('invite.event.contactDescription')}</p>}
        </div>
        <div className="mt-5 space-y-4">
          {!isEvent && <label className="block text-sm font-semibold text-foreground">{t('invite.fields.firstOutletName')}
            <input required value={draft.outletName} onChange={(event) => update('outletName', event.target.value)} className={inputClass} />
          </label>}
          <label className="block text-sm font-semibold text-foreground">{t('invite.fields.businessAddress')}
            <textarea required value={draft.businessAddress} onChange={(event) => update('businessAddress', event.target.value)} rows={3} className={inputClass} />
          </label>
          <div className="grid gap-4 sm:grid-cols-2">
            <label className="block text-sm font-semibold text-foreground">{t('invite.fields.ownerFullName')}
              <input required value={draft.ownerFullName ?? ''} onChange={(event) => update('ownerFullName', event.target.value)} placeholder={t('invite.fields.ownerFullNamePlaceholder')} className={inputClass} />
            </label>
            <label className="block text-sm font-semibold text-foreground">{t('invite.fields.contactEmail')}
              <input required type="email" value={draft.contactEmail} onChange={(event) => update('contactEmail', event.target.value)} className={inputClass} />
              <span className="mt-1 block text-xs font-normal text-muted-foreground">{t('invite.fields.contactEmailHint')}</span>
            </label>
            <label className="block text-sm font-semibold text-foreground">{t('invite.fields.businessPhoneOptional')}
              <input value={draft.contactPhone} onChange={(event) => update('contactPhone', event.target.value)} className={inputClass} />
            </label>
          </div>
        </div>
      </section>

      <button type="submit" className="w-full cursor-pointer rounded-xl bg-primary px-4 py-3 text-sm font-semibold text-primary-foreground transition-colors hover:bg-primary/90">{t('invite.actions.continue')}</button>
    </form>
  );
}
