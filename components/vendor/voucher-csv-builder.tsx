'use client';

import { AddCircleIcon } from '@solar-icons/react/linear/add-circle';
import { CheckIcon } from '@solar-icons/react/linear/check';
import { CheckCircleIcon } from '@solar-icons/react/linear/check-circle';
import { CloseIcon } from '@solar-icons/react/linear/close';
import { CopyIcon } from '@solar-icons/react/linear/copy';
import { DangerCircleIcon } from '@solar-icons/react/linear/danger-circle';
import { DisketteIcon } from '@solar-icons/react/linear/diskette';
import { EyeIcon } from '@solar-icons/react/linear/eye';
import { RefreshIcon } from '@solar-icons/react/linear/refresh';
import { TrashBinTrashIcon } from '@solar-icons/react/linear/trash-bin-trash';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import { formatNumber } from '@/lib/i18n/format';
import { DEFAULT_LOCALE, isAppLocale, type AppLocale } from '@/lib/i18n/locale';
import { DEMO_VOUCHER_PREFIX } from '@/lib/i18n/invariant-tokens';
import { Button } from '@/components/ui/button';
import { Switch } from '@/components/ui/switch';
import {
  emptyVoucherCsvDraft,
  previewVoucherCodes,
  validateVoucherCsvDrafts,
  type VoucherCsvDraft,
} from '@/lib/vendor/voucher-csv-builder';
import {
  getVoucherCsvDraftBlockingError,
  normalizeVoucherCsvDraft,
  summarizeVoucherCsvDraft,
  type VoucherCsvDraftDocument,
} from '@/lib/vendor/voucher-csv-draft';
import { voucherRowIssueText, type VoucherRowIssue } from '@/lib/vendor/voucher-row-issues';
import { getMalaysiaDateTimeRangeDefaults } from '@/lib/datetime/date-input';
import { useAppDialog } from '@/components/providers/app-dialog';
import { requestErrorMessage } from '@/lib/request-error-message';

interface Option {
  id: string;
  name: string;
}

export interface VoucherCsvDraftRecord {
  id: string;
  title: string;
  document: VoucherCsvDraftDocument;
  draftVersion: number;
  updatedAt: string;
}

interface Props {
  open: boolean;
  outlets: Option[];
  products: Option[];
  isOutletManager?: boolean;
  assignedOutletIds?: string[];
  drafts: VoucherCsvDraftRecord[];
  initialDraft?: VoucherCsvDraftRecord | null;
  onLoadDraft: (id: string) => Promise<VoucherCsvDraftRecord | null>;
  onSaveDraft: (input: { id?: string; document: VoucherCsvDraftDocument; expectedDraftVersion?: number }) => Promise<VoucherCsvDraftRecord | null>;
  onDeleteDraft: (id: string) => Promise<boolean>;
  onBack: () => void;
  onUseCsv: (document: VoucherCsvDraftDocument, draftId?: string) => void;
}

// 15 spreadsheet columns summing to exactly 1882px (unclipped selects & datetimes).
const tableColumns = 'grid-cols-[52px_120px_216px_164px_162px_90px_90px_94px_94px_172px_172px_148px_148px_80px_80px]';
const cellInputClass =
  'h-11 w-full bg-transparent px-2.5 text-xs text-foreground outline-none transition-colors placeholder:text-muted-foreground/65 hover:bg-primary/[0.02] focus-visible:bg-[#F3F6FD] focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary/35 disabled:cursor-not-allowed disabled:bg-muted/45 disabled:text-muted-foreground dark:focus-visible:bg-primary/15';
const cellSelectClass =
  'h-11 w-full cursor-pointer bg-transparent pl-2.5 text-xs text-foreground outline-none transition-colors hover:bg-primary/[0.02] focus-visible:bg-[#F3F6FD] focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary/35 dark:focus-visible:bg-primary/15';
const mobileInputClass =
  'mt-1.5 h-10 w-full rounded-lg border border-[#D1D5DB] bg-card px-3 text-sm text-foreground outline-none transition-colors hover:border-[#9CA3AF] focus-visible:border-primary focus-visible:ring-2 focus-visible:ring-primary/15 disabled:bg-muted/50 disabled:text-muted-foreground dark:border-border';
const mobileSelectClass =
  'mt-1.5 h-10 w-full rounded-lg border border-[#D1D5DB] bg-card pl-3 text-sm text-foreground outline-none transition-colors hover:border-[#9CA3AF] focus-visible:border-primary focus-visible:ring-2 focus-visible:ring-primary/15 dark:border-border';
export const VOUCHER_CSV_AUTOSAVE_DELAY_MS = 8000;

function blankDocument(title: string): VoucherCsvDraftDocument {
  return { title, rows: [defaultVoucherCsvDraft()], autoGenerate: true, codePrefix: 'TRAVEL' };
}

function defaultVoucherCsvDraft(): VoucherCsvDraft {
  const defaults = getMalaysiaDateTimeRangeDefaults();
  return { ...emptyVoucherCsvDraft(), validFrom: defaults.from, validUntil: defaults.to };
}

/** A manager's only outlet is filled in; with several, an outlet that is not assigned any more has to be chosen again. */
function scopeDocument(document: VoucherCsvDraftDocument, isOutletManager: boolean, assignedOutletIds?: string[]) {
  if (!isOutletManager || !assignedOutletIds?.length) return document;
  const onlyOutletId = assignedOutletIds.length === 1 ? assignedOutletIds[0] : null;
  return { ...document, rows: document.rows.map((row) => ({ ...row, outletId: onlyOutletId ?? (assignedOutletIds.includes(row.outletId) ? row.outletId : '') })) };
}

function formatSavedAt(value: string | undefined, locale: AppLocale, translate: TFunction) {
  if (!value) return translate('voucher.csv.notSaved');
  const time = new Intl.DateTimeFormat(locale, { hour: '2-digit', minute: '2-digit' }).format(new Date(value));
  return translate('voucher.csv.savedAt', { time });
}

export default function VoucherCsvBuilder({
  open,
  outlets,
  products,
  isOutletManager = false,
  assignedOutletIds,
  drafts,
  initialDraft,
  onLoadDraft,
  onSaveDraft,
  onDeleteDraft,
  onBack,
  onUseCsv,
}: Props) {
  const { t, i18n } = useTranslation('vendor');
  const locale = isAppLocale(i18n.resolvedLanguage) ? i18n.resolvedLanguage : DEFAULT_LOCALE;
  const choosesOutlet = isOutletManager && (assignedOutletIds?.length ?? 0) > 1;
  const assignedOutlet = outlets.find((outlet) => outlet.id === assignedOutletIds?.[0]);
  const [document, setDocument] = useState<VoucherCsvDraftDocument>(() =>
    scopeDocument(initialDraft?.document || blankDocument(t('voucher.csv.untitledBatch')), isOutletManager, assignedOutletIds),
  );
  const [draftId, setDraftId] = useState(initialDraft?.id);
  const [draftVersion, setDraftVersion] = useState(initialDraft?.draftVersion);
  const [savedAt, setSavedAt] = useState(initialDraft?.updatedAt);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [loadingDraft, setLoadingDraft] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const { confirm } = useAppDialog();
  const [selectedRows, setSelectedRows] = useState<number[]>([]);
  const [rowErrors, setRowErrors] = useState<Record<number, VoucherRowIssue[]>>({});
  const [previewOpen, setPreviewOpen] = useState(false);

  const summary = useMemo(() => summarizeVoucherCsvDraft(document, choosesOutlet), [choosesOutlet, document]);
  const liveErrors = useMemo(() => validateVoucherCsvDrafts(document.rows, choosesOutlet), [choosesOutlet, document.rows]);
  const codePreview = useMemo(() => {
    if (!document.autoGenerate || !document.codePrefix || summary.blankCodes === 0) return null;
    try {
      return previewVoucherCodes(document.rows, document.codePrefix);
    } catch {
      return null;
    }
  }, [document, summary.blankCodes]);

  const updateDocument = useCallback(
    (update: (current: VoucherCsvDraftDocument) => VoucherCsvDraftDocument) => {
      setDocument((current) => scopeDocument(update(current), isOutletManager, assignedOutletIds));
      setDirty(true);
      setMessage('');
    },
    [assignedOutletIds, isOutletManager],
  );

  function updateRow(index: number, field: keyof VoucherCsvDraft, value: string) {
    updateDocument((current) => ({
      ...current,
      rows: current.rows.map((row, rowIndex) => (rowIndex === index ? { ...row, [field]: value } : row)),
    }));
    setRowErrors((current) => {
      const next = { ...current };
      delete next[index];
      return next;
    });
  }

  function addRow(copyFrom?: VoucherCsvDraft) {
    updateDocument((current) => ({
      ...current,
      rows: [...current.rows, copyFrom ? { ...copyFrom, code: '' } : defaultVoucherCsvDraft()],
    }));
  }

  function removeRows(indexes: number[]) {
    if (!indexes.length || document.rows.length <= 1) return;
    const removeSet = new Set(indexes);
    updateDocument((current) => ({
      ...current,
      rows: current.rows.filter((_, index) => !removeSet.has(index)),
    }));
    setSelectedRows([]);
    setRowErrors({});
  }

  async function loadDraft(id: string) {
    setLoadingDraft(true);
    setError('');
    try {
      const loaded = await onLoadDraft(id);
      if (!loaded) return;
      setDocument(scopeDocument(loaded.document, isOutletManager, assignedOutletIds));
      setDraftId(loaded.id);
      setDraftVersion(loaded.draftVersion);
      setSavedAt(loaded.updatedAt);
      setDirty(false);
      setSelectedRows([]);
      setRowErrors({});
      setMessage(t('voucher.csv.draftLoaded'));
    } catch (reason) {
      setError(requestErrorMessage(reason, t('voucher.csv.loadFailed')));
    } finally {
      setLoadingDraft(false);
    }
  }

  const saveDraft = useCallback(
    async (exitAfterSave = false) => {
      setSaving(true);
      setError('');
      try {
        const saved = await onSaveDraft({
          id: draftId,
          document: normalizeVoucherCsvDraft(scopeDocument(document, isOutletManager, assignedOutletIds)),
          expectedDraftVersion: draftVersion,
        });
        if (!saved) return false;
        setDocument(scopeDocument(saved.document, isOutletManager, assignedOutletIds));
        setDraftId(saved.id);
        setDraftVersion(saved.draftVersion);
        setSavedAt(saved.updatedAt);
        setDirty(false);
        setMessage(t('voucher.csv.draftSaved'));
        if (exitAfterSave) onBack();
        return true;
      } catch (reason) {
        setError(requestErrorMessage(reason, t('voucher.csv.saveFailed')));
        return false;
      } finally {
        setSaving(false);
      }
    },
    [assignedOutletIds, document, draftId, draftVersion, isOutletManager, onBack, onSaveDraft, t],
  );

  const closeBuilder = useCallback(async () => {
    if (dirty && !(await confirm(t('voucher.csv.leaveUnsavedConfirm')))) return;
    onBack();
  }, [confirm, dirty, onBack, t]);

  useEffect(() => {
    if (!open || !dirty || saving || previewOpen) return;
    const timeout = window.setTimeout(() => {
      void saveDraft();
    }, VOUCHER_CSV_AUTOSAVE_DELAY_MS);
    return () => window.clearTimeout(timeout);
  }, [dirty, open, previewOpen, saveDraft, saving]);

  useEffect(() => {
    if (!open) return;
    const previousOverflow = window.document.body.style.overflow;
    window.document.body.style.overflow = 'hidden';
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      if (previewOpen) {
        setPreviewOpen(false);
      } else {
        void closeBuilder();
      }
    }
    window.document.addEventListener('keydown', handleKeyDown);
    return () => {
      window.document.body.style.overflow = previousOverflow;
      window.document.removeEventListener('keydown', handleKeyDown);
    };
  }, [closeBuilder, open, previewOpen]);

  function requestPreview() {
    const nextErrors = validateVoucherCsvDrafts(document.rows, choosesOutlet);
    if (Object.keys(nextErrors).length) {
      setRowErrors(nextErrors);
      setError(t('voucher.csv.fixRows'));
      return;
    }
    const blockingError = getVoucherCsvDraftBlockingError(document);
    if (blockingError) {
      setError(t(blockingError));
      return;
    }
    setRowErrors({});
    setError('');
    setPreviewOpen(true);
  }

  async function discardDraft() {
    if (!draftId || !(await confirm(t('voucher.csv.discardConfirm')))) return;
    if (await onDeleteDraft(draftId)) {
      setDocument(scopeDocument(blankDocument(t('voucher.csv.untitledBatch')), isOutletManager, assignedOutletIds));
      setDraftId(undefined);
      setDraftVersion(undefined);
      setSavedAt(undefined);
      setDirty(true);
      setMessage(t('voucher.csv.draftDiscarded'));
    }
  }

  function renderSelectOptions(options: Option[], emptyLabel: string) {
    return (
      <>
        <option value="">{emptyLabel}</option>
        {options.map((option) => (
          <option key={option.id} value={option.id}>
            {option.name}
          </option>
        ))}
      </>
    );
  }

  function rowStatus(index: number) {
    if (rowErrors[index]?.length) {
      return (
        <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-rose-600 dark:text-rose-300">
          <DangerCircleIcon size={13} /> {t('voucher.csv.fixRow')}
        </span>
      );
    }
    if (!liveErrors[index]?.length) {
      return (
        <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-600 dark:text-emerald-300">
          <CheckCircleIcon size={13} /> {t('voucher.csv.ready')}
        </span>
      );
    }
    return null;
  }

  function renderMobileRow(row: VoucherCsvDraft, index: number) {
    const errors = rowErrors[index] || [];
    const statusBadge = rowStatus(index);
    return (
      <article
        key={`mobile-${index}`}
        className={`rounded-2xl border bg-card p-4 dark:border-border ${errors.length ? 'border-rose-300 dark:border-rose-500/40' : 'border-[#E2E6F0]'}`}
      >
        <div className="flex items-start justify-between gap-3">
          <div>
            <p className="text-xs font-semibold text-primary">{t('voucher.csv.voucherNumber', { number: index + 1 })}</p>
            {statusBadge && <div className="mt-1">{statusBadge}</div>}
          </div>
          <input
            type="checkbox"
            checked={selectedRows.includes(index)}
            onChange={() =>
              setSelectedRows((current) =>
                current.includes(index) ? current.filter((item) => item !== index) : [...current, index],
              )
            }
            aria-label={t('voucher.csv.selectVoucher', { number: index + 1 })}
          />
        </div>
        <div className="mt-4 grid gap-3 sm:grid-cols-2">
          <label className="text-xs font-semibold text-foreground sm:col-span-2">
            {t('voucher.csv.voucherName')} *
            <input
              value={row.name}
              onChange={(event) => updateRow(index, 'name', event.target.value)}
              placeholder={t('voucher.csv.exampleVoucher')}
              className={mobileInputClass}
            />
          </label>
          <label className="text-xs font-semibold text-foreground">
            {t('voucher.csv.code')}
            <input
              value={row.code}
              onChange={(event) =>
                updateRow(index, 'code', event.target.value.toUpperCase().replace(/[^A-Z0-9_-]/g, '').slice(0, 50))
              }
              placeholder={t('voucher.csv.autoGenerated')}
              className={`${mobileInputClass} font-mono uppercase`}
            />
          </label>
          <label className="text-xs font-semibold text-foreground">
            {t('voucher.csv.type')}
            <select
              value={row.voucherType}
              onChange={(event) => updateRow(index, 'voucherType', event.target.value as VoucherCsvDraft['voucherType'])}
              className={mobileSelectClass}
            >
              <option value="fixed">{t('voucher.form.fixedAmount')}</option>
              <option value="percent">{t('voucher.form.percentage')}</option>
              <option value="bogo">{t('voucher.form.buyOneGetOne')}</option>
            </select>
          </label>
          <label className="text-xs font-semibold text-foreground">
            {t('voucher.csv.redemptionMode')}
            <select
              value={row.redemptionMode ?? 'online'}
              onChange={(event) =>
                updateRow(index, 'redemptionMode', event.target.value as NonNullable<VoucherCsvDraft['redemptionMode']>)
              }
              className={mobileSelectClass}
            >
              <option value="online">{t('voucher.form.onlineCheckout')}</option>
              <option value="both">{t('voucher.form.onlineOrInStore')}</option>
              <option value="in_store">{t('voucher.form.inStoreOnly')}</option>
            </select>
          </label>
          {row.voucherType !== 'bogo' && (
            <label className="text-xs font-semibold text-foreground">
              {t('voucher.csv.discountValue')} *
              <input
                value={row.discountValue}
                onChange={(event) => updateRow(index, 'discountValue', event.target.value)}
                type="number"
                min="0.01"
                step="0.01"
                placeholder="10"
                className={`${mobileInputClass} tabular-nums`}
              />
            </label>
          )}
          <label className="text-xs font-semibold text-foreground">
            {t('voucher.csv.minimumSpend')}
            <input
              value={row.minSpend}
              onChange={(event) => updateRow(index, 'minSpend', event.target.value)}
              type="number"
              min="0"
              step="0.01"
              className={`${mobileInputClass} tabular-nums`}
            />
          </label>
          <label className="text-xs font-semibold text-foreground">
            {t('voucher.csv.totalUses')}
            <input
              value={row.maxUses}
              onChange={(event) => updateRow(index, 'maxUses', event.target.value)}
              type="number"
              min="1"
              placeholder={t('voucher.csv.unlimited')}
              className={`${mobileInputClass} tabular-nums`}
            />
          </label>
          <label className="text-xs font-semibold text-foreground">
            {t('voucher.csv.perCustomer')}
            <input
              value={row.perCustomerLimit}
              onChange={(event) => updateRow(index, 'perCustomerLimit', event.target.value)}
              type="number"
              min="1"
              placeholder={t('voucher.csv.unlimited')}
              className={`${mobileInputClass} tabular-nums`}
            />
          </label>
          <label className="text-xs font-semibold text-foreground">
            {t('voucher.csv.validFrom')}
            <input
              value={row.validFrom}
              onChange={(event) => updateRow(index, 'validFrom', event.target.value)}
              type="datetime-local"
              className={`${mobileInputClass} tabular-nums`}
            />
          </label>
          <label className="text-xs font-semibold text-foreground">
            {t('voucher.csv.validUntil')}
            <input
              value={row.validUntil}
              min={row.validFrom || undefined}
              onChange={(event) => updateRow(index, 'validUntil', event.target.value)}
              type="datetime-local"
              className={`${mobileInputClass} tabular-nums`}
            />
          </label>
          <label className="text-xs font-semibold text-foreground">
            {t('voucher.csv.outlet')}
            {isOutletManager && !choosesOutlet ? (
              <span className={`${mobileInputClass} flex items-center bg-muted/45 text-muted-foreground`}>
                {assignedOutlet?.name || t('voucher.form.assignedOutlet')}
              </span>
            ) : (
              <select
                value={row.outletId}
                onChange={(event) => updateRow(index, 'outletId', event.target.value)}
                className={mobileSelectClass}
              >
                {renderSelectOptions(outlets, t(choosesOutlet ? 'voucher.form.chooseOutlet' : 'voucher.csv.allOutlets'))}
              </select>
            )}
          </label>
          <label className="text-xs font-semibold text-foreground">
            {t('voucher.csv.product')}
            <select
              value={row.productId}
              onChange={(event) => updateRow(index, 'productId', event.target.value)}
              className={mobileSelectClass}
            >
              {renderSelectOptions(products, t('voucher.csv.allProducts'))}
            </select>
          </label>
          {row.voucherType === 'bogo' && (
            <>
              <label className="text-xs font-semibold text-foreground">
                {t('voucher.csv.buy')} *
                <input
                  value={row.buyQuantity}
                  onChange={(event) => updateRow(index, 'buyQuantity', event.target.value)}
                  type="number"
                  min="1"
                  step="1"
                  className={`${mobileInputClass} tabular-nums`}
                />
              </label>
              <label className="text-xs font-semibold text-foreground">
                {t('voucher.csv.free')} *
                <input
                  value={row.freeQuantity}
                  onChange={(event) => updateRow(index, 'freeQuantity', event.target.value)}
                  type="number"
                  min="1"
                  step="1"
                  className={`${mobileInputClass} tabular-nums`}
                />
              </label>
            </>
          )}
        </div>
        {errors.length > 0 && (
          <div
            role="alert"
            className="mt-3 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-200"
          >
            {errors.join(' ')}
          </div>
        )}
      </article>
    );
  }

  if (!open) return null;

  return (
    <div
      className="vp-scrim-in fixed inset-0 z-[70] flex items-center justify-center bg-slate-950/35 p-3 backdrop-blur-[2px] sm:p-5 dark:bg-black/60"
      onClick={() => {
        if (!previewOpen) void closeBuilder();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="voucher-csv-builder-title"
        data-vp-solid-surface="true"
        className="vp-sheet-up-in relative flex min-w-0 max-h-[96vh] w-[96vw] !max-w-[1800px] flex-col overflow-hidden rounded-[24px] border border-border bg-card shadow-[0_24px_64px_-18px_rgba(15,23,42,0.22)] dark:shadow-2xl"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="min-w-0 border-b border-border px-5 py-4 sm:px-6 sm:py-5">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="min-w-0">
              <h2 id="voucher-csv-builder-title" className="text-xl font-bold tracking-[-0.015em] text-foreground">
                {t('voucher.csv.title')}
              </h2>
              <p className="mt-1 max-w-3xl text-sm leading-5 text-muted-foreground">{t('voucher.csv.description')}</p>
            </div>
            <div className="flex items-center gap-2.5 text-xs">
              <span
                className={
                  dirty
                    ? 'inline-flex items-center gap-1.5 font-medium text-muted-foreground'
                    : 'inline-flex items-center gap-1 font-medium text-emerald-700 dark:text-emerald-300'
                }
              >
                {dirty ? (
                  <>
                    <span className="size-1.5 rounded-full bg-primary/50" aria-hidden="true" />
                    {t('voucher.csv.unsavedChanges')}
                  </>
                ) : (
                  <>
                    <CheckIcon size={13} aria-hidden="true" />
                    {formatSavedAt(savedAt, locale, t)}
                  </>
                )}
              </span>
              <span className="rounded-full bg-[#F1F3F9] px-2.5 py-1 font-semibold tabular-nums text-foreground dark:bg-secondary">
                {t('voucher.csv.rows', { count: formatNumber(summary.total, locale) })}
              </span>
              <button
                type="button"
                onClick={() => void closeBuilder()}
                className="group inline-flex size-9 shrink-0 cursor-pointer items-center justify-center rounded-full border border-input bg-card text-muted-foreground shadow-[0_1px_2px_rgba(15,23,42,0.03)] transition-[background-color,border-color,color,transform] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] hover:border-border hover:bg-muted hover:text-primary active:scale-[0.95] motion-reduce:transform-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring dark:border-border dark:bg-secondary dark:shadow-none dark:hover:text-foreground"
                aria-label={t('actions.close')}
              >
                <CloseIcon size={17} className="transition-transform duration-150 group-hover:rotate-90 motion-reduce:transform-none" />
              </button>
            </div>
          </div>

          <div className="mt-4 flex flex-wrap items-center gap-3">
            <input
              value={document.title}
              onChange={(event) => updateDocument((current) => ({ ...current, title: event.target.value }))}
              placeholder={t('voucher.csv.campaignName')}
              className="h-9 w-full rounded-lg border border-[#D1D5DB] bg-card px-3 text-sm font-semibold text-foreground outline-none transition-colors hover:border-[#9CA3AF] focus-visible:border-primary focus-visible:ring-2 focus-visible:ring-primary/15 sm:w-64 dark:border-border"
              aria-label={t('voucher.csv.draftName')}
            />
            {drafts.length > 0 && (
              <label className="relative">
                <span className="sr-only">{t('voucher.csv.openSavedDraft')}</span>
                <select
                  disabled={loadingDraft}
                  value={draftId || ''}
                  onChange={(event) => {
                    if (event.target.value) void loadDraft(event.target.value);
                  }}
                  className="h-9 rounded-lg border border-[#D1D5DB] bg-card pl-3 text-xs font-semibold text-foreground outline-none transition-colors hover:border-[#9CA3AF] focus-visible:border-primary focus-visible:ring-2 focus-visible:ring-primary/15 dark:border-border"
                >
                  <option value="">{t('voucher.csv.openDraft')}</option>
                  {drafts.map((draft) => (
                    <option key={draft.id} value={draft.id}>
                      {draft.title} · {formatSavedAt(draft.updatedAt, locale, t)}
                    </option>
                  ))}
                </select>
              </label>
            )}

            <div className="flex flex-wrap items-center gap-3 sm:ml-auto">
              <div className="inline-flex items-center gap-2.5 text-xs font-semibold text-foreground">
                <Switch
                  checked={document.autoGenerate}
                  onCheckedChange={(checked) => updateDocument((current) => ({ ...current, autoGenerate: checked }))}
                  aria-label={t('voucher.csv.generateBlankCodes')}
                />
                <span>{t('voucher.csv.generateBlankCodes')}</span>
              </div>
              {document.autoGenerate && (
                <label className="inline-flex items-center gap-2 text-xs font-semibold text-foreground">
                  <span className="text-muted-foreground">{t('voucher.csv.prefix')}</span>
                  <input
                    value={document.codePrefix}
                    onChange={(event) =>
                      updateDocument((current) => ({
                        ...current,
                        codePrefix: event.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 20),
                      }))
                    }
                    className="h-9 w-28 rounded-lg border border-[#D1D5DB] bg-card px-2.5 font-mono text-xs font-medium uppercase text-foreground outline-none transition-colors hover:border-[#9CA3AF] focus-visible:border-primary focus-visible:ring-2 focus-visible:ring-primary/15 dark:border-border"
                    placeholder={DEMO_VOUCHER_PREFIX}
                  />
                </label>
              )}
            </div>
          </div>
        </div>

        {error && (
          <div
            role="alert"
            className="mx-5 mt-4 flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-sm text-rose-700 sm:mx-6 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-200"
          >
            <DangerCircleIcon size={16} className="mt-0.5 shrink-0" />
            {error}
          </div>
        )}
        {message && (
          <div className="mx-5 mt-4 flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-sm text-emerald-700 sm:mx-6 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-200">
            <CheckCircleIcon size={16} className="shrink-0" />
            {message}
          </div>
        )}

        <div className="min-w-0 flex-1 overflow-y-auto px-5 py-4 sm:px-6">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
              <p className="text-xs tabular-nums text-muted-foreground">
                <span className="font-semibold text-foreground">{t('voucher.csv.readyCount', { count: formatNumber(summary.valid, locale) })}</span>
                {' · '}
                <span className={summary.errors ? 'font-semibold text-rose-600 dark:text-rose-300' : ''}>
                  {t('voucher.csv.attentionCount', { count: formatNumber(summary.errors, locale) })}
                </span>
                {' · '}
                {t('voucher.csv.blankCodesCount', { count: formatNumber(summary.blankCodes, locale) })}
              </p>
              <p className="hidden text-[11px] text-muted-foreground/80 md:block">{t('voucher.csv.scrollFields')}</p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Button type="button" variant="outline" size="sm" onClick={() => addRow()}>
                <AddCircleIcon size={14} /> {t('voucher.csv.addRow')}
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={!selectedRows.length}
                onClick={() => addRow(document.rows[selectedRows[0]])}
              >
                <CopyIcon size={14} /> {t('voucher.csv.duplicate')}
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={!selectedRows.length || document.rows.length <= 1}
                onClick={() => removeRows(selectedRows)}
              >
                <TrashBinTrashIcon size={14} /> {t('voucher.csv.delete')}
              </Button>
            </div>
          </div>

          <div
            className="hidden overflow-hidden rounded-xl border border-[#DCE1EE] bg-card dark:border-border md:block"
            role="region"
            aria-label={t('voucher.csv.spreadsheet')}
          >
            <div className="overflow-x-auto" tabIndex={0}>
              <div
                className={`grid min-w-[1882px] ${tableColumns} divide-x divide-[#E8ECF4] border-b border-[#DCE1EE] bg-[#F8F9FC] text-[11px] font-semibold text-slate-500 dark:divide-border dark:border-border dark:bg-muted/80 dark:text-muted-foreground`}
              >
                <span className="sticky left-0 z-20 flex items-center bg-[#F8F9FC] px-2.5 py-2.5 dark:bg-muted/80">#</span>
                <span className="sticky left-[52px] z-20 flex items-center bg-[#F8F9FC] px-2.5 py-2.5 dark:bg-muted/80">{t('voucher.csv.code')}</span>
                <span className="sticky left-[172px] z-20 flex items-center border-r border-[#DCE1EE] bg-[#F8F9FC] px-2.5 py-2.5 shadow-[4px_0_10px_-6px_rgba(15,23,42,0.12)] dark:border-border dark:bg-muted/80">
                  {t('voucher.csv.voucherName')} *
                </span>
                <span className="flex items-center px-2.5 py-2.5">{t('voucher.csv.type')}</span>
                <span className="flex items-center px-2.5 py-2.5">{t('voucher.csv.redemptionMode')}</span>
                <span className="flex items-center px-2.5 py-2.5">{t('voucher.csv.value')} *</span>
                <span className="flex items-center px-2.5 py-2.5">{t('voucher.csv.minimumSpend')}</span>
                <span className="flex items-center px-2.5 py-2.5">{t('voucher.csv.totalUses')}</span>
                <span className="flex items-center px-2.5 py-2.5">{t('voucher.csv.perCustomer')}</span>
                <span className="flex items-center px-2.5 py-2.5">{t('voucher.csv.validFrom')}</span>
                <span className="flex items-center px-2.5 py-2.5">{t('voucher.csv.validUntil')}</span>
                <span className="flex items-center px-2.5 py-2.5">{t('voucher.csv.outlet')}</span>
                <span className="flex items-center px-2.5 py-2.5">{t('voucher.csv.product')}</span>
                <span className="flex items-center px-2.5 py-2.5">{t('voucher.csv.buy')}</span>
                <span className="flex items-center px-2.5 py-2.5">{t('voucher.csv.free')}</span>
              </div>

              {document.rows.map((row, index) => {
                const hasSubmittedError = Boolean(rowErrors[index]?.length);
                const isRowReady = !hasSubmittedError && !liveErrors[index]?.length;
                const rowBg = hasSubmittedError ? 'bg-rose-50/45 dark:bg-rose-500/10' : 'bg-card';
                const stickyBg = hasSubmittedError ? 'bg-[#FFF5F6] dark:bg-[#24141B]' : 'bg-card';
                return (
                  <div key={index} className={`border-b border-[#ECEFF6] last:border-b-0 dark:border-border ${rowBg}`}>
                    <div className={`grid min-w-[1882px] ${tableColumns} divide-x divide-[#ECEFF6] dark:divide-border`}>
                      <div className={`sticky left-0 z-10 flex items-center gap-1.5 px-2.5 ${stickyBg}`}>
                        <input
                          type="checkbox"
                          checked={selectedRows.includes(index)}
                          onChange={() =>
                            setSelectedRows((current) =>
                              current.includes(index) ? current.filter((item) => item !== index) : [...current, index],
                            )
                          }
                          aria-label={t('voucher.csv.selectRow', { number: index + 1 })}
                        />
                        <span className="text-xs font-semibold tabular-nums text-muted-foreground">{index + 1}</span>
                      </div>

                      <div className={`sticky left-[52px] z-10 ${stickyBg}`}>
                        <input
                          value={row.code}
                          onChange={(event) =>
                            updateRow(index, 'code', event.target.value.toUpperCase().replace(/[^A-Z0-9_-]/g, '').slice(0, 50))
                          }
                          placeholder={t('voucher.csv.auto')}
                          className={`${cellInputClass} font-mono uppercase`}
                        />
                      </div>

                      <div
                        className={`sticky left-[172px] z-10 flex items-center border-r border-[#DCE1EE] shadow-[4px_0_10px_-6px_rgba(15,23,42,0.12)] dark:border-border ${stickyBg}`}
                      >
                        <input
                          value={row.name}
                          onChange={(event) => updateRow(index, 'name', event.target.value)}
                          placeholder={t('voucher.csv.exampleVoucher')}
                          className={cellInputClass}
                        />
                        {isRowReady && (
                          <span
                            title={t('voucher.csv.ready')}
                            aria-label={t('voucher.csv.ready')}
                            className="mr-2 inline-flex shrink-0 text-emerald-600 dark:text-emerald-300"
                          >
                            <CheckCircleIcon size={14} />
                          </span>
                        )}
                      </div>

                      <select
                        value={row.voucherType}
                        onChange={(event) =>
                          updateRow(index, 'voucherType', event.target.value as VoucherCsvDraft['voucherType'])
                        }
                        className={cellSelectClass}
                      >
                        <option value="fixed">{t('voucher.form.fixedAmount')}</option>
                        <option value="percent">{t('voucher.form.percentage')}</option>
                        <option value="bogo">{t('voucher.form.buyOneGetOneShort')}</option>
                      </select>

                      <select
                        aria-label={t('voucher.csv.redemptionMode')}
                        value={row.redemptionMode ?? 'online'}
                        onChange={(event) =>
                          updateRow(
                            index,
                            'redemptionMode',
                            event.target.value as NonNullable<VoucherCsvDraft['redemptionMode']>,
                          )
                        }
                        className={cellSelectClass}
                      >
                        <option value="online">{t('voucher.form.onlineCheckout')}</option>
                        <option value="both">{t('voucher.form.onlineOrInStore')}</option>
                        <option value="in_store">{t('voucher.form.inStoreOnly')}</option>
                      </select>

                      <input
                        value={row.discountValue}
                        onChange={(event) => updateRow(index, 'discountValue', event.target.value)}
                        disabled={row.voucherType === 'bogo'}
                        type="number"
                        min="0.01"
                        step="0.01"
                        placeholder={
                          row.voucherType === 'percent' ? '15%' : row.voucherType === 'bogo' ? t('voucher.csv.auto') : '10'
                        }
                        className={`${cellInputClass} tabular-nums`}
                      />

                      <input
                        value={row.minSpend}
                        onChange={(event) => updateRow(index, 'minSpend', event.target.value)}
                        type="number"
                        min="0"
                        step="0.01"
                        className={`${cellInputClass} tabular-nums`}
                      />

                      <input
                        value={row.maxUses}
                        onChange={(event) => updateRow(index, 'maxUses', event.target.value)}
                        type="number"
                        min="1"
                        placeholder={t('voucher.csv.unlimited')}
                        className={`${cellInputClass} tabular-nums`}
                      />

                      <input
                        value={row.perCustomerLimit}
                        onChange={(event) => updateRow(index, 'perCustomerLimit', event.target.value)}
                        type="number"
                        min="1"
                        placeholder={t('voucher.csv.unlimited')}
                        className={`${cellInputClass} tabular-nums`}
                      />

                      <input
                        value={row.validFrom}
                        onChange={(event) => updateRow(index, 'validFrom', event.target.value)}
                        type="datetime-local"
                        className={`${cellInputClass} tabular-nums`}
                      />

                      <input
                        value={row.validUntil}
                        min={row.validFrom || undefined}
                        onChange={(event) => updateRow(index, 'validUntil', event.target.value)}
                        type="datetime-local"
                        className={`${cellInputClass} tabular-nums`}
                      />

                      {isOutletManager && !choosesOutlet ? (
                        <div className="flex h-11 items-center truncate bg-muted/35 px-2.5 text-xs text-muted-foreground">
                          {assignedOutlet?.name || t('voucher.form.assignedOutlet')}
                        </div>
                      ) : (
                        <select
                          value={row.outletId}
                          onChange={(event) => updateRow(index, 'outletId', event.target.value)}
                          className={cellSelectClass}
                        >
                          {renderSelectOptions(outlets, t(choosesOutlet ? 'voucher.form.chooseOutlet' : 'voucher.csv.allOutlets'))}
                        </select>
                      )}

                      <select
                        value={row.productId}
                        onChange={(event) => updateRow(index, 'productId', event.target.value)}
                        className={cellSelectClass}
                      >
                        {renderSelectOptions(products, t('voucher.csv.allProducts'))}
                      </select>

                      <input
                        value={row.buyQuantity}
                        onChange={(event) => updateRow(index, 'buyQuantity', event.target.value)}
                        disabled={row.voucherType !== 'bogo'}
                        type="number"
                        min="1"
                        className={`${cellInputClass} tabular-nums`}
                      />

                      <input
                        value={row.freeQuantity}
                        onChange={(event) => updateRow(index, 'freeQuantity', event.target.value)}
                        disabled={row.voucherType !== 'bogo'}
                        type="number"
                        min="1"
                        className={`${cellInputClass} tabular-nums`}
                      />
                    </div>

                    {hasSubmittedError && (
                      <div
                        role="alert"
                        className="sticky left-0 flex items-center gap-1.5 border-t border-rose-200/70 bg-rose-50/75 px-3 py-1.5 text-[11px] font-medium text-rose-700 dark:border-rose-500/25 dark:bg-rose-500/15 dark:text-rose-200"
                      >
                        <DangerCircleIcon size={13} className="shrink-0" />
                        <span>{rowErrors[index].map((issue) => voucherRowIssueText(issue, t)).join(' ')}</span>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>

            <button
              type="button"
              onClick={() => addRow()}
              className="flex w-full cursor-pointer items-center gap-2 border-t border-[#E2E6F0] bg-[#FAFBFD] px-3.5 py-2.5 text-xs font-semibold text-primary transition-colors hover:bg-[#F2F5FC] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring dark:border-border dark:bg-muted/30 dark:hover:bg-muted/50"
            >
              <AddCircleIcon size={15} /> {t('voucher.csv.addAnotherRow')}
            </button>
          </div>

          <div className="space-y-3 md:hidden">
            {document.rows.map(renderMobileRow)}
            <Button type="button" variant="outline" onClick={() => addRow()} className="w-full justify-center">
              <AddCircleIcon size={15} /> {t('voucher.csv.addAnotherRow')}
            </Button>
          </div>
        </div>

        <div className="min-w-0 flex flex-wrap items-center gap-2 border-t border-border bg-card px-5 py-4 sm:px-6">
          <Button type="button" variant="outline" onClick={() => void closeBuilder()}>
            {t('actions.back')}
          </Button>
          {draftId && (
            <Button
              type="button"
              variant="ghost"
              className="text-rose-600 hover:bg-rose-50 hover:text-rose-700 dark:text-rose-300 dark:hover:bg-rose-500/10 dark:hover:text-rose-200"
              disabled={saving}
              onClick={() => void discardDraft()}
            >
              {t('voucher.csv.discardDraft')}
            </Button>
          )}
          <span className="ml-auto text-xs text-muted-foreground">
            {saving ? (
              <>
                <RefreshIcon size={13} className="mr-1 inline animate-spin" />
                {t('actions.saving')}
              </>
            ) : dirty ? (
              t('voucher.csv.autosaveNotice')
            ) : (
              formatSavedAt(savedAt, locale, t)
            )}
          </span>
          <Button type="button" variant="outline" disabled={saving || !dirty} onClick={() => void saveDraft()}>
            <DisketteIcon size={15} /> {saving ? t('actions.saving') : t('actions.saveDraft')}
          </Button>
          <Button type="button" variant="outline" disabled={saving || !dirty} onClick={() => void saveDraft(true)}>
            {t('actions.saveAndExit')}
          </Button>
          <Button type="button" onClick={requestPreview} disabled={saving || loadingDraft}>
            <EyeIcon size={15} /> {t('actions.previewUpload')}
          </Button>
        </div>

        {previewOpen && (
          <div
            className="vp-scrim-in absolute inset-0 z-30 flex items-center justify-center bg-slate-950/35 p-4 backdrop-blur-[2px] dark:bg-black/60"
            onClick={() => setPreviewOpen(false)}
          >
            <div
              className="vp-sheet-up-in w-full max-w-xl rounded-[24px] border border-border bg-card p-6 shadow-[0_24px_60px_-18px_rgba(15,23,42,0.22)] dark:shadow-2xl"
              onClick={(event) => event.stopPropagation()}
            >
              <div className="flex items-start justify-between gap-3">
                <div>
                  <p className="text-[11px] font-semibold uppercase tracking-[0.07em] text-primary">
                    {t('voucher.csv.finalReview')}
                  </p>
                  <h3 className="mt-1 text-xl font-bold tracking-[-0.015em] text-foreground">
                    {t('voucher.csv.readyToUpload')}
                  </h3>
                  <p className="mt-1.5 text-sm leading-6 text-muted-foreground">
                    {t('voucher.csv.uploadConfirmationNotice')}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setPreviewOpen(false)}
                  className="group inline-flex size-9 shrink-0 cursor-pointer items-center justify-center rounded-full border border-input bg-card text-muted-foreground shadow-[0_1px_2px_rgba(15,23,42,0.03)] transition-[background-color,border-color,color,transform] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] hover:border-border hover:bg-muted hover:text-primary active:scale-[0.95] motion-reduce:transform-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring dark:border-border dark:bg-secondary dark:shadow-none dark:hover:text-foreground"
                  aria-label={t('actions.close')}
                >
                  <CloseIcon size={17} className="transition-transform duration-150 group-hover:rotate-90 motion-reduce:transform-none" />
                </button>
              </div>

              <div className="mt-5 grid grid-cols-2 divide-y divide-[#F1F3F7] rounded-xl border border-[#E5E8F0] sm:grid-cols-4 sm:divide-x sm:divide-y-0 dark:divide-border dark:border-border">
                <div className="px-3.5 py-3">
                  <p className="text-xs text-muted-foreground">{t('voucher.csv.rowsLabel')}</p>
                  <p className="mt-1 text-lg font-bold tabular-nums text-foreground">
                    {formatNumber(summary.total, locale)}
                  </p>
                </div>
                <div className="px-3.5 py-3">
                  <p className="text-xs text-muted-foreground">{t('voucher.csv.ready')}</p>
                  <p className="mt-1 text-lg font-bold tabular-nums text-emerald-700 dark:text-emerald-300">
                    {formatNumber(summary.valid, locale)}
                  </p>
                </div>
                <div className="px-3.5 py-3">
                  <p className="text-xs text-muted-foreground">{t('voucher.csv.blankCodes')}</p>
                  <p className="mt-1 text-lg font-bold tabular-nums text-foreground">
                    {formatNumber(summary.blankCodes, locale)}
                  </p>
                </div>
                <div className="px-3.5 py-3">
                  <p className="text-xs text-muted-foreground">{t('voucher.csv.prefix')}</p>
                  <p className="mt-1 truncate font-mono text-sm font-bold text-primary">
                    {document.autoGenerate ? document.codePrefix : t('voucher.csv.off')}
                  </p>
                </div>
              </div>

              {codePreview && (
                <div className="mt-4 rounded-xl border border-[#E5E8F0] bg-[#F6F8FC] p-4 dark:border-border dark:bg-secondary/40">
                  <p className="text-xs font-semibold text-foreground">
                    {t('voucher.csv.generatedPreview', { count: formatNumber(codePreview.generated, locale) })}
                  </p>
                  <div className="mt-2.5 flex flex-wrap gap-1.5">
                    {codePreview.sampleCodes.slice(0, 8).map((code, index) => (
                      <span
                        key={`${code}-${index}`}
                        className="rounded-md border border-[#E2E6F0] bg-card px-2 py-1 font-mono text-xs font-semibold text-primary dark:border-border"
                      >
                        {code}
                      </span>
                    ))}
                  </div>
                </div>
              )}

              <p className="mt-4 text-xs leading-5 text-muted-foreground">{t('voucher.csv.apiValidationNotice')}</p>

              <div className="mt-6 flex items-center justify-end gap-2.5 border-t border-[#F1F3F7] pt-4 dark:border-border">
                <Button type="button" variant="outline" onClick={() => setPreviewOpen(false)}>
                  {t('voucher.csv.backToEdit')}
                </Button>
                <Button
                  type="button"
                  onClick={() => {
                    setPreviewOpen(false);
                    onUseCsv(normalizeVoucherCsvDraft(scopeDocument(document, isOutletManager, assignedOutletIds)), draftId);
                  }}
                >
                  {t('voucher.csv.continueUpload')}
                </Button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
