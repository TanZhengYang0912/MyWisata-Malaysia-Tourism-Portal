'use client';

import NextImage from "next/image";

import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { CalendarIcon } from '@solar-icons/react/linear/calendar';
import { CheckIcon } from '@solar-icons/react/linear/check';
import { GalleryIcon } from '@solar-icons/react/linear/gallery';
import { GalleryAddIcon } from '@solar-icons/react/linear/gallery-add';
import { RefreshIcon } from '@solar-icons/react/linear/refresh';
import { TrashBinTrashIcon } from '@solar-icons/react/linear/trash-bin-trash';
import { useAuth } from '@/hooks/use-auth';
import { useVendorReadOnly } from '@/hooks/use-vendor-read-only';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { StatusBadge } from '@/components/vendor/status-badge';
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog';
import { useActionFeedback } from '@/components/providers/action-feedback';
import { EventPromotionAvailabilityCalendar } from '@/components/vendor/event-promotion-availability-calendar';
import { formatDate, formatMYR } from '@/lib/i18n/format';
import { DEFAULT_LOCALE, isAppLocale } from '@/lib/i18n/locale';
import { VendorPageHeader } from '@/components/vendor/vendor-page-header';
import { EVENT_PROMOTION_LIMITS, eventPromotionSubmitSchema } from '@/lib/validation/vendor-schemas';
import { eventPromotionFormErrors, type EventPromotionFormField } from '@/lib/vendor/event-promotion-form-errors';
import { ImageUploadError, POSTER_IMAGE_TYPES, uploadVendorEventPoster } from '@/lib/media/prepare-image-upload';
import styles from './page.module.css';
import { requestErrorMessage } from '@/lib/request-error-message';
import { getMalaysiaTodayDate } from '@/lib/datetime/malaysia';

interface EventPromotion {
  id: string;
  title: string;
  details: string;
  startDate: string;
  endDate: string;
  posterUrl: string;
  status: 'pending' | 'approved' | 'paid' | 'rejected' | 'changes_requested' | 'paused';
  rejectionReason: string | null;
  changesRequestedReason: string | null;
  amountSen: number | null;
  paymentMethod: 'wallet' | 'stripe' | null;
}

type FormState = { title: string; details: string; startDate: string; endDate: string; posterUrl: string };
// Values are translation keys from eventPromotionFormErrors (one per form field).
type FieldErrors = Partial<Record<EventPromotionFormField, string>>;

const EMPTY_FORM: FormState = { title: '', details: '', startDate: '', endDate: '', posterUrl: '' };
const FORM_ID = 'event-promotion-form';
const TITLE_MAX = EVENT_PROMOTION_LIMITS.titleMax;
const DETAILS_MAX = EVENT_PROMOTION_LIMITS.detailsMax;
// Focus order for the first invalid field after a blocked submit.
const FIELD_INPUT_IDS: Array<[EventPromotionFormField, string | null]> = [['title', 'event-title'], ['details', 'event-details'], ['dates', null], ['posterUrl', 'event-image']];
const POSTER_TYPES = POSTER_IMAGE_TYPES;

function dayCount(startDate: string, endDate: string): number {
  if (!startDate || !endDate) return 0;
  const start = new Date(`${startDate}T00:00:00Z`).getTime();
  const end = new Date(`${endDate}T00:00:00Z`).getTime();
  const days = Math.round((end - start) / 86_400_000) + 1;
  return days > 0 ? days : 0;
}

export default function VendorEventPromotionsPage() {
  const { t, i18n } = useTranslation('vendor');
  const locale = isAppLocale(i18n.resolvedLanguage) ? i18n.resolvedLanguage : DEFAULT_LOCALE;
  const { user } = useAuth();
  const readOnly = useVendorReadOnly();
  const { showFeedback } = useActionFeedback();
  const vendorId = user?.activeVendorId;

  const [promotions, setPromotions] = useState<EventPromotion[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [form, setForm] = useState<FormState>(EMPTY_FORM);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [payingId, setPayingId] = useState<string | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [costPerDaySen, setCostPerDaySen] = useState(10_000);
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const [hasTriedSubmit, setHasTriedSubmit] = useState(false);
  const payAttemptKeysRef = useRef<Map<string, string>>(new Map());
  const payNavLockRef = useRef<number | null>(null);

  const load = useCallback(async () => {
    if (!vendorId) return null;
    setLoading(true);
    setError(null);
    try {
      const response = await fetch(`/api/vendors/${vendorId}/event-promotions`, { cache: 'no-store' });
      const body = await response.json() as { data?: { promotions?: EventPromotion[] }; error?: { message?: string } };
      if (!response.ok || !body.data) throw new Error(body.error?.message ?? t('ui.eventPromotions.loadError'));
      const list = body.data.promotions ?? [];
      setPromotions(list);
      return list;
    } catch (err) {
      setError(requestErrorMessage(err, t('ui.eventPromotions.loadError')));
      return null;
    } finally {
      setLoading(false);
    }
  }, [vendorId, t]);

  useEffect(() => {
    if (!vendorId) return;
    let cancelled = false;
    const params = typeof window !== 'undefined' ? new URLSearchParams(window.location.search) : null;
    const returnedFromStripe = params?.get('payment') === 'success';
    if (returnedFromStripe && typeof window !== 'undefined') {
      params!.delete('payment');
      const next = `${window.location.pathname}${params!.toString() ? `?${params!.toString()}` : ''}`;
      window.history.replaceState({}, '', next);
    }
    void (async () => {
      const initial = await load();
      if (cancelled || !returnedFromStripe || !initial) return;
      if (initial.some((p) => p.status === 'paid')) {
        showFeedback('success', t('ui.eventPromotions.paySuccess'));
        return;
      }
      for (let attempt = 0; attempt < 4; attempt += 1) {
        await new Promise((resolve) => window.setTimeout(resolve, 1500));
        if (cancelled) return;
        const polled = await load();
        if (cancelled) return;
        if (polled?.some((p) => p.status === 'paid')) {
          showFeedback('success', t('ui.eventPromotions.paySuccess'));
          return;
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [load, showFeedback, t, vendorId]);

  useEffect(() => {
    const clearPayLock = () => {
      if (payNavLockRef.current !== null) {
        window.clearTimeout(payNavLockRef.current);
        payNavLockRef.current = null;
      }
      setPayingId(null);
    };
    const onPageShow = () => clearPayLock();
    const onVisibility = () => {
      if (document.visibilityState === 'visible') clearPayLock();
    };
    window.addEventListener('pageshow', onPageShow);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.removeEventListener('pageshow', onPageShow);
      document.removeEventListener('visibilitychange', onVisibility);
      if (payNavLockRef.current !== null) window.clearTimeout(payNavLockRef.current);
    };
  }, []);

  function startEdit(promotion: EventPromotion) {
    setEditingId(promotion.id);
    setForm({
      title: promotion.title,
      details: promotion.details,
      startDate: promotion.startDate,
      endDate: promotion.endDate,
      posterUrl: promotion.posterUrl,
    });
  }

  function cancelEdit() {
    setEditingId(null);
    setForm(EMPTY_FORM);
    setFieldErrors({});
    setHasTriedSubmit(false);
  }

  function clearFieldError(field: EventPromotionFormField) {
    setFieldErrors((prev) => (prev[field] ? { ...prev, [field]: undefined } : prev));
  }

  function updateField(field: 'title' | 'details' | 'posterUrl', value: string) {
    setForm((prev) => ({ ...prev, [field]: value }));
    clearFieldError(field);
  }

  function uploadErrorMessage(err: unknown): string {
    if (err instanceof ImageUploadError) {
      if (err.code === 'invalid_type') return t('ui.eventPromotions.uploadInvalidType');
      if (err.code === 'too_large') return t('ui.eventPromotions.uploadTooLarge');
      if (err.code === 'timeout') return t('ui.eventPromotions.uploadTimeout');
      return err.message || t('ui.eventPromotions.uploadError');
    }
    return err instanceof Error && err.message ? err.message : t('ui.eventPromotions.uploadError');
  }

  // Click-to-choose and drag-and-drop share this single upload request.
  async function uploadPoster(file: File) {
    if (!vendorId || uploading) return;
    setUploading(true);
    try {
      const result = await uploadVendorEventPoster(vendorId, file);
      updateField('posterUrl', result.url);
    } catch (err) {
      showFeedback('error', uploadErrorMessage(err));
    } finally {
      setUploading(false);
    }
  }

  function handleImageChange(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (file) void uploadPoster(file);
  }

  function handlePosterDrop(event: React.DragEvent<HTMLDivElement>) {
    event.preventDefault();
    setIsDragging(false);
    if (uploading) return;
    const file = event.dataTransfer.files?.[0];
    if (!file) return;
    void uploadPoster(file);
  }

  function removeImage() {
    setForm((prev) => ({ ...prev, posterUrl: '' }));
  }

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    if (!vendorId || submitting) return;
    setHasTriedSubmit(true);
    const payload = {
      title: form.title.trim(),
      details: form.details.trim(),
      startDate: form.startDate,
      endDate: form.endDate,
      posterUrl: form.posterUrl,
    };
    // The same schema the API applies, so the vendor is told which field to fix before anything is sent.
    const check = eventPromotionSubmitSchema.safeParse(payload);
    if (!check.success) {
      const clientErrors = eventPromotionFormErrors(check.error.flatten().fieldErrors, Boolean(form.startDate && form.endDate));
      setFieldErrors(clientErrors);
      const target = FIELD_INPUT_IDS.find(([field]) => clientErrors[field])?.[1];
      if (target) document.getElementById(target)?.focus();
      showFeedback('error', t('ui.eventPromotions.errors.fixFields'));
      return;
    }
    setFieldErrors({});
    setSubmitting(true);
    try {
      const response = editingId
        ? await fetch(`/api/vendors/${vendorId}/event-promotions/${editingId}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        })
        : await fetch(`/api/vendors/${vendorId}/event-promotions`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        });
      // A proxy or crash page can return HTML; treat an unreadable body as a generic failure.
      const body = await response.json().catch(() => ({})) as { error?: { code?: string; message?: string; details?: unknown } };
      if (!response.ok) {
        if (body.error?.code === 'DUPLICATE_EVENT_PROMOTION') {
          setFieldErrors({ title: 'ui.eventPromotions.validation.titleDuplicate' });
          document.getElementById('event-title')?.focus();
          showFeedback('error', t('ui.eventPromotions.errors.fixFields'));
          return;
        }
        if (body.error?.code === 'PROMOTION_DATES_PASSED') {
          setFieldErrors({ dates: 'ui.eventPromotions.validation.datesPassed' });
          showFeedback('error', t('ui.eventPromotions.errors.fixFields'));
          return;
        }
        if (body.error?.code === 'VALIDATION_FAILED') {
          // A 422 that slipped past the browser check still names its fields; show them in place.
          const details = body.error.details as { fieldErrors?: Record<string, string[]> } | undefined;
          const serverErrors = eventPromotionFormErrors(details?.fieldErrors ?? {}, Boolean(payload.startDate && payload.endDate));
          if (Object.keys(serverErrors).length > 0) {
            setFieldErrors(serverErrors);
            showFeedback('error', t('ui.eventPromotions.errors.fixFields'));
            return;
          }
        }
        throw new Error(body.error?.message ?? t('ui.eventPromotions.submitError'));
      }
      showFeedback('success', editingId ? t('ui.eventPromotions.resubmitSuccess') : t('ui.eventPromotions.submitSuccess'));
      setFieldErrors({});
      cancelEdit();
      await load();
    } catch (err) {
      showFeedback('error', requestErrorMessage(err, t('ui.eventPromotions.submitError')));
    } finally {
      setSubmitting(false);
    }
  }

  async function handlePay(promotionId: string) {
    if (!vendorId || payingId) return;
    setPayingId(promotionId);
    let navigating = false;
    try {
      let idempotencyKey = payAttemptKeysRef.current.get(promotionId);
      if (!idempotencyKey) {
        idempotencyKey = crypto.randomUUID();
        payAttemptKeysRef.current.set(promotionId, idempotencyKey);
      }
      const response = await fetch(`/api/vendors/${vendorId}/event-promotions/${promotionId}/pay`, {
        method: 'POST',
        headers: { 'Idempotency-Key': idempotencyKey },
      });
      const body = await response.json() as { data?: { paid?: boolean; checkoutUrl?: string }; error?: { code?: string; message?: string } };
      if (body.error?.code === 'PROMOTION_DATES_PASSED') throw new Error(t('ui.eventPromotions.validation.approvedDatesPassed'));
      if (!response.ok) throw new Error(body.error?.message ?? t('ui.eventPromotions.payError'));
      if (body.data?.paid) {
        payAttemptKeysRef.current.delete(promotionId);
        showFeedback('success', t('ui.eventPromotions.paySuccess'));
        await load();
      } else if (body.data?.checkoutUrl) {
        payAttemptKeysRef.current.delete(promotionId);
        navigating = true;
        if (payNavLockRef.current !== null) window.clearTimeout(payNavLockRef.current);
        payNavLockRef.current = window.setTimeout(() => setPayingId(null), 8_000);
        window.location.href = body.data.checkoutUrl;
      }
    } catch (err) {
      showFeedback('error', requestErrorMessage(err, t('ui.eventPromotions.payError')));
    } finally {
      if (!navigating) setPayingId(null);
    }
  }

  if (!vendorId) {
    return <div className="p-8 text-sm text-muted-foreground">{t('ui.eventPromotions.noVendor')}</div>;
  }

  const formatDay = (iso: string) => formatDate(`${iso}T00:00:00Z`, locale, { timeZone: 'UTC', day: 'numeric', month: 'short', year: 'numeric' });
  const formatRange = (start: string, end: string) => (start === end ? formatDay(start) : `${formatDay(start)} – ${formatDay(end)}`);

  const datesPassed = (promotion: EventPromotion) => promotion.startDate < getMalaysiaTodayDate();
  const days = dayCount(form.startDate, form.endDate);
  const totalLabel = formatMYR((days * costPerDaySen) / 100);
  const isEventReady = form.title.trim().length >= EVENT_PROMOTION_LIMITS.titleMin && form.details.trim().length >= EVENT_PROMOTION_LIMITS.detailsMin;
  const isDatesReady = days > 0;
  const isPosterReady = Boolean(form.posterUrl);
  const isReady = isEventReady && isDatesReady && isPosterReady;
  // Keep Submit enabled until the first attempt so the vendor gets field-level
  // reasons instead of a silently disabled button.
  const isSubmitDisabled = submitting || uploading || (hasTriedSubmit && !isReady);
  const fieldError = (field: EventPromotionFormField) => (fieldErrors[field] ? t(fieldErrors[field]!) : null);
  const dateError = fieldError('dates');
  const submitLabel = submitting ? t('ui.eventPromotions.loading') : editingId ? t('ui.eventPromotions.actions.resubmit') : t('ui.eventPromotions.actions.submit');
  const dayCountLabel = t('ui.eventPromotions.dayCount', { count: days });

  const sectionStatus = (done: boolean, label: string) => done && (
    <span className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-700 dark:text-emerald-300">
      <CheckIcon size={14} aria-hidden="true" />{label}
    </span>
  );

  const submitIcon = submitting ? <RefreshIcon className="animate-spin" aria-hidden="true" /> : <CheckIcon aria-hidden="true" />;

  return (
    <div className="w-full space-y-6 pb-28 xl:pb-8">
      <VendorPageHeader title={t('ui.eventPromotions.title')} />

      <div className="grid items-start gap-6 xl:grid-cols-[minmax(0,1fr)_22.5rem]">
        {!readOnly && <form id={FORM_ID} onSubmit={handleSubmit} noValidate className="vp-stage-tint min-w-0 overflow-hidden rounded-[22px]">
          {editingId && (
            <div className="flex items-center justify-between gap-3 bg-primary/[0.05] px-5 py-2.5 sm:px-7 dark:bg-primary/15">
              <p className="text-sm font-semibold text-primary">{t('ui.eventPromotions.editHeading')}</p>
              <Button type="button" variant="outline" size="sm" onClick={cancelEdit}>{t('ui.eventPromotions.actions.cancel')}</Button>
            </div>
          )}

          <section aria-labelledby="promotion-event-heading" className="px-5 py-6 sm:px-7">
            <div className="mb-4 flex items-baseline justify-between gap-3">
              <h2 id="promotion-event-heading" className="text-[1.0625rem] font-semibold leading-6 tracking-[-0.018em] text-foreground">{t('ui.eventPromotions.eventHeading')}</h2>
              {sectionStatus(isEventReady, t('ui.eventPromotions.sectionDone'))}
            </div>
            <div className="space-y-4">
              <div>
                <div className="mb-1.5 flex items-baseline justify-between gap-3">
                  <label htmlFor="event-title" className="text-sm font-semibold text-foreground">{t('ui.eventPromotions.fields.title')}</label>
                  <span className={`text-xs tabular-nums ${form.title.length > TITLE_MAX - 20 ? 'text-amber-700 dark:text-amber-300' : 'text-muted-foreground'}`}>{t('ui.eventPromotions.charCount', { current: form.title.length, max: TITLE_MAX })}</span>
                </div>
                <Input id="event-title" className="h-11 rounded-xl border-border/75 bg-background/75 shadow-none transition-colors hover:border-border focus-visible:border-primary focus-visible:bg-background dark:bg-white/[0.04]" placeholder={t('ui.eventPromotions.titlePlaceholder')} value={form.title} onChange={(e) => updateField('title', e.target.value)} maxLength={TITLE_MAX} minLength={EVENT_PROMOTION_LIMITS.titleMin} aria-invalid={Boolean(fieldError('title'))} aria-describedby={fieldError('title') ? 'event-title-error' : undefined} required />
                {fieldError('title') && <p id="event-title-error" role="alert" className="mt-1.5 text-xs font-medium text-destructive">{fieldError('title')}</p>}
              </div>
              <div>
                <div className="mb-1.5 flex items-baseline justify-between gap-3">
                  <label htmlFor="event-details" className="text-sm font-semibold text-foreground">{t('ui.eventPromotions.fields.details')}</label>
                  <span className={`text-xs tabular-nums ${form.details.length > DETAILS_MAX - 200 ? 'text-amber-700 dark:text-amber-300' : 'text-muted-foreground'}`}>{t('ui.eventPromotions.charCount', { current: form.details.length, max: DETAILS_MAX })}</span>
                </div>
                <Textarea id="event-details" className="min-h-24 rounded-xl border-border/75 bg-background/75 shadow-none transition-colors hover:border-border focus-visible:border-primary focus-visible:bg-background dark:bg-white/[0.04]" placeholder={t('ui.eventPromotions.detailsPlaceholder')} value={form.details} onChange={(e) => updateField('details', e.target.value)} maxLength={DETAILS_MAX} minLength={EVENT_PROMOTION_LIMITS.detailsMin} aria-invalid={Boolean(fieldError('details'))} aria-describedby={fieldError('details') ? 'event-details-error' : undefined} rows={4} required />
                {fieldError('details') && <p id="event-details-error" role="alert" className="mt-1.5 text-xs font-medium text-destructive">{fieldError('details')}</p>}
              </div>
            </div>
          </section>

          <section aria-labelledby="promotion-dates-heading" className="border-t border-border/50 px-5 py-6 sm:px-7">
            <div className="mb-4 flex items-baseline justify-between gap-3">
              <h2 id="promotion-dates-heading" className="text-[1.0625rem] font-semibold leading-6 tracking-[-0.018em] text-foreground">{t('ui.eventPromotions.datesHeading')}</h2>
              {sectionStatus(isDatesReady, dayCountLabel)}
            </div>
            <div className="grid items-start gap-6 sm:grid-cols-[minmax(0,25rem)_minmax(0,1fr)]">
              <div className={styles.calendar}>
                <EventPromotionAvailabilityCalendar
                  vendorId={vendorId}
                  startDate={form.startDate}
                  endDate={form.endDate}
                  onChange={(range) => {
                    setForm((prev) => ({ ...prev, startDate: range.startDate, endDate: range.endDate }));
                    clearFieldError('dates');
                  }}
                  onCostPerDayChange={setCostPerDaySen}
                />
              </div>
              <div className="space-y-4 sm:border-l sm:border-border/50 sm:pl-6">
                <dl className="grid grid-cols-2 gap-4 sm:grid-cols-1 sm:divide-y sm:divide-border/50 sm:gap-0" aria-live="polite">
                  {[
                    { key: 'start', label: t('ui.eventPromotions.startDate'), value: form.startDate },
                    { key: 'end', label: t('ui.eventPromotions.endDate'), value: form.endDate },
                  ].map((item) => (
                    <div key={item.key} className="sm:py-3 sm:first:pt-0 sm:last:pb-0">
                      <dt className="text-xs font-medium text-muted-foreground">{item.label}</dt>
                      <dd className={`mt-0.5 text-sm tabular-nums ${item.value ? 'font-semibold text-foreground' : 'text-muted-foreground/80'}`}>
                        {item.value ? formatDay(item.value) : t('ui.eventPromotions.pickDate')}
                      </dd>
                    </div>
                  ))}
                </dl>
                {dateError && <p role="alert" className="text-xs font-medium text-destructive">{dateError}</p>}
                <p className="text-xs leading-relaxed text-muted-foreground">{t('ui.eventPromotions.availabilityNote')}</p>
              </div>
            </div>
          </section>

          <section aria-labelledby="promotion-poster-heading" className="border-t border-border/50 px-5 py-6 sm:px-7">
            <div className="mb-4 flex items-baseline justify-between gap-3">
              <h2 id="promotion-poster-heading" className="text-[1.0625rem] font-semibold leading-6 tracking-[-0.018em] text-foreground">{t('ui.eventPromotions.posterHeading')}</h2>
              {sectionStatus(isPosterReady, t('ui.eventPromotions.sectionAdded'))}
            </div>
            <div className={isPosterReady ? 'grid items-start gap-4 sm:grid-cols-[minmax(0,18rem)_minmax(0,1fr)]' : 'space-y-2'}>
              <div
                onDragEnter={(e) => { e.preventDefault(); if (!uploading) setIsDragging(true); }}
                onDragOver={(e) => e.preventDefault()}
                onDragLeave={() => setIsDragging(false)}
                onDrop={handlePosterDrop}
                className={`relative w-full overflow-hidden rounded-2xl transition-[background-color,border-color,transform] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] ${isPosterReady ? 'aspect-[4/3] border border-border/60 bg-foreground/[0.03]' : isDragging ? 'min-h-[124px] scale-[1.005] border-2 border-primary/50 bg-primary/[0.05]' : 'min-h-[124px] border border-dashed border-border bg-foreground/[0.02] hover:border-primary/40 hover:bg-foreground/[0.035] dark:bg-white/[0.02]'} focus-within:ring-2 focus-within:ring-primary`}
              >
                {isPosterReady && (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={form.posterUrl} alt="" className="absolute inset-0 size-full object-contain" />
                )}
                <input
                  id="event-image"
                  type="file"
                  accept={POSTER_TYPES.join(',')}
                  aria-label={isPosterReady ? t('ui.eventPromotions.replaceImage') : t('ui.eventPromotions.dropPoster')}
                  className="absolute inset-0 cursor-pointer opacity-0 disabled:cursor-not-allowed"
                  onChange={handleImageChange}
                  disabled={uploading}
                />
                {!isPosterReady && (
                  <div
                    aria-hidden={uploading || undefined}
                    className={`pointer-events-none flex min-h-[124px] flex-col items-center justify-center gap-1.5 px-6 py-5 text-center transition-opacity duration-150 sm:flex-row sm:gap-4 sm:text-left ${uploading ? 'opacity-0' : 'opacity-100'}`}
                  >
                    <span className="inline-flex size-10 shrink-0 items-center justify-center rounded-full bg-primary/8 text-primary">
                      <GalleryAddIcon size={20} aria-hidden="true" />
                    </span>
                    <div className="space-y-0.5">
                      <p className="text-sm font-semibold text-foreground">{t('ui.eventPromotions.dropPoster')}</p>
                      <p className="text-xs text-muted-foreground">{t('ui.eventPromotions.posterFormats')}</p>
                    </div>
                  </div>
                )}
                {uploading && (
                  <div className="absolute inset-0 grid place-items-center bg-card/90 text-sm font-semibold text-foreground backdrop-blur-[2px]" role="status">
                    <span className="inline-flex items-center gap-2"><RefreshIcon className="animate-spin" size={16} aria-hidden="true" />{t('ui.eventPromotions.uploading')}</span>
                  </div>
                )}
              </div>
              {fieldError('posterUrl') && !isPosterReady && <p role="alert" className="text-xs font-medium text-destructive">{fieldError('posterUrl')}</p>}
              {isPosterReady && (
                <div className="vp-action-group flex flex-wrap gap-2">
                  <label htmlFor="event-image" className="vp-btn-secondary group inline-flex min-h-9 grow cursor-pointer items-center justify-center gap-2 whitespace-nowrap px-4 text-xs font-semibold outline-none sm:grow-0">
                    <RefreshIcon size={14} className="vp-ico-spin" aria-hidden="true" />{t('ui.eventPromotions.replaceImage')}
                  </label>
                  <Button type="button" variant="ghost" className="h-9 grow rounded-full text-xs text-destructive hover:bg-destructive/10 hover:text-destructive sm:grow-0" onClick={removeImage}>
                    <TrashBinTrashIcon size={14} className="vp-ico-tilt" aria-hidden="true" />{t('ui.eventPromotions.fields.removeImage')}
                  </Button>
                </div>
              )}
            </div>
          </section>
        </form>}

        <aside className="min-w-0 space-y-5 xl:sticky xl:top-6 xl:self-start">
          {!readOnly && <section className="vp-stage-tint overflow-hidden rounded-[22px]" aria-labelledby="submission-summary-title">
            <div className="flex items-center justify-between gap-3 px-5 pt-5">
              <h2 id="submission-summary-title" className="text-[1.0625rem] font-semibold leading-6 tracking-[-0.018em] text-foreground">{t('ui.eventPromotions.summaryHeading')}</h2>
              <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-500/12 px-2.5 py-0.5 text-xs font-semibold text-amber-800 dark:text-amber-200">
                <span className="vp-live-dot" data-tone={isReady ? undefined : 'amber'} aria-hidden="true" />
                <span>{editingId ? t('ui.eventPromotions.editHeading') : t('ui.eventPromotions.draft')}</span>
              </span>
            </div>

            <div className="px-5 pt-4">
              <div className="relative aspect-[16/10] overflow-hidden rounded-2xl bg-foreground/[0.04] dark:bg-white/[0.05]">
                {isPosterReady ? (
                  <button type="button" data-vp-no-lift="true" onClick={() => setPreviewUrl(form.posterUrl)} aria-label={t('ui.eventPromotions.previewImage')} className="absolute inset-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary">
                    <NextImage unoptimized width={800} height={800} src={form.posterUrl} alt="" className="size-full object-contain" />
                  </button>
                ) : (
                  <div className="absolute inset-0 flex flex-col items-center justify-center gap-1.5 px-4 text-center text-muted-foreground">
                    <GalleryIcon size={24} aria-hidden="true" />
                    <span className="text-[11px] font-medium">{t('ui.eventPromotions.previewCaption')}</span>
                  </div>
                )}
                {isPosterReady && (
                  <span className="pointer-events-none absolute left-2.5 top-2.5 rounded-md bg-highlight-yellow px-2 py-0.5 text-[11px] font-extrabold text-highlight-yellow-foreground shadow-xs">{t('ui.eventPromotions.previewTag')}</span>
                )}
              </div>
              <div className="mt-3">
                <p className={`break-words text-sm font-semibold leading-snug ${form.title.trim() ? 'text-foreground' : 'font-medium text-muted-foreground'}`}>{form.title.trim() || t('ui.eventPromotions.fields.title')}</p>
                <p className="mt-1 flex items-center gap-1.5 text-xs text-muted-foreground"><CalendarIcon size={13} aria-hidden="true" className="shrink-0" />{isDatesReady ? formatRange(form.startDate, form.endDate) : t('ui.eventPromotions.datesHeading')}</p>
              </div>
            </div>

            <dl className="mx-5 mt-4 space-y-1.5 border-t border-border/50 pt-4 text-sm tabular-nums">
              <div className="flex justify-between gap-3"><dt className="text-muted-foreground">{t('ui.eventPromotions.rate')}</dt><dd className="font-semibold text-foreground">{t('ui.eventPromotions.ratePerDay', { rate: formatMYR(costPerDaySen / 100) })}</dd></div>
              <div className="flex justify-between gap-3"><dt className="text-muted-foreground">{t('ui.eventPromotions.days')}</dt><dd className="font-semibold text-foreground">{days ? `× ${days}` : '—'}</dd></div>
              <div className="mt-2 flex items-baseline justify-between gap-3 border-t border-border/50 pt-3"><dt className="font-semibold text-foreground">{t('ui.eventPromotions.estimatedTotal')}</dt><dd className="text-2xl font-semibold tracking-[-0.025em] text-foreground">{totalLabel}</dd></div>
            </dl>

            <div className="space-y-2 px-5 pb-5 pt-4">
              <Button type="submit" form={FORM_ID} size="lg" className="hidden min-h-11 w-full rounded-full xl:inline-flex" disabled={isSubmitDisabled}>{submitIcon}{submitLabel}</Button>
              <p className="text-center text-xs text-muted-foreground">{t('ui.eventPromotions.finalAmountNote')}</p>
            </div>
          </section>}

          <section className="vp-stage-tint rounded-[22px] p-5" aria-labelledby="my-promotions-title">
            <h2 id="my-promotions-title" className="mb-4 text-[1.0625rem] font-semibold leading-6 tracking-[-0.018em] text-foreground">{t('ui.eventPromotions.myPromotions')}</h2>
            {loading ? (
              <div className="space-y-3 animate-pulse">
                <div className="h-16 rounded-2xl bg-muted/80" />
                <div className="h-16 rounded-2xl bg-muted/80" />
              </div>
            ) : error ? (
              <p role="alert" className="text-sm text-destructive">{error}</p>
            ) : promotions.length === 0 ? (
              <p className="py-6 text-center text-sm text-muted-foreground">{t('ui.eventPromotions.empty')}</p>
            ) : (
              <ul className="divide-y divide-border/50">
                {promotions.map((promotion) => (
                  <li key={promotion.id} className="py-3.5 first:pt-0 last:pb-0">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <p className="truncate font-semibold text-foreground">{promotion.title}</p>
                        <p className="text-xs tabular-nums text-muted-foreground">{formatRange(promotion.startDate, promotion.endDate)}</p>
                      </div>
                      <StatusBadge status={promotion.status} />
                    </div>

                    {promotion.status === 'rejected' && promotion.rejectionReason && (
                      <p className="mt-2 text-xs text-destructive">{t('ui.eventPromotions.rejectionNote', { note: promotion.rejectionReason })}</p>
                    )}

                    {promotion.status === 'changes_requested' && (
                      <div className="mt-2 rounded-lg bg-amber-50 p-3 text-xs text-amber-900 dark:bg-amber-900/20 dark:text-amber-300">
                        {promotion.changesRequestedReason && <p>{t('ui.eventPromotions.changesRequestedNote', { note: promotion.changesRequestedReason })}</p>}
                        {!readOnly && <Button type="button" size="sm" variant="outline" className="mt-2" onClick={() => startEdit(promotion)}>
                          {t('ui.eventPromotions.actions.editAndResubmit')}
                        </Button>}
                      </div>
                    )}

                    {promotion.status === 'approved' && (
                      <div className="vp-action-group mt-2 flex flex-wrap items-center gap-2">
                        <p className="w-full text-xs text-muted-foreground">
                          {datesPassed(promotion) ? t('ui.eventPromotions.validation.approvedDatesPassed') : t('ui.eventPromotions.fields.costPreview', {
                            days: dayCount(promotion.startDate, promotion.endDate),
                            cost: formatMYR((dayCount(promotion.startDate, promotion.endDate) * costPerDaySen) / 100),
                          })}
                        </p>
                        {!readOnly && !datesPassed(promotion) && (
                          <Button type="button" size="sm" disabled={payingId === promotion.id} onClick={() => void handlePay(promotion.id)}>
                            {payingId === promotion.id ? t('ui.eventPromotions.loading') : t('ui.eventPromotions.actions.pay')}
                          </Button>
                        )}
                        {!readOnly && <Button type="button" size="sm" variant="outline" onClick={() => startEdit(promotion)}>
                          {t('ui.eventPromotions.actions.modify')}
                        </Button>}
                      </div>
                    )}

                    {promotion.status === 'paused' && (
                      <p className="mt-2 text-xs text-muted-foreground">{t('ui.eventPromotions.pausedNote')}</p>
                    )}

                    {promotion.status === 'paid' && (
                      <p className="mt-2 text-xs text-muted-foreground">
                        {t('ui.eventPromotions.paidNote', {
                          amount: formatMYR((promotion.amountSen ?? 0) / 100),
                          method: promotion.paymentMethod === 'stripe' ? t('ui.eventPromotions.paymentMethods.stripe') : t('ui.eventPromotions.paymentMethods.wallet'),
                        })}
                      </p>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </section>
        </aside>
      </div>

      {/* Below xl the summary sits after the form, so total + Submit stay reachable here. */}
      {!readOnly && <div className="fixed inset-x-0 bottom-0 z-30 border-t border-border bg-card/95 px-4 py-3 shadow-[0_-8px_20px_-16px_rgba(15,23,42,0.12)] backdrop-blur-sm supports-[backdrop-filter]:bg-card/85 sm:px-6 lg:left-60 xl:hidden">
        <div className="flex items-center gap-3">
          <div className="min-w-0 leading-tight">
            <p className="text-xs text-muted-foreground">{t('ui.eventPromotions.estimatedTotal')}</p>
            <p className="text-lg font-extrabold tabular-nums text-foreground">{totalLabel}</p>
          </div>
          <Button type="submit" form={FORM_ID} className="ml-auto min-h-11 px-4" disabled={isSubmitDisabled}>{submitIcon}{submitLabel}</Button>
        </div>
      </div>}

      <Dialog open={Boolean(previewUrl)} onOpenChange={(open) => { if (!open) setPreviewUrl(null); }}>
        <DialogContent className="sm:max-w-xl">
          <DialogTitle className="sr-only">{t('ui.eventPromotions.posterHeading')}</DialogTitle>
          {previewUrl && (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={previewUrl} alt="" className="w-full rounded-lg object-contain" />
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
