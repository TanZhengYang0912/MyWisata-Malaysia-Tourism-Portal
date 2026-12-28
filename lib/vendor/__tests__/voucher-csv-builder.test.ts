import { describe, expect, it } from 'vitest';
import enVendor from '@/app/i18n/locales/en/vendor.json';
import msVendor from '@/app/i18n/locales/ms/vendor.json';
import zhVendor from '@/app/i18n/locales/zh-CN/vendor.json';
import { buildVoucherCsv, previewVoucherCodes, validateVoucherCsvDrafts, voucherCsvHeaders, type VoucherCsvDraft } from '@/lib/vendor/voucher-csv-builder';
import { voucherRowIssueText } from '@/lib/vendor/voucher-row-issues';

const baseRow: VoucherCsvDraft = {
  code: '', name: 'Malaysia Welcome', voucherType: 'percent', discountValue: '15', minSpend: '30',
  maxUses: '100', perCustomerLimit: '1', validFrom: '2099-08-01T00:00', validUntil: '2099-08-31T23:59',
  outletId: '', productId: '', buyQuantity: '', freeQuantity: '', redemptionMode: 'online',
};

describe('voucher CSV builder', () => {
  it('creates a CSV with the API headers and normalized dates', () => {
    const csv = buildVoucherCsv([{ ...baseRow, name: 'Welcome, Malaysia', redemptionMode: 'in_store' }]);
    expect(csv).toContain('code,name,voucherType,redemptionMode,discountValue');
    expect(csv).toContain('"Welcome, Malaysia"');
    expect(voucherCsvHeaders).toContain('redemptionMode');
    expect(csv).toContain('in_store');
    // Shop dates are Malaysia time (UTC+8) on every machine, including a UTC CI runner.
    expect(csv).toContain('2099-07-31T16:00:00.000Z');
  });

  it('documents the redemption mode in every uploaded-file CSV template', () => {
    expect(enVendor.ui.vouchers.csvColumns).toContain('redemptionMode');
    expect(msVendor.ui.vouchers.csvColumns).toContain('redemptionMode');
    expect(zhVendor.ui.vouchers.csvColumns).toContain('redemptionMode');
  });

  it('validates BOGO product and quantity requirements before upload', () => {
    const errors = validateVoucherCsvDrafts([{ ...baseRow, voucherType: 'bogo', discountValue: '0' }]);
    expect(errors[0]).toEqual([{ field: 'productId', key: 'formErrors.bogoRequired' }]);
    expect(voucherRowIssueText(errors[0][0], (key) => key)).toBe('common:format.label formErrors.bogoRequired');
  });

  it('previews generated codes without changing explicit codes', () => {
    expect(previewVoucherCodes([
      { ...baseRow, code: '' },
      { ...baseRow, code: 'WELCOME50' },
      { ...baseRow, code: '' },
    ], 'TRAVEL')).toEqual({ generated: 2, sampleCodes: ['TRAVEL001', 'WELCOME50', 'TRAVEL002'] });
  });

  it('rejects CSV rows that violate the single-voucher creation limits', () => {
    const errors = validateVoucherCsvDrafts([{
      ...baseRow,
      minSpend: '-1',
      maxUses: '100001',
      perCustomerLimit: '1.5',
      redemptionMode: 'pickup' as VoucherCsvDraft['redemptionMode'],
    }]);

    expect(errors[0]).toEqual(expect.arrayContaining([
      { field: 'minSpend', key: 'formErrors.minNumber', values: { min: 0 } },
      { field: 'maxUses', key: 'formErrors.maxNumber', values: { max: 100000 } },
      { field: 'perCustomerLimit', key: 'formErrors.wholeNumber' },
      { field: 'redemptionMode', key: 'formErrors.choose' },
    ]));
  });

  it('asks for an outlet on every row only when one has to be chosen', () => {
    const rows = [baseRow, { ...baseRow, outletId: '11111111-1111-4111-8111-111111111111' }];
    expect(validateVoucherCsvDrafts(rows)).toEqual({});
    expect(validateVoucherCsvDrafts(rows, true)).toEqual({ 0: [{ field: 'outletId', key: 'voucher.csv.issues.outletMissing' }] });
  });
});
