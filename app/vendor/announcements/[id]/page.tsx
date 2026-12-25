'use client';

import { use, useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useTranslation } from 'react-i18next';
import { ArrowLeftIcon } from '@solar-icons/react/linear/arrow-left';
import { ArrowRightIcon } from '@solar-icons/react/linear/arrow-right';
import { useAuth } from '@/hooks/use-auth';
import { formatDateTime } from '@/lib/i18n/format';
import { DEFAULT_LOCALE, isAppLocale } from '@/lib/i18n/locale';
import { VendorPageHeader } from '@/components/vendor/vendor-page-header';
import { requestErrorMessage } from '@/lib/request-error-message';

interface Announcement {
  id: string;
  title: string;
  body: string;
  senderCode: string;
  campaignId: string | null;
  createdAt: string;
  isRead: boolean;
}

export default function VendorAnnouncementDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const { t, i18n } = useTranslation('vendor');
  const { user, isVendorOwner, isEventVendor } = useAuth();
  // Outlet managers read event news here but may not open the event pages.
  const canOpenEvents = isVendorOwner || isEventVendor;
  const locale = isAppLocale(i18n.resolvedLanguage) ? i18n.resolvedLanguage : DEFAULT_LOCALE;
  const vendorId = user?.activeVendorId;

  const [announcement, setAnnouncement] = useState<Announcement | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [readError, setReadError] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!vendorId) return;
    setLoading(true);
    setError(null);
    setReadError(null);
    try {
      const response = await fetch(`/api/vendors/${vendorId}/announcements`, { cache: 'no-store' });
      const body = await response.json() as { data?: { announcements?: Announcement[] }; error?: { message?: string } };
      if (!response.ok || !body.data) throw new Error(body.error?.message ?? t('ui.announcements.loadError'));
      const found = (body.data.announcements ?? []).find((item) => item.id === id) ?? null;
      setAnnouncement(found);
      if (found && !found.isRead) {
        try {
          const readResponse = await fetch(`/api/vendors/${vendorId}/announcements/${id}/read`, { method: 'POST' });
          const readBody = await readResponse.json().catch(() => ({})) as { error?: { message?: string } };
          if (!readResponse.ok) {
            setReadError(readBody.error?.message ?? t('ui.announcements.readError'));
          } else {
            setAnnouncement({ ...found, isRead: true });
          }
        } catch {
          setReadError(t('ui.announcements.readError'));
        }
      }
    } catch (err) {
      setError(requestErrorMessage(err, t('ui.announcements.loadError')));
    } finally {
      setLoading(false);
    }
  }, [vendorId, id, t]);

  useEffect(() => { (async () => { await load(); })(); }, [load]);

  if (!vendorId) {
    return <div className="p-8 text-sm text-muted-foreground">{t('ui.announcements.noVendor')}</div>;
  }

  return (
    <div className="w-full space-y-6">
      <Link href="/vendor/announcements" className="vp-btn-secondary group inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold outline-none">
        <ArrowLeftIcon size={15} className="vp-ico-arrow-l" aria-hidden="true" /> {t('ui.announcements.backToInbox')}
      </Link>

      <VendorPageHeader
        title={announcement?.title ?? t('ui.announcements.title')}
        description={announcement ? `${announcement.senderCode} · ${formatDateTime(announcement.createdAt, locale, { timeZone: 'Asia/Kuala_Lumpur' })}` : undefined}
      />

      <div className="vp-dispatch-rule" aria-hidden="true" />

      {loading ? (
        <div className="vp-stage-tint h-44 animate-pulse rounded-[22px]" />
      ) : error || !announcement ? (
        <p role="alert" className="rounded-2xl bg-destructive/10 px-4 py-3 text-sm text-destructive">{error ?? t('ui.announcements.notFound')}</p>
      ) : (
        <article className="vp-stage-tint rounded-[22px] p-6 sm:p-8">
          {readError && <p role="alert" className="mb-4 rounded-xl bg-destructive/10 px-3.5 py-2.5 text-sm text-destructive">{readError}</p>}
          <p className="whitespace-pre-wrap text-[15px] leading-7 text-foreground">{announcement.body}</p>
          {canOpenEvents && announcement.campaignId && (
            <Link
              href={`/vendor/events/${announcement.campaignId}`}
              className="vp-btn-primary group mt-7 inline-flex items-center gap-1.5 px-5 py-2.5 text-sm font-semibold outline-none"
            >
              {t('ui.announcements.viewEvent')} <ArrowRightIcon size={15} className="vp-ico-arrow-r" aria-hidden="true" />
            </Link>
          )}
        </article>
      )}
    </div>
  );
}
