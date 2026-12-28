'use client';

import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { SuspensionAppealForm } from '@/components/shared/suspension-appeal-form';
import { useAuth } from '@/hooks/use-auth';
import { displayDateLocale } from '@/lib/i18n/format';

type Suspension = { reason: string | null; suspendedAt: string; deadline: string | null; ticketId: string | null };

/** Why the shop is suspended, how long its stalls stay, and the way to answer. */
export default function VendorSuspensionPage() {
  const { t, i18n } = useTranslation('vendor');
  const vendorId = useAuth().user?.activeVendorId;
  const [state, setState] = useState<{ kind: 'loading' | 'none' | 'failed' } | { kind: 'suspended'; suspension: Suspension }>({ kind: 'loading' });

  const load = useCallback(async (signal?: AbortSignal) => {
    if (!vendorId) return;
    try {
      const response = await fetch(`/api/vendors/${vendorId}/suspension-appeal`, { cache: 'no-store', signal });
      if (response.status === 409) { setState({ kind: 'none' }); return; }
      if (!response.ok) throw new Error('suspension unavailable');
      setState({ kind: 'suspended', suspension: (await response.json()).data as Suspension });
    } catch {
      if (!signal?.aborted) setState({ kind: 'failed' });
    }
  }, [vendorId]);

  useEffect(() => {
    const controller = new AbortController();
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load(controller.signal);
    return () => controller.abort();
  }, [load]);

  async function submit(body: string): Promise<string> {
    const response = await fetch(`/api/vendors/${vendorId}/suspension-appeal`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ body }),
    });
    const result = await response.json().catch(() => null) as { data?: { id: string } | null; error?: { message?: string } } | null;
    if (!response.ok || !result?.data) throw new Error(result?.error?.message);
    return result.data.id;
  }

  const date = (value: string) => new Intl.DateTimeFormat(displayDateLocale(i18n?.language), { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Kuala_Lumpur' }).format(new Date(value));

  return (
    <section className="mx-auto w-full max-w-md rounded-2xl border border-border bg-card p-7 shadow-sm">
      <h1 className="text-2xl font-bold text-foreground">{t(state.kind === 'none' ? 'ui.suspension.notSuspended' : 'shell.suspended.title')}</h1>
      {state.kind === 'loading' && <p role="status" className="mt-4 text-sm text-muted-foreground">{t('ui.suspension.loading')}</p>}
      {state.kind === 'failed' && (
        <div role="alert" className="mt-4 text-sm text-destructive">
          <p>{t('ui.suspension.loadFailed')}</p>
          <button type="button" onClick={() => { setState({ kind: 'loading' }); void load(); }} className="mt-2 min-h-11 font-semibold underline">{t('ui.suspension.retry')}</button>
        </div>
      )}
      {state.kind === 'suspended' && (
        <>
          <dl className="mt-5 space-y-4 text-sm">
            <div><dt className="text-xs font-semibold text-muted-foreground">{t('ui.suspension.reason')}</dt><dd className="mt-1 whitespace-pre-wrap break-words text-foreground">{state.suspension.reason || t('ui.suspension.noReason')}</dd></div>
            <div><dt className="text-xs font-semibold text-muted-foreground">{t('ui.suspension.since')}</dt><dd className="mt-1 text-foreground">{date(state.suspension.suspendedAt)}</dd></div>
            {state.suspension.deadline && <div><dt className="text-xs font-semibold text-muted-foreground">{t('ui.suspension.deadline')}</dt><dd className="mt-1 text-foreground">{date(state.suspension.deadline)}</dd></div>}
          </dl>
          <SuspensionAppealForm onSubmit={submit} ticketId={state.suspension.ticketId} />
        </>
      )}
    </section>
  );
}
