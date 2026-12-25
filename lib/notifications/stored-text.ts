/**
 * Notices whose rows carry only finished English text. Each rule recognises the sentence
 * the platform itself writes and picks out the parts that belong to the reader (amount,
 * name, reason). Text that does not match, such as a reviewer's own message, stays as stored.
 */
type StoredTextRule = { key: string; title: RegExp; body: RegExp };

const AMOUNT = '(?<amount>RM\\s?[\\d,.]+\\d)';
const text = (sentence: string) => new RegExp(`^${sentence.replace(/[.?!()]/g, '\\$&')}$`);
const accountAction = (key: string, title: string, sentence: string): StoredTextRule => ({
  key,
  title: text(title),
  body: new RegExp(`${text(sentence).source.slice(0, -1)} Reason: (?<reason>.+)$`, 's'),
});

const KYC_APPROVED = { key: 'kycApproved', body: /^(?:Your identity verification is complete\.|You can now withdraw your earnings and access premium features\.)$/ };
const CONVERTED_BODY = text('Your recommendation led to a new vendor. You will earn commission from their sales for 90 days.');

const RULES: Record<string, StoredTextRule[]> = {
  kyc_approve: [{ ...KYC_APPROVED, title: text('KYC verification approved') }],
  kyc_approved: [{ ...KYC_APPROVED, title: text('Your KYC verification was approved!') }],
  kyc_reject: [{
    key: 'kycRejected',
    title: text('KYC submission rejected'),
    body: /^(?:Your KYC submission was rejected\. Review the reason and submit new evidence if needed\.|Review your KYC submission status and submit new evidence if needed\.)$/,
  }],
  kyc_request_info: [{
    key: 'kycInfoRequested',
    title: text('Additional KYC information needed'),
    body: /^(?:Additional KYC information is required\. Review the request and submit new evidence\.|Review your KYC submission status and submit new evidence if needed\.)$/,
  }],
  kyc_second_review_requested: [{ key: 'kycSecondReview', title: text('A KYC case needs your second review'), body: new RegExp('^Open the case and confirm it within (?<minutes>\\d+) minutes\\.$') }],
  affiliate_commission_earned: [{ key: 'commissionEarned', title: text('Commission earned!'), body: new RegExp(`^You earned ${AMOUNT} from a referral\\.`) }],
  affiliate_commission_cleared: [{ key: 'commissionCleared', title: text('Commission available to withdraw'), body: new RegExp(`^${AMOUNT} is now available to withdraw from your wallet\\.$`) }],
  affiliate_commission_rejected: [
    { key: 'commissionRejected', title: text('Commission not approved'), body: new RegExp(`^A pending commission of ${AMOUNT} was reviewed and was not approved\\.$`) },
    { key: 'commissionRejectedWithReason', title: text('Commission not approved'), body: new RegExp(`^A pending commission of ${AMOUNT} was reviewed and was not approved: (?<reason>.+)$`, 's') },
  ],
  affiliate_tier_up: [{ key: 'affiliateTierUp', title: /^You've reached .+ tier!$/, body: new RegExp('^Your affiliate commission rate is now (?<rate>[\\d.]+)%\\.$') }],
  recommendation_approved: [{ key: 'recommendationApproved', title: text('Recommendation approved'), body: text('Great find! Your recommendation was approved.') }, { key: 'recommendationApprovedWithName', title: new RegExp('^Your recommendation "(?<vendorName>.+)" was approved$'), body: text('Great find! We will reach out to the vendor soon.') }],
  recommendation_rejected: [{ key: 'recommendationRejected', title: text('Recommendation reviewed'), body: /^$/ }],
  recommendation_changes_requested: [{ key: 'recommendationChangesRequested', title: text('Changes requested for your recommendation'), body: /^$/ }],
  recommendation_converted: [{ key: 'recommendationConverted', title: new RegExp('^"(?<vendorName>.+)" has joined MYLawatan!$'), body: CONVERTED_BODY }],
  support_reply: [
    { key: 'supportReply', title: text('Support replied to your ticket'), body: text('Sent an attachment') },
    { key: 'supportCustomerReply', title: new RegExp('^New reply on ticket: (?<subject>.+)$'), body: text('Sent an attachment') },
  ],
  support_ticket_resolved: [{ key: 'supportResolved', title: text('Your support ticket was resolved'), body: /^$/ }],
  support_ticket_reopened: [{ key: 'supportReopened', title: new RegExp('^Ticket reopened: (?<subject>.+)$'), body: text('The customer reopened this ticket.') }],
  event_stop_reminder: [{ key: 'eventStopReminder', title: new RegExp('^(?<eventTitle>.+) arrives at (?<locationName>.+) tomorrow$'), body: /^$/ }],
  wallet_approver_granted: [{ key: 'walletApproverGranted', title: text('Wallet Approver access granted'), body: text('You can now review wallet withdrawals.') }],
  wallet_approver_revoked: [{ key: 'walletApproverRevoked', title: text('Wallet Approver access revoked'), body: text('Your Wallet Approver access has been revoked.') }],
  'user_management.clear_bio_restriction': [accountAction('bioRestrictionCleared', 'Bio restriction cleared', 'An administrator cleared your Bio restriction.')],
  'user_management.suspend': [accountAction('accountSuspended', 'Account suspended', 'Your account has been suspended.')],
  'user_management.unsuspend': [accountAction('accountReinstated', 'Account reinstated', 'Your account has been reinstated.')],
  'user_management.soft_delete': [accountAction('accountClosed', 'Account closed', 'Your account was closed by an administrator. Personal travel details and avatar remain recoverable for 20 days.')],
  'user_management.restore': [accountAction('accountRestored', 'Account restored', 'Your account was restored and verification progress must be completed again.')],
};

export const STORED_TEXT_KEYS = [...new Set(Object.values(RULES).flat().map((rule) => rule.key))];

export function localizeStoredText(
  notification: { type?: string; title: string; body: string },
  translate: (key: string, options?: Record<string, unknown>) => string,
): { title: string; body: string } | null {
  const candidates = (notification.type ? RULES[notification.type] : undefined)?.filter((rule) => rule.title.test(notification.title));
  if (!candidates?.length) return null;
  const rule = candidates.find((candidate) => candidate.body.test(notification.body)) ?? candidates[0];
  const titleParts = rule.title.exec(notification.title)?.groups ?? {};
  const body = notification.body ? rule.body.exec(notification.body) : null;
  return {
    title: translate(`notifications.events.${rule.key}.title`, titleParts),
    body: body ? translate(`notifications.events.${rule.key}.body`, { ...titleParts, ...body.groups }) : notification.body,
  };
}
