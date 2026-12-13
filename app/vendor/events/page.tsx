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
import type { PromotionCampaignPublic } from '@/lib/promotion-campaigns/types';
import { VendorPageHeader } from '@/components/vendor/vendor-page-header';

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
      const registrationsBody = await registrationsResponse.json() as { data?: { registrations?: { campaignId: string; status: string }[] } };
      setCampaigns(campaignsBody.data.campaigns ?? []);
      setRegistrations((registrationsResponse.ok ? registrationsBody.data?.registrations ?? [] : []).map((r) => ({ campaignId: r.campaignId, status: r.status })));
    } catch (err) {
      setError(err instanceof Error ? err.message : t('ui.events.loadError'));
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
        <div role="status" aria-live="polite" aria-label={t('ui.events.loading')} className="border-t border-border divide-y divide-border">
          {Array.from({ length: 3 }).map((_, idx) => (
            <div key={idx} className="flex items-center gap-4 px-2 py-5 animate-pulse sm:px-3">
              <div className="size-16 shrink-0 rounded-xl bg-muted" />
              <div className="flex-1 space-y-2.5">
                <div className="h-4 w-52 rounded bg-muted" />
                <div className="h-3.5 w-72 rounded bg-muted" />
              </div>
              <div className="h-7 w-24 rounded-full bg-muted" />
            </div>
          ))}
        </div>
      ) : campaigns.length === 0 ? (
        <p className="border-t border-border py-14 text-center text-sm text-muted-foreground">{t('ui.events.empty')}</p>
      ) : (
        <ul className="border-t border-border divide-y divide-border">
          {campaigns.map((campaign) => {
            const joined = registrations.filter((r) => r.campaignId === campaign.id).length;
            const date = eventDateParts(campaign.startsAt, locale);
            return (
              <li key={campaign.id}>
                <Link href={`/vendor/events/${campaign.id}`} className="vp-row-interactive group flex min-w-0 flex-wrap items-center gap-4 px-2 py-4.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary sm:flex-nowrap sm:gap-5 sm:px-3">
                  <div className="vp-ticket-stub flex size-16 shrink-0 flex-col items-center justify-center rounded-xl bg-primary/[0.06] text-primary dark:bg-secondary/75" aria-hidden="true">
                    <span className="text-[11px] font-semibold uppercase tracking-[0.12em]">{date.month}</span>
                    <span className="text-2xl font-bold leading-none tabular-nums">{date.day}</span>
                  </div>
                  <div className="min-w-0 flex-1">
                    <h2 className="break-words text-base font-semibold leading-snug text-foreground transition-colors duration-150 group-hover:text-primary">{campaign.title}</h2>
                    <div className="mt-1.5 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
                      <span className="inline-flex items-center gap-1.5 tabular-nums"><CalendarIcon size={14} aria-hidden="true" />{formatDate(campaign.startsAt, locale, { timeZone: 'Asia/Kuala_Lumpur' })} – {formatDate(campaign.endsAt, locale, { timeZone: 'Asia/Kuala_Lumpur' })}</span>
                      <span className="inline-flex items-center gap-1.5"><MapPointIcon size={14} aria-hidden="true" />{t('ui.events.locations.count', { count: campaign.locations.length })}</span>
                    </div>
                  </div>
                  <div className="ml-auto flex shrink-0 items-center gap-2.5 pl-1">
                    {joined > 0
                      ? (
                        <span className="inline-flex items-center gap-1.5 rounded-full bg-primary/[0.08] px-3 py-1 text-xs font-semibold text-primary">
                          <span className="vp-live-dot" aria-hidden="true" />
                          <span>{t('ui.events.locations.joined', { joined, total: campaign.locations.length })}</span>
                        </span>
                      )
                      : <span className="vp-btn-row-action inline-flex items-center px-3.5 py-1.5 text-xs font-semibold">{t('ui.events.registerCta')}</span>}
                    <AltArrowRightIcon size={18} className="vp-ico-arrow-r text-muted-foreground group-hover:text-primary" aria-hidden="true" />
                  </div>
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
