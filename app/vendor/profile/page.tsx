'use client';

import { FormEvent, useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Buildings2Icon } from '@solar-icons/react/linear/buildings-2';
import { CheckCircleIcon } from '@solar-icons/react/linear/check-circle';
import { CopyIcon } from '@solar-icons/react/linear/copy';
import { SquareArrowRightUpIcon } from '@solar-icons/react/linear/square-arrow-right-up';
import { EyeIcon } from '@solar-icons/react/linear/eye';
import { LinkIcon } from '@solar-icons/react/linear/link';
import { ShieldCheckIcon } from '@solar-icons/react/linear/shield-check';
import { useAiDraftOutcome } from '@/hooks/use-ai-draft-outcome';
import { useAuth } from '@/hooks/use-auth';
import { useVendorReadOnly } from '@/hooks/use-vendor-read-only';
import ProductMediaUploader from '@/components/vendor/product-media-uploader';
import VendorOnboardingDocumentsPanel from '@/components/vendor/vendor-onboarding-documents-panel';
import AiWritingAssistant from '@/components/vendor/ai-writing-assistant';
import { Checkbox } from '@/components/ui/checkbox';
import { BUSINESS_TYPE_OPTIONS } from '@/lib/vendor/profile-ui';
import { MAX_VENDOR_BUSINESS_TYPES, normalizeVendorBusinessTypes, vendorUpdateSchema, type VendorBusinessType } from '@/lib/validation/vendor-schemas';
import { vendorImageUrl } from '@/lib/storage/vendor-image';
import { VendorPageHeader } from '@/components/vendor/vendor-page-header';
import {
  UnderlineSectionTabs,
  UnderlineSectionTabsContent,
  UnderlineSectionTabsList,
  VendorDirtyBar,
} from '@/components/vendor/vendor-primitives';
import { requestErrorMessage } from '@/lib/request-error-message';

type VendorProfile = {
  name: string;
  slug: string;
  description: string | null;
  business_type: string | null;
  business_types?: string[] | null;
  kind?: 'shop' | 'event' | null;
  logo_url: string | null;
  cover_url: string | null;
  status: string;
  updated_at?: string | null;
  /** Staff asked this approved shop for documents. */
  information_due_at?: string | null;
};

type ProfileForm = {
  name: string;
  slug: string;
  description: string;
  businessTypes: VendorBusinessType[];
  logoUrl: string;
  coverUrl: string;
};

type ProfileSectionTab = 'identity' | 'visuals' | 'storefront' | 'verification';

const MAX_DESCRIPTION_LENGTH = 2000;
const FIELD_CLASS = 'mt-2 h-11 w-full rounded-xl border border-input bg-card px-3.5 text-sm text-foreground outline-none transition placeholder:text-muted-foreground hover:border-foreground/25 focus:border-primary focus:ring-4 focus:ring-primary/10 dark:border-border dark:bg-background';

function formFromProfile(data: VendorProfile): ProfileForm {
  return {
    name: data.name,
    slug: data.slug,
    description: data.description || '',
    businessTypes: normalizeVendorBusinessTypes({
      businessTypes: data.business_types,
      businessType: data.business_type,
    }),
    logoUrl: data.logo_url || '',
    coverUrl: data.cover_url || '',
  };
}

function isSameForm(left: ProfileForm, right: ProfileForm) {
  return JSON.stringify(left) === JSON.stringify(right);
}

function ImageFallback({ label, className }: { label: string; className: string }) {
  return <div className={`flex items-center justify-center bg-muted text-center text-xs font-semibold text-primary/60 ${className}`}>{label}</div>;
}

function ProfileImage({ src, alt, fallback, className }: { src: string; alt: string; fallback: string; className: string }) {
  const [failed, setFailed] = useState(false);
  const resolvedSrc = vendorImageUrl(src);
  if (!resolvedSrc || failed) return <ImageFallback label={fallback} className={className} />;
  // Profile images can be external URLs or Supabase public URLs, so next/image cannot optimize them without changing config.
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={resolvedSrc} alt={alt} className={className} onError={() => setFailed(true)} />;
}

export default function VendorProfilePage() {
  const { t } = useTranslation('vendor');
  const { user, activeWorkspace } = useAuth();
  const readOnly = useVendorReadOnly();
  const vendorId = user?.activeVendorId;
  const [profile, setProfile] = useState<VendorProfile | null>(null);
  const [form, setForm] = useState<ProfileForm>({ name: '', slug: '', description: '', businessTypes: [], logoUrl: '', coverUrl: '' });
  const [savedForm, setSavedForm] = useState<ProfileForm>(form);
  const [activeTab, setActiveTab] = useState<ProfileSectionTab>(activeWorkspace?.informationDueAt ? 'verification' : 'identity');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [businessTypesError, setBusinessTypesError] = useState<string | null>(null);
  const [aiBusy, setAiBusy] = useState(false);
  const [aiDraft, setAiDraft] = useState<string | null>(null);
  const [aiError, setAiError] = useState<string | null>(null);
  const aiOutcome = useAiDraftOutcome(vendorId);
  const isDirty = useMemo(() => !isSameForm(form, savedForm), [form, savedForm]);
  const isShopVendor = profile?.kind !== 'event';
  const hasLegacyOverflow = form.businessTypes.length > MAX_VENDOR_BUSINESS_TYPES;
  const publicProfileHref = vendorId ? `/guest/vendor/${vendorId}` : '#';

  const loadProfile = useCallback(async () => {
    if (!vendorId) return;
    try {
      const response = await fetch(`/api/vendors/${vendorId}`, { cache: 'no-store' });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error?.message || t('ui.profile.loadFailed'));
      const data = payload.data as VendorProfile;
      const nextForm = formFromProfile(data);
      setProfile(data);
      setForm(nextForm);
      setSavedForm(nextForm);
    } catch (reason) {
      setError(requestErrorMessage(reason, t('ui.profile.loadFailed')));
    } finally {
      setLoading(false);
    }
  }, [t, vendorId]);

  useEffect(() => {
    if (!vendorId) return;
    let active = true;
    fetch(`/api/vendors/${vendorId}`, { cache: 'no-store' })
      .then(async (response) => {
        const payload = await response.json();
        if (!active) return;
        if (!response.ok) throw new Error(payload.error?.message || t('ui.profile.loadFailed'));
        const data = payload.data as VendorProfile;
        const nextForm = formFromProfile(data);
        setProfile(data);
        setForm(nextForm);
        setSavedForm(nextForm);
      })
      .catch((reason: unknown) => {
        if (active) setError(requestErrorMessage(reason, t('ui.profile.loadFailed')));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => { active = false; };
  }, [t, vendorId]);

  function updateField<K extends keyof ProfileForm>(field: K, value: ProfileForm[K]) {
    setForm((current) => ({ ...current, [field]: value }));
    setMessage(null);
    setError(null);
    if (field === 'businessTypes') setBusinessTypesError(null);
  }

  function toggleBusinessType(type: VendorBusinessType, checked: boolean) {
    if (checked && !form.businessTypes.includes(type) && form.businessTypes.length >= MAX_VENDOR_BUSINESS_TYPES) {
      return;
    }
    const next = checked
      ? (form.businessTypes.includes(type) ? form.businessTypes : [...form.businessTypes, type])
      : form.businessTypes.filter((item) => item !== type);
    updateField('businessTypes', next);
  }

  async function generateProfileDraft() {
    if (!vendorId) return;
    aiOutcome.settle('discarded');
    setAiBusy(true); setAiError(null); setAiDraft(null);
    try {
      const response = await fetch(`/api/vendors/${vendorId}/ai/content`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          surface: 'business_profile',
          name: form.name,
          businessType: form.businessTypes[0] || '',
          description: form.description,
        }),
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(payload.error?.message || t('ui.profile.aiUnavailable'));
      setAiDraft(payload.data?.draft || null);
      aiOutcome.track(payload.data?.generationId);
    } catch (reason) {
      setAiError(requestErrorMessage(reason, t('ui.profile.aiUnavailable')));
    } finally { setAiBusy(false); }
  }

  async function save(event?: FormEvent) {
    event?.preventDefault();
    if (!vendorId || !isDirty) return;
    if (isShopVendor && form.businessTypes.length === 0) {
      setActiveTab('identity');
      setBusinessTypesError(t('ui.profile.businessTypesRequired'));
      return;
    }
    if (form.businessTypes.length > MAX_VENDOR_BUSINESS_TYPES) {
      setActiveTab('identity');
      setBusinessTypesError(t('ui.profile.businessTypesTooMany', { max: MAX_VENDOR_BUSINESS_TYPES }));
      return;
    }
    // Only what was edited: a shop imported with an older cover address must still be able to change its text.
    const changes = {
      ...(form.name !== savedForm.name ? { name: form.name } : {}),
      ...(form.slug !== savedForm.slug ? { slug: form.slug } : {}),
      ...(form.description !== savedForm.description ? { description: form.description } : {}),
      ...(form.businessTypes.join() !== savedForm.businessTypes.join() ? { businessTypes: form.businessTypes, businessType: form.businessTypes[0] || '' } : {}),
      ...(form.logoUrl !== savedForm.logoUrl ? { logoUrl: form.logoUrl } : {}),
      ...(form.coverUrl !== savedForm.coverUrl ? { coverUrl: form.coverUrl } : {}),
    };
    const issue = vendorUpdateSchema.safeParse(changes).error?.issues[0];
    if (issue) {
      setMessage(null);
      setError(issue.path[0] === 'slug' ? t('ui.profile.slugInvalid') : t(issue.message));
      return;
    }
    setSaving(true); setError(null); setMessage(null); setBusinessTypesError(null);
    try {
      const response = await fetch(`/api/vendors/${vendorId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...changes,
          expectedUpdatedAt: profile?.updated_at ?? undefined,
        }),
      });
      const payload = await response.json();
      if (!response.ok) {
        if (response.status === 409) {
          await loadProfile();
        }
        throw new Error(payload.error?.message || t('ui.profile.saveFailed'));
      }
      const nextProfile = payload.data as VendorProfile;
      const nextForm = formFromProfile(nextProfile);
      setProfile(nextProfile);
      setForm(nextForm);
      setSavedForm(nextForm);
      setMessage(t('ui.profile.saved'));
    } catch (reason) {
      setError(requestErrorMessage(reason, t('ui.profile.saveFailed')));
    } finally { setSaving(false); }
  }

  async function copyPublicLink() {
    if (!vendorId || !navigator.clipboard) return;
    await navigator.clipboard.writeText(`${window.location.origin}${publicProfileHref}`);
    setMessage(t('ui.profile.profileLinkCopied'));
  }

  if (loading) {
    return (
      <div className="space-y-4">
        <div className="h-12 w-56 animate-pulse rounded-2xl bg-muted/80" />
        <div className="h-72 animate-pulse rounded-[20px] bg-[var(--vp-surface-tint,rgba(15,27,76,0.026))] dark:bg-white/[0.032]" />
      </div>
    );
  }

  const currentStatus = profile?.status || 'pending';
  const showOnboardingDocuments = Boolean(vendorId && isShopVendor && (currentStatus !== 'approved' || profile?.information_due_at));
  const statusTone = currentStatus === 'approved'
    ? 'bg-emerald-500/10 text-emerald-800 dark:text-emerald-200'
    : currentStatus === 'suspended'
      ? 'bg-rose-500/10 text-rose-800 dark:text-rose-200'
      : 'bg-amber-500/10 text-amber-900 dark:text-amber-200';
  const previewBusinessTypes = form.businessTypes.length > 0
    ? form.businessTypes.map((type) => t(`ui.profile.businessTypes.${type}`)).join(' · ')
    : t('ui.profile.notSelected');

  const sectionTabs: { value: ProfileSectionTab; label: string }[] = [
    { value: 'identity', label: t('ui.profile.tabs.identity') },
    { value: 'visuals', label: t('ui.profile.tabs.visuals') },
    { value: 'storefront', label: t('ui.profile.tabs.location') },
    ...(showOnboardingDocuments ? [{ value: 'verification' as const, label: t('ui.profile.tabs.documents') }] : []),
  ];

  return (
    <div className="space-y-7 pb-20">
      <VendorPageHeader
        title={t('ui.profile.title')}
        actions={
          <button
            type="button"
            onClick={() => void copyPublicLink()}
            disabled={!vendorId}
            aria-label={t('ui.profile.copyProfileLink')}
            title={t('ui.profile.copyProfileLink')}
            className="vp-btn-secondary group inline-flex size-9 cursor-pointer items-center justify-center p-0 text-xs font-semibold outline-none disabled:cursor-not-allowed disabled:opacity-50 sm:min-h-10 sm:w-auto sm:gap-2 sm:px-4 sm:py-2"
          >
            <CopyIcon size={15} className="vp-ico-tilt shrink-0" />
            <span className="hidden sm:inline">{t('ui.profile.copyProfileLink')}</span>
          </button>
        }
      />

      {error && <div role="alert" className="vp-sheet-up-in max-w-5xl rounded-2xl bg-rose-500/10 px-4 py-3 text-sm text-rose-700 dark:text-rose-200">{error}</div>}
      {message && <div role="status" className="vp-sheet-up-in max-w-5xl rounded-2xl bg-[var(--vp-surface-tint,rgba(15,27,76,0.04))] px-4 py-3 text-sm font-medium text-foreground dark:bg-white/[0.06]">{message}</div>}

      <UnderlineSectionTabs<ProfileSectionTab> value={activeTab} onValueChange={setActiveTab} className="gap-6">
        <UnderlineSectionTabsList<ProfileSectionTab>
          ariaLabel={t('ui.profile.title')}
          options={sectionTabs}
        />

      <form id="business-profile-form" onSubmit={(event) => void save(event)} className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_360px]">
        <div className="min-w-0">
          <UnderlineSectionTabsContent value="identity" className="vp-panel-enter min-w-0"><fieldset disabled={readOnly} className="min-w-0 space-y-5">
            <section className="vp-stage-tint space-y-6 rounded-[22px] p-5 sm:p-6">
              <div className="flex items-center gap-3">
                <div className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-secondary/80 text-primary dark:bg-white/[0.08] dark:text-foreground">
                  <Buildings2Icon size={18} />
                </div>
                <h2 className="text-[1.0625rem] font-semibold leading-6 tracking-[-0.018em] text-foreground">{t('ui.profile.businessIdentity')}</h2>
              </div>
              <div className="grid gap-5 sm:grid-cols-2">
                <label className="text-sm font-semibold text-foreground sm:col-span-2">
                  {t('ui.profile.businessName')}
                  <input required value={form.name} onChange={(event) => updateField('name', event.target.value)} className={FIELD_CLASS} />
                </label>
                <fieldset
                  className="sm:col-span-2"
                  aria-invalid={Boolean(businessTypesError || hasLegacyOverflow)}
                  aria-describedby={businessTypesError || hasLegacyOverflow ? 'profile-business-types-hint profile-business-types-error' : 'profile-business-types-hint'}
                >
                  <legend className="mb-2 block w-full p-0 text-sm font-semibold text-foreground">
                    <span className="flex w-full items-center justify-between gap-3">
                      <span className="flex flex-wrap items-center gap-1.5">
                        <span>{t('ui.profile.businessType')}</span>
                        <span className="text-xs font-normal text-muted-foreground">
                          {t('ui.profile.businessTypesLimit', { max: MAX_VENDOR_BUSINESS_TYPES })}
                        </span>
                      </span>
                      <span className="shrink-0 text-xs font-medium tabular-nums text-muted-foreground">
                        {t('ui.profile.businessTypesCount', { selected: form.businessTypes.length, max: MAX_VENDOR_BUSINESS_TYPES })}
                      </span>
                    </span>
                  </legend>
                  <p id="profile-business-types-hint" className="mb-2.5 text-xs leading-5 text-muted-foreground">
                    {t('ui.profile.primaryCategoryHint')}
                  </p>
                  <div className="grid gap-2.5 sm:grid-cols-2">
                    {BUSINESS_TYPE_OPTIONS.map((option) => {
                      const id = `profile-business-type-${option.value}`;
                      const checked = form.businessTypes.includes(option.value);
                      const isPrimary = form.businessTypes[0] === option.value;
                      const atLimit = !checked && form.businessTypes.length >= MAX_VENDOR_BUSINESS_TYPES;
                      return (
                        <label
                          key={option.value}
                          htmlFor={id}
                          className={`flex min-h-11 items-center gap-2.5 rounded-2xl px-3.5 py-2.5 text-sm font-medium ring-1 transition ${
                            checked
                              ? 'bg-primary/[0.06] text-foreground ring-primary/40 dark:bg-primary/20'
                              : 'bg-card/80 text-foreground ring-border/60 hover:bg-card dark:bg-white/[0.03] dark:ring-white/10 dark:hover:bg-white/[0.06]'
                          } ${atLimit ? 'cursor-not-allowed opacity-55' : 'cursor-pointer'}`}
                        >
                          <Checkbox
                            id={id}
                            checked={checked}
                            disabled={atLimit}
                            onCheckedChange={(nextChecked) => toggleBusinessType(option.value, Boolean(nextChecked))}
                          />
                          <span className="min-w-0 flex-1 break-words leading-snug">{t(`ui.profile.businessTypes.${option.value}`)}</span>
                          {isPrimary && (
                            <span className="shrink-0 rounded-full bg-primary px-2 py-0.5 text-[11px] font-semibold text-primary-foreground">
                              {t('ui.profile.primaryCategoryBadge')}
                            </span>
                          )}
                        </label>
                      );
                    })}
                  </div>
                  {form.businessTypes.length >= MAX_VENDOR_BUSINESS_TYPES && !hasLegacyOverflow && (
                    <p role="status" aria-live="polite" className="mt-2 text-xs leading-5 text-muted-foreground">
                      {t('ui.profile.businessTypesAtLimit', { max: MAX_VENDOR_BUSINESS_TYPES })}
                    </p>
                  )}
                  {form.businessTypes.includes('other') && (
                    <p className="mt-2 text-xs leading-5 text-muted-foreground">
                      {t('ui.profile.otherCategoryHint')}
                    </p>
                  )}
                  {(businessTypesError || hasLegacyOverflow) && (
                    <p id="profile-business-types-error" role="alert" className="mt-2 text-xs font-medium text-destructive">
                      {businessTypesError ?? t('ui.profile.businessTypesTooMany', { max: MAX_VENDOR_BUSINESS_TYPES })}
                    </p>
                  )}
                </fieldset>
                <div className="text-sm font-semibold text-foreground sm:col-span-2">
                  <label htmlFor="vendor-profile-description">{t('ui.profile.descriptionLabel')}</label>
                  <div className="mt-3">
                    <AiWritingAssistant
                      draft={aiDraft}
                      busy={aiBusy}
                      error={aiError}
                      onGenerate={() => void generateProfileDraft()}
                      onApply={() => { if (aiDraft) updateField('description', aiDraft); setAiDraft(null); aiOutcome.settle('applied'); }}
                      onDiscard={() => { setAiDraft(null); aiOutcome.settle('discarded'); }}
                    />
                  </div>
                  <textarea
                    id="vendor-profile-description"
                    value={form.description}
                    maxLength={MAX_DESCRIPTION_LENGTH}
                    onChange={(event) => updateField('description', event.target.value)}
                    rows={5}
                    className="mt-3 w-full rounded-2xl border border-input bg-card px-3.5 py-3 text-sm leading-6 text-foreground outline-none transition placeholder:text-muted-foreground hover:border-foreground/25 focus:border-primary focus:ring-4 focus:ring-primary/10 dark:border-border dark:bg-background"
                  />
                  <span className="mt-1 block text-right text-xs font-medium tabular-nums text-muted-foreground">
                    {form.description.length} / {MAX_DESCRIPTION_LENGTH}
                  </span>
                </div>
              </div>
            </section>
          </fieldset></UnderlineSectionTabsContent>

          <UnderlineSectionTabsContent value="visuals" className="vp-panel-enter min-w-0"><fieldset disabled={readOnly} className="min-w-0 space-y-5">
              <section className="vp-stage-tint space-y-6 rounded-[22px] p-5 sm:p-6">
                <div className="flex items-center gap-3">
                  <div className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-secondary/80 text-primary dark:bg-white/[0.08] dark:text-foreground">
                    <EyeIcon size={18} />
                  </div>
                  <h2 className="text-[1.0625rem] font-semibold leading-6 tracking-[-0.018em] text-foreground">{t('ui.profile.brandAssets')}</h2>
                </div>
                <div className="grid gap-6 lg:grid-cols-2">
                  <div>
                    <label className="text-sm font-semibold text-foreground">{t('ui.profile.logo')}</label>
                    <div className="mt-2">
                      <ProductMediaUploader vendorId={vendorId || ''} shape="square" value={vendorImageUrl(form.logoUrl)} successMessage={t('ui.profile.logoUploaded')} onUploaded={(media) => updateField('logoUrl', media.url)} onError={(uploadError) => setError(uploadError || null)} />
                    </div>
                    <button type="button" onClick={() => updateField('logoUrl', '')} disabled={!form.logoUrl} className="mt-2 cursor-pointer text-xs font-semibold text-muted-foreground underline underline-offset-4 transition-colors hover:text-rose-600 disabled:cursor-not-allowed disabled:no-underline disabled:opacity-50 dark:hover:text-rose-300">
                      {t('ui.profile.removeLogo')}
                    </button>
                  </div>
                  <div>
                    <label className="text-sm font-semibold text-foreground">{t('ui.profile.coverImage')}</label>
                    <div className="mt-2">
                      <ProductMediaUploader vendorId={vendorId || ''} shape="cover" value={vendorImageUrl(form.coverUrl)} successMessage={t('ui.profile.coverUploaded')} onUploaded={(media) => updateField('coverUrl', media.url)} onError={(uploadError) => setError(uploadError || null)} />
                    </div>
                    <button type="button" onClick={() => updateField('coverUrl', '')} disabled={!form.coverUrl} className="mt-2 cursor-pointer text-xs font-semibold text-muted-foreground underline underline-offset-4 transition-colors hover:text-rose-600 disabled:cursor-not-allowed disabled:no-underline disabled:opacity-50 dark:hover:text-rose-300">
                      {t('ui.profile.removeCover')}
                    </button>
                  </div>
                </div>
              </section>
          </fieldset></UnderlineSectionTabsContent>

          <UnderlineSectionTabsContent value="storefront" className="vp-panel-enter min-w-0"><fieldset disabled={readOnly} className="min-w-0 space-y-5">
            <section className="vp-stage-tint rounded-[22px] p-5 sm:p-6">
              <div className="flex items-start gap-3">
                <div className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-secondary/80 text-primary dark:bg-white/[0.08] dark:text-foreground">
                  <LinkIcon size={18} />
                </div>
                <div className="min-w-0 flex-1">
                  <h2 className="text-[1.0625rem] font-semibold leading-6 tracking-[-0.018em] text-foreground">{t('ui.profile.publicProfileLink')}</h2>
                  <input value={form.slug} onChange={(event) => updateField('slug', event.target.value)} className={`${FIELD_CLASS} font-mono text-xs`} />
                  <p className="mt-2 text-xs text-muted-foreground">{t('ui.profile.slugHelp')}</p>
                </div>
              </div>
            </section>
          </fieldset></UnderlineSectionTabsContent>

          {showOnboardingDocuments && vendorId && (
            <UnderlineSectionTabsContent value="verification" className="vp-panel-enter min-w-0 space-y-5">
              <VendorOnboardingDocumentsPanel vendorId={vendorId} />
            </UnderlineSectionTabsContent>
          )}
        </div>

        <aside className="space-y-5 xl:sticky xl:top-6 xl:self-start">
          <section className="vp-stage-tint rounded-[22px] p-4">
            <div className="mb-3 flex items-center justify-between px-1">
              <div>
                <p className="inline-flex items-center gap-1.5 text-[11.5px] font-medium tracking-[0.02em] text-muted-foreground/75">
                  <span className="vp-live-dot" aria-hidden="true" />
                  <span>{t('ui.profile.livePreview')}</span>
                </p>
                <h2 className="mt-0.5 text-[1.0625rem] font-semibold leading-6 tracking-[-0.018em] text-foreground">{t('ui.profile.publicProfile')}</h2>
              </div>
              <EyeIcon size={18} className="text-muted-foreground" />
            </div>
            <div className="vp-device-frame overflow-hidden">
              <div className="relative h-36 overflow-hidden bg-secondary">
                <ProfileImage src={form.coverUrl} alt={t('ui.profile.coverPreviewAlt')} fallback={t('ui.profile.coverImage')} className="h-full w-full object-cover" />
                <div className="absolute inset-0 bg-gradient-to-t from-black/45 to-transparent" />
              </div>
              <div className="relative px-5 pb-5">
                <div className="-mt-9 flex size-16 overflow-hidden rounded-2xl border-4 border-card bg-card shadow-sm">
                  <ProfileImage src={form.logoUrl} alt={t('ui.profile.logoPreviewAlt')} fallback={t('ui.profile.logo')} className="h-full w-full object-cover" />
                </div>
                <p className="mt-4 text-[11.5px] font-medium tracking-[0.02em] text-primary">{previewBusinessTypes}</p>
                <h3 className="mt-1 break-words text-xl font-semibold tracking-[-0.02em] text-foreground">{form.name || t('ui.profile.businessNameFallback')}</h3>
                {form.description && <p className="mt-3 line-clamp-4 text-sm leading-6 text-muted-foreground">{form.description}</p>}
                <a href={publicProfileHref} target="_blank" rel="noreferrer" className="group mt-5 inline-flex items-center gap-2 text-sm font-semibold text-primary hover:underline">
                  {t('ui.profile.viewPublicProfile')} <SquareArrowRightUpIcon size={14} className="vp-ico-arrow-ur" />
                </a>
              </div>
            </div>
          </section>

          <section className={`rounded-[22px] p-5 ${statusTone}`}>
            <div className="flex items-start gap-3">
              <div className="mt-0.5 rounded-full bg-card/75 p-1.5">
                <ShieldCheckIcon size={17} />
              </div>
              <div>
                <div className="flex items-center gap-2">
                  <h2 className="text-sm font-semibold">{t(`ui.profile.statusLabels.${currentStatus}`)}</h2>
                  {currentStatus === 'approved' && <CheckCircleIcon size={16} />}
                </div>
                <p className="mt-1.5 text-xs leading-5 opacity-85">{t(`ui.profile.statusDescriptions.${currentStatus}`)}</p>
              </div>
            </div>
          </section>

          <div className="vp-stage-tint vp-card-interactive rounded-[22px] p-5">
            <p className="text-sm font-semibold text-foreground">{t('ui.profile.updateLocation')}</p>
            <a href="/vendor/outlets" className="vp-btn-secondary group mt-3 inline-flex items-center px-4 py-2 text-xs font-semibold outline-none">
              {t('ui.profile.manageOutlets')} <SquareArrowRightUpIcon size={14} className="vp-ico-arrow-ur ml-1.5" />
            </a>
          </div>
        </aside>
      </form>
      </UnderlineSectionTabs>

      <VendorDirtyBar
        visible={isDirty}
        label={t('ui.profile.unsavedChanges')}
        discardLabel={t('ui.common.discard')}
        saveLabel={saving ? t('ui.profile.saving') : t('ui.profile.saveChanges')}
        saving={saving}
        onDiscard={() => {
          setForm(savedForm);
          setMessage(null);
          setError(null);
          setBusinessTypesError(null);
        }}
        formId="business-profile-form"
      />
    </div>
  );
}
