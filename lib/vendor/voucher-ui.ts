import { formatMYR } from "@/lib/i18n/format";

export interface VoucherDisplayInput {
  voucherType: string;
  discountValue: number | null | undefined;
  buyQuantity?: number | null;
  freeQuantity?: number | null;
}

export function voucherDiscountLabel(input: VoucherDisplayInput): string {
  if (input.voucherType === 'percent') return `${Number(input.discountValue ?? 0)}% off`;
  if (input.voucherType === 'fixed') return `${formatMYR(Number(input.discountValue ?? 0))} off`;
  if (input.voucherType === 'bogo' && input.buyQuantity && input.freeQuantity) {
    return `Buy ${input.buyQuantity} Get ${input.freeQuantity}`;
  }
  return 'Voucher offer';
}

export type VoucherConfirmationAction = 'activate' | 'deactivate';

export function voucherConfirmationCopy(input: {
  action: VoucherConfirmationAction;
  code?: string;
}): { title: string; description: string; confirmLabel: string; tone: 'primary' | 'danger' } {
  const code = input.code || 'this voucher';
  const activating = input.action === 'activate';
  return {
    title: `${activating ? 'Activate' : 'Deactivate'} ${code}?`,
    description: activating
      ? 'Customers can use this voucher after it is active and approved.'
      : 'Customers will no longer be able to use this voucher while it is inactive.',
    confirmLabel: `${activating ? 'Activate' : 'Deactivate'} voucher`,
    tone: activating ? 'primary' : 'danger',
  };
}
