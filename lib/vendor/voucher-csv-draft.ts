import { validateVoucherCsvDrafts, type VoucherCsvDraft } from '@/lib/vendor/voucher-csv-builder';

export type VoucherCsvDraftDocument = {
  title: string;
  rows: VoucherCsvDraft[];
  autoGenerate: boolean;
  codePrefix: string;
};

export type VoucherCsvDraftSummary = {
  total: number;
  valid: number;
  errors: number;
  blankCodes: number;
};

export function normalizeVoucherCsvDraft(document: VoucherCsvDraftDocument): VoucherCsvDraftDocument {
  return {
    title: document.title.trim(),
    rows: document.rows.map((row) => ({ ...row, redemptionMode: row.redemptionMode ?? 'online', name: row.name.trim(), code: row.code.trim().toUpperCase() })),
    autoGenerate: Boolean(document.autoGenerate),
    codePrefix: document.codePrefix.trim().toUpperCase(),
  };
}

export function summarizeVoucherCsvDraft(document: VoucherCsvDraftDocument, requireOutlet = false): VoucherCsvDraftSummary {
  const errors = validateVoucherCsvDrafts(document.rows, requireOutlet);
  return {
    total: document.rows.length,
    valid: document.rows.length - Object.keys(errors).length,
    errors: Object.keys(errors).length,
    blankCodes: document.rows.filter((row) => !row.code.trim()).length,
  };
}

/** Returns the vendor translation key of the first thing that stops the preview. */
export function getVoucherCsvDraftBlockingError(document: VoucherCsvDraftDocument) {
  const rowErrors = validateVoucherCsvDrafts(document.rows);
  if (Object.keys(rowErrors).length) return 'voucher.csv.fixRows';
  const blankCodes = document.rows.some((row) => !row.code.trim());
  if (blankCodes && !document.autoGenerate) return 'voucher.csv.codeNeeded';
  if (blankCodes && !/^[A-Z0-9]{2,20}$/.test(document.codePrefix)) return 'voucher.csv.prefixNeeded';
  return null;
}

export function getVoucherCsvDraftStorageKey(vendorId: string, draftId: string) {
  return `voucher-csv-draft:${encodeURIComponent(vendorId)}:${encodeURIComponent(draftId)}`;
}
