import nodemailer from 'nodemailer';
import { getEmailConfig } from '@/lib/email/config';
import { classifyEmailDeliveryError, emailTransportTimeouts, type EmailDelivery } from '@/lib/email/delivery';
import {
  escapeHtml,
  renderAccountEmail,
  renderRecommendationEmail,
  renderTransactionEmail,
  renderVendorEmail,
  renderKycSecurityEmail,
  type KycSecurityEmailInput,
  type AccountEmailInput,
  type RecommendationEmailInput,
  type TransactionEmailInput,
  type VendorEmailInput,
} from '@/lib/email/templates';
import { renderOutletManagerInvitationEmail, type OutletManagerInvitationEmailInput } from '@/lib/email/outlet-manager-invitation';
import { renderStaffInvitationEmail } from '@/lib/email/staff-invitation';
import type { StaffInvitationEmailInput } from '@/lib/staff-invitations/types';
import type { AppLocale } from '@/lib/i18n/locale';
import { emailLocale } from './copy';
import { ensureCustomEmailDeliveryEnabled } from '@/lib/platform/operations-settings';

export type SendTransactionEmailInput = TransactionEmailInput & { to: string; delivery?: EmailDelivery };
export type SendAccountEmailInput = AccountEmailInput & { to: string; delivery?: EmailDelivery };
export type SendRecommendationEmailInput = RecommendationEmailInput & { to: string; delivery?: EmailDelivery };
export type SendVendorEmailInput = VendorEmailInput & { to: string; delivery?: EmailDelivery };
export type SendStaffInvitationEmailInput = StaffInvitationEmailInput & { to: string };
export function sendKycSecurityEmail(input: KycSecurityEmailInput & { to: string; delivery?: EmailDelivery }): Promise<{ id: string }> {
  return sendRenderedEmail(input.to, renderKycSecurityEmail(input), input.delivery);
}

function redactError(error: unknown): Error {
  const message = error instanceof Error ? error.message : 'Unknown SMTP error';
  return new Error(message.replace(/(?:password|pass|token|secret|auth)=[^\s]+/gi, '$1=[redacted]'));
}

async function sendRenderedEmail(to: string, rendered: { subject: string; html: string; text: string }, delivery?: EmailDelivery): Promise<{ id: string }> {
  to = to.trim();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to)) {
    throw new Error('Email recipient is invalid');
  }

  if (!delivery) await ensureCustomEmailDeliveryEnabled();

  const config = getEmailConfig();
  const transport = nodemailer.createTransport({
    host: config.host,
    port: config.port,
    secure: config.port === 465,
    auth: { user: config.user, pass: config.pass },
    ...emailTransportTimeouts,
  });

  let attempted = false;
  try {
    await delivery?.beforeSend();
    attempted = true;
    const result = await transport.sendMail({
      from: config.from,
      to,
      subject: rendered.subject,
      text: rendered.text,
      html: rendered.html,
      ...(delivery ? { messageId: delivery.messageId } : {}),
    });
    // Direct invitations need the same recipient acceptance guarantee as queued mail.
    if (!result.accepted?.length || result.rejected?.length) throw new Error('email_delivery_not_confirmed');
    return { id: result.messageId };
  } catch (error) {
    if (delivery) throw classifyEmailDeliveryError(error, attempted);
    throw redactError(error);
  } finally {
    transport.close();
  }
}

/** Server-only SMTP sender. The caller should persist an outbox row before invoking this. */
export function sendTransactionEmail(input: SendTransactionEmailInput): Promise<{ id: string }> {
  return sendRenderedEmail(input.to, renderTransactionEmail(input), input.delivery);
}

export function sendAccountEmail(input: SendAccountEmailInput): Promise<{ id: string }> {
  return sendRenderedEmail(input.to, renderAccountEmail(input), input.delivery);
}

export function sendRecommendationEmail(input: SendRecommendationEmailInput): Promise<{ id: string }> {
  return sendRenderedEmail(input.to, renderRecommendationEmail(input), input.delivery);
}

export function sendVendorEmail(input: SendVendorEmailInput): Promise<{ id: string }> {
  return sendRenderedEmail(input.to, renderVendorEmail(input), input.delivery);
}

export function sendStaffInvitationEmail(input: SendStaffInvitationEmailInput): Promise<{ id: string }> {
  return sendRenderedEmail(input.to, renderStaffInvitationEmail(input));
}

export function sendOutletManagerInvitationEmail(input: OutletManagerInvitationEmailInput & { to: string }): Promise<{ id: string }> {
  return sendRenderedEmail(input.to, renderOutletManagerInvitationEmail(input));
}

export type SendCustomVendorEmailInput = { to: string; subject: string; body: string; locale?: AppLocale };

// Bypasses renderVendorEmail()'s fixed template entirely — used for the
// admin-drafted/edited vendor recommendation invite (subject+body come from
// the admin, not a closed VendorEmailType enum). Deliberately skips
// sanitizeVendorText()'s PII-redaction regexes: that function exists for
// text assembled from provider metadata, not admin-reviewed outbound prose
// — running it here risks mangling content the admin chose to include.
// escapeHtml() is still applied for HTML-injection safety.
export function sendCustomVendorEmail(input: SendCustomVendorEmailInput): Promise<{ id: string }> {
  const html = `<!doctype html><html lang="${emailLocale(input.locale)}"><body style="font-family:Arial,sans-serif;color:#183b35;line-height:1.5">${input.body
    .split('\n')
    .filter((line) => line.trim().length > 0)
    // Mail apps do not all turn an address into a link, and a long one is wider than a phone.
    .map((line) => `<p style="overflow-wrap:anywhere">${escapeHtml(line).replace(/https?:\/\/[^\s<]+[^\s<.,;:!?)]/g, (url) => `<a href="${url}">${url}</a>`)}</p>`)
    .join('')}</body></html>`;
  return sendRenderedEmail(input.to, { subject: input.subject, html, text: input.body });
}
