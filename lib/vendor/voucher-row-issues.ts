import type { z } from 'zod';
import { formIssueKeys } from '@/lib/validation/form-messages';
import { voucherCreateSchema } from '@/lib/validation/vendor-schemas';

/** One thing to correct in an uploaded voucher row. `key` is a vendor translation, `field` the column it belongs to. */
export type VoucherRowIssue = { field: string | null; key: string; values?: Record<string, unknown> };

const FIELD_LABELS: Record<string, string> = {
  code: 'voucher.csv.code',
  name: 'voucher.csv.voucherName',
  voucherType: 'voucher.csv.type',
  redemptionMode: 'voucher.csv.redemptionMode',
  discountValue: 'voucher.csv.discountValue',
  minSpend: 'voucher.csv.minimumSpend',
  maxUses: 'voucher.csv.totalUses',
  perCustomerLimit: 'voucher.csv.perCustomer',
  validFrom: 'voucher.csv.validFrom',
  validUntil: 'voucher.csv.validUntil',
  outletId: 'voucher.csv.outlet',
  productId: 'voucher.csv.product',
  buyQuantity: 'voucher.csv.buy',
  freeQuantity: 'voucher.csv.free',
};

export function rowIssue(field: string | null, name: string): VoucherRowIssue {
  return { field, key: `voucher.csv.issues.${name}` };
}

/** Checks one row with the same limits as the voucher form, and refuses a voucher that has already ended. */
export function voucherRowIssues(input: z.input<typeof voucherCreateSchema>, now = Date.now()): VoucherRowIssue[] {
  const issues: VoucherRowIssue[] = formIssueKeys(voucherCreateSchema, input);
  if (input.validUntil && Date.parse(input.validUntil) <= now) issues.push(rowIssue('validUntil', 'datePast'));
  return issues;
}

export function voucherRowIssueText(issue: VoucherRowIssue, t: (key: string, values?: Record<string, unknown>) => string): string {
  const message = t(issue.key, issue.values);
  const label = issue.field ? FIELD_LABELS[issue.field] : undefined;
  return label ? `${t('common:format.label', { text: t(label) })} ${message}` : message;
}
