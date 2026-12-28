'use client';

import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { AltArrowDownIcon } from '@solar-icons/react/linear/alt-arrow-down';
import { CopyIcon } from '@solar-icons/react/linear/copy';
import { RefreshIcon } from '@solar-icons/react/linear/refresh';
import { RestartIcon } from '@solar-icons/react/linear/restart';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { VendorCustomerAvatar } from '@/components/vendor/vendor-primitives';
import { useActionFeedback } from '@/components/providers/action-feedback';
import { useAppDialog } from '@/components/providers/app-dialog';
import { formatDate } from '@/lib/i18n/format';
import { DEFAULT_LOCALE, isAppLocale } from '@/lib/i18n/locale';
import { useVendorReadOnly } from '@/hooks/use-vendor-read-only';

interface StaffLink { token: string; expiresAt: string }
type MemberStatus = 'pending' | 'active' | 'removed';
interface StaffMember { id: string; displayName: string; email: string; joinedAt: string; status: MemberStatus }

interface Props { vendorId: string; locationId: string }

/**
 * Owner panel inside one stall: that stall's join link and the staff who joined
 * through it. Staff scan only at this stall.
 * Joining only requests access: the owner approves before anyone can scan, and
 * only the owner can restore someone who was removed.
 */
export function EventStaffManager({ vendorId, locationId }: Props) {
  const { t, i18n } = useTranslation('vendor');
  const readOnly = useVendorReadOnly();
  const locale = isAppLocale(i18n.resolvedLanguage) ? i18n.resolvedLanguage : DEFAULT_LOCALE;
  const { showFeedback } = useActionFeedback();
  const { confirm } = useAppDialog();
  const [link, setLink] = useState<StaffLink | null>(null);
  const [members, setMembers] = useState<StaffMember[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const endpoint = `/api/vendors/${vendorId}/event-staff/${locationId}`;
  const date = (value: string) => formatDate(value, locale, { timeZone: 'Asia/Kuala_Lumpur' });
  const joinUrl = link && typeof window !== 'undefined' ? `${window.location.origin}/event-staff/join/${link.token}` : '';

  const load = useCallback(async (signal?: AbortSignal) => {
    try {
      const response = await fetch(endpoint, { cache: 'no-store', signal });
      if (!response.ok) throw new Error(String(response.status));
      const body = await response.json() as { data: { link: StaffLink | null; members: StaffMember[] } };
      if (signal?.aborted) return;
      setLink(body.data.link);
      setMembers(body.data.members);
      setLoadFailed(false);
    } catch {
      if (!signal?.aborted) setLoadFailed(true);
    } finally {
      if (!signal?.aborted) setLoading(false);
    }
  }, [endpoint]);

  useEffect(() => {
    const controller = new AbortController();
    queueMicrotask(() => {
      if (!controller.signal.aborted) void load(controller.signal);
    });
    return () => controller.abort();
  }, [load]);

  async function run(action: () => Promise<Response>) {
    setBusy(true);
    try {
      const response = await action();
      if (!response.ok) throw new Error(String(response.status));
      return response;
    } catch {
      showFeedback('error', t('errors.generic', { ns: 'common' }));
      return null;
    } finally {
      setBusy(false);
    }
  }

  async function saveLink(rotate: boolean) {
    if (rotate && !(await confirm(t('ui.events.staff.resetConfirm')))) return;
    const response = await run(() => fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(rotate ? { rotate: true } : {}),
    }));
    if (response) setLink(((await response.json()) as { data: { link: StaffLink } }).data.link);
  }

  async function copyLink() {
    try {
      await navigator.clipboard.writeText(joinUrl);
      showFeedback('success', t('ui.events.staff.copied'));
    } catch {
      showFeedback('error', t('errors.generic', { ns: 'common' }));
    }
  }

  const setStatus = (memberId: string, status: MemberStatus) =>
    setMembers((current) => current.map((entry) => (entry.id === memberId ? { ...entry, status } : entry)));

  async function remove(member: StaffMember) {
    const message = member.status === 'pending'
      ? t('ui.events.staff.declineConfirm', { name: member.displayName })
      : t('ui.events.staff.removeConfirm', { name: member.displayName });
    if (!(await confirm(message))) return;
    const response = await run(() => fetch(`${endpoint}/members/${member.id}`, { method: 'DELETE' }));
    if (response) setStatus(member.id, 'removed');
  }

  async function grant(member: StaffMember, action: 'approve' | 'restore') {
    const response = await run(() => fetch(`${endpoint}/members/${member.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action }),
    }));
    if (!response) {
      // A 409 means another tab changed this member; show the current state.
      void load();
      return;
    }
    setStatus(member.id, 'active');
    showFeedback('success', t(action === 'approve' ? 'ui.events.staff.approved' : 'ui.events.staff.restored', { name: member.displayName }));
  }

  const pending = members.filter((member) => member.status === 'pending');
  const active = members.filter((member) => member.status === 'active');
  const removed = members.filter((member) => member.status === 'removed');

  const memberRow = (member: StaffMember, actions: ReactNode) => (
    <li key={member.id} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 py-3 first:pt-1 last:pb-1">
      <div className="flex min-w-0 flex-1 items-center gap-3">
        <VendorCustomerAvatar name={member.displayName} size="sm" />
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-medium text-foreground">{member.displayName}</p>
          <p className="truncate text-xs text-muted-foreground">{member.email} <span aria-hidden="true">·</span> {t('ui.events.staff.joinedAt', { date: date(member.joinedAt) })}</p>
        </div>
      </div>
      {!readOnly && <div className="flex shrink-0 items-center gap-2">{actions}</div>}
    </li>
  );

  return (
    <section className="space-y-4">
      <div>
        <h3 className="text-xs font-semibold uppercase tracking-[0.08em] text-muted-foreground">
          {t('ui.events.staff.title')}
        </h3>
        <p className="mt-1 text-xs text-muted-foreground">{t('ui.events.staff.emptyHint')}</p>
      </div>

      {loading ? (
        <p className="flex items-center gap-2 text-sm text-muted-foreground">
          <RefreshIcon size={14} className="animate-spin" aria-hidden="true" /> {t('ui.events.loading')}
        </p>
      ) : loadFailed ? (
        <p role="alert" className="rounded-lg bg-destructive/8 px-3.5 py-2.5 text-sm text-destructive">
          {t('ui.events.staff.loadError')}
        </p>
      ) : (
        <>
          {readOnly ? null : link ? (
            <div className="space-y-2">
              <div className="flex flex-wrap items-center gap-2 rounded-2xl bg-foreground/[0.035] p-2 sm:p-1.5 sm:pl-3 dark:bg-white/[0.05]">
                <Input
                  readOnly
                  value={joinUrl}
                  aria-label={t('ui.events.staff.title')}
                  onFocus={(event) => event.currentTarget.select()}
                  className="h-8 min-w-0 basis-full border-0 bg-transparent px-2 font-mono text-xs text-foreground/80 shadow-none focus-visible:ring-1 sm:basis-0 sm:flex-1"
                />
                <div className="flex shrink-0 items-center gap-1">
                  <Button type="button" size="sm" disabled={busy} className="h-8 rounded-full px-3.5 text-xs" onClick={() => void copyLink()}>
                    <CopyIcon size={13} aria-hidden="true" /> {t('ui.events.staff.copyLink')}
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    disabled={busy}
                    className="h-8 rounded-full px-3 text-xs text-muted-foreground hover:text-foreground"
                    onClick={() => void saveLink(true)}
                  >
                    <RestartIcon size={13} aria-hidden="true" /> {t('ui.events.staff.resetLink')}
                  </Button>
                </div>
              </div>
              <p className="text-xs text-muted-foreground">{t('ui.events.staff.validUntil', { date: date(link.expiresAt) })}</p>
            </div>
          ) : (
            <div>
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={busy}
                className="h-9 rounded-full px-3.5 text-xs font-semibold"
                onClick={() => void saveLink(false)}
              >
                {t('ui.events.staff.createLink')}
              </Button>
            </div>
          )}

          {pending.length > 0 && (
            <div className="space-y-1.5 border-t border-border/60 pt-4">
              <h4 className="text-xs font-semibold text-muted-foreground">
                {t('ui.events.staff.pendingTitle', { count: pending.length })}
              </h4>
              <ul className="divide-y divide-border/60">
                {pending.map((member) => memberRow(member, (
                  <>
                    <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={() => void remove(member)}>
                      {t('ui.events.staff.decline')}
                    </Button>
                    <Button type="button" size="sm" disabled={busy} onClick={() => void grant(member, 'approve')}>
                      {t('ui.events.staff.approve')}
                    </Button>
                  </>
                )))}
              </ul>
            </div>
          )}

          {active.length === 0 && pending.length === 0 ? (
            <p className="text-sm text-muted-foreground">{t('ui.events.staff.membersEmpty')}</p>
          ) : active.length > 0 && (
            <div className="space-y-1.5 border-t border-border/60 pt-4">
              {pending.length > 0 && (
                <h4 className="text-xs font-semibold text-muted-foreground">
                  {t('ui.events.staff.activeTitle', { count: active.length })}
                </h4>
              )}
              <ul className="divide-y divide-border/60">
                {active.map((member) => memberRow(member, (
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    disabled={busy}
                    className="h-8 rounded-full px-3 text-xs text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
                    onClick={() => void remove(member)}
                  >
                    {t('ui.events.staff.remove')}
                  </Button>
                )))}
              </ul>
            </div>
          )}

          {removed.length > 0 && (
            <details className="group border-t border-border/60 pt-3">
              <summary className="cursor-pointer list-none rounded text-xs font-semibold text-muted-foreground outline-none transition-colors duration-150 hover:text-foreground focus:outline-none focus-visible:ring-2 focus-visible:ring-primary/35 [&::-webkit-details-marker]:hidden">
                <span className="inline-flex items-center gap-1">
                  <AltArrowDownIcon size={14} aria-hidden="true" className="transition-transform duration-150 group-open:rotate-180 motion-reduce:transition-none" />
                  {t('ui.events.staff.removedTitle', { count: removed.length })}
                </span>
              </summary>
              <ul className="mt-2 divide-y divide-border/60">
                {removed.map((member) => memberRow(member, (
                  <Button type="button" size="sm" variant="outline" disabled={busy} className="h-8 rounded-full px-3 text-xs" onClick={() => void grant(member, 'restore')}>
                    {t('ui.events.staff.restore')}
                  </Button>
                )))}
              </ul>
            </details>
          )}
        </>
      )}
    </section>
  );
}
