'use client';

import { useRef, useState } from 'react';
import { VendorCopyButton } from '@/components/vendor/vendor-primitives';
import { LetterIcon } from '@solar-icons/react/linear/letter';
import { UserRoundedIcon } from '@solar-icons/react/linear/user-rounded';
import { UserCrossRoundedIcon } from '@solar-icons/react/linear/user-cross-rounded';
import { useActionFeedback } from '@/components/providers/action-feedback';
import { useTranslation } from 'react-i18next';
import ActionConfirmationDialog from '@/components/vendor/action-confirmation-dialog';
import { useVendorReadOnly } from '@/hooks/use-vendor-read-only';

export interface PendingOutletManagerInvitation {
  id: string;
  email: string;
  expiresAt: string;
  emailDeliveryStatus: 'untracked' | 'sending' | 'sent' | 'unconfirmed';
}
interface Manager { id: string; fullName: string; email: string }

interface Props {
  vendorId: string;
  outletId: string;
  outletName?: string;
  manager?: Manager | null;
  pendingInvitation?: PendingOutletManagerInvitation | null;
  onInvitationChanged?: (invitation: PendingOutletManagerInvitation | null) => void;
  onChanged: () => void;
}

export default function OutletManagerPanel({ vendorId, outletId, outletName, manager, pendingInvitation, onInvitationChanged, onChanged }: Props) {
  const { t } = useTranslation('vendor');
  const readOnly = useVendorReadOnly();
  const { showFeedback } = useActionFeedback();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteBusy, setInviteBusy] = useState(false);
  const [inviteLink, setInviteLink] = useState('');
  const inviteInFlight = useRef(false);
  const [currentPendingInvitation, setCurrentPendingInvitation] = useState(pendingInvitation ?? null);
  const [replacement, setReplacement] = useState<{ id: string; email: string } | null>(null);

  function updateInvitation(invitation: PendingOutletManagerInvitation | null) {
    setCurrentPendingInvitation(invitation);
    onInvitationChanged?.(invitation);
  }
  const [removeConfirmationOpen, setRemoveConfirmationOpen] = useState(false);
  const [cancelling, setCancelling] = useState<PendingOutletManagerInvitation | null>(null);

  async function remove() {
    if (!manager || busy) return;
    setBusy(true); setMessage('');
    // Name the manager so the server revokes exactly this person's access to this outlet.
    const response = await fetch(`/api/vendors/${vendorId}/outlet-managers/${outletId}?${new URLSearchParams({ userId: manager.id })}`, { method: 'DELETE' });
    const payload = await response.json().catch(() => ({}));
    setBusy(false);
    if (!response.ok) { const failure = payload.error?.message || t('outletManager.removeFailed'); setMessage(failure); setRemoveConfirmationOpen(false); showFeedback('error', failure); return; }
    setMessage(t('outletManager.removed')); setRemoveConfirmationOpen(false); showFeedback('success', t('outletManager.removed')); onChanged();
  }

  async function cancelInvitation() {
    if (!cancelling || busy) return;
    setBusy(true); setMessage('');
    try {
      const response = await fetch(`/api/vendors/${vendorId}/outlet-manager-invitations/${cancelling.id}`, { method: 'DELETE' });
      if (response.ok) {
        updateInvitation(null);
        setInviteLink('');
        showFeedback('success', t('outletManager.invitationCancelled'));
      } else if (response.status === 409) {
        // Accepted or replaced in the meantime: reload what is true now.
        showFeedback('info', t('outletManager.cancelInvitationChanged'));
        onChanged();
      } else {
        setMessage(t('outletManager.cancelInvitationFailed'));
      }
    } catch {
      setMessage(t('outletManager.cancelInvitationFailed'));
    } finally {
      setBusy(false);
      setCancelling(null);
    }
  }

  async function invite(confirmedReplacement?: { id: string; email: string }) {
    const email = confirmedReplacement?.email ?? inviteEmail.trim();
    if (!email || inviteInFlight.current) return;
    const pending = currentPendingInvitation;
    if (!confirmedReplacement && pending && Date.parse(pending.expiresAt) > Date.now()) {
      setReplacement({ id: pending.id, email });
      return;
    }

    inviteInFlight.current = true;
    setInviteBusy(true);
    setMessage('');
    try {
      const response = await fetch(`/api/vendors/${vendorId}/outlet-manager-invitations`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ outletId, email, replaceInvitationId: confirmedReplacement?.id }),
      });
      const payload = await response.json();
      if (!response.ok) {
        const { code, details } = payload.error ?? {};
        if (code === 'INVITATION_PENDING' && details?.id) {
          if (details.id !== pending?.id) setInviteLink('');
          updateInvitation(details);
          setMessage(t(details.emailDeliveryStatus === 'sending'
            ? 'outletManager.inviting' : 'outletManager.invitationStillActive'));
        } else if (code === 'INVITATION_CHANGED') {
          updateInvitation(null);
          setInviteLink('');
          setMessage(t('outletManager.invitationChanged'));
        } else {
          setMessage(t(code === 'OWNER_EMAIL' ? 'outletManager.ownerEmail' : 'outletManager.inviteFailed'));
        }
        return;
      }

      const { id, invitedEmail, expiresAt, emailDeliveryStatus, inviteUrl } = payload.data;
      updateInvitation({ id, email: invitedEmail, expiresAt, emailDeliveryStatus });
      setInviteEmail('');
      setInviteLink(inviteUrl);
      if (emailDeliveryStatus === 'sent') showFeedback('success', t('outletManager.emailSent'));
    } catch {
      if (confirmedReplacement) setInviteLink('');
      setMessage(t('outletManager.inviteRequestUnknown'));
    } finally {
      inviteInFlight.current = false;
      setInviteBusy(false);
      setReplacement(null);
    }
  }

  return (
    <div className="space-y-3">
      {manager ? (
        <div className="flex flex-col gap-3 rounded-xl border border-border bg-card p-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex min-w-0 items-center gap-3">
            <span aria-hidden="true" className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-muted text-muted-foreground"><UserRoundedIcon size={16} /></span>
            <div className="min-w-0">
              <p className="truncate text-sm font-semibold text-foreground">{manager.fullName}</p>
              <p className="truncate text-xs text-muted-foreground">{manager.email}</p>
            </div>
          </div>
          {!readOnly && <button
            type="button"
            disabled={busy}
            onClick={() => setRemoveConfirmationOpen(true)}
            aria-label={`${t('outletManager.removeAccess')}: ${manager.fullName}`}
            className="vp-btn-danger inline-flex min-h-10 shrink-0 cursor-pointer items-center justify-center gap-1.5 px-3.5 text-sm font-semibold outline-none disabled:opacity-50"
          >
            <UserCrossRoundedIcon size={15} aria-hidden="true" /> {t('outletManager.removeAccess')}
          </button>}
        </div>
      ) : (
        <p className="rounded-xl border border-dashed border-border px-3 py-3 text-sm text-muted-foreground">{t('outletManager.noneAssigned')}</p>
      )}
      {!manager && !readOnly && (
        <div className="rounded-xl border border-border bg-card p-3">
          <p className="flex items-center gap-1.5 text-sm font-medium text-foreground"><LetterIcon size={15} aria-hidden="true" className="text-muted-foreground" /> {t('outletManager.inviteTitle')}</p>
          <p className="mt-1 text-xs text-muted-foreground">{t('outletManager.inviteHint')}</p>
          {currentPendingInvitation && (
            <div role="status" className="mt-2 rounded-lg bg-muted px-3 py-2 text-xs text-foreground">
              <p>{t('outletManager.pendingInvitation')} <strong className="break-all">{currentPendingInvitation.email}</strong></p>
              {currentPendingInvitation.emailDeliveryStatus !== 'untracked' && (
                <p className="mt-1">{t({
                  sending: 'outletManager.inviting',
                  sent: 'outletManager.emailSent',
                  unconfirmed: inviteLink ? 'outletManager.emailUnconfirmed' : 'outletManager.emailUnconfirmedNoLink',
                }[currentPendingInvitation.emailDeliveryStatus])}</p>
              )}
              <button type="button" disabled={busy || inviteBusy} onClick={() => setCancelling(currentPendingInvitation)} className="vp-btn-danger mt-2 inline-flex min-h-11 cursor-pointer items-center px-3 text-xs font-semibold outline-none disabled:opacity-50">{t('outletManager.cancelInvitation')}</button>
            </div>
          )}
          <form className="mt-2 flex gap-2" onSubmit={(event) => { event.preventDefault(); void invite(); }}>
            <label className="sr-only" htmlFor={`invite-${outletId}`}>{t('outletManager.inviteByEmail')}</label>
            <input id={`invite-${outletId}`} type="email" disabled={inviteBusy} value={inviteEmail} onChange={(event) => setInviteEmail(event.target.value)} placeholder={t('outletManager.emailPlaceholder')} className="h-10 min-w-0 flex-1 rounded-lg border border-input bg-background px-3 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" />
            <button type="submit" disabled={!inviteEmail.trim() || inviteBusy} className="vp-btn-primary inline-flex h-10 shrink-0 cursor-pointer items-center gap-1.5 px-4 text-sm font-semibold outline-none disabled:cursor-not-allowed disabled:opacity-50">{inviteBusy ? t('outletManager.inviting') : t(currentPendingInvitation ? 'outletManager.replaceInvitation' : 'outletManager.invite')}</button>
          </form>
          {inviteLink && <div className="mt-2 flex items-center gap-2 rounded-lg bg-muted p-2"><input readOnly value={inviteLink} aria-label={t('outletManager.invitationLink')} className="min-w-0 flex-1 bg-transparent text-xs text-muted-foreground outline-none" /><VendorCopyButton value={inviteLink} label={t('outletManager.copyLink')} copiedLabel={t('outletManager.linkCopied')} onCopyError={() => setMessage(t('outletManager.copyFailed'))} alwaysVisible size="sm" /></div>}
        </div>
      )}
      <ActionConfirmationDialog
        open={replacement !== null}
        title={t('outletManager.replaceInvitation')}
        description={t('outletManager.replaceConsequences', { email: replacement?.email })}
        confirmLabel={t('outletManager.replaceInvitation')}
        tone="danger"
        busy={inviteBusy}
        onCancel={() => setReplacement(null)}
        onConfirm={() => { if (replacement) void invite(replacement); }}
      />
      <ActionConfirmationDialog
        open={cancelling !== null}
        title={t('outletManager.cancelInvitationTitle', { email: cancelling?.email ?? '' })}
        description={t('outletManager.cancelInvitationConsequences', { outlet: outletName ?? '' })}
        confirmLabel={t('outletManager.cancelInvitation')}
        cancelLabel={t('outletManager.keepInvitation')}
        tone="danger"
        busy={busy}
        onCancel={() => { if (!busy) setCancelling(null); }}
        onConfirm={() => void cancelInvitation()}
      />
      {message && <p role="status" className="text-xs text-muted-foreground">{message}</p>}
      <ActionConfirmationDialog
        open={removeConfirmationOpen}
        title={manager ? t('outletManager.removeConfirmTitle', { name: manager.fullName, outlet: outletName ?? '' }) : t('outletManager.remove')}
        description={t('outletManager.removeConsequences')}
        confirmLabel={t('outletManager.removeAccess')}
        tone="danger"
        busy={busy}
        onCancel={() => { if (!busy) setRemoveConfirmationOpen(false); }}
        onConfirm={() => void remove()}
      />
    </div>
  );
}
