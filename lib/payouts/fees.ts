export function payoutFeeSen(payout: unknown): number {
  if (typeof payout !== 'object' || payout === null) return 0;
  const candidate = payout as { fee?: unknown; balance_transaction?: unknown };
  const btFee = typeof candidate.balance_transaction === 'object' && candidate.balance_transaction !== null
    ? (candidate.balance_transaction as { fee?: unknown }).fee
    : undefined;
  if (typeof btFee === 'number' && Number.isSafeInteger(btFee) && btFee >= 0) return btFee;
  return typeof candidate.fee === 'number' && Number.isSafeInteger(candidate.fee) && candidate.fee >= 0
    ? candidate.fee
    : 0;
}
