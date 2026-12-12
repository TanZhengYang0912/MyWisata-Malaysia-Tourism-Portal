'use client';

import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { useParams, useRouter } from 'next/navigation';
import { useTranslation } from 'react-i18next';
import { Clock, Loader2, UserX } from 'lucide-react';
import { useAuth } from '@/hooks/use-auth';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { HumanVerification, useHumanVerification } from '@/components/shared/human-verification';
import { createClient } from '@/lib/supabase/client';
import { formatDate } from '@/lib/i18n/format';
import { DEFAULT_LOCALE, isAppLocale } from '@/lib/i18n/locale';

interface LinkInfo { vendorName: string; campaignTitle: string; locationName: string; expiresAt: string }
// 'pending': joined, waiting for the vendor owner to approve scan access.
type Step = 'details' | 'code' | 'pending';
type Blocked = 'invalid' | 'removed' | null;

const jsonPost = (url: string, body: unknown) => fetch(url, {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
});

/** Public join page for an event staff link: verify an email, then ask to join. */
export default function EventStaffJoinPage() {
  const { token } = useParams<{ token: string }>();
  const router = useRouter();
  const { t, i18n } = useTranslation('vendor');
  const locale = isAppLocale(i18n.resolvedLanguage) ? i18n.resolvedLanguage : DEFAULT_LOCALE;
  const { t: tAuth } = useTranslation('auth');
  const { user, loading: authLoading } = useAuth();
  const human = useHumanVerification('event_staff_email_send');
  const [info, setInfo] = useState<LinkInfo | null>(null);
  const [blocked, setBlocked] = useState<Blocked>(null);
  const [step, setStep] = useState<Step>('details');
  // null = untouched, so a signed-in user's profile name shows until they edit it.
  const [name, setName] = useState<string | null>(null);
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const generic = t('errors.generic', { ns: 'common' });
  const displayName = (name ?? user?.fullName ?? '').trim();

  useEffect(() => {
    let active = true;
    void fetch(`/api/event-staff/links/${encodeURIComponent(token)}`, { cache: 'no-store' })
      .then(async (response) => {
        if (!active) return;
        if (response.ok) setInfo(((await response.json()) as { data: LinkInfo }).data);
        else if (response.status === 404) setBlocked('invalid');
        else setError(generic);
      })
      .catch(() => { if (active) setError(generic); });
    return () => { active = false; };
  }, [token, generic]);

  /** Map a failed response to the page state; returns true when the page is now blocked. */
  async function handleFailure(response: Response) {
    const body = await response.json().catch(() => ({})) as { error?: { code?: string } };
    if (body.error?.code === 'LINK_INVALID') setBlocked('invalid');
    else if (body.error?.code === 'MEMBER_REMOVED') setBlocked('removed');
    else setError(body.error?.code === 'HUMAN_VERIFICATION_FAILED' ? tAuth('humanVerification.required') : generic);
  }

  /** Joins; an approved member goes to the staff home, a pending one sees the waiting state here. */
  async function joinNow(goHome: () => void) {
    const response = await jsonPost('/api/event-staff/join', { token, displayName });
    if (!response.ok) { await handleFailure(response); return; }
    const body = await response.json().catch(() => ({})) as { data?: { status?: string } };
    if (body.data?.status === 'active') goHome();
    else setStep('pending');
  }

  async function sendCode(event?: FormEvent) {
    event?.preventDefault();
    const captchaToken = human.takeToken();
    if (!captchaToken) { setError(tAuth('humanVerification.required')); return; }
    setBusy(true);
    setError(null);
    try {
      const response = await jsonPost('/api/event-staff/auth/email/send', { token, email, displayName, captchaToken });
      if (!response.ok) await handleFailure(response);
      else setStep('code');
    } catch {
      setError(generic);
    } finally {
      setBusy(false);
    }
  }

  async function verifyAndJoin(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const response = await jsonPost('/api/event-staff/auth/email/verify', { token, email, code });
      if (!response.ok) { await handleFailure(response); return; }
      // Full navigation so the auth provider picks up the session the server just set.
      // eslint-disable-next-line @next/next/no-location-assign-relative-destination -- a client-side push would keep the signed-out auth state
      await joinNow(() => window.location.assign('/event-staff'));
    } catch {
      setError(generic);
    } finally {
      setBusy(false);
    }
  }

  async function joinSignedIn() {
    setBusy(true);
    setError(null);
    try {
      await joinNow(() => router.replace('/event-staff'));
    } catch {
      setError(generic);
    } finally {
      setBusy(false);
    }
  }

  async function switchEmail() {
    setBusy(true);
    const { error: signOutError } = await createClient().auth.signOut({ scope: 'local' });
    if (signOutError) { setError(generic); setBusy(false); return; }
    window.location.reload();
  }

  const errorLine = error && <p role="alert" className="text-sm text-destructive">{error}</p>;
  const vendorName = info?.vendorName ?? '';

  /** One quiet state block: what happened and the next step. */
  const statePanel = (icon: ReactNode, title: string, body?: string, role: 'status' | 'alert' = 'status') => (
    <div
      role={role}
      className={`flex items-start gap-3.5 rounded-xl border p-4 ${
        role === 'alert'
          ? 'border-destructive/25 bg-destructive/5 text-destructive'
          : 'border-amber-500/25 bg-amber-500/5 text-foreground'
      }`}
    >
      <span
        className={`flex size-9 shrink-0 items-center justify-center rounded-lg ${
          role === 'alert' ? 'bg-destructive/10 text-destructive' : 'bg-amber-500/15 text-amber-600 dark:text-amber-400'
        }`}
      >
        {icon}
      </span>
      <div className="min-w-0 space-y-1">
        <p className="text-sm font-semibold text-foreground">{title}</p>
        {body && <p className="text-sm text-muted-foreground">{body}</p>}
      </div>
    </div>
  );

  const inputClass =
    'h-10 rounded-xl border-border bg-background px-3.5 shadow-2xs transition-colors focus-visible:border-primary focus-visible:ring-primary/20';

  return (
    <main className="flex min-h-screen w-full items-center justify-center bg-slate-50/80 px-4 py-10 dark:bg-background">
      <div className="w-full max-w-md overflow-hidden rounded-2xl border border-border bg-card shadow-[0_8px_30px_-12px_rgba(15,23,42,0.08)] dark:shadow-none">
        {/* The event is the protagonist; the page's purpose is the eyebrow. */}
        <header className="space-y-2.5 border-b border-border bg-muted/25 px-5 py-5 sm:px-6">
          <span className="inline-flex items-center rounded-full bg-primary/8 px-2.5 py-0.5 text-[11px] font-semibold text-primary">
            {t('ui.eventStaff.join.title')}
          </span>
          {info ? (
            <div className="space-y-1">
              <h1 className="text-balance text-xl font-bold tracking-tight text-foreground">{info.campaignTitle}</h1>
              {/* The stall is the scope of access, so it reads first. */}
              <p className="text-sm font-semibold text-foreground">{info.locationName}</p>
              <p className="text-xs text-muted-foreground">
                {info.vendorName} <span aria-hidden="true">·</span> {t('ui.events.staff.validUntil', { date: formatDate(info.expiresAt, locale, { timeZone: 'Asia/Kuala_Lumpur' }) })}
              </p>
            </div>
          ) : (
            <h1 className="text-xl font-bold tracking-tight text-foreground">{t('ui.eventStaff.join.title')}</h1>
          )}
        </header>

        {/* px-5 on phones leaves room for the fixed 300px Turnstile widget. */}
        <div className="space-y-4 px-5 py-6 sm:px-6">
          {blocked === 'invalid' ? (
            statePanel(<UserX size={18} aria-hidden="true" />, t('ui.eventStaff.join.invalidLink'), undefined, 'alert')
          ) : blocked === 'removed' ? (
            statePanel(<UserX size={18} aria-hidden="true" />, t('ui.eventStaff.join.removed'), t('ui.eventStaff.join.removedNext', { vendor: vendorName }), 'alert')
          ) : !info || authLoading ? (
            error ? errorLine : (
              <div className="flex justify-center py-6">
                <Loader2 size={22} className="animate-spin text-muted-foreground" aria-label={t('ui.events.loading')} />
              </div>
            )
          ) : step === 'pending' ? (
            <div className="space-y-4">
              {statePanel(<Clock size={18} aria-hidden="true" />, t('ui.eventStaff.join.pendingTitle'), t('ui.eventStaff.join.pendingBody', { vendor: vendorName }))}
              {/* Full navigation: after an email sign-in the auth provider must reload the new session. */}
              <Button asChild variant="outline" className="h-10 w-full rounded-xl font-semibold">
                <a href="/event-staff">{t('ui.eventStaff.join.goToStaffHome')}</a>
              </Button>
            </div>
          ) : user ? (
            <div className="space-y-4">
              <div className="rounded-xl border border-border/80 bg-muted/35 px-3.5 py-2.5 text-xs text-muted-foreground">
                <span className="break-all">{t('ui.eventStaff.join.signedInAs', { email: user.email })}</span>
              </div>
              <label className="block space-y-1.5 text-sm font-semibold text-foreground">
                <span>{t('ui.eventStaff.join.nameLabel')}</span>
                <Input className={inputClass} value={name ?? user.fullName ?? ''} maxLength={80} autoComplete="name" required onChange={(event) => setName(event.target.value)} />
              </label>
              {errorLine}
              <div className="space-y-2 pt-1">
                <Button type="button" className="h-10 w-full rounded-xl font-semibold" disabled={busy || !displayName} onClick={() => void joinSignedIn()}>{t('ui.eventStaff.join.join')}</Button>
                <Button type="button" variant="ghost" size="sm" disabled={busy} onClick={() => void switchEmail()} className="w-full rounded-xl text-xs font-semibold text-muted-foreground hover:text-foreground">
                  {t('ui.eventStaff.join.useAnotherEmail')}
                </Button>
              </div>
            </div>
          ) : step === 'details' ? (
            <form onSubmit={(event) => void sendCode(event)} className="space-y-4">
              <label className="block space-y-1.5 text-sm font-semibold text-foreground">
                <span>{t('ui.eventStaff.join.nameLabel')}</span>
                <Input className={inputClass} value={name ?? ''} maxLength={80} autoComplete="name" required onChange={(event) => setName(event.target.value)} />
              </label>
              <label className="block space-y-1.5 text-sm font-semibold text-foreground">
                <span>{t('ui.eventStaff.join.emailLabel')}</span>
                <Input className={inputClass} type="email" value={email} maxLength={254} autoComplete="email" required onChange={(event) => setEmail(event.target.value)} />
              </label>
              <HumanVerification {...human} showDescription={false} />
              {errorLine}
              <Button type="submit" className="h-10 w-full rounded-xl font-semibold" disabled={busy || !displayName || !email.trim()}>{t('ui.eventStaff.join.sendCode')}</Button>
            </form>
          ) : (
            <form onSubmit={(event) => void verifyAndJoin(event)} className="space-y-4">
              <p className="rounded-xl border border-border/80 bg-muted/35 px-3.5 py-2.5 text-xs text-muted-foreground">{t('ui.eventStaff.join.codeSent', { email })}</p>
              <label className="block space-y-1.5 text-sm font-semibold text-foreground">
                <span>{t('ui.eventStaff.join.codeLabel')}</span>
                <Input inputMode="numeric" autoComplete="one-time-code" maxLength={6} required value={code} onChange={(event) => { setCode(event.target.value.replace(/\D/g, '').slice(0, 6)); setError(null); }} className={`${inputClass} h-12 text-center text-lg font-bold tracking-[0.35em] tabular-nums`} />
              </label>
              {errorLine}
              <Button type="submit" className="h-10 w-full rounded-xl font-semibold" disabled={busy || code.length !== 6}>{t('ui.eventStaff.join.verifyAndJoin')}</Button>
              <HumanVerification {...human} showDescription={false} />
              <Button type="button" variant="ghost" size="sm" disabled={busy} onClick={() => void sendCode()} className="w-full rounded-xl text-xs font-semibold text-muted-foreground hover:text-foreground">
                {t('ui.eventStaff.join.resendCode')}
              </Button>
            </form>
          )}
        </div>
      </div>
    </main>
  );
}
