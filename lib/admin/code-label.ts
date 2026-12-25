import { humanizeCode } from '@/lib/wallet/transaction-display';

/** Admin screens show stored payment methods and statuses; never show the raw code. */
export function adminCodeLabel(t: (key: string, options?: Record<string, unknown>) => string, code: unknown): string {
  const value = typeof code === 'string' ? code.trim() : '';
  if (!value) return '—';
  const key = `codes.${value}`;
  const label = t(key);
  // A code without a translation comes back as the key itself.
  return label === key ? humanizeCode(value) : label;
}
