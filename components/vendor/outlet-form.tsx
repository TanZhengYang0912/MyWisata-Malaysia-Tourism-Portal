'use client';
// P2 — Member 2: Outlet creation/edit form (B2)

import { useEffect, useState } from 'react';
import { useForm } from 'react-hook-form';
import { vendorFormResolver } from '@/lib/validation/form-messages';
import { CheckIcon } from '@solar-icons/react/linear/check';
import { outletCreateSchema, type OutletCreate } from '@/lib/validation/vendor-schemas';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { Switch } from '@/components/ui/switch';
import AddressAutocomplete from '@/components/vendor/address-autocomplete';
import type { GeoHit } from '@/lib/routing';
import { useActionFeedback } from '@/components/providers/action-feedback';
import { useTranslation } from 'react-i18next';
import { SAMPLE_MY_PHONE } from '@/lib/i18n/invariant-tokens';
import { z } from 'zod';
import { ACCOMMODATION_PROPERTY_TYPES } from '@/lib/vendor/taxonomy';
import { catalogueErrorKey } from '@/lib/vendor/catalogue-error';
import { badgeLabel, MAX_OUTLET_BADGES, type BadgeName, type OutletBadgeChoice } from '@/lib/outlet-badges';
import { StatusIcon } from '@/components/shared/status-icon';

interface Props {
  vendorId: string;
  initialData?: OutletCreate & { id?: string };
  showAccommodationTypes?: boolean;
  /** `shown` is what customers see now; `choice` also holds the badges still in review. */
  badges?: { options: BadgeName[]; choice?: OutletBadgeChoice; shown: string[] };
  onSuccess?: () => void;
  onClose?: () => void;
  /** Lets the host dialog guard Escape / close against losing edits. */
  onDirtyChange?: (dirty: boolean) => void;
}

const sectionTitleClass = 'text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground';
const fieldLabelClass = 'mb-1.5 block text-[13px] font-medium text-foreground/90';
const fieldSurfaceClass =
  'scroll-my-24 h-10 w-full rounded-xl border border-input bg-background px-3.5 text-sm text-foreground shadow-[0_1px_2px_rgba(17,24,39,0.03)] transition-[border-color,box-shadow,background-color] placeholder:text-muted-foreground/75 hover:border-foreground/25 focus-visible:border-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/15 dark:bg-muted/35 dark:shadow-none';
const pillBaseClass =
  'inline-flex cursor-pointer disabled:cursor-not-allowed disabled:opacity-50 items-center gap-2 rounded-full border px-3.5 py-2 text-[13px] font-medium transition-[border-color,background-color,color,box-shadow] duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/30';
const pillSelectedClass =
  'border-primary/40 bg-primary/[0.08] text-primary shadow-[inset_0_1px_0_rgba(255,255,255,0.65)] dark:border-primary/50 dark:bg-primary/20 dark:text-foreground dark:shadow-none';
const pillIdleClass =
  'border-border bg-muted/35 text-foreground/80 hover:border-foreground/20 hover:bg-muted/70 hover:text-foreground';

/** An empty coordinate is "not given"; valueAsNumber would turn it into NaN and block saving. */
export const optionalNumber = (value: unknown) => (value === '' || value === null || value === undefined ? undefined : Number(value));

/** The select gives text once touched, but the saved boolean until then; both must keep their meaning. */
export const optionalBoolean = (value: unknown) => (value === '' || value === null || value === undefined ? null : value === true || value === 'true');

/** The id only selects the update URL. The strict schema refuses unknown keys, so it must stay out of the form values. */
export function outletFormDefaults(initialData: Props['initialData']) {
  const { id: _id, ...values } = initialData ?? {};
  void _id;
  return { country: 'Malaysia', welcomeEnabled: true, ...values };
}

export default function OutletForm({ vendorId, initialData, showAccommodationTypes = false, badges, onSuccess, onClose, onDirtyChange }: Props) {
  const { t, i18n } = useTranslation('vendor');
  const { t: tCommon } = useTranslation('common');
  const { showFeedback } = useActionFeedback();
  const [serverError, setServerError] = useState<string | null>(null);

  const outletId = initialData?.id;
  const { register, handleSubmit, setValue, watch, formState: { errors, isSubmitting, isDirty, dirtyFields } } = useForm<z.input<typeof outletCreateSchema>, unknown, OutletCreate>({
    resolver: vendorFormResolver(outletCreateSchema, t),
    defaultValues: outletFormDefaults(initialData),
  });
  useEffect(() => { onDirtyChange?.(isDirty); }, [isDirty, onDirtyChange]);
  // eslint-disable-next-line react-hooks/incompatible-library
  const address = watch('address');
  const foodServiceModes = watch('foodServiceModes') ?? [];
  const badgeSlugs = watch('badgeSlugs') ?? [];
  const accommodationTypeSlugs = watch('accommodationTypeSlugs') ?? [];
  const welcomeEnabled = watch('welcomeEnabled') ?? true;

  function applyAddress(hit: GeoHit) {
    setValue('address', hit.label, { shouldDirty: true });
    // A place without a city or postcode must not wipe what the vendor already entered.
    if (hit.city) setValue('city', hit.city, { shouldDirty: true });
    if (hit.state) setValue('state', hit.state, { shouldDirty: true });
    if (hit.postcode) setValue('postcode', hit.postcode, { shouldDirty: true });
    setValue('lat', hit.lat, { shouldDirty: true });
    setValue('lng', hit.lng, { shouldDirty: true });
  }

  async function onSubmit(data: OutletCreate) {
    setServerError(null);
    try {
      const isEdit = !!outletId;
      // An unchanged owner save would still re-send every field and take a
      // non-hotel outlet offline for review, so nothing is sent.
      if (isEdit && Object.keys(dirtyFields).length === 0) {
        showFeedback('info', t('outletForm.noChanges'));
        onClose?.();
        return;
      }
      const url = isEdit
        ? `/api/vendors/${vendorId}/outlets/${outletId}`
        : `/api/vendors/${vendorId}/outlets`;
      const taxonomyFields = ['badgeSlugs', 'accommodationTypeSlugs'] as const;
      const changedFields = Object.keys(dirtyFields);
      const taxonomyOnly = isEdit && changedFields.length > 0 && changedFields.every((field) => taxonomyFields.includes(field as (typeof taxonomyFields)[number]));
      const requestData = taxonomyOnly
        ? Object.fromEntries(taxonomyFields.filter((field) => dirtyFields[field]).map((field) => [field, data[field]]))
        // An untouched choice may have been decided while the form was open; sending it would ask for it again.
        : { ...data, badgeSlugs: isEdit && !dirtyFields.badgeSlugs ? undefined : data.badgeSlugs };

      const res = await fetch(url, {
        method: isEdit ? 'PATCH' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(requestData),
      });

      const result = await res.json();
      if (!res.ok) {
        const errorKey = catalogueErrorKey(result.error?.code);
        const message = errorKey ? t(errorKey) : result.error?.message ?? t('outletForm.saveFailed');
        setServerError(message);
        showFeedback('error', message);
        return;
      }
      const wentOfflineForReview = res.status === 200 && isEdit && result.data?.review_status === 'pending_review' && result.data?.status === 'inactive';
      const badgesWait = isEdit && dirtyFields.badgeSlugs && data.badgeSlugs.some((slug) => !badges?.shown.includes(slug));
      showFeedback('success', res.status === 202 ? t('outletForm.hotelPendingReview') : wentOfflineForReview ? t('outletForm.savedPendingReview') : badgesWait ? t('outletForm.badgesPending') : outletId ? t('outletForm.updated') : t('outletForm.created'));
      onSuccess?.();
    } catch {
      setServerError(tCommon('errors.network'));
      showFeedback('error', t('outletForm.saveNetworkError'));
    }
  }

  // Saving must never fail silently: anything the schema refuses is reported here.
  function onInvalid() {
    setServerError(t('outletForm.checkFields'));
    showFeedback('error', t('outletForm.checkFields'));
  }

  const fieldError = (name: 'address' | 'city' | 'state' | 'postcode' | 'country' | 'phone' | 'email' | 'lat' | 'lng') =>
    errors[name] && <p className="mt-1.5 text-xs text-destructive">{errors[name]?.message}</p>;

  return (
    <form onSubmit={handleSubmit(onSubmit, onInvalid)} className="flex min-h-0 flex-1 flex-col">
      <div data-outlet-form-scroll-region className="min-h-0 flex-1 space-y-6 overflow-y-auto overscroll-contain px-5 py-5 sm:px-6 sm:py-6">
        {outletId && showAccommodationTypes && (
          <p className="rounded-xl border border-border bg-muted/50 px-3.5 py-2.5 text-xs leading-5 text-muted-foreground">{t('outletForm.reviewNotice')}</p>
        )}
        {serverError && (
          <div role="alert" className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700 dark:border-red-500/30 dark:bg-red-500/10 dark:text-red-200">
            {serverError}
          </div>
        )}

        <section className="space-y-4" aria-labelledby="outlet-business-details">
          <h3 id="outlet-business-details" className={sectionTitleClass}>{t('outletForm.sections.businessDetails')}</h3>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="sm:col-span-2">
              <label htmlFor="outlet-name" className={fieldLabelClass}>{t('outletForm.nameRequired')}</label>
              <Input id="outlet-name" {...register('name')} placeholder={t('outletForm.namePlaceholder')} className={fieldSurfaceClass} />
              {errors.name && <p className="mt-1.5 text-xs text-destructive">{errors.name.message}</p>}
            </div>
            <div className="sm:col-span-2">
              <label className={fieldLabelClass}>{t('outletForm.address')}</label>
              <AddressAutocomplete
                value={address || ''}
                onChange={(value) => setValue('address', value, { shouldDirty: true })}
                onSelect={applyAddress}
                placeholder={t('outletForm.addressPlaceholder')}
                inputClassName={fieldSurfaceClass}
              />
              {fieldError('address')}
              <p className="mt-1.5 text-xs text-muted-foreground">{t('outletForm.addressHint')}</p>
            </div>
            <div>
              <label htmlFor="outlet-city" className={fieldLabelClass}>{t('outletForm.city')}</label>
              <Input id="outlet-city" {...register('city')} placeholder={t('outletForm.cityPlaceholder')} className={fieldSurfaceClass} />
              {fieldError('city')}
            </div>
            <div>
              <label htmlFor="outlet-state" className={fieldLabelClass}>{t('outletForm.state')}</label>
              <Input id="outlet-state" {...register('state')} placeholder={t('outletForm.statePlaceholder')} className={fieldSurfaceClass} />
              {fieldError('state')}
            </div>
            <div>
              <label htmlFor="outlet-postcode" className={fieldLabelClass}>{t('outletForm.postcode')}</label>
              <Input id="outlet-postcode" {...register('postcode')} placeholder="50450" className={`${fieldSurfaceClass} tabular-nums`} />
              {fieldError('postcode')}
            </div>
            <div>
              <label htmlFor="outlet-country" className={fieldLabelClass}>{t('outletForm.country')}</label>
              <Input id="outlet-country" {...register('country')} placeholder={t('outletForm.countryPlaceholder')} className={fieldSurfaceClass} />
              {fieldError('country')}
            </div>
          </div>
        </section>

        <section className="space-y-4 border-t border-border/80 pt-6" aria-labelledby="outlet-contact-map">
          <h3 id="outlet-contact-map" className={sectionTitleClass}>{t('outletForm.sections.contactAndMap')}</h3>
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="outlet-phone" className={fieldLabelClass}>{t('outletForm.phone')}</label>
              <Input id="outlet-phone" {...register('phone')} placeholder={SAMPLE_MY_PHONE} className={`${fieldSurfaceClass} tabular-nums`} />
              {fieldError('phone')}
            </div>
            <div>
              <label htmlFor="outlet-email" className={fieldLabelClass}>{t('outletForm.email')}</label>
              <Input id="outlet-email" {...register('email')} type="email" placeholder={t('outletForm.emailPlaceholder')} className={fieldSurfaceClass} />
              {fieldError('email')}
            </div>
            <div>
              <label htmlFor="outlet-lat" className={fieldLabelClass}>{t('outletForm.latitude')}</label>
              <Input id="outlet-lat" {...register('lat', { setValueAs: optionalNumber })} type="number" step="any" placeholder="3.1577" className={`${fieldSurfaceClass} tabular-nums`} />
              {fieldError('lat')}
            </div>
            <div>
              <label htmlFor="outlet-lng" className={fieldLabelClass}>{t('outletForm.longitude')}</label>
              <Input id="outlet-lng" {...register('lng', { setValueAs: optionalNumber })} type="number" step="any" placeholder="101.7118" className={`${fieldSurfaceClass} tabular-nums`} />
              {fieldError('lng')}
            </div>
          </div>
        </section>

        <section className="space-y-4 border-t border-border/80 pt-6" aria-labelledby="outlet-visitor-options">
          <h3 id="outlet-visitor-options" className={sectionTitleClass}>{t('outletForm.sections.visitorOptions')}</h3>
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="outlet-wheelchair" className={fieldLabelClass}>{t('outletForm.wheelchair')}</label>
              <select
                id="outlet-wheelchair"
                {...register('wheelchairAccessible', { setValueAs: optionalBoolean })}
                className={`${fieldSurfaceClass} cursor-pointer`}
              >
                <option value="">{t('outletForm.notSpecified')}</option>
                <option value="true">{t('outletForm.yes')}</option>
                <option value="false">{t('outletForm.no')}</option>
              </select>
            </div>
            <div>
              <label htmlFor="outlet-pet-friendly" className={fieldLabelClass}>{t('outletForm.petFriendly')}</label>
              <select
                id="outlet-pet-friendly"
                {...register('petFriendly', { setValueAs: optionalBoolean })}
                className={`${fieldSurfaceClass} cursor-pointer`}
              >
                <option value="">{t('outletForm.notSpecified')}</option>
                <option value="true">{t('outletForm.yes')}</option>
                <option value="false">{t('outletForm.no')}</option>
              </select>
            </div>
          </div>

          <div role="group" aria-labelledby="outlet-food-modes-label" className="space-y-2.5 pt-1">
            <div>
              <p id="outlet-food-modes-label" className="text-[13px] font-medium text-foreground/90">{t('outletForm.foodServiceModes')}</p>
              <p className="mt-0.5 text-xs text-muted-foreground">{t('outletForm.foodServiceModesHint')}</p>
            </div>
            <div className="flex flex-wrap gap-2">
              {(['dine_in', 'takeaway'] as const).map((mode) => {
                const checked = foodServiceModes.includes(mode);
                return (
                  <button
                    key={mode}
                    type="button"
                    role="checkbox"
                    aria-checked={checked}
                    onClick={() => {
                      const next = checked
                        ? foodServiceModes.filter((value) => value !== mode)
                        : [...foodServiceModes, mode];
                      setValue('foodServiceModes', next, { shouldDirty: true, shouldValidate: true });
                    }}
                    className={`${pillBaseClass} ${checked ? pillSelectedClass : pillIdleClass}`}
                  >
                    <span
                      aria-hidden="true"
                      className={`inline-flex size-4 shrink-0 items-center justify-center rounded-full border transition-colors ${
                        checked
                          ? 'border-primary bg-primary text-primary-foreground'
                          : 'border-foreground/25 bg-background dark:border-white/20 dark:bg-transparent'
                      }`}
                    >
                      {checked && <CheckIcon size={10} />}
                    </span>
                    <span>{mode === 'dine_in' ? t('outletForm.dine_in') : t('outletForm.takeaway')}</span>
                  </button>
                );
              })}
            </div>
            {errors.foodServiceModes && <p className="text-xs text-destructive">{t('outletForm.foodServiceModeRequired')}</p>}
          </div>
        </section>

        <section className="space-y-4 border-t border-border/80 pt-6" aria-labelledby="outlet-categories">
          <h3 id="outlet-categories" className={sectionTitleClass}>{t('outletForm.sections.outletCategories')}</h3>
          <div className="space-y-5">
            <div role="group" aria-labelledby="outlet-badges-label" className="space-y-2.5">
              <div className="flex flex-wrap items-baseline justify-between gap-x-3">
                <p id="outlet-badges-label" className="text-[13px] font-medium text-foreground/90">{t('taxonomy.outletBadges.title')}</p>
                <p className="text-xs text-muted-foreground" aria-live="polite">{t('taxonomy.outletBadges.count', { chosen: badgeSlugs.length, max: MAX_OUTLET_BADGES })}</p>
              </div>
              <div className="flex flex-wrap gap-2">
                {(badges?.options ?? []).map((badge) => {
                  const { slug } = badge;
                  const checked = badgeSlugs.includes(slug);
                  const isWaiting = checked && badges?.choice?.pending.includes(slug);
                  return (
                    <button
                      key={slug}
                      id={`outlet-badge-${slug}`}
                      type="button"
                      role="checkbox"
                      aria-checked={checked}
                      disabled={!checked && badgeSlugs.length >= MAX_OUTLET_BADGES}
                      onClick={() =>
                        setValue(
                          'badgeSlugs',
                          checked ? badgeSlugs.filter((value) => value !== slug) : [...badgeSlugs, slug],
                          { shouldDirty: true, shouldValidate: true },
                        )
                      }
                      className={`${pillBaseClass} ${checked ? pillSelectedClass : pillIdleClass}`}
                    >
                      <span
                        aria-hidden="true"
                        className={`inline-flex size-4 shrink-0 items-center justify-center rounded-full border transition-colors ${
                          checked
                            ? 'border-primary bg-primary text-primary-foreground'
                            : 'border-foreground/25 bg-background dark:border-white/20 dark:bg-transparent'
                        }`}
                      >
                        {checked && <CheckIcon size={10} />}
                      </span>
                      <span>{badgeLabel(badge, i18n.language)}</span>
                      {isWaiting && <span className="inline-flex items-center gap-1 text-xs font-normal text-muted-foreground"><StatusIcon status="pending" />{t('taxonomy.outletBadges.inReview')}</span>}
                    </button>
                  );
                })}
              </div>
              {badges?.choice?.rejected && (
                <div className="flex items-start gap-2 text-xs text-foreground/80">
                  <StatusIcon status="rejected" className="mt-0.5 shrink-0 text-destructive" />
                  <div className="min-w-0 break-words">
                    <p className="font-medium">{t('taxonomy.outletBadges.rejected', { names: badges.choice.rejected.badges.map((badge) => badgeLabel(badge, i18n.language)).join(', ') })}</p>
                    <p>{[badges.choice.rejected.reasonCategory && tCommon(`reviewReasons.${badges.choice.rejected.reasonCategory}`), badges.choice.rejected.note].filter(Boolean).join(': ')}</p>
                  </div>
                </div>
              )}
              {errors.badgeSlugs && <p className="text-xs text-destructive">{errors.badgeSlugs.message}</p>}
            </div>

            {showAccommodationTypes && (
              <div role="group" aria-labelledby="outlet-accommodation-types-label" className="space-y-2.5">
                <p id="outlet-accommodation-types-label" className="text-[13px] font-medium text-foreground/90">{t('taxonomy.accommodationTypes.title')}</p>
                <div className="flex flex-wrap gap-2">
                  {ACCOMMODATION_PROPERTY_TYPES.map(({ slug }) => {
                    const checked = accommodationTypeSlugs.includes(slug);
                    return (
                      <button
                        key={slug}
                        id={`property-type-${slug}`}
                        type="button"
                        role="checkbox"
                        aria-checked={checked}
                        onClick={() =>
                          setValue(
                            'accommodationTypeSlugs',
                            checked ? accommodationTypeSlugs.filter((value) => value !== slug) : [...accommodationTypeSlugs, slug],
                            { shouldDirty: true, shouldValidate: true },
                          )
                        }
                        className={`${pillBaseClass} ${checked ? pillSelectedClass : pillIdleClass}`}
                      >
                        <span
                          aria-hidden="true"
                          className={`inline-flex size-4 shrink-0 items-center justify-center rounded-full border transition-colors ${
                            checked
                              ? 'border-primary bg-primary text-primary-foreground'
                              : 'border-foreground/25 bg-background dark:border-white/20 dark:bg-transparent'
                          }`}
                        >
                          {checked && <CheckIcon size={10} />}
                        </span>
                        <span>{t(`taxonomy.accommodationTypes.options.${slug}`)}</span>
                      </button>
                    );
                  })}
                </div>
                {errors.accommodationTypeSlugs && <p className="text-xs text-destructive">{errors.accommodationTypeSlugs.message}</p>}
              </div>
            )}
          </div>
        </section>

        <section className="space-y-4 border-t border-border/80 pt-6" aria-labelledby="outlet-welcome-message">
          <h3 id="outlet-welcome-message" className={sectionTitleClass}>{t('outletForm.sections.welcomeMessage')}</h3>
          <div className="space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <label htmlFor="outlet-welcome-textarea" className="text-[13px] font-medium text-foreground/90">{t('outletForm.welcomeMessage')}</label>
              <div className="inline-flex items-center gap-2.5">
                <label htmlFor="outlet-welcome-enabled" className="cursor-pointer text-xs font-medium text-muted-foreground">
                  {t('outletForm.autoWelcome')}
                </label>
                <Switch
                  id="outlet-welcome-enabled"
                  checked={Boolean(welcomeEnabled)}
                  onCheckedChange={(checked) => setValue('welcomeEnabled', checked, { shouldDirty: true })}
                  aria-label={t('outletForm.autoWelcome')}
                />
              </div>
            </div>
            <textarea
              id="outlet-welcome-textarea"
              {...register('welcomeMessage')}
              rows={3}
              placeholder={t('outletForm.welcomePlaceholder')}
              className="w-full resize-y rounded-xl border border-input bg-background px-3.5 py-2.5 text-sm leading-relaxed text-foreground shadow-[0_1px_2px_rgba(17,24,39,0.03)] transition-[border-color,box-shadow,background-color] placeholder:text-muted-foreground/75 hover:border-foreground/25 focus-visible:border-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/15 dark:bg-muted/35 dark:shadow-none"
            />
            {errors.welcomeMessage && <p className="text-xs text-destructive">{errors.welcomeMessage.message}</p>}
          </div>
        </section>
      </div>

      <div data-outlet-form-actions className="sticky bottom-0 z-10 flex shrink-0 items-center justify-end gap-2.5 border-t border-border bg-card/95 px-5 py-3.5 pb-[max(env(safe-area-inset-bottom),0.875rem)] sm:px-6">
        {onClose && (
          <Button type="button" variant="outline" onClick={onClose}>{tCommon('actions.cancel')}</Button>
        )}
        <Button type="submit" disabled={isSubmitting}>
          {isSubmitting ? t('outletForm.saving') : t('outletForm.save')}
        </Button>
      </div>
    </form>
  );
}
