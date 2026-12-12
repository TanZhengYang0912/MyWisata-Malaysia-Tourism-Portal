'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useTranslation } from 'react-i18next';
import { Calendar, Loader2, MapPin, QrCode, Store } from 'lucide-react';
import { useAuth } from '@/hooks/use-auth';
import { Button } from '@/components/ui/button';
import { StatusBadge } from '@/components/ui/badge';
import { DEFAULT_LOCALE, isAppLocale } from '@/lib/i18n/locale';
import { getMalaysiaDateInputValue } from '@/lib/datetime/date-input';
import { formatEventDateRange } from '@/lib/promotion-campaigns/locations';

/** One stall this person joined. */
interface Assignment {
  vendorId: string;
  vendorName: string;
  campaignId: string;
  campaignTitle: string;
  expiresAt: string;
  // pending: joined through the link, waiting for the vendor owner's approval.
  status: 'active' | 'pending';
  location: { id: string; name: string; startsOn: string; endsOn: string };
}

/** Event staff home: the stalls this person joined, grouped by vendor × event, with today's scan links. */
export default function EventStaffHomePage() {
  const router = useRouter();
  const { t, i18n } = useTranslation('vendor');
  const locale = isAppLocale(i18n.resolvedLanguage) ? i18n.resolvedLanguage : DEFAULT_LOCALE;
  const { user, loading: authLoading } = useAuth();
  const [assignments, setAssignments] = useState<Assignment[] | null>(null);
  const [failed, setFailed] = useState(false);
  const today = getMalaysiaDateInputValue();

  useEffect(() => {
    if (authLoading) return;
    if (!user) { router.replace('/login?next=/event-staff'); return; }
    let active = true;
    void fetch('/api/event-staff/assignments', { cache: 'no-store' })
      .then(async (response) => {
        if (!response.ok) throw new Error(String(response.status));
        const body = await response.json() as { data: Assignment[] };
        if (active) setAssignments(body.data);
      })
      .catch(() => { if (active) setFailed(true); });
    return () => { active = false; };
  }, [authLoading, user, router]);

  function scanHref(assignment: Assignment) {
    const params = new URLSearchParams({ vendorId: assignment.vendorId, mode: 'event-pickup', locationId: assignment.location.id, date: today, locationName: assignment.location.name });
    return `/event-staff/scan?${params.toString()}`;
  }

  const groups = new Map<string, Assignment[]>();
  for (const assignment of assignments ?? []) {
    const key = `${assignment.vendorId}:${assignment.campaignId}`;
    groups.set(key, [...(groups.get(key) ?? []), assignment]);
  }

  return (
    <div className="min-h-screen bg-slate-50/80 dark:bg-background">
      <header className="border-b border-border bg-card/90 backdrop-blur-sm">
        <div className="mx-auto flex w-full max-w-4xl items-center justify-between gap-4 px-4 py-3.5 sm:px-6">
          <div className="flex items-center gap-2.5">
            <span className="flex size-8 items-center justify-center rounded-lg bg-primary/10 text-primary">
              <QrCode size={17} aria-hidden="true" />
            </span>
            <h1 className="text-lg font-bold tracking-tight text-foreground">{t('ui.eventStaff.home.title')}</h1>
          </div>
          {user?.email && (
            <span className="hidden max-w-[260px] truncate rounded-full border border-border bg-muted/40 px-3 py-1 text-xs font-medium text-muted-foreground sm:inline-flex">
              {user.email}
            </span>
          )}
        </div>
      </header>

      <main className="mx-auto w-full max-w-4xl space-y-5 px-4 py-6 sm:px-6 sm:py-8">
        {failed ? (
          <p role="alert" className="rounded-2xl border border-destructive/30 bg-destructive/5 px-4 py-3 text-sm text-destructive">{t('errors.generic', { ns: 'common' })}</p>
        ) : !assignments ? (
          <div className="flex justify-center py-14">
            <Loader2 size={22} className="animate-spin text-muted-foreground" aria-label={t('ui.events.loading')} />
          </div>
        ) : assignments.length === 0 ? (
          <div className="flex flex-col items-center justify-center gap-2.5 rounded-2xl border border-dashed border-border bg-card px-6 py-14 text-center">
            <span className="flex size-11 items-center justify-center rounded-xl bg-muted text-muted-foreground">
              <QrCode size={20} aria-hidden="true" />
            </span>
            <p className="text-sm font-medium text-muted-foreground">{t('ui.eventStaff.home.empty')}</p>
          </div>
        ) : [...groups.entries()].map(([key, stalls]) => (
          <section key={key} className="overflow-hidden rounded-2xl border border-border bg-card shadow-[0_1px_3px_rgba(15,23,42,0.04)] dark:shadow-none">
            <div className="flex items-center gap-3 border-b border-border/70 bg-muted/25 px-5 py-3.5">
              <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
                <Store size={15} aria-hidden="true" />
              </span>
              <div className="min-w-0">
                <p className="truncate text-sm font-bold text-foreground">{stalls[0].vendorName}</p>
                <p className="truncate text-xs text-muted-foreground">{stalls[0].campaignTitle}</p>
              </div>
            </div>
            <ul className="divide-y divide-border/60">
              {stalls.map((assignment) => {
                const { location } = assignment;
                const isToday = location.startsOn <= today && today <= location.endsOn;
                return (
                  <li key={location.id} className="flex flex-col gap-3 px-5 py-4 transition-colors hover:bg-muted/20 sm:flex-row sm:items-center sm:justify-between">
                    <div className="flex min-w-0 items-start gap-3">
                      <span className="mt-0.5 flex size-9 shrink-0 items-center justify-center rounded-xl bg-muted/70 text-muted-foreground">
                        <MapPin size={16} aria-hidden="true" />
                      </span>
                      <div className="min-w-0 space-y-0.5">
                        <p className="truncate text-sm font-semibold text-foreground">{location.name}</p>
                        <p className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
                          <Calendar size={12} aria-hidden="true" />
                          <span>{formatEventDateRange(location.startsOn, location.endsOn, locale)}</span>
                        </p>
                      </div>
                    </div>
                    <div className="flex shrink-0 items-center pl-12 sm:pl-0">
                      {assignment.status === 'pending' ? (
                        <StatusBadge status="pending" label={t('ui.eventStaff.home.pending')} />
                      ) : isToday ? (
                        <Button asChild size="sm" className="rounded-xl px-4 font-semibold">
                          <Link href={scanHref(assignment)} className="inline-flex items-center gap-1.5">
                            <QrCode size={14} aria-hidden="true" />
                            <span>{t('ui.eventStaff.home.scan')}</span>
                          </Link>
                        </Button>
                      ) : (
                        <Button size="sm" variant="outline" disabled className="rounded-xl">{t('ui.eventStaff.home.notToday')}</Button>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          </section>
        ))}
      </main>
    </div>
  );
}
