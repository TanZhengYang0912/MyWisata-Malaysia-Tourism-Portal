'use client';

import { HumanVerification, useHumanVerification } from "@/components/shared/human-verification";
import { useOtpResend } from "@/components/shared/use-otp-resend";
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { createClient } from '@/lib/supabase/client';
import type { VendorInvitePreview } from '@/lib/recommendations/vendor-invite-preview';
import { buildGoogleInvitationNext } from '@/components/vendor/vendor-invite-wizard-state';
import { startGoogleSignIn } from '@/lib/auth/google-sign-in';
import { requestErrorMessage } from '@/lib/request-error-message';

type AccountStepView = 'choose' | 'email-code' | 'mismatch';
type BusyAction = 'send' | 'verify' | 'google' | 'switch' | null;

type VendorInviteAccountStepProps = {
  token: string;
  account: VendorInvitePreview['account'];
  onContinue: () => void;
  onReload: () => Promise<void>;
};

type ApiResponse = { error?: { message?: string } | null };

async function readError(response: Response, fallback: string) {
  const body = await response.json().catch(() => null) as ApiResponse | null;
  return body?.error?.message ?? fallback;
}

export function VendorInviteAccountStep({ token, account, onContinue, onReload }: VendorInviteAccountStepProps) {
  const { t } = useTranslation('vendor');
  const human = useHumanVerification('invite_email_send');
  const { t: tAuth } = useTranslation('auth');
  const [view, setView] = useState<'choose' | 'email-code'>('choose');
  const [busyAction, setBusyAction] = useState<BusyAction>(null);
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const { seconds: resendSeconds, start: startResend } = useOtpResend();
  const busy = busyAction !== null;

  function resendLabel() {
    if (resendSeconds <= 0) return t('invite.account.sendNewCode');
    const minutes = Math.floor(resendSeconds / 60);
    return t('invite.phone.resendIn', { minutes, seconds: String(resendSeconds % 60).padStart(2, '0') });
  }

  async function sendCode() {
    if (busy || resendSeconds > 0) return;
    const captchaToken = human.takeToken();
    if (!captchaToken) { setError(tAuth('humanVerification.required')); return; }
    setBusyAction('send');
    setError(null);
    setNotice(null);
    try {
      const response = await fetch('/api/vendor-invite/auth/email/send', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token, captchaToken }),
      });
      if (!response.ok) throw new Error(await readError(response, t('invite.errors.sendCode')));
      const wasResend = view === 'email-code';
      setCode('');
      setView('email-code');
      startResend();
      if (wasResend) setNotice(t('invite.account.newCodeSent'));
    } catch (caught) {
      setError(requestErrorMessage(caught, t('invite.errors.sendCode')));
    } finally {
      setBusyAction(null);
    }
  }

  async function verifyCode(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    if (!/^\d{6}$/.test(code)) {
      setError(t('invite.errors.invalidCode'));
      return;
    }
    setBusyAction('verify');
    setError(null);
    setNotice(null);
    try {
      const response = await fetch('/api/vendor-invite/auth/email/verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token, code }),
      });
      if (!response.ok) throw new Error(await readError(response, t('invite.errors.expiredCode')));
      await onReload();
      setCode('');
      setView('choose');
    } catch (caught) {
      setError(requestErrorMessage(caught, t('invite.errors.expiredCode')));
    } finally {
      setBusyAction(null);
    }
  }

  async function continueWithGoogle() {
    if (busy) return;
    const captchaToken = human.takeToken();
    if (!captchaToken) { setError(tAuth('humanVerification.required')); return; }
    setBusyAction('google');
    setError(null);
    setNotice(null);
    const result = await startGoogleSignIn({ captchaToken, action: 'invite_email_send', next: buildGoogleInvitationNext(token) });
    if (result !== 'started') {
      setError(result === 'captcha' ? tAuth('humanVerification.invalid') : t('invite.errors.google'));
      setBusyAction(null);
    }
  }

  async function switchAccount() {
    if (busy) return;
    setBusyAction('switch');
    setError(null);
    const { error: signOutError } = await createClient().auth.signOut({ scope: 'local' });
    if (signOutError) {
      setError(t('invite.errors.switchAccount'));
      setBusyAction(null);
      return;
    }
    await onReload();
    setView('choose');
    setBusyAction(null);
  }

  function showOtherMethods() {
    if (busy) return;
    setCode('');
    setError(null);
    setNotice(null);
    setView('choose');
  }

  const activeView: AccountStepView = account.authenticated && !account.emailMatched ? 'mismatch' : view;

  if (activeView === 'mismatch') {
    return (
      <section className="rounded-2xl border border-amber-300 bg-amber-50 p-6 dark:border-amber-900/70 dark:bg-amber-950/20">
        <h2 className="text-xl font-bold text-foreground">{t('invite.account.useInvitedAccount')}</h2>
        <p className="mt-2 text-sm leading-6 text-muted-foreground">{t('invite.account.mismatch', { email: account.maskedInviteEmail })}</p>
        {error && <p role="alert" className="mt-3 text-sm text-destructive">{error}</p>}
        <button type="button" onClick={() => void switchAccount()} disabled={busy} className="mt-5 cursor-pointer rounded-xl bg-primary px-4 py-2.5 text-sm font-semibold text-primary-foreground transition-colors hover:bg-primary/90 disabled:cursor-not-allowed disabled:opacity-50">{busyAction === 'switch' ? t('invite.account.switching') : t('invite.account.switch')}</button>
      </section>
    );
  }

  if (activeView === 'email-code') {
    return (
      <form onSubmit={verifyCode} className="space-y-4 rounded-2xl border border-border bg-card p-6">
        <div>
          <h2 className="text-xl font-bold text-foreground">{t('invite.account.checkEmail')}</h2>
          <p className="mt-2 text-sm leading-6 text-muted-foreground">{t('invite.account.codeDescription')}</p>
        </div>
        <label className="block text-sm font-semibold text-foreground">{t('invite.account.emailCodeLabel')}
          <input aria-label={t('invite.account.emailCodeLabel')} inputMode="numeric" autoComplete="one-time-code" maxLength={6} required value={code} onChange={(event) => { setCode(event.target.value.replace(/\D/g, '').slice(0, 6)); setError(null); setNotice(null); }} className="mt-1 w-full rounded-xl border border-border bg-background px-3 py-2.5 text-center text-lg tracking-[0.35em] font-normal" />
        </label>
        {notice && <p role="status" className="text-sm text-emerald-700 dark:text-emerald-300">{notice}</p>}
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        <button type="submit" disabled={busy} className="w-full cursor-pointer rounded-xl bg-primary px-4 py-3 text-sm font-semibold text-primary-foreground transition-colors hover:bg-primary/90 disabled:cursor-not-allowed disabled:opacity-50">{busyAction === 'verify' ? t('invite.account.verifying') : t('invite.account.verifyEmailCode')}</button>
        <HumanVerification {...human} />
        <button type="button" onClick={() => void sendCode()} disabled={busy || resendSeconds > 0} className="w-full cursor-pointer text-sm font-semibold text-primary hover:underline disabled:cursor-not-allowed disabled:opacity-50">{busyAction === 'send' ? t('invite.account.sending') : resendLabel()}</button>
        <button type="button" onClick={showOtherMethods} disabled={busy} className="w-full cursor-pointer text-xs font-semibold text-muted-foreground hover:text-foreground hover:underline disabled:cursor-not-allowed disabled:opacity-50">{t('invite.account.useAnotherMethod')}</button>
      </form>
    );
  }

  if (account.emailMatched) {
    return (
      <section className="rounded-2xl border border-primary/20 bg-primary/[0.04] p-6">
        <h2 className="text-xl font-bold text-foreground">{t('invite.account.emailConfirmed')}</h2>
        <p className="mt-2 text-sm leading-6 text-muted-foreground">{t('invite.account.emailMatchedDescription')}</p>
        <button type="button" onClick={onContinue} className="mt-5 w-full cursor-pointer rounded-xl bg-primary px-4 py-3 text-sm font-semibold text-primary-foreground transition-colors hover:bg-primary/90">{t('invite.actions.continue')}</button>
      </section>
    );
  }

  return (
    <section className="space-y-4 rounded-2xl border border-border bg-card p-6">
      <div>
        <h2 className="text-xl font-bold text-foreground">{t('invite.account.confirmAccount')}</h2>
        <p className="mt-2 text-sm leading-6 text-muted-foreground">{t('invite.account.confirmDescription')}</p>
      </div>
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      <HumanVerification {...human} />
      <button type="button" onClick={() => void sendCode()} disabled={busy || resendSeconds > 0} className="w-full cursor-pointer rounded-xl bg-primary px-4 py-3 text-sm font-semibold text-primary-foreground transition-colors hover:bg-primary/90 disabled:cursor-not-allowed disabled:opacity-50">{busyAction === 'send' ? t('invite.account.sending') : resendSeconds > 0 ? resendLabel() : t('invite.account.sendCode')}</button>
      <div className="flex items-center gap-3 text-xs text-muted-foreground"><span className="h-px flex-1 bg-border" />{t('invite.account.or')}<span className="h-px flex-1 bg-border" /></div>
      <button type="button" onClick={() => void continueWithGoogle()} disabled={busy} className="w-full cursor-pointer rounded-xl border border-border bg-background px-4 py-3 text-sm font-semibold text-foreground transition-colors hover:bg-secondary disabled:cursor-not-allowed disabled:opacity-50">{t('invite.actions.continueWithGoogle')}</button>
    </section>
  );
}
