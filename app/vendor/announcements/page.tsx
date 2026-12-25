'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useTranslation } from 'react-i18next';
import { ArrowRightIcon } from '@solar-icons/react/linear/arrow-right';
import { BellIcon } from '@solar-icons/react/linear/bell';
import BatchActionBar from '@/components/vendor/batch-action-bar';
import { useAuth } from '@/hooks/use-auth';
import { formatDateTime } from '@/lib/i18n/format';
import { DEFAULT_LOCALE, isAppLocale } from '@/lib/i18n/locale';
import { VendorPageHeader } from '@/components/vendor/vendor-page-header';
import { MobilePageSelectionBar, UnderlineTabs, VendorSlideOver } from '@/components/vendor/vendor-primitives';
import { VendorMobileRecordCard } from '@/components/vendor/mobile-record-card';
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

type AnnouncementFilter = 'all' | 'unread';

export default function VendorAnnouncementsPage() {
  const { t, i18n } = useTranslation('vendor');
  const { user, isVendorOwner, isEventVendor } = useAuth();
  // Outlet managers read event news here but may not open the event pages.
  const canOpenEvents = isVendorOwner || isEventVendor;
  const locale = isAppLocale(i18n.resolvedLanguage) ? i18n.resolvedLanguage : DEFAULT_LOCALE;
  const vendorId = user?.activeVendorId;

  const [announcements, setAnnouncements] = useState<Announcement[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<AnnouncementFilter>('all');
  const [activeAnnouncement, setActiveAnnouncement] = useState<Announcement | null>(null);
  const [readError, setReadError] = useState<string | null>(null);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [allFilteredSelected, setAllFilteredSelected] = useState(false);
  const [batchBusy, setBatchBusy] = useState(false);
  const [batchMessage, setBatchMessage] = useState('');

  const load = useCallback(async () => {
    if (!vendorId) return;
    setLoading(true);
    setError(null);
    try {
      const response = await fetch(`/api/vendors/${vendorId}/announcements`, { cache: 'no-store' });
      const body = await response.json() as { data?: { announcements?: Announcement[] }; error?: { message?: string } };
      if (!response.ok || !body.data) throw new Error(body.error?.message ?? t('ui.announcements.loadError'));
      setAnnouncements(body.data.announcements ?? []);
    } catch (err) {
      setError(requestErrorMessage(err, t('ui.announcements.loadError')));
    } finally {
      setLoading(false);
    }
  }, [vendorId, t]);

  useEffect(() => { (async () => { await load(); })(); }, [load]);

  const unreadCount = useMemo(
    () => announcements.filter((item) => !item.isRead).length,
    [announcements],
  );

  const visibleAnnouncements = useMemo(
    () => (filter === 'unread' ? announcements.filter((item) => !item.isRead) : announcements),
    [announcements, filter],
  );

  const openAnnouncement = useCallback(async (announcement: Announcement) => {
    setReadError(null);
    setActiveAnnouncement(announcement);
    if (!vendorId || announcement.isRead) return;
    try {
      const response = await fetch(`/api/vendors/${vendorId}/announcements/${announcement.id}/read`, { method: 'POST' });
      const body = await response.json().catch(() => ({})) as { error?: { message?: string } };
      if (!response.ok) {
        setReadError(body.error?.message ?? t('ui.announcements.readError'));
        return;
      }
      setAnnouncements((current) => current.map((item) => item.id === announcement.id ? { ...item, isRead: true } : item));
      setActiveAnnouncement((current) => current && current.id === announcement.id ? { ...current, isRead: true } : current);
    } catch {
      setReadError(t('ui.announcements.readError'));
    }
  }, [t, vendorId]);

  if (!vendorId) {
    return <div className="p-8 text-sm text-muted-foreground">{t('ui.announcements.noVendor')}</div>;
  }

  const toggleSelected = (announcementId: string) => {
    setAllFilteredSelected(false);
    setBatchMessage('');
    setSelectedIds((current) => current.includes(announcementId)
      ? current.filter((id) => id !== announcementId)
      : [...current, announcementId]);
  };

  const applyBatch = async (action: string) => {
    if ((action !== 'mark_read' && action !== 'mark_unread') || selectedIds.length === 0 || batchBusy) return;
    const idsToUpdate = [...selectedIds];
    const isReadAction = action === 'mark_read';
    const fallbackError = isReadAction
      ? t('ui.announcements.batchReadError')
      : t('ui.announcements.batchUnreadError');
    setBatchBusy(true);
    setBatchMessage('');
    try {
      const response = await fetch(`/api/vendors/${vendorId}/announcements/read`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ids: idsToUpdate, action }),
      });
      const body = await response.json() as { data?: { ok?: boolean }; error?: { message?: string } };
      if (!response.ok || !body.data?.ok) throw new Error(body.error?.message ?? fallbackError);

      const selected = new Set(idsToUpdate);
      setAnnouncements((current) => current.map((item) => selected.has(item.id) ? { ...item, isRead: isReadAction } : item));
      setSelectedIds([]);
      setAllFilteredSelected(false);
      setBatchMessage(t(
        isReadAction ? 'ui.announcements.batchReadSuccess' : 'ui.announcements.batchUnreadSuccess',
        { count: idsToUpdate.length },
      ));
    } catch (err) {
      setBatchMessage(requestErrorMessage(err, fallbackError));
    } finally {
      setBatchBusy(false);
    }
  };

  return (
    <div className="w-full space-y-7">
      <VendorPageHeader
        title={<>{t('ui.announcements.title')}{unreadCount > 0 && <span className="mt-1 block text-base font-semibold text-primary sm:ml-2 sm:mt-0 sm:inline">{t('ui.announcements.unreadCount', { count: unreadCount })}</span>}</>}
      />

      <UnderlineTabs
        ariaLabel={t('ui.announcements.title')}
        value={filter}
        onChange={(next) => {
          setFilter(next);
          setSelectedIds([]);
          setAllFilteredSelected(false);
        }}
        options={[
          { value: 'all', label: t('ui.announcements.all'), count: announcements.length },
          { value: 'unread', label: t('ui.announcements.unreadOnly'), count: unreadCount },
        ]}
      />

      {error && <p role="alert" className="vp-sheet-up-in rounded-2xl bg-destructive/10 px-4 py-3 text-sm text-destructive">{error}</p>}

      {(visibleAnnouncements.length > 0 || batchMessage) && (
        <BatchActionBar
          dock
          selectedCount={selectedIds.length}
          total={visibleAnnouncements.length}
          allFilteredSelected={allFilteredSelected}
          onSelectAllFiltered={() => {
            setAllFilteredSelected(true);
            setSelectedIds(visibleAnnouncements.map((item) => item.id));
            setBatchMessage('');
          }}
          onClear={() => {
            setSelectedIds([]);
            setAllFilteredSelected(false);
            setBatchMessage('');
          }}
          onApply={applyBatch}
          actions={[
            { value: 'mark_read', label: t('ui.announcements.markSelectedRead') },
            { value: 'mark_unread', label: t('ui.announcements.markSelectedUnread') },
          ]}
          busy={batchBusy}
          message={batchMessage}
          selectAllLabel={t('ui.announcements.selectAllAnnouncements')}
          allSelectedLabel={t('ui.announcements.allAnnouncementsSelected')}
        />
      )}
      <span className="sr-only" role="status" aria-live="polite">{batchMessage}</span>

      {loading ? (
        <div>
          <div className="grid gap-3 py-1 sm:grid-cols-2 xl:hidden">
            {Array.from({ length: 4 }).map((_, index) => (
              <div key={index} className="h-40 animate-pulse rounded-2xl border border-border bg-muted/40" />
            ))}
          </div>
          <div className="hidden divide-y divide-border border-t border-border xl:block">
            {Array.from({ length: 4 }).map((_, index) => (
              <div key={index} className="h-24 animate-pulse bg-muted/40" />
            ))}
          </div>
        </div>
      ) : visibleAnnouncements.length === 0 ? (
        <div className="border-t border-border px-6 py-14 text-center">
          <BellIcon size={28} className="mx-auto mb-3 text-muted-foreground/40" aria-hidden="true" />
          <p className="text-sm text-muted-foreground">{t(announcements.length > 0 ? 'ui.announcements.allRead' : 'ui.announcements.empty')}</p>
        </div>
      ) : (() => {
        const visibleIds = visibleAnnouncements.map((item) => item.id);
        const selectedVisibleCount = visibleIds.filter((id) => selectedIds.includes(id)).length;
        const allVisibleSelected = visibleIds.length > 0 && selectedVisibleCount === visibleIds.length;
        const someVisibleSelected = selectedVisibleCount > 0 && !allVisibleSelected;
        const toggleSelectVisible = () => {
          setAllFilteredSelected(false);
          setBatchMessage('');
          if (allVisibleSelected) {
            setSelectedIds((current) => current.filter((id) => !visibleIds.includes(id)));
          } else {
            setSelectedIds((current) => [...new Set([...current, ...visibleIds])]);
          }
        };
        return (
        <div key={filter} className="vp-panel-enter">
          <MobilePageSelectionBar
            checked={allVisibleSelected}
            indeterminate={someVisibleSelected}
            onChange={toggleSelectVisible}
            label={t('ui.announcements.selectAllAnnouncements')}
            selectedCount={selectedVisibleCount}
            pageCount={visibleAnnouncements.length}
          />
          <div data-mobile-announcement-list className="grid gap-3 py-3 sm:grid-cols-2 xl:hidden">
            {visibleAnnouncements.map((announcement) => {
              const isSelected = selectedIds.includes(announcement.id);
              const isActive = activeAnnouncement?.id === announcement.id;
              return (
                <VendorMobileRecordCard
                  key={announcement.id}
                  onClick={(event) => {
                    if ((event.target as HTMLElement).closest('button, a, input, select, textarea, label')) return;
                    void openAnnouncement(announcement);
                  }}
                  className={`cursor-pointer hover:border-foreground/20 ${
                    isSelected
                      ? 'border-primary/45 bg-primary/[0.03] dark:border-primary/50 dark:bg-primary/[0.09]'
                      : isActive
                        ? 'border-primary/35 bg-secondary/50 dark:bg-primary/15'
                        : !announcement.isRead
                          ? 'border-primary/20 bg-primary/[0.02] dark:bg-primary/[0.07]'
                          : ''
                  }`}
                  header={
                    <div className="flex min-w-0 flex-1 items-start gap-2">
                      <div
                        className="-ml-1.5 -mt-0.5 flex size-9 shrink-0 items-center justify-center rounded-lg"
                        onClick={(event) => event.stopPropagation()}
                      >
                        <input
                          type="checkbox"
                          checked={isSelected}
                          disabled={batchBusy}
                          onChange={() => toggleSelected(announcement.id)}
                          aria-label={t('ui.announcements.selectAnnouncement', { title: announcement.title })}
                          className="size-4 cursor-pointer rounded accent-primary"
                        />
                      </div>
                      <button
                        type="button"
                        data-vp-no-lift="true"
                        onClick={() => void openAnnouncement(announcement)}
                        className="min-w-0 flex-1 cursor-pointer text-left focus-visible:outline-none"
                      >
                        <div className="flex items-start gap-2">
                          {!announcement.isRead && (
                            <span className="vp-live-dot mt-1.5 shrink-0" data-tone="amber" aria-hidden="true" />
                          )}
                          <h2 className={`line-clamp-2 text-sm leading-snug transition-colors hover:text-primary ${announcement.isRead ? 'font-medium text-muted-foreground' : 'font-semibold text-foreground'}`}>
                            <span className="sr-only">{announcement.isRead ? t('ui.announcements.readStatus') : t('ui.announcements.unreadStatus')} </span>
                            {announcement.title}
                          </h2>
                        </div>
                        <time
                          dateTime={announcement.createdAt}
                          className="mt-1 block text-[11px] tabular-nums text-muted-foreground"
                        >
                          {formatDateTime(announcement.createdAt, locale, { timeZone: 'Asia/Kuala_Lumpur' })}
                        </time>
                      </button>
                    </div>
                  }
                  footer={
                    <div className="flex items-center justify-between gap-2" onClick={(event) => event.stopPropagation()}>
                      <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                        <span className="inline-flex items-center rounded-full bg-secondary px-2.5 py-0.5 text-[11px] font-semibold text-foreground">
                          {announcement.senderCode}
                        </span>
                        {canOpenEvents && announcement.campaignId && (
                          <Link
                            href={`/vendor/events/${announcement.campaignId}`}
                            className="inline-flex items-center text-[11px] font-semibold text-primary hover:underline"
                          >
                            {t('ui.announcements.viewEvent')}
                          </Link>
                        )}
                      </div>
                      <Link
                        href={`/vendor/announcements/${announcement.id}`}
                        aria-label={`${t('ui.announcements.openFullPage')}: ${announcement.title}`}
                        title={t('ui.announcements.openFullPage')}
                        className="vp-btn-secondary inline-flex size-8 shrink-0 items-center justify-center outline-none"
                      >
                        <ArrowRightIcon size={14} className="vp-ico-arrow-r" aria-hidden="true" />
                      </Link>
                    </div>
                  }
                >
                  {announcement.body ? (
                    <p className="line-clamp-2 rounded-xl bg-[var(--vp-soft,#f3f4f6)] px-3 py-2 text-xs leading-relaxed text-muted-foreground dark:bg-white/[0.04]">
                      {announcement.body}
                    </p>
                  ) : null}
                </VendorMobileRecordCard>
              );
            })}
          </div>
          <div className="hidden xl:block">
            <div className="vp-dispatch-rule mb-1" aria-hidden="true" />
            <div className="divide-y divide-border">
              {visibleAnnouncements.map((announcement) => {
                const isSelected = selectedIds.includes(announcement.id);
                const isActive = activeAnnouncement?.id === announcement.id;
                return (
                  <article
                    key={announcement.id}
                    className={`vp-row-interactive group flex items-start gap-3.5 px-3 py-5 ${
                      isActive
                        ? 'bg-secondary dark:bg-primary/15'
                        : announcement.isRead
                          ? ''
                          : 'bg-primary/[0.025] dark:bg-primary/10'
                    }`}
                  >
                    <div className="flex shrink-0 items-center gap-2.5 pt-1">
                      <input
                        type="checkbox"
                        checked={isSelected}
                        disabled={batchBusy}
                        onChange={() => toggleSelected(announcement.id)}
                        aria-label={t('ui.announcements.selectAnnouncement', { title: announcement.title })}
                        className="size-4 cursor-pointer rounded accent-primary"
                      />
                      {announcement.isRead ? (
                        <span className="size-2 rounded-full opacity-0" aria-hidden="true" />
                      ) : (
                        <span className="vp-live-dot" data-tone="amber" aria-hidden="true" />
                      )}
                    </div>

                    <button
                      type="button"
                      data-vp-no-lift="true"
                      onClick={() => void openAnnouncement(announcement)}
                      className="min-w-0 flex-1 cursor-pointer text-left focus-visible:outline-none"
                    >
                      <div className="flex flex-wrap items-baseline justify-between gap-2">
                        <h2 className={`text-[15px] leading-snug transition-colors group-hover:text-primary ${announcement.isRead ? 'font-medium text-muted-foreground' : 'font-semibold text-foreground'}`}>
                          <span className="sr-only">{announcement.isRead ? t('ui.announcements.readStatus') : t('ui.announcements.unreadStatus')} </span>
                          {announcement.title}
                        </h2>
                        <time
                          dateTime={announcement.createdAt}
                          className="shrink-0 text-xs tabular-nums text-muted-foreground"
                        >
                          {formatDateTime(announcement.createdAt, locale, { timeZone: 'Asia/Kuala_Lumpur' })}
                        </time>
                      </div>
                      {announcement.body && (
                        <p className="mt-1.5 line-clamp-2 text-[13px] leading-relaxed text-muted-foreground">
                          {announcement.body}
                        </p>
                      )}
                      <div className="mt-2.5 flex flex-wrap items-center gap-2">
                        <span className="inline-flex items-center rounded-full bg-secondary px-2.5 py-0.5 text-[11px] font-semibold text-foreground">
                          {announcement.senderCode}
                        </span>
                        {canOpenEvents && announcement.campaignId && (
                          <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-primary">
                            {t('ui.announcements.viewEvent')}
                          </span>
                        )}
                      </div>
                    </button>

                    <Link
                      href={`/vendor/announcements/${announcement.id}`}
                      aria-label={`${t('ui.announcements.openFullPage')}: ${announcement.title}`}
                      title={t('ui.announcements.openFullPage')}
                      className="vp-btn-secondary mt-1 inline-flex size-9 shrink-0 items-center justify-center outline-none"
                    >
                      <ArrowRightIcon size={15} className="vp-ico-arrow-r" aria-hidden="true" />
                    </Link>
                  </article>
                );
              })}
            </div>
          </div>
        </div>
        );
      })()}

      <VendorSlideOver
        inspector
        open={Boolean(activeAnnouncement)}
        onClose={() => setActiveAnnouncement(null)}
        title={activeAnnouncement?.title ?? ''}
        subtitle={activeAnnouncement ? formatDateTime(activeAnnouncement.createdAt, locale, { timeZone: 'Asia/Kuala_Lumpur' }) : undefined}
        headerExtra={activeAnnouncement ? (
          <span className="mb-2 inline-flex items-center rounded-full bg-secondary px-2.5 py-0.5 text-[11px] font-semibold text-foreground">
            {activeAnnouncement.senderCode}
          </span>
        ) : undefined}
        footer={activeAnnouncement ? (
          <div className="vp-action-group flex flex-wrap items-center justify-between gap-3">
            <Link
              href={`/vendor/announcements/${activeAnnouncement.id}`}
              className="vp-btn-secondary group inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold outline-none"
            >
              {t('ui.announcements.openFullPage')} <ArrowRightIcon size={14} className="vp-ico-arrow-r" aria-hidden="true" />
            </Link>
            {canOpenEvents && activeAnnouncement.campaignId && (
              <Link
                href={`/vendor/events/${activeAnnouncement.campaignId}`}
                className="vp-btn-primary group inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold outline-none"
              >
                {t('ui.announcements.viewEvent')} <ArrowRightIcon size={14} className="vp-ico-arrow-r" aria-hidden="true" />
              </Link>
            )}
          </div>
        ) : undefined}
      >
        {readError && (
          <p role="alert" className="mb-4 rounded-xl bg-destructive/10 px-3.5 py-2.5 text-xs text-destructive">
            {readError}
          </p>
        )}
        <div className="whitespace-pre-wrap text-sm leading-7 text-foreground">
          {activeAnnouncement?.body}
        </div>
      </VendorSlideOver>
    </div>
  );
}
