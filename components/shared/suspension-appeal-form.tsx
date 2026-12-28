'use client';

import Link from 'next/link';
import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { requestErrorMessage } from '@/lib/request-error-message';

/** The appeal box of a suspended account and of a suspended shop. */
export function SuspensionAppealForm({ onSubmit, ticketId: openTicketId }: {
  /** Sends the text and returns the id of the support ticket. */
  onSubmit: (body: string) => Promise<string>;
  ticketId: string | null;
}) {
  const { t } = useTranslation('customer');
  const [body, setBody] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sentTicketId, setSentTicketId] = useState<string | null>(null);
  const ticketId = sentTicketId ?? openTicketId;

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (body.trim().length < 10) { setError(t('accountLifecycle.suspended.minimumAppeal')); return; }
    setBusy(true);
    setError(null);
    try {
      setSentTicketId(await onSubmit(body.trim()));
      setBody('');
    } catch (reason) {
      setError(requestErrorMessage(reason, t('accountLifecycle.suspended.submitError')));
    } finally {
      setBusy(false);
    }
  }

  if (ticketId) {
    return (
      <div className="mt-6 rounded-xl border border-primary/25 bg-primary/5 p-4 text-center">
        <p className="text-sm font-semibold text-primary">{t('accountLifecycle.suspended.appealSubmitted')}</p>
        <p className="mt-1 text-xs text-muted-foreground">{t('accountLifecycle.suspended.ticket', { ticketId })}</p>
        <Link href={`/customer/support/${ticketId}`} className="mt-3 inline-flex text-sm font-semibold text-primary hover:underline">{t('accountLifecycle.suspended.viewTicket')}</Link>
      </div>
    );
  }
  return (
    <form onSubmit={submit} className="mt-6 space-y-3">
      <label className="block text-left text-xs font-semibold uppercase tracking-wide text-muted-foreground">
        {t('accountLifecycle.suspended.appealLabel')}
        <textarea value={body} onChange={(event) => setBody(event.target.value)} rows={5} maxLength={2000} placeholder={t('accountLifecycle.suspended.appealPlaceholder')} className="mt-2 w-full resize-none rounded-xl border border-border bg-background px-3 py-2.5 text-sm" />
      </label>
      {error && <p role="alert" className="text-left text-sm text-destructive">{error}</p>}
      <button type="submit" disabled={busy || body.trim().length < 10} className="w-full rounded-xl bg-primary px-4 py-2.5 text-sm font-semibold text-primary-foreground disabled:cursor-not-allowed disabled:opacity-50">
        {busy ? t('accountLifecycle.suspended.submitting') : t('accountLifecycle.suspended.submit')}
      </button>
    </form>
  );
}
