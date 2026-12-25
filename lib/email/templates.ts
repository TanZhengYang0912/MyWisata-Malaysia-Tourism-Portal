import type { AppLocale } from '@/lib/i18n/locale';
import { accountEventLine, emailCopy, emailLocale, emailReason, emailSubject, emailTime, eventFieldLabel, eventReasonSubject, guestOrderNotice, securityDescription, transactionEventLine, vendorStatusLine, vendorStatusLines, type EventEmailReasonCode } from './copy';
import {
  isAllowedVendorEmailActionPath,
  resolveAllowedVendorEmailActionUrl,
  type VendorEmailActionPath,
} from './vendor-action-paths';
import { formatMYR } from '@/lib/i18n/format';
import { KYC_SECURITY_KINDS, type KycSecurityKind } from '@/lib/kyc/types';
import { resolvePaymentAppUrl } from '@/lib/payments/app-url';
import { adminSiteOrigin } from '@/lib/auth/site-address';

/** Staff links open on the separate admin address when one is set. */
const staffAppUrl = () => adminSiteOrigin() ?? resolvePaymentAppUrl();

export type KycSecurityEmailInput = {
  locale?: AppLocale;
  eventType: 'kyc_security_alert';
  kind: KycSecurityKind;
  count: number;
  occurredAt: string;
  recipientName?: string | null;
};

/** Only fixed incident copy and numeric aggregates may enter security mail. */
export function renderKycSecurityEmail(input: KycSecurityEmailInput): RenderedEmail {
  if (!KYC_SECURITY_KINDS.includes(input.kind) || !Number.isSafeInteger(input.count) || input.count < 0 || !Number.isFinite(Date.parse(input.occurredAt))) {
    throw new Error('Invalid KYC security alert');
  }
  const copy = emailCopy(input.locale);
  return renderSystemEmail(input.locale, copy.security, [
    securityDescription(input.kind, input.locale), `${copy.count}: ${input.count}`,
    `${copy.time}: ${emailTime(input.occurredAt, input.locale)} (${copy.malaysiaTime})`, copy.securityGuidance,
  ], { label: copy.reviewSecurity, url: `${staffAppUrl()}/admin/kyc` });
}

export type TransactionEmailType =
  | 'checkout_succeeded'
  | 'order_refunded'
  | 'order_refund_rejected'
  | 'topup_succeeded'
  | 'topup_failed'
  | 'topup_refunded'
  | 'withdrawal_submitted'
  | 'withdrawal_approved'
  | 'withdrawal_hold'
  | 'withdrawal_resumed'
  | 'withdrawal_paid'
  | 'withdrawal_failed'
  | 'withdrawal_rejected'
  | 'wallet_adjustment'
  | 'payout_account_connected'
  | 'payout_account_disconnected'
  | 'payout_account_action_required'
  | 'recommendation_reward_pending'
  | 'recommendation_reward_available'
  | 'recommendation_reward_reversed';

export type AccountEmailType =
  | 'staff_withdrawal_approval'
  | 'account_suspended'
  | 'account_unsuspended'
  | 'account_deleted'
  | 'account_restored';

export type VendorEmailType =
  | 'vendor_order_update'
  | 'vendor_booking_update'
  | 'vendor_listing_review'
  | 'vendor_wallet_update'
  | 'vendor_account_update'
  | 'vendor_permission_update'
  | 'vendor_event_update';

export type EventVendorChange = {
  kind?: 'approval' | 'arrangement';
  eventTitle: string;
  locationName: string;
  startsOn: string;
  endsOn: string;
  changes: Array<{
    field: 'stallNumber' | 'name' | 'address' | 'mapPin' | 'startsOn' | 'endsOn' | 'opensAt' | 'closesAt' | 'applicationsOpen' | 'applicationsCloseAt' | 'approvalsCloseAt' | 'setupStartsAt';
    before: string;
    after: string;
  }>;
  reason: string;
  actionPath: '/vendor/events';
};

export type RecommendationEmailType = 'recommendation_approved';

export type TransactionEmailInput = {
  locale?: AppLocale;
  eventType: TransactionEmailType;
  recipientName?: string | null;
  amountRm: number;
  amountSign?: '+' | '-';
  reference: string;
  occurredAt: string;
  reason?: string;
  accessUrl?: string;
  actionPath?: '/customer/wallet' | '/vendor/wallet';
};

export type AccountEmailInput = {
  locale?: AppLocale;
  eventType: AccountEmailType;
  recipientName?: string | null;
  reason: string;
  occurredAt: string;
};

export type VendorAccountEmailStatus = keyof typeof vendorStatusLines;

export type VendorEmailInput = {
  locale?: AppLocale;
  eventType: VendorEmailType;
  recipientName?: string | null;
  vendorName: string;
  reason: string;
  reasonCode?: EventEmailReasonCode;
  reasonDetails?: string;
  reference?: string | null;
  occurredAt: string;
  eventChange?: EventVendorChange;
  actionPath?: VendorEmailActionPath | null;
  actionUrl?: string;
  accountStatus?: VendorAccountEmailStatus | null;
  amountRm?: number;
};

export type RecommendationEmailInput = {
  locale?: AppLocale;
  eventType: RecommendationEmailType;
  recipientName?: string | null;
  vendorName: string;
  occurredAt: string;
};

export type RenderedEmail = {
  subject: string;
  html: string;
  text: string;
};

const UUID_PATTERN = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const PROVIDER_OBJECT_ID_PATTERN = /^(?:sk|rk|pk|pi|ch|cs|re|cus|acct|pm|src|tok|seti|price|prod|sub|in|ca|evt|whsec|po|tr)_[A-Za-z0-9_-]+$/i;
const PLACEHOLDER_REFERENCES = new Set([
  'wallet top-up',
  'payout account status',
  'recommendation reward',
  'wallet-adjustment',
  'payout completed',
  'payout failed',
  'payout paid',
]);

function isReadableTransactionReference(value: string): boolean {
  const trimmed = value.trim();
  if (!trimmed) return false;
  if (UUID_PATTERN.test(trimmed)) return false;
  if (PROVIDER_OBJECT_ID_PATTERN.test(trimmed)) return false;
  if (PLACEHOLDER_REFERENCES.has(trimmed.toLowerCase())) return false;
  return true;
}

export function escapeHtml(value: string): string {
  return value.replace(/[&<>'"]/g, (character) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    "'": '&#39;',
    '"': '&quot;',
  })[character] ?? character);
}

// Notification reasons and references may be assembled from provider metadata.
// Keep provider object IDs and key/value secrets out of email content while
// preserving a useful, human-readable explanation for the recipient.
function sanitizeVendorText(value: string): string {
  return value
    // Redact labelled financial, identity, contact, and location values while
    // retaining the label so the notification remains understandable.
    .replace(/\b(bank\s+account|account(?:\s+(?:number|no))?|card(?:\s+(?:number|no))?|iban|identity(?:\s+(?:card|number|no))?|passport|my\s*kad|mykad|ic|dob|date\s+of\s+birth|email|e-mail|phone|mobile|address)\s*[:=#-]\s*([^,;\n|]+)/gi, '$1: [redacted]')
    // Provider object IDs and secrets must never be exposed in email content.
    .replace(/\b(?:sk|rk|pk|pi|ch|cs|re|cus|acct|pm|src|tok|seti|price|prod|sub|in|ca|evt|whsec)_[A-Za-z0-9_-]+\b/gi, '[redacted]')
    .replace(/\b(?:password|pass|token|secret|auth)\s*[:=]\s*[^\s,;]+/gi, '$1=[redacted]')
    // Defence in depth for unlabelled email addresses (except public support contact) and Malaysian ICs.
    .replace(/\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi, (match) =>
      match.toLowerCase() === 'support@mylawatan.my' ? match : '[redacted]',
    )
    .replace(/\b\d{6}-?\d{2}-?\d{4}\b/g, '[redacted]')
    // Unlabelled phone, IBAN, passport, and payment/account-like values.
    .replace(/\+\d{1,3}(?:[\s().-]*\d){7,14}/g, '[redacted]')
    .replace(/(?:\(\s*0\d{1,2}\s*\)|\b0\d{1,2})(?:[\s.-]?\d){7,9}/g, (match) => {
      const digits = match.replace(/\D/g, '');
      return digits.length >= 9 && digits.length <= 11 ? '[redacted]' : match;
    })
    .replace(/\b[A-Z]{2}\s*\d{2}(?:[\s-]*[A-Z0-9]){11,30}\b/gi, (match) => {
      const normalized = match.replace(/[\s-]/g, '');
      const digitCount = (normalized.match(/\d/g) ?? []).length;
      return normalized.length >= 15 && normalized.length <= 34 && digitCount >= 6 ? '[redacted]' : match;
    })
    .replace(/\b[A-Z]{2}\d{2}[A-Z0-9]{11,30}\b/gi, (match) => {
      const digitCount = (match.match(/\d/g) ?? []).length;
      return digitCount >= 6 ? '[redacted]' : match;
    })
    .replace(/\b[A-Z]{1,2}[\s-]?\d{6,9}\b/gi, '[redacted]')
    .replace(/(?<!\d)(?:\d[\d -]?){12,18}\d(?!\d)/g, (match) => {
      const digits = match.replace(/\D/g, '');
      return digits.length >= 13 && digits.length <= 19 ? '[redacted]' : match;
    });
}

/** Escape data only at the HTML boundary; the plain-text alternative stays readable. */
export function renderSystemEmail(locale: AppLocale | undefined, subject: string, lines: string[], action?: { label: string; url: string; note?: string }): RenderedEmail {
  return {
    subject,
    text: [subject, ...lines, ...(action ? [`${action.label}: ${action.url}`, action.note ?? ''] : [])].filter(Boolean).join('\n'),
    html: `<!doctype html><html lang="${emailLocale(locale)}"><body style="font-family:Arial,sans-serif;color:#183b35;line-height:1.5;overflow-wrap:anywhere;word-break:break-word"><h2>${escapeHtml(subject)}</h2>${lines.filter(Boolean).map(line => `<p>${escapeHtml(line)}</p>`).join('')}${action ? `<p><a href="${escapeHtml(action.url)}">${escapeHtml(action.label)}</a>${action.note ? ` — ${escapeHtml(action.note)}` : ''}</p>` : ''}</body></html>`,
  };
}

function greeting(input: { locale?: AppLocale; recipientName?: string | null }): string {
  const copy = emailCopy(input.locale);
  return `${copy.greeting} ${input.recipientName?.trim() || copy.there},`;
}

export function renderTransactionEmail(input: TransactionEmailInput): RenderedEmail {
  const copy = emailCopy(input.locale);
  const rawReason = input.reason?.trim() || '';
  const isPayoutSetupAlert = input.eventType === 'payout_account_action_required';
  const isOrderMail = input.eventType === 'checkout_succeeded' || input.eventType === 'order_refunded' || input.eventType === 'order_refund_rejected';
  // Raw Stripe capability text belongs in logs, not customer emails; the fixed payoutSetupAction line explains what to do.
  const isRedundantRefundReason = (input.eventType === 'order_refunded' && rawReason === 'Refund completed using the original funding channels.')
    || (input.eventType === 'order_refund_rejected' && /^Your refund request was not approved\. Contact support(?:@mylawatan\.my)? if you have questions\.$/.test(rawReason));
  const reason = (isPayoutSetupAlert && /\bcapabilities\b|\btransfers\b|\bstripe\b/i.test(rawReason)) || isRedundantRefundReason
    ? ''
    : sanitizeVendorText(emailReason(rawReason, input.locale));
  const action = input.accessUrl
    ? (isPayoutSetupAlert
      ? { label: copy.openWallet, url: input.accessUrl }
      : isOrderMail
        ? { label: copy.viewOrder, url: input.accessUrl, note: input.accessUrl.includes('/orders/access') ? copy.privateLink : undefined }
        : { label: copy.openWalletView, url: input.accessUrl })
    : undefined;
  // These reuse the checkout mail type, but no money moved: the subject must not say that a payment arrived.
  const notice = input.eventType === 'checkout_succeeded' ? guestOrderNotice(rawReason, input.locale) : null;
  if (notice) {
    return renderSystemEmail(input.locale, `${notice.subject} – ${input.reference.trim()}`, [greeting(input), notice.line, copy.automated], action);
  }
  const trimmedRef = input.reference.trim();
  // A customer with several orders must see which one this is about.
  const orderNumber = /^ORD-/.test(trimmedRef) ? ` – ${trimmedRef}` : '';
  const showAmount = !((input.eventType === 'payout_account_connected' || input.eventType === 'payout_account_disconnected') && input.amountRm === 0);
  const formattedAmount = input.amountSign && input.amountRm !== 0
    ? `${input.amountSign}${formatMYR(Math.abs(input.amountRm))}`
    : formatMYR(input.amountRm);
  const readableReference = isReadableTransactionReference(trimmedRef) ? sanitizeVendorText(trimmedRef) : '';
  return renderSystemEmail(input.locale, emailSubject(input.eventType, input.locale) + orderNumber, [
    greeting(input),
    transactionEventLine(input.eventType, input.locale),
    showAmount ? `${copy.amount}: ${formattedAmount}` : '',
    readableReference ? `${copy.reference}: ${readableReference}` : '',
    `${copy.time}: ${emailTime(input.occurredAt, input.locale)} (${copy.malaysiaTime})`,
    reason ? `${copy.reason}: ${reason}` : '',
    copy.automated,
  ], action);
}

export function renderAccountEmail(input: AccountEmailInput): RenderedEmail {
  const copy = emailCopy(input.locale);
  if (input.eventType === 'staff_withdrawal_approval') {
    return renderSystemEmail(input.locale, emailSubject(input.eventType, input.locale), [
      greeting(input), copy.withdrawalReviewNotice,
      `${copy.time}: ${emailTime(input.occurredAt, input.locale)} (${copy.malaysiaTime})`, copy.automated,
    ], { label: copy.reviewWithdrawals, url: `${staffAppUrl()}/admin/withdrawals` });
  }
  const trimmedReason = input.reason.trim();
  const translatedReason = trimmedReason && trimmedReason !== 'Account status updated'
    ? emailReason(trimmedReason, input.locale)
    : '';
  return renderSystemEmail(input.locale, emailSubject(input.eventType, input.locale), [
    greeting(input),
    accountEventLine(input.eventType, input.locale),
    translatedReason ? `${copy.reason}: ${translatedReason}` : '',
    `${copy.time}: ${emailTime(input.occurredAt, input.locale)} (${copy.malaysiaTime})`,
    copy.support,
  ]);
}

export function renderRecommendationEmail(input: RecommendationEmailInput): RenderedEmail {
  const copy = emailCopy(input.locale);
  return renderSystemEmail(input.locale, emailSubject(input.eventType, input.locale), [
    greeting(input), `${copy.recommendation}: ${sanitizeVendorText(input.vendorName.trim())}`, copy.recommended,
    copy.reachOut, `${copy.time}: ${emailTime(input.occurredAt, input.locale)} (${copy.malaysiaTime})`, copy.viewRecommendations,
  ]);
}

export function renderVendorEmail(input: VendorEmailInput): RenderedEmail {
  if (input.eventType === 'vendor_event_update') return renderEventVendorEmail(input);
  const copy = emailCopy(input.locale);
  const vendorName = sanitizeVendorText(input.vendorName.trim());
  const reason = sanitizeVendorText(emailReason(input.reason.trim(), input.locale, input.reasonCode, input.reasonDetails));
  // A database id or generic English label tells the reader nothing; only a readable number is worth a line.
  const rawReference = input.reference?.trim() ?? '';
  const reference = rawReference && isReadableTransactionReference(rawReference) ? sanitizeVendorText(rawReference) : '';
  // Only server-owned, allowlisted same-origin paths may become actionable email links.
  let actionUrl = '';
  let actionLabel = copy.viewVendor;
  const rawAction = input.actionPath ?? input.actionUrl;
  if (rawAction) {
    let appBaseUrl: string | null = null;
    try {
      appBaseUrl = resolvePaymentAppUrl();
    } catch {
      appBaseUrl = null;
    }
    if (appBaseUrl) {
      const resolved = resolveAllowedVendorEmailActionUrl(rawAction, appBaseUrl);
      if (resolved) actionUrl = resolved;
    } else if (!input.actionPath && input.actionUrl) {
      const trimmed = input.actionUrl.trim();
      if (trimmed && !trimmed.startsWith('//')) {
        try {
          const parsed = new URL(trimmed);
          if (
            ['https:', 'http:'].includes(parsed.protocol)
            && !parsed.username
            && !parsed.password
            && isAllowedVendorEmailActionPath(parsed.pathname)
            && !parsed.search
            && !parsed.hash
          ) {
            actionUrl = parsed.href;
          }
        } catch {
          actionUrl = '';
        }
      }
    }
    if (actionUrl && new URL(actionUrl).pathname === '/customer/profile/register-vendor') {
      actionLabel = copy.viewApplication;
    }
  }
  const accountGuidance = input.eventType === 'vendor_account_update'
    ? input.accountStatus === 'approved'
      ? copy.vendorApprovedLoginHint
      : input.accountStatus === 'rejected' || input.accountStatus === 'needs_information'
        ? copy.vendorApplicationCustomerActive
        : input.accountStatus === 'suspended'
          ? copy.vendorSuspendedHint
          : ''
    : '';
  // The number in the subject lets a busy shop tell its order mails apart.
  const statusLine = input.accountStatus ? vendorStatusLine(input.accountStatus, input.locale) : '';
  const subject = (statusLine || eventReasonSubject(input.reasonCode, input.locale) || emailSubject(input.eventType, input.locale))
    + (reference && (input.eventType === 'vendor_order_update' || input.reasonCode) ? ` – ${reference}` : '');
  const showAmount = typeof input.amountRm === 'number' && Number.isFinite(input.amountRm) && input.amountRm > 0;
  return renderSystemEmail(input.locale, subject, [
    greeting(input), statusLine ? `${statusLine}${emailLocale(input.locale) === 'zh-CN' ? '。' : '.'}` : `${copy.vendorUpdate}${emailLocale(input.locale) === 'zh-CN' ? `：${vendorName}。` : ` ${vendorName}.`}`, `${copy.vendor}: ${vendorName}`,
    showAmount ? `${copy.amount}: ${formatMYR(input.amountRm!)}` : '',
    statusLine && input.accountStatus === 'approved' ? reason : `${copy.reason}: ${reason}`, reference ? `${copy.reference}: ${reference}` : '',
    `${copy.time}: ${emailTime(input.occurredAt, input.locale)} (${copy.malaysiaTime})`, accountGuidance, copy.automated,
  ], actionUrl ? { label: actionLabel, url: actionUrl } : undefined);
}

/** 2026-12-27 -> 27/12/2026; anything else is left as it is. */
function plainDate(value: string): string {
  return value.replace(/^(\d{4})-(\d{2})-(\d{2})$/, '$3/$2/$1');
}

function renderEventVendorEmail(input: VendorEmailInput): RenderedEmail {
  const change = input.eventChange;
  if (!change) throw new Error('Event change details are required');
  // Venue addresses are operational data, not provider metadata to redact.
  const clean = (value: string) => value
    .replace(/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi, '[redacted]')
    .replace(/\b(?:sk|rk|pk|pi|ch|cs|cus|acct|tok|whsec)_[A-Za-z0-9_-]+\b/g, '[redacted]')
    .replace(/(?:https?:\/\/\S+\/storage\/\S+|(?:\/Users\/|\/var\/|\/tmp\/)\S+)/gi, '[redacted]')
    .replace(/\b(?:password|token|secret|auth)\s*[:=]\s*[^\s,;]+/gi, '[redacted]');
  const copy = emailCopy(input.locale);
  const display = (value: string, field: string) => {
    if (field === 'applicationsOpen' && ['true', 'false'].includes(value)) return value === 'true' ? copy.yes : copy.no;
    return clean(plainDate(value) || (input.locale ? copy.notSet : ''));
  };
  const actionUrl = input.actionUrl || '/vendor/events';
  return renderSystemEmail(input.locale, change.kind === 'approval' ? copy.approval : emailSubject('vendor_event_update', input.locale), [
    clean(greeting(input)), `${copy.vendor}: ${clean(input.vendorName)}`, `${copy.event}: ${clean(change.eventTitle)}`,
    `${copy.venue}: ${clean(change.locationName)}`, `${copy.dates}: ${plainDate(change.startsOn)} – ${plainDate(change.endsOn)}`,
    ...change.changes.map(item => `${eventFieldLabel(item.field, input.locale)}: ${display(item.before, item.field)} → ${display(item.after, item.field)}`),
    `${copy.reason}: ${clean(emailReason(change.reason, input.locale))}`,
  ], { label: copy.viewEvent, url: actionUrl });
}
