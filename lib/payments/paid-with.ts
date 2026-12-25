/**
 * "Wallet and card" is chosen before paying. When the wallet covers everything the card is never charged,
 * so orders and receipts name what was really used.
 */
export function paidWith(method: string | null | undefined, payments: unknown): string | undefined {
  if (!method) return undefined;
  if (method !== 'wallet_split') return method;
  const rows = (Array.isArray(payments) ? payments : payments ? [payments] : []) as Array<{ amount?: number | string | null }>;
  return rows.length > 0 && rows.every((row) => Number(row.amount) === 0) ? 'wallet' : method;
}
