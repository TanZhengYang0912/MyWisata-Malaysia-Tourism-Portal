'use client';

import Image from 'next/image';
import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ArrowRightIcon } from '@solar-icons/react/linear/arrow-right';
import { MapPointIcon } from '@solar-icons/react/linear/map-point';
import { RefreshIcon } from '@solar-icons/react/linear/refresh';
import { ShieldCheckIcon } from '@solar-icons/react/linear/shield-check';
import { VendorInviteWizard } from '@/components/vendor/vendor-invite-wizard';
import { buildVendorInviteSupportMailto } from '@/components/vendor/vendor-invite-wizard-state';
import { isVendorBusinessType, VENDOR_BUSINESS_TYPE_OPTION_KEYS } from '@/lib/validation/vendor-schemas';
import type { VendorInvitePreview } from '@/lib/recommendations/vendor-invite-preview';

type LoadState =
  | { status: 'loading' }
  | { status: 'ready'; preview: VendorInvitePreview }
  | { status: 'error'; message: string; retryable: boolean };

const GENERIC_DROPPED_PIN = /^(?:Dropped pin|已放置的图钉|Pin diletakkan)(?:\s*\(.*\))?$/i;

function isGenericDroppedPin(value: string | null | undefined): boolean {
  return Boolean(value && GENERIC_DROPPED_PIN.test(value.trim()));
}

function buildInviteMapUrl(rec: VendorInvitePreview['recommendation']): string | null {
  const query = rec.latitude != null && rec.longitude != null
    ? `${rec.latitude},${rec.longitude}`
    : (!isGenericDroppedPin(rec.formattedAddress) ? rec.formattedAddress : null)
      ?? (!isGenericDroppedPin(rec.locationName) ? rec.locationName : null)
      ?? rec.resolvedPlaceName;
  if (!query) return null;
  return `https://www.google.com/maps/search/?${new URLSearchParams({ api: '1', query }).toString()}`;
}

export default function VendorInviteClient({ token }: { token: string }) {
  const { t } = useTranslation('vendor');
  const [state, setState] = useState<LoadState>({ status: 'loading' });

  const loadPreview = useCallback(async () => {
    if (!token) {
      setState({ status: 'error', message: t('invite.codes.INVITE_INVALID'), retryable: false });
      return;
    }
    setState({ status: 'loading' });
    const controller = new AbortController();
    const timeoutId = window.setTimeout(() => controller.abort(), 10_000);
    try {
      const response = await fetch('/api/vendor-invite/preview', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token }),
        signal: controller.signal,
      });
      const body = await response.json() as {
        data: VendorInvitePreview | null;
        error: { code?: string; message?: string } | null;
      };
      if (!response.ok || !body.data) {
        const code = body.error?.code ?? '';
        setState({
          status: 'error',
          message: t(`invite.codes.${code}`),
          retryable: response.status >= 500,
        });
        return;
      }
      setState({ status: 'ready', preview: body.data });
    } catch {
      setState({
        status: 'error',
        message: t('invite.errors.load'),
        retryable: true,
      });
    } finally {
      window.clearTimeout(timeoutId);
    }
  }, [t, token]);

  useEffect(() => {
    void Promise.resolve().then(loadPreview);
  }, [loadPreview]);

  if (state.status === 'loading') {
    return <main className="mx-auto max-w-6xl px-4 py-12 text-sm text-muted-foreground">{t('invite.loading')}</main>;
  }

  if (state.status === 'error') {
    return (
      <main className="mx-auto max-w-xl px-4 py-12">
        <section className="rounded-2xl border border-border bg-card p-6 text-center">
          <h1 className="text-xl font-bold text-foreground">{t('invite.title')}</h1>
          <p className="mt-3 text-sm text-muted-foreground">{state.message}</p>
          {state.retryable && (
            <button type="button" onClick={loadPreview} className="mt-5 inline-flex cursor-pointer items-center gap-2 rounded-xl bg-primary px-4 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-primary/90">
              <RefreshIcon size={15} /> {t('invite.actions.retry')}
            </button>
          )}
          <div className="mt-5 flex flex-wrap justify-center gap-x-4 gap-y-2 text-sm font-semibold text-primary">
            <a href={buildVendorInviteSupportMailto(t('invite.support.newInvitationSubject'))} className="hover:underline">{t('invite.actions.requestNew')}</a>
            <a href={buildVendorInviteSupportMailto(t('invite.support.subject'))} className="hover:underline">{t('invite.actions.contactSupport')}</a>
          </div>
        </section>
      </main>
    );
  }

  const { preview } = state;

  if (preview.vendorKind === 'event') {
    return (
      <main className="mx-auto max-w-6xl px-4 py-10 sm:px-6">
        <div className="mb-6">
          <p className="text-xs font-bold uppercase tracking-[0.18em] text-primary">{t('invite.event.eyebrow')}</p>
          <h1 className="mt-2 text-3xl font-bold text-foreground">{t('invite.event.title', { business: preview.recommendation.businessName })}</h1>
          <p className="mt-2 text-sm text-muted-foreground">{t('invite.event.description')}</p>
        </div>
        <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_500px] lg:items-start">
          <section className="space-y-3 rounded-2xl border border-border bg-card p-6 text-sm leading-6 text-muted-foreground">
            <h2 className="text-lg font-bold text-foreground">{t('invite.event.howItWorks')}</h2>
            <ol className="list-decimal space-y-2 pl-5">
              <li>{t('invite.event.stepAccount')}</li>
              <li>{t('invite.event.stepKyc')}</li>
              <li>{t('invite.event.stepReview')}</li>
              <li>{t('invite.event.stepEvents')}</li>
            </ol>
            <p className="flex items-start gap-2 rounded-xl bg-secondary/50 px-4 py-3 text-xs">
              <ShieldCheckIcon size={15} className="mt-0.5 shrink-0 text-primary" /> {t('invite.event.kycNotice')}
            </p>
          </section>
          <VendorInviteWizard token={token} preview={preview} onReload={loadPreview} />
        </div>
      </main>
    );
  }

  return (
    <main className="mx-auto max-w-6xl px-4 py-10 sm:px-6">
      <div className="mb-6">
        <p className="text-xs font-bold uppercase tracking-[0.18em] text-primary">{t('invite.recommendation.eyebrow')}</p>
        <h1 className="mt-2 text-3xl font-bold text-foreground">{t('invite.recommendation.title')}</h1>
      </div>

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_500px] lg:items-start">
        <section className="rounded-2xl border border-border bg-card p-6">
          <h2 className="text-lg font-bold text-foreground">{t('invite.recommendation.details')}</h2>
          <div className="mt-5 space-y-5">
            <div>
              <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{t('invite.fields.business')}</p>
              <p className="mt-1 text-lg font-semibold text-foreground">{preview.recommendation.businessName}</p>
            </div>
            <div>
              <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{t('invite.fields.description')}</p>
              <p className="mt-1 whitespace-pre-wrap text-sm leading-6 text-foreground">{preview.recommendation.description ?? t('invite.notProvided')}</p>
            </div>
            <div>
              <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{t('invite.recommendation.why')}</p>
              <p className="mt-1 whitespace-pre-wrap text-sm leading-6 text-foreground">{preview.recommendation.whyRecommend ?? t('invite.notProvided')}</p>
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{t('invite.fields.category')}</p>
                <p className="mt-1 text-sm text-foreground">
                  {isVendorBusinessType(preview.recommendation.businessType)
                    ? t(VENDOR_BUSINESS_TYPE_OPTION_KEYS[preview.recommendation.businessType])
                    : preview.recommendation.categoryName ?? t('invite.notProvided')}
                </p>
              </div>
              <div>
                <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{t('invite.fields.contact')}</p>
                <p className="mt-1 text-sm text-foreground">{preview.maskedContact.email ?? t('invite.notProvidedEmail')}</p>
                <p className="mt-1 text-sm text-foreground">{preview.maskedContact.phone ?? t('invite.notProvidedPhone')}</p>
              </div>
            </div>
            <div>
              <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{t('invite.fields.googleLocation')}</p>
              {(() => {
                const rec = preview.recommendation;
                const cleanName = isGenericDroppedPin(rec.locationName) ? null : rec.locationName;
                const cleanAddress = isGenericDroppedPin(rec.formattedAddress) ? null : rec.formattedAddress;
                const hasCoordinates = rec.latitude != null && rec.longitude != null;
                const mapUrl = buildInviteMapUrl(rec);
                const title = cleanName ?? rec.resolvedPlaceName ?? (hasCoordinates ? t('invite.location.pinTitle') : t('invite.notProvided'));
                const addressLine = cleanAddress ?? (hasCoordinates ? t('invite.location.noStreetAddress') : null);
                return (
                  <div className="mt-1.5 rounded-xl border border-border bg-secondary/40 p-3.5">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <p className="flex items-start gap-2 text-sm font-semibold text-foreground">
                          <MapPointIcon size={15} className="mt-0.5 shrink-0 text-primary" />
                          <span className="break-words">{title}</span>
                        </p>
                        {addressLine && (
                          <p className="mt-1 pl-6 text-xs leading-5 text-muted-foreground break-words">
                            {addressLine}
                          </p>
                        )}
                      </div>
                      {mapUrl && (
                        <a
                          href={mapUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-primary/25 bg-primary/10 px-2.5 py-1.5 text-xs font-semibold text-primary transition hover:bg-primary/20"
                        >
                          {t('invite.location.openMap')} <ArrowRightIcon size={12} />
                        </a>
                      )}
                    </div>
                    {(rec.resolvedPlaceName || hasCoordinates) && (
                      <div className="mt-2.5 flex flex-wrap items-center gap-2 pl-6">
                        {rec.resolvedPlaceName && (
                          <span className="rounded-full border border-border bg-background/60 px-2.5 py-0.5 text-[11px] text-muted-foreground">
                            {t('invite.location.area', { name: rec.resolvedPlaceName })}
                          </span>
                        )}
                        {hasCoordinates && (
                          <span className="rounded-full border border-border bg-background/60 px-2.5 py-0.5 text-[11px] tabular-nums text-muted-foreground">
                            {rec.latitude!.toFixed(5)}, {rec.longitude!.toFixed(5)}
                          </span>
                        )}
                      </div>
                    )}
                  </div>
                );
              })()}
            </div>
            {preview.recommendation.images.length > 0 && (
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                {preview.recommendation.images.map((image, index) => (
                  <div key={image.id} className="relative aspect-[4/3] overflow-hidden rounded-xl border border-border bg-muted">
                    <Image src={image.url} alt={t('invite.recommendation.photoAlt', { business: preview.recommendation.businessName, index: index + 1 })} fill unoptimized className="object-cover" />
                  </div>
                ))}
              </div>
            )}
          </div>
          <p className="mt-5 flex items-start gap-2 rounded-xl bg-secondary/50 px-4 py-3 text-xs leading-5 text-muted-foreground">
            <ShieldCheckIcon size={15} className="mt-0.5 shrink-0 text-primary" /> {t('invite.recommendation.photoNotice')}
          </p>
        </section>

        <div>
          <p className="mb-3 rounded-xl border border-primary/15 bg-primary/[0.04] px-4 py-3 text-sm text-foreground">
            {t('invite.recommendation.prefillNotice')}
          </p>
          <VendorInviteWizard token={token} preview={preview} onReload={loadPreview} />
        </div>
      </div>
    </main>
  );
}
