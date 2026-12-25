'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useTranslation } from 'react-i18next';
import { AltArrowRightIcon } from '@solar-icons/react/linear/alt-arrow-right';
import { CalendarIcon } from '@solar-icons/react/linear/calendar';
import { MapPointIcon } from '@solar-icons/react/linear/map-point';
import { useAuth } from '@/hooks/use-auth';
import { formatDate } from '@/lib/i18n/format';
import { DEFAULT_LOCALE, isAppLocale } from '@/lib/i18n/locale';
import { acceptsApplications, malaysiaToday } from '@/lib/promotion-campaigns/applications';
import type { PromotionCampaignPublic } from '@/lib/promotion-campaigns/types';
import { VendorMobileRecordCard } from '@/components/vendor/mobile-record-card';
import { VendorPageHeader } from '@/components/vendor/vendor-page-header';
import { StatusBadge } from '@/components/vendor/status-badge';
import { requestErrorMessage } from '@/lib/request-error-message';

/** "Register" only while a location takes applications; otherwise the event can just be viewed. */
function EventIntakeLabel({ campaign, now }: { campaign: PromotionCampaignPublic; now: number }) {
  const { t } = useTranslation('vendor');
  if (campaign.locations.some((location) => acceptsApplications(location, now))) {
    return <span className="vp-btn-row-action inline-flex items-center px-3.5 py-1.5 text-xs font-semibold">{t('ui.events.registerCta')}</span>;
  }
  const hasEnded = campaign.locations.length > 0 && campaign.locations.every((location) => location.endsOn < malaysiaToday(now));
  return (
    <span className="inline-flex items-center rounded-full bg-foreground/[0.06] px-3 py-1 text-xs font-semibold text-muted-foreground dark:bg-white/[0.08]">
      {t(hasEnded ? 'ui.events.locations.ended' : 'ui.events.intakeClosed')}
    </span>
  );
}

/** Only approved stalls count as joined; an application still being decided says so. */
function EventStallLabel({ campaign, own, now }: { campaign: PromotionCampaignPublic; own: string[]; now: number }) {
  const { t } = useTranslation('vendor');
  const joined = own.filter((status) => status === 'approved').length;
  if (joined > 0) {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-full bg-primary/[0.08] px-3 py-1 text-xs font-semibold text-primary">
        <span className="vp-live-dot" aria-hidden="true" />
        <span>{t('ui.events.locations.joined', { joined, total: campaign.locations.length })}</span>
      </span>
    );
  }
  const waiting = ['changes_requested', 'pending'].find((status) => own.includes(status));
  return waiting ? <StatusBadge status={waiting} /> : <EventIntakeLabel campaign={campaign} now={now} />;
}

interface RegistrationSummary { campaignId: string; status: string }

function eventDateParts(startsAt: string, locale: string) {
  const date = new Date(startsAt);
  const parts = new Intl.DateTimeFormat(locale, {
    timeZone: 'Asia/Kuala_Lumpur',
    month: 'short',
    day: '2-digit',
  }).formatToParts(date);
  return {
    month: parts.find((part) => part.type === 'month')?.value ?? '',
    day: parts.find((part) => part.type === 'day')?.value ?? '',
  };
}

export default function VendorEventsPage() {
  const { t, i18n } = useTranslation('vendor');
  const locale = isAppLocale(i18n.resolvedLanguage) ? i18n.resolvedLanguage : DEFAULT_LOCALE;
  const { user } = useAuth();
  const vendorId = user?.activeVendorId;

  const [campaigns, setCampaigns] = useState<PromotionCampaignPublic[]>([]);
  const [registrations, setRegistrations] = useState<RegistrationSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [now] = useState(() => Date.now());

  const load = useCallback(async () => {
    if (!vendorId) return;
    setLoading(true);
    setError(null);
    try {
      const [campaignsResponse, registrationsResponse] = await Promise.all([
        fetch('/api/customer/promotion-campaigns', { cache: 'no-store' }),
        fetch(`/api/vendors/${vendorId}/campaign-registrations`, { cache: 'no-store' }),
      ]);
      const campaignsBody = await campaignsResponse.json() as { data?: { campaigns?: PromotionCampaignPublic[] }; error?: { message?: string } };
      if (!campaignsResponse.ok || !campaignsBody.data) throw new Error(campaignsBody.error?.message ?? t('ui.events.loadError'));
      const registrationsBody = await registrationsResponse.json() as { data?: { registrations?: { campaignId: string; status: string }[]; pausedCampaigns?: PromotionCampaignPublic[] } };
      const pausedCampaigns = registrationsResponse.ok ? registrationsBody.data?.pausedCampaigns ?? [] : [];
      setCampaigns([...(campaignsBody.data.campaigns ?? []), ...pausedCampaigns].sort((a, b) => Date.parse(a.startsAt) - Date.parse(b.startsAt)));
      setRegistrations((registrationsResponse.ok ? registrationsBody.data?.registrations ?? [] : []).map((r) => ({ campaignId: r.campaignId, status: r.status })));
    } catch (err) {
      setError(requestErrorMessage(err, t('ui.events.loadError')));
    } finally {
      setLoading(false);
    }
  }, [vendorId, t]);

  useEffect(() => { (async () => { await load(); })(); }, [load]);

  if (!vendorId) {
    return <div className="p-8 text-sm text-muted-foreground">{t('ui.events.noVendor')}</div>;
  }

  return (
    <div className="w-full space-y-7 pb-8">
      <VendorPageHeader title={t('ui.events.title')} />

      {error && <p role="alert" className="rounded-2xl bg-destructive/8 p-3.5 text-sm text-destructive ring-1 ring-destructive/20">{error}</p>}

      {loading ? (
        <div role="status" aria-live="polite" aria-label={t('ui.events.loading')}>
          <div className="grid gap-3 py-1 sm:grid-cols-2 xl:hidden">
            {Array.from({ length: 4 }).map((_, idx) => (
              <div key={idx} className="animate-pulse rounded-2xl border border-border bg-card p-4 space-y-3">
                <div className="flex items-center gap-3">
                  <div className="size-14 shrink-0 rounded-[14px] bg-muted" />
                  <div className="flex-1 space-y-2">
                    <div className="h-4 w-3/4 rounded bg-muted" />
                    <div className="h-3 w-1/2 rounded bg-muted" />
                  </div>
                </div>
                <div className="h-9 rounded-xl bg-muted/60" />
                <div className="flex items-center justify-between border-t border-border/80 pt-2.5">
                  <div className="h-7 w-24 rounded-full bg-muted" />
                  <div className="size-4 rounded bg-muted" />
                </div>
              </div>
            ))}
          </div>
          <div className="hidden border-t border-border divide-y divide-border xl:block">
            {Array.from({ length: 3 }).map((_, idx) => (
              <div key={idx} className="flex items-center gap-4 px-2 py-5 animate-pulse sm:px-3">
                <div className="size-16 shrink-0 rounded-[14px] bg-muted" />
                <div className="flex-1 space-y-2.5">
                  <div className="h-4 w-52 rounded bg-muted" />
                  <div className="h-3.5 w-72 rounded bg-muted" />
                </div>
                <div className="h-7 w-24 rounded-full bg-muted" />
              </div>
            ))}
          </div>
        </div>
      ) : campaigns.length === 0 ? (
        <p className="border-t border-border py-14 text-center text-sm text-muted-foreground">{t('ui.events.empty')}</p>
      ) : (
        <>
          <div data-mobile-event-list className="grid gap-3 py-1 sm:grid-cols-2 xl:hidden">
            {campaigns.map((campaign) => {
              const own = registrations.filter((r) => r.campaignId === campaign.id).map((r) => r.status);
              const date = eventDateParts(campaign.startsAt, locale);
              return (
                <Link
                  key={campaign.id}
                  href={`/vendor/events/${campaign.id}`}
                  className="group block h-full rounded-2xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40"
                >
                  <VendorMobileRecordCard
                    className="h-full hover:border-primary/35"
                    header={
                      <div className="flex min-w-0 flex-1 items-start gap-3">
                        <div className="vp-calendar-leaf size-14 shrink-0" aria-hidden="true">
                          <span className="vp-calendar-leaf__month">{date.month}</span>
                          <span className="vp-calendar-leaf__day">{date.day}</span>
                        </div>
                        <div className="min-w-0 flex-1">
                          <h2 className="break-words text-sm font-semibold leading-snug text-foreground transition-colors group-hover:text-primary">
                            {campaign.title}
                          </h2>
                          <p className="mt-1 inline-flex items-center gap-1 text-xs text-muted-foreground">
                            <MapPointIcon size={13} aria-hidden="true" />
                            <span>{t('ui.events.locations.count', { count: campaign.locations.length })}</span>
                          </p>
                          {campaign.isPaused && <div className="mt-1.5"><StatusBadge status="paused" /></div>}
                        </div>
                      </div>
                    }
                    footer={
                      <div className="flex items-center justify-between gap-2">
                        <EventStallLabel campaign={campaign} own={own} now={now} />
                        <AltArrowRightIcon size={16} className="vp-ico-arrow-r text-muted-foreground group-hover:text-primary" aria-hidden="true" />
                      </div>
                    }
                  >
                    <div className="flex items-center gap-1.5 rounded-xl bg-[var(--vp-soft,#f3f4f6)] px-3 py-2 text-xs tabular-nums text-muted-foreground dark:bg-white/[0.04]">
                      <CalendarIcon size={14} className="shrink-0" aria-hidden="true" />
                      <span className="truncate">
                        {formatDate(campaign.startsAt, locale, { timeZone: 'Asia/Kuala_Lumpur' })} – {formatDate(campaign.endsAt, locale, { timeZone: 'Asia/Kuala_Lumpur' })}
                      </span>
                    </div>
                  </VendorMobileRecordCard>
                </Link>
              );
            })}
          </div>
          <ul className="hidden border-t border-border divide-y divide-border xl:block">
            {campaigns.map((campaign) => {
              const own = registrations.filter((r) => r.campaignId === campaign.id).map((r) => r.status);
              const date = eventDateParts(campaign.startsAt, locale);
              return (
                <li key={campaign.id}>
                  <Link href={`/vendor/events/${campaign.id}`} className="vp-row-interactive group flex min-w-0 flex-wrap items-center gap-4 px-2 py-4.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary sm:flex-nowrap sm:gap-5 sm:px-3">
                    <div className="vp-calendar-leaf size-16 shrink-0" aria-hidden="true">
                      <span className="vp-calendar-leaf__month">{date.month}</span>
                      <span className="vp-calendar-leaf__day">{date.day}</span>
                    </div>
                    <div className="min-w-0 flex-1">
                      <h2 className="break-words text-base font-semibold leading-snug text-foreground transition-colors duration-150 group-hover:text-primary">{campaign.title}</h2>
                      <div className="mt-1.5 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
                        <span className="inline-flex items-center gap-1.5 tabular-nums"><CalendarIcon size={14} aria-hidden="true" />{formatDate(campaign.startsAt, locale, { timeZone: 'Asia/Kuala_Lumpur' })} – {formatDate(campaign.endsAt, locale, { timeZone: 'Asia/Kuala_Lumpur' })}</span>
                        <span className="inline-flex items-center gap-1.5"><MapPointIcon size={14} aria-hidden="true" />{t('ui.events.locations.count', { count: campaign.locations.length })}</span>
                      </div>
                    </div>
                    <div className="ml-auto flex shrink-0 items-center gap-2.5 pl-1">
                      {campaign.isPaused && <StatusBadge status="paused" />}
                      <EventStallLabel campaign={campaign} own={own} now={now} />
                      <AltArrowRightIcon size={18} className="vp-ico-arrow-r text-muted-foreground group-hover:text-primary" aria-hidden="true" />
                    </div>
                  </Link>
                </li>
              );
            })}
          </ul>
        </>
      )}
    </div>
  );
}
