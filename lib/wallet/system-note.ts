/**
 * Wallet lines written by the database carry a fixed English note. This maps them to a translation key
 * (`ui.wallet.systemNote.*`), so the seller reads them in their own language. Notes typed by staff are not listed.
 */
const SYSTEM_NOTE_KEYS: Record<string, string> = {
  'Vendor order settlement (held)': 'saleHeld',
  'Vendor settlement hold cleared': 'saleReleased',
  'Vendor settlement available after hold period': 'saleReleased',
  'Vendor settlement clawed back — order refunded': 'saleRefunded',
  'Vendor settlement reversed — order cancelled or refunded': 'saleRefunded',
  'Platform fee raised to cover referral payouts on this order': 'referralFee',
  'Platform fee floor released after a referral payout was cancelled': 'referralFeeReturned',
  'Withdrawal requested — pending admin approval': 'withdrawalRequested',
  'Withdrawal reserved — pending review': 'withdrawalRequested',
  'Withdrawal reserved — pending payout': 'withdrawalRequested',
  'Withdrawal cancelled — funds restored': 'withdrawalReturned',
  'Withdrawal payout failed — earnings returned': 'withdrawalReturned',
  'Reconciled payout as failed — earnings returned': 'withdrawalReturned',
  'Withdrawal payout completed': 'withdrawalPaid',
  'Reconciled payout as paid': 'withdrawalPaid',
};

export function walletSystemNoteKey(note: string | null | undefined): string | null {
  // This note also carries the number of days.
  if (note && /^Event promotion fee — \d+ day\(s\)$/.test(note)) return 'ui.wallet.systemNote.eventFee';
  return note && Object.hasOwn(SYSTEM_NOTE_KEYS, note) ? `ui.wallet.systemNote.${SYSTEM_NOTE_KEYS[note]}` : null;
}
