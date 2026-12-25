'use client';

import { useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useTranslation } from 'react-i18next';
import { ArrowRightIcon } from '@solar-icons/react/linear/arrow-right';
import { Buildings2Icon } from '@solar-icons/react/linear/buildings-2';
import { CalendarIcon } from '@solar-icons/react/linear/calendar';
import { CloseIcon } from '@solar-icons/react/linear/close';
import { DocumentTextIcon } from '@solar-icons/react/linear/document-text';
import { GalleryIcon } from '@solar-icons/react/linear/gallery';
import { QuestionCircleIcon } from '@solar-icons/react/linear/question-circle';
import { RefreshIcon } from '@solar-icons/react/linear/refresh';
import { RestartIcon } from '@solar-icons/react/linear/restart';
import { Shop2Icon } from '@solar-icons/react/linear/shop-2';
import { Controller, useForm, useWatch } from 'react-hook-form';
import { useActionFeedback } from '@/components/providers/action-feedback';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import VendorRegistrationImageField from '@/components/vendor/vendor-registration-image-field';
import VendorRegistrationGalleryField from '@/components/vendor/vendor-registration-gallery-field';
import {
  DEFAULT_BUSINESS_DOCUMENT_TYPE,
  validateOnboardingDocumentFile,
} from '@/components/vendor/vendor-onboarding-documents-panel';
import { InternationalPhoneInput } from '@/components/profile/international-phone-input';
import { zodResolver } from '@hookform/resolvers/zod';
import {
  isVendorRegisterValidationKey,
  MAX_VENDOR_BUSINESS_TYPES,
  VENDOR_BUSINESS_TYPES,
  vendorRegisterSchema,
  type VendorBusinessType,
  type VendorRegister,
  type VendorRegisterInput,
} from '@/lib/validation/vendor-schemas';

interface Props {
  onClose?: () => void;
}

const BUSINESS_TYPE_OPTION_KEYS: Record<VendorBusinessType, string> = {
  restaurant: 'registration.options.restaurant',
  tour_operator: 'registration.options.tourOperator',
  accommodation: 'registration.options.accommodation',
  retail: 'registration.options.retail',
  wellness: 'registration.options.wellness',
  adventure: 'registration.options.adventure',
  other: 'registration.options.other',
};

function SectionHelp({ label, children }: { label: string; children: string }) {
  return (
    <details className="group relative shrink-0">
      <summary
        aria-label={label}
        className="flex size-8 cursor-pointer list-none items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40 [&::-webkit-details-marker]:hidden"
      >
        <QuestionCircleIcon size={17} aria-hidden="true" />
      </summary>
      <div role="note" className="absolute left-0 top-full z-30 mt-2 w-[min(18rem,calc(100vw-3rem))] rounded-xl border border-border bg-popover p-3.5 text-xs leading-5 text-popover-foreground shadow-lg sm:left-auto sm:right-0">
        {children}
      </div>
    </details>
  );
}

export default function RegisterVendorForm({ onClose }: Props) {
  const { t } = useTranslation('vendor');
  const { showFeedback } = useActionFeedback();
  const router = useRouter();
  const documentInputRef = useRef<HTMLInputElement>(null);
  const [serverError, setServerError] = useState<string | null>(null);
  const [logoFile, setLogoFile] = useState<File | null>(null);
  const [coverFile, setCoverFile] = useState<File | null>(null);
  const [galleryFiles, setGalleryFiles] = useState<File[]>([]);
  const [logoFileError, setLogoFileError] = useState<string | null>(null);
  const [coverFileError, setCoverFileError] = useState<string | null>(null);
  const [galleryFilesError, setGalleryFilesError] = useState<string | null>(null);
  const [businessDocument, setBusinessDocument] = useState<File | null>(null);
  const [businessDocumentError, setBusinessDocumentError] = useState<string | null>(null);
  const [pendingVendorId, setPendingVendorId] = useState<string | null>(null);
  const [retryingDocumentUpload, setRetryingDocumentUpload] = useState(false);
  const pendingUploadRef = useRef<{ key: string; uploadId: string } | null>(null);

  const {
    control,
    register,
    handleSubmit,
    setValue,
    clearErrors,
    formState: { errors, isSubmitting },
  } = useForm<VendorRegisterInput, unknown, VendorRegister>({
    defaultValues: { vendorKind: 'shop', businessTypes: [] },
    resolver: zodResolver(vendorRegisterSchema),
    mode: 'onTouched',
    reValidateMode: 'onChange',
  });

  const vendorKind = useWatch({ control, name: 'vendorKind' }) ?? 'shop';
  const selectedBusinessTypes = useWatch({ control, name: 'businessTypes' }) ?? [];
  const isShopVendor = vendorKind !== 'event';

  function onVendorKindChange(event: React.FormEvent<HTMLFieldSetElement>) {
    if (event.target instanceof HTMLInputElement && event.target.value === 'event') {
      clearErrors([
        'businessTypes',
        'businessType',
        'legalBusinessName',
        'registrationNumber',
        'contactName',
        'contactEmail',
        'contactPhone',
        'businessAddress',
      ]);
      setBusinessDocumentError(null);
    }
  }

  function validationMessage(message: string | undefined) {
    return isVendorRegisterValidationKey(message) ? t(message) : message;
  }

  function renderFieldError(id: string, message: string | undefined) {
    if (!message) return null;
    return (
      <p id={id} role="alert" className="mt-2 text-xs font-medium text-destructive">
        {validationMessage(message)}
      </p>
    );
  }

  function toggleBusinessType(type: VendorBusinessType, checked: boolean) {
    if (checked && !selectedBusinessTypes.includes(type) && selectedBusinessTypes.length >= MAX_VENDOR_BUSINESS_TYPES) {
      return;
    }
    const next = checked
      ? (selectedBusinessTypes.includes(type) ? selectedBusinessTypes : [...selectedBusinessTypes, type])
      : selectedBusinessTypes.filter((item) => item !== type);
    setValue('businessTypes', next, { shouldDirty: true, shouldTouch: true, shouldValidate: true });
    setValue('businessType', next[0] ?? '', { shouldDirty: true });
  }

  function handleDocumentChange(file: File | null) {
    setBusinessDocumentError(null);
    pendingUploadRef.current = null;
    if (!file) {
      setBusinessDocument(null);
      return;
    }
    const validation = validateOnboardingDocumentFile(file);
    if (!validation.ok) {
      setBusinessDocument(null);
      setBusinessDocumentError(t(validation.key));
      if (documentInputRef.current) documentInputRef.current.value = '';
      return;
    }
    setBusinessDocument(file);
  }

  function resolveUploadId(vendorId: string, file: File) {
    const key = `${vendorId}:${DEFAULT_BUSINESS_DOCUMENT_TYPE}:${file.name}:${file.size}:${file.lastModified}`;
    if (pendingUploadRef.current?.key === key) {
      return pendingUploadRef.current.uploadId;
    }
    const uploadId = typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;
    pendingUploadRef.current = { key, uploadId };
    return uploadId;
  }

  async function uploadBusinessDocument(vendorId: string, file: File) {
    const uploadId = resolveUploadId(vendorId, file);
    const docForm = new FormData();
    docForm.set('documentType', DEFAULT_BUSINESS_DOCUMENT_TYPE);
    docForm.set('uploadId', uploadId);
    docForm.set('file', file);
    const uploadRes = await fetch(`/api/vendors/${vendorId}/onboarding/documents`, {
      method: 'POST',
      headers: { 'Idempotency-Key': uploadId },
      body: docForm,
    });
    const uploadResult = await uploadRes.json().catch(() => ({})) as { error?: { message?: string } };
    if (!uploadRes.ok) {
      return {
        ok: false as const,
        message: uploadResult.error?.message ?? t('registration.documents.uploadFailed'),
      };
    }
    pendingUploadRef.current = null;
    return { ok: true as const };
  }

  async function retryDocumentUpload() {
    if (!pendingVendorId) return;
    if (!businessDocument) {
      setBusinessDocumentError(t('registration.validation.businessDocument.required'));
      return;
    }
    setServerError(null);
    setBusinessDocumentError(null);
    setRetryingDocumentUpload(true);
    try {
      const uploaded = await uploadBusinessDocument(pendingVendorId, businessDocument);
      if (!uploaded.ok) {
        setServerError(uploaded.message);
        showFeedback('error', uploaded.message);
        return;
      }
      setPendingVendorId(null);
      showFeedback('success', t('registration.success'));
      router.refresh();
      onClose?.();
    } catch {
      const message = t('registration.documents.uploadRetryError');
      setServerError(message);
      showFeedback('error', message);
    } finally {
      setRetryingDocumentUpload(false);
    }
  }

  async function onSubmit(data: VendorRegister) {
    setServerError(null);
    setBusinessDocumentError(null);

    if (pendingVendorId) {
      await retryDocumentUpload();
      return;
    }

    if (data.vendorKind === 'shop') {
      if (!businessDocument) {
        setBusinessDocumentError(t('registration.validation.businessDocument.required'));
        return;
      }
      const docCheck = validateOnboardingDocumentFile(businessDocument);
      if (!docCheck.ok) {
        setBusinessDocumentError(t(docCheck.key));
        return;
      }
    }

    try {
      const formData = new FormData();
      Object.entries(data).forEach(([key, value]) => {
        if (value === undefined) return;
        if (key === 'businessTypes' && Array.isArray(value)) {
          value.forEach((item) => formData.append('businessTypes', item));
          return;
        }
        formData.append(key, String(value));
      });
      if (logoFile) formData.append('logoFile', logoFile);
      if (coverFile) formData.append('coverFile', coverFile);
      if (data.vendorKind === 'shop') galleryFiles.forEach((file) => formData.append('galleryFiles', file));

      const res = await fetch('/api/vendors', {
        method: 'POST',
        body: formData,
      });
      const result = await res.json().catch(() => ({})) as {
        data?: { id?: string } | null;
        error?: { code?: string; message?: string };
      };

      if (!res.ok) {
        const imageErrors: Record<string, string> = {
          INVALID_IMAGE_TYPE: t('registration.errors.invalidImageType'),
          IMAGE_TOO_LARGE: t('registration.errors.imageTooLarge'),
          INVALID_IMAGE_CONTENT: t('registration.errors.invalidImage'),
          IMAGE_UPLOAD_FAILED: t('registration.errors.imageUploadFailed'),
          IMAGE_CLEANUP_FAILED: t('registration.errors.imageCleanupFailed'),
          INVALID_GALLERY_COUNT: t('registration.gallery.invalidCount'),
          REGISTRATION_STATUS_UNCONFIRMED: t('registration.errors.statusUnconfirmed'),
          PHONE_VERIFICATION_REQUIRED: t('registration.errors.phoneVerificationRequired'),
        };
        const message = (result.error?.code ? imageErrors[result.error.code] : undefined) ?? result.error?.message ?? t('registration.errors.failed');
        setServerError(message);
        showFeedback('error', message);
        return;
      }

      const createdVendorId = result.data?.id;
      if (data.vendorKind === 'shop') {
        if (!createdVendorId) {
          const message = t('registration.errors.statusUnconfirmed');
          setServerError(message);
          showFeedback('error', message);
          return;
        }
        if (businessDocument) {
          setPendingVendorId(createdVendorId);
          const uploaded = await uploadBusinessDocument(createdVendorId, businessDocument);
          if (!uploaded.ok) {
            const message = t('registration.documents.partialUploadFailed', { reason: uploaded.message });
            setServerError(message);
            showFeedback('error', message);
            return;
          }
          setPendingVendorId(null);
        }
      }

      showFeedback('success', t('registration.success'));
      router.refresh();
      onClose?.();
    } catch {
      setServerError(t('registration.errors.network'));
      showFeedback('error', t('registration.errors.retry'));
    }
  }

  const labelClass = 'mb-2 flex items-center justify-between gap-3 text-sm font-medium text-foreground';
  const optionalClass = 'shrink-0 text-xs font-normal text-muted-foreground';
  const inputClass = 'h-10 rounded-xl border-slate-200/90 bg-white px-3.5 text-sm shadow-none transition focus-visible:border-primary/60 focus-visible:ring-4 focus-visible:ring-primary/10 dark:border-border dark:bg-background';
  const textareaClass = 'min-h-24 resize-y rounded-xl border-slate-200/90 bg-white px-3.5 py-2.5 text-sm shadow-none transition focus-visible:border-primary/60 focus-visible:ring-4 focus-visible:ring-primary/10 dark:border-border dark:bg-background';
  const busy = isSubmitting || retryingDocumentUpload;
  const formLockedForRetry = Boolean(pendingVendorId);

  const requiredMark = (
    <span className="ml-0.5 text-primary/75" aria-label={t('registration.required')}>
      *
    </span>
  );

  return (
    <form onSubmit={(event) => void handleSubmit(onSubmit)(event)} className="divide-y divide-slate-200/80 dark:divide-border" aria-busy={busy} noValidate>
      {serverError && (
        <div role="alert" className="mb-6 rounded-xl border border-destructive/30 bg-destructive/5 px-4 py-3 text-sm font-medium text-destructive">
          <p>{serverError}</p>
          {pendingVendorId && (
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={retryingDocumentUpload}
                onClick={() => void retryDocumentUpload()}
                className="rounded-full"
              >
                {retryingDocumentUpload ? <RestartIcon size={14} className="animate-spin" aria-hidden="true" /> : <RefreshIcon size={14} aria-hidden="true" />}
                {retryingDocumentUpload ? t('registration.documents.uploading') : t('registration.documents.retryUpload')}
              </Button>
            </div>
          )}
        </div>
      )}

      <section aria-labelledby="business-profile-heading" className="grid gap-6 pb-6 lg:grid-cols-[240px_minmax(0,1fr)]">
        <div className="flex items-start justify-between gap-3 lg:block">
          <div className="flex items-center gap-3">
            <span className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-slate-100 text-primary dark:bg-secondary">
              <Shop2Icon size={18} aria-hidden="true" />
            </span>
            <h2 id="business-profile-heading" className="text-[15px] font-semibold tracking-tight text-foreground">
              {t('registration.sections.businessProfile')}
            </h2>
            <SectionHelp label={t('registration.sections.businessProfileHelpLabel')}>
              {t('registration.sections.businessProfileDescription')}
            </SectionHelp>
          </div>
        </div>

        <div className="min-w-0 space-y-4">
          <fieldset
            onChange={onVendorKindChange}
            aria-invalid={Boolean(errors.vendorKind)}
            aria-describedby={errors.vendorKind ? 'vendor-kind-error' : 'vendor-kind-hint'}
          >
            <legend className="mb-2 block w-full p-0 text-sm font-medium text-foreground">
              <span>
                {t('registration.fields.vendorKind')}
                {requiredMark}
              </span>
            </legend>
            <p id="vendor-kind-hint" className="mb-3 text-xs leading-5 text-muted-foreground">
              {t('registration.fields.vendorKindHint')}
            </p>
            <div className="grid gap-3 sm:grid-cols-2">
              <label
                htmlFor="vendor-kind-shop"
                className={`flex items-start gap-3 rounded-xl border p-3.5 transition has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-primary has-[:focus-visible]:ring-offset-2 has-[:focus-visible]:ring-offset-background ${
                  vendorKind === 'shop'
                    ? 'border-primary/70 bg-primary/[0.04] ring-1 ring-primary/15'
                    : 'border-slate-200/90 bg-white hover:border-slate-300 hover:bg-slate-50/70 dark:border-border dark:bg-background dark:hover:bg-muted/50'
                } ${busy || formLockedForRetry ? 'cursor-not-allowed opacity-60' : 'cursor-pointer'}`}
              >
                <input
                  id="vendor-kind-shop"
                  type="radio"
                  value="shop"
                  {...register('vendorKind')}
                  disabled={busy || formLockedForRetry}
                  className="sr-only"
                />
                <span
                  aria-hidden="true"
                  className={`mt-1 flex size-4 shrink-0 items-center justify-center rounded-full border-2 transition-colors ${
                    vendorKind === 'shop' ? 'border-primary' : 'border-slate-300 dark:border-foreground/40'
                  }`}
                >
                  {vendorKind === 'shop' && <span className="size-2 rounded-full bg-primary" />}
                </span>
                <span className={`mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-lg ${vendorKind === 'shop' ? 'bg-primary text-primary-foreground' : 'bg-slate-100 text-slate-600 dark:bg-secondary dark:text-primary'}`}>
                  <Shop2Icon size={16} aria-hidden="true" />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-semibold text-foreground">{t('registration.options.shopVendor')}</span>
                  <span className="mt-1 block text-xs leading-5 text-muted-foreground">{t('registration.options.shopVendorDesc')}</span>
                </span>
              </label>
              <label
                htmlFor="vendor-kind-event"
                className={`flex items-start gap-3 rounded-xl border p-3.5 transition has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-primary has-[:focus-visible]:ring-offset-2 has-[:focus-visible]:ring-offset-background ${
                  vendorKind === 'event'
                    ? 'border-primary/70 bg-primary/[0.04] ring-1 ring-primary/15'
                    : 'border-slate-200/90 bg-white hover:border-slate-300 hover:bg-slate-50/70 dark:border-border dark:bg-background dark:hover:bg-muted/50'
                } ${busy || formLockedForRetry ? 'cursor-not-allowed opacity-60' : 'cursor-pointer'}`}
              >
                <input
                  id="vendor-kind-event"
                  type="radio"
                  value="event"
                  {...register('vendorKind')}
                  disabled={busy || formLockedForRetry}
                  className="sr-only"
                />
                <span
                  aria-hidden="true"
                  className={`mt-1 flex size-4 shrink-0 items-center justify-center rounded-full border-2 transition-colors ${
                    vendorKind === 'event' ? 'border-primary' : 'border-slate-300 dark:border-foreground/40'
                  }`}
                >
                  {vendorKind === 'event' && <span className="size-2 rounded-full bg-primary" />}
                </span>
                <span className={`mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-lg ${vendorKind === 'event' ? 'bg-primary text-primary-foreground' : 'bg-slate-100 text-slate-600 dark:bg-secondary dark:text-primary'}`}>
                  <CalendarIcon size={16} aria-hidden="true" />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-semibold text-foreground">{t('registration.options.eventVendor')}</span>
                  <span className="mt-1 block text-xs leading-5 text-muted-foreground">{t('registration.options.eventVendorDesc')}</span>
                </span>
              </label>
            </div>
            {renderFieldError('vendor-kind-error', errors.vendorKind?.message)}
          </fieldset>

          <div>
            <label htmlFor="business-name" className={labelClass}>
              <span>
                {t('registration.fields.businessName')}
                {requiredMark}
              </span>
            </label>
            <Input
              id="business-name"
              {...register('name')}
              disabled={busy || formLockedForRetry}
              required
              aria-required="true"
              aria-invalid={Boolean(errors.name)}
              aria-describedby={errors.name ? 'business-name-error' : undefined}
              placeholder={t('registration.placeholders.businessName')}
              className={inputClass}
            />
            {renderFieldError('business-name-error', errors.name?.message)}
          </div>

          <div>
            <label htmlFor="business-description" className={labelClass}>
              <span>{t('registration.fields.description')}</span>
              <span className={optionalClass}>{t('registration.optional')}</span>
            </label>
            <Textarea
              id="business-description"
              {...register('description')}
              disabled={busy || formLockedForRetry}
              rows={4}
              aria-invalid={Boolean(errors.description)}
              aria-describedby={errors.description ? 'business-description-error' : undefined}
              placeholder={t('registration.placeholders.description')}
              className={textareaClass}
            />
            {renderFieldError('business-description-error', errors.description?.message)}
          </div>

          <fieldset
            aria-invalid={Boolean(errors.businessTypes || errors.businessType)}
            aria-describedby={errors.businessTypes || errors.businessType ? 'business-types-hint business-types-error' : 'business-types-hint'}
          >
            <legend className="mb-2 block w-full p-0 text-sm font-medium text-foreground">
              <span className="flex w-full items-center justify-between gap-3">
                <span className="flex flex-wrap items-center gap-1.5">
                  <span>
                    {t('registration.fields.businessTypes')}
                    {isShopVendor ? requiredMark : null}
                  </span>
                  <span className="text-xs font-normal text-muted-foreground">
                    {t('registration.fields.businessTypesLimit', { max: MAX_VENDOR_BUSINESS_TYPES })}
                  </span>
                </span>
                <span className="flex shrink-0 items-center gap-2">
                  <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs font-medium tabular-nums text-slate-600 dark:bg-secondary dark:text-muted-foreground">
                    {t('registration.fields.businessTypesCount', { selected: selectedBusinessTypes.length, max: MAX_VENDOR_BUSINESS_TYPES })}
                  </span>
                  {!isShopVendor && <span className={optionalClass}>{t('registration.optional')}</span>}
                </span>
              </span>
            </legend>
            <p id="business-types-hint" className="mb-3 text-xs leading-5 text-muted-foreground">
              {t('registration.fields.primaryCategoryHint')}
            </p>
            <div className="flex flex-wrap gap-2">
              {VENDOR_BUSINESS_TYPES.map((type) => {
                const id = `business-type-${type}`;
                const checked = selectedBusinessTypes.includes(type);
                const isPrimary = selectedBusinessTypes[0] === type;
                const atLimit = !checked && selectedBusinessTypes.length >= MAX_VENDOR_BUSINESS_TYPES;
                return (
                  <label
                    key={type}
                    htmlFor={id}
                    className={`inline-flex min-h-10 items-center gap-2 rounded-full border px-3.5 py-2 text-sm font-medium transition ${
                      checked
                        ? 'border-primary/70 bg-primary/[0.06] text-foreground shadow-[0_1px_2px_rgba(1,0,102,0.06)]'
                        : 'border-slate-200/90 bg-white text-foreground hover:border-slate-300 hover:bg-slate-50/80 dark:border-border dark:bg-background dark:hover:bg-muted/60'
                    } ${busy || formLockedForRetry || atLimit ? 'cursor-not-allowed opacity-55' : 'cursor-pointer'}`}
                  >
                    <Checkbox
                      id={id}
                      checked={checked}
                      disabled={busy || formLockedForRetry || atLimit}
                      onCheckedChange={(nextChecked) => toggleBusinessType(type, Boolean(nextChecked))}
                      className="rounded-[5px]"
                    />
                    <span className="leading-snug">{t(BUSINESS_TYPE_OPTION_KEYS[type])}</span>
                    {isPrimary && (
                      <span className="shrink-0 rounded-full bg-primary px-2 py-0.5 text-[11px] font-semibold text-primary-foreground">
                        {t('registration.fields.primaryCategoryBadge')}
                      </span>
                    )}
                  </label>
                );
              })}
            </div>
            {selectedBusinessTypes.length >= MAX_VENDOR_BUSINESS_TYPES && (
              <p role="status" aria-live="polite" className="mt-2.5 text-xs leading-5 text-muted-foreground">
                {t('registration.fields.businessTypesAtLimit', { max: MAX_VENDOR_BUSINESS_TYPES })}
              </p>
            )}
            {selectedBusinessTypes.includes('other') && (
              <p className="mt-2 text-xs leading-5 text-muted-foreground">
                {t('registration.fields.otherCategoryHint')}
              </p>
            )}
            {renderFieldError('business-types-error', errors.businessTypes?.message ?? errors.businessType?.message)}
          </fieldset>
        </div>
      </section>

      <section aria-labelledby="legal-contact-heading" className="grid gap-6 py-6 lg:grid-cols-[240px_minmax(0,1fr)]">
        <div className="flex items-start justify-between gap-3 lg:block">
          <div className="flex items-center gap-3">
            <span className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-slate-100 text-primary dark:bg-secondary">
              <Buildings2Icon size={18} aria-hidden="true" />
            </span>
            <h2 id="legal-contact-heading" className="text-[15px] font-semibold tracking-tight text-foreground">
              {t('registration.sections.legalContact')}
            </h2>
            <SectionHelp label={t('registration.sections.legalContactHelpLabel')}>
              {t('registration.sections.legalContactDescription')}
            </SectionHelp>
          </div>
        </div>

        <div className="min-w-0 space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="legal-business-name" className={labelClass}>
                <span>
                  {t('registration.fields.legalBusinessName')}
                  {isShopVendor ? requiredMark : null}
                </span>
                {!isShopVendor && <span className={optionalClass}>{t('registration.optional')}</span>}
              </label>
              <Input
                id="legal-business-name"
                {...register('legalBusinessName')}
                disabled={busy || formLockedForRetry}
                required={isShopVendor}
                aria-required={isShopVendor}
                aria-invalid={Boolean(errors.legalBusinessName)}
                aria-describedby={errors.legalBusinessName ? 'legal-business-name-error' : undefined}
                className={inputClass}
              />
              {renderFieldError('legal-business-name-error', errors.legalBusinessName?.message)}
            </div>
            <div>
              <label htmlFor="registration-number" className={labelClass}>
                <span>
                  {t('registration.fields.registrationNumber')}
                  {isShopVendor ? requiredMark : null}
                </span>
                {!isShopVendor && <span className={optionalClass}>{t('registration.ifAvailable')}</span>}
              </label>
              <Input
                id="registration-number"
                {...register('registrationNumber')}
                disabled={busy || formLockedForRetry}
                required={isShopVendor}
                aria-required={isShopVendor}
                aria-invalid={Boolean(errors.registrationNumber)}
                aria-describedby={errors.registrationNumber ? 'registration-number-error' : undefined}
                className={inputClass}
              />
              {renderFieldError('registration-number-error', errors.registrationNumber?.message)}
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="contact-person" className={labelClass}>
                <span>
                  {t('registration.fields.contactPerson')}
                  {isShopVendor ? requiredMark : null}
                </span>
                {!isShopVendor && <span className={optionalClass}>{t('registration.optional')}</span>}
              </label>
              <Input
                id="contact-person"
                {...register('contactName')}
                disabled={busy || formLockedForRetry}
                required={isShopVendor}
                aria-required={isShopVendor}
                aria-invalid={Boolean(errors.contactName)}
                aria-describedby={errors.contactName ? 'contact-person-error' : undefined}
                className={inputClass}
              />
              {renderFieldError('contact-person-error', errors.contactName?.message)}
            </div>
            <div>
              <label htmlFor="contact-phone" className={labelClass}>
                <span>
                  {t('registration.fields.contactPhone')}
                  {isShopVendor ? requiredMark : null}
                </span>
                {!isShopVendor && <span className={optionalClass}>{t('registration.optional')}</span>}
              </label>
              <Controller
                control={control}
                name="contactPhone"
                render={({ field }) => (
                  <InternationalPhoneInput
                    id="contact-phone"
                    value={field.value ?? ''}
                    onChange={field.onChange}
                    onBlur={field.onBlur}
                    disabled={busy || formLockedForRetry}
                    error={Boolean(errors.contactPhone)}
                    ariaDescribedBy={errors.contactPhone ? 'contact-phone-error' : undefined}
                  />
                )}
              />
              {renderFieldError('contact-phone-error', errors.contactPhone?.message)}
            </div>
          </div>

          <div>
            <label htmlFor="business-email" className={labelClass}>
              <span>
                {t('registration.fields.businessEmail')}
                {isShopVendor ? requiredMark : null}
              </span>
              {!isShopVendor && <span className={optionalClass}>{t('registration.optional')}</span>}
            </label>
            <Input
              id="business-email"
              {...register('contactEmail')}
              type="email"
              disabled={busy || formLockedForRetry}
              required={isShopVendor}
              aria-required={isShopVendor}
              aria-invalid={Boolean(errors.contactEmail)}
              aria-describedby={errors.contactEmail ? 'business-email-error' : undefined}
              placeholder={t('registration.placeholders.businessEmail')}
              className={inputClass}
            />
            {renderFieldError('business-email-error', errors.contactEmail?.message)}
          </div>

          <div>
            <label htmlFor="business-address" className={labelClass}>
              <span>
                {t('registration.fields.businessAddress')}
                {isShopVendor ? requiredMark : null}
              </span>
              {!isShopVendor && <span className={optionalClass}>{t('registration.optional')}</span>}
            </label>
            <Textarea
              id="business-address"
              {...register('businessAddress')}
              disabled={busy || formLockedForRetry}
              rows={3}
              required={isShopVendor}
              aria-required={isShopVendor}
              aria-invalid={Boolean(errors.businessAddress)}
              aria-describedby={errors.businessAddress ? 'business-address-error' : undefined}
              className={textareaClass}
            />
            {renderFieldError('business-address-error', errors.businessAddress?.message)}
          </div>

          {isShopVendor && (
            <div>
              <label htmlFor="vendor-business-document" className={labelClass}>
                <span>
                  {t('registration.fields.businessDocument')}
                  {requiredMark}
                </span>
              </label>
              <input
                ref={documentInputRef}
                id="vendor-business-document"
                type="file"
                accept=".pdf,application/pdf,image/jpeg,image/png,image/webp"
                disabled={busy}
                aria-required="true"
                aria-invalid={Boolean(businessDocumentError)}
                aria-describedby={businessDocumentError ? 'business-document-error' : undefined}
                onChange={(event) => handleDocumentChange(event.target.files?.[0] ?? null)}
                className="sr-only"
              />
              {businessDocument ? (
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-dashed border-slate-300/90 bg-slate-50/40 px-4 py-3.5 transition-colors hover:border-primary/40 dark:border-border dark:bg-muted/25">
                  <div className="flex min-w-0 items-center gap-3">
                    <span className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-white text-primary ring-1 ring-slate-200/80 dark:bg-secondary dark:ring-border">
                      <DocumentTextIcon size={17} aria-hidden="true" />
                    </span>
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium text-foreground">{businessDocument.name}</p>
                      <p className="text-xs text-muted-foreground">{t('registration.documents.formats')}</p>
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={busy}
                      onClick={() => documentInputRef.current?.click()}
                      className="h-8 rounded-full border-slate-200/90 bg-white px-3 text-xs font-medium hover:bg-slate-50 dark:border-border dark:bg-card"
                    >
                      {t('registration.documents.replace')}
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      disabled={busy}
                      aria-label={t('registration.documents.remove')}
                      className="size-8 rounded-full p-0"
                      onClick={() => {
                        setBusinessDocument(null);
                        setBusinessDocumentError(null);
                        pendingUploadRef.current = null;
                        if (documentInputRef.current) documentInputRef.current.value = '';
                      }}
                    >
                      <CloseIcon size={14} aria-hidden="true" />
                    </Button>
                  </div>
                </div>
              ) : (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => documentInputRef.current?.click()}
                  onDragOver={(event) => event.preventDefault()}
                  onDrop={(event) => {
                    event.preventDefault();
                    if (busy) return;
                    handleDocumentChange(event.dataTransfer.files?.[0] ?? null);
                  }}
                  className={`group flex w-full cursor-pointer flex-col items-center justify-center gap-1.5 rounded-xl border border-dashed px-4 py-5 text-center transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40 disabled:cursor-not-allowed disabled:opacity-60 ${
                    businessDocumentError
                      ? 'border-destructive/50 bg-destructive/[0.03]'
                      : 'border-slate-300/90 bg-slate-50/40 hover:border-primary/50 hover:bg-primary/[0.02] dark:border-border dark:bg-muted/25'
                  }`}
                >
                  <span className="flex size-10 items-center justify-center rounded-xl bg-white text-primary ring-1 ring-slate-200/80 transition-colors group-hover:ring-primary/30 dark:bg-secondary dark:ring-border">
                    <DocumentTextIcon size={18} aria-hidden="true" />
                  </span>
                  <span className="mt-1 text-sm font-medium text-foreground">{t('registration.documents.emptyTitle')}</span>
                  <span className="text-xs text-muted-foreground">{t('registration.documents.formats')}</span>
                </button>
              )}
              {renderFieldError('business-document-error', businessDocumentError ?? undefined)}
            </div>
          )}
        </div>
      </section>

      <section aria-labelledby="brand-assets-heading" className="grid gap-6 py-6 lg:grid-cols-[240px_minmax(0,1fr)]">
        <div className="flex items-start justify-between gap-3 lg:block">
          <div className="flex items-center gap-3">
            <span className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-slate-100 text-primary dark:bg-secondary">
              <GalleryIcon size={18} aria-hidden="true" />
            </span>
            <h2 id="brand-assets-heading" className="text-[15px] font-semibold tracking-tight text-foreground">
              {t('registration.sections.brandAssets')}
            </h2>
            <SectionHelp label={t('registration.sections.brandAssetsHelpLabel')}>
              {isShopVendor ? t('registration.sections.brandAssetsDescription') : t('registration.sections.brandAssetsEventDescription')}
            </SectionHelp>
          </div>
        </div>

        <div className="min-w-0">
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <p className={labelClass}>
                <span>{t('registration.fields.logo')}</span>
                <span className={optionalClass}>{t('registration.optional')}</span>
              </p>
              <VendorRegistrationImageField
                id="vendor-logo-file"
                shape="square"
                label={t('registration.fields.logo')}
                file={logoFile}
                disabled={busy || formLockedForRetry}
                error={logoFileError}
                onFileChange={setLogoFile}
                onError={setLogoFileError}
              />
            </div>
            <div>
              <p className={labelClass}>
                <span>{t('registration.fields.coverImage')}</span>
                <span className={optionalClass}>{t('registration.optional')}</span>
              </p>
              <VendorRegistrationImageField
                id="vendor-cover-file"
                shape="cover"
                label={t('registration.fields.coverImage')}
                file={coverFile}
                disabled={busy || formLockedForRetry}
                error={coverFileError}
                onFileChange={setCoverFile}
                onError={setCoverFileError}
              />
            </div>
            {isShopVendor && (
              <div className="sm:col-span-2">
                <p className={labelClass}>
                  <span>{t('registration.fields.gallery')}</span>
                  <span className={optionalClass}>{t('registration.optional')}</span>
                </p>
                <VendorRegistrationGalleryField
                  id="vendor-gallery-files"
                  label={t('registration.fields.gallery')}
                  files={galleryFiles}
                  disabled={busy || formLockedForRetry}
                  error={galleryFilesError}
                  onFilesChange={setGalleryFiles}
                  onError={setGalleryFilesError}
                />
              </div>
            )}
          </div>
        </div>
      </section>

      <div className="flex flex-col gap-3 pt-6 sm:flex-row sm:items-center sm:justify-end">
        {onClose && (
          <Button type="button" variant="outline" size="lg" onClick={onClose} className="h-11 w-full rounded-full border-slate-200/90 px-6 sm:w-auto dark:border-border">
            {t('registration.cancel')}
          </Button>
        )}
        <Button type="submit" size="lg" disabled={busy} className="h-11 w-full rounded-full px-7 font-semibold shadow-sm sm:w-auto sm:min-w-52">
          {busy ? <RestartIcon className="animate-spin" aria-hidden="true" /> : null}
          {pendingVendorId
            ? (retryingDocumentUpload ? t('registration.documents.uploading') : t('registration.documents.retryUpload'))
            : isSubmitting
              ? logoFile || coverFile || (isShopVendor && galleryFiles.length) || businessDocument ? t('registration.uploadAndSubmitting') : t('registration.submitting')
              : t('registration.submit')}
          {!busy ? <ArrowRightIcon aria-hidden="true" /> : null}
        </Button>
      </div>
    </form>
  );
}
