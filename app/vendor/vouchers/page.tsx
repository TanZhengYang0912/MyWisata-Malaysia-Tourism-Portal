'use client';

import dynamic from 'next/dynamic';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useSearchParams } from 'next/navigation';
import { AddCircleIcon } from '@solar-icons/react/linear/add-circle';
import { CheckIcon } from '@solar-icons/react/linear/check';
import { CloseIcon } from '@solar-icons/react/linear/close';
import { CopyIcon } from '@solar-icons/react/linear/copy';
import { SaleIcon } from '@solar-icons/react/linear/sale';
import { ToggleLeftIcon } from '@solar-icons/react/linear/toggle-left';
import { ToggleRightIcon } from '@solar-icons/react/linear/toggle-right';
import { UploadMinimalisticIcon } from '@solar-icons/react/linear/upload-minimalistic';
import { useAuth } from '@/hooks/use-auth';
import { useVendorReadOnly } from '@/hooks/use-vendor-read-only';
import VoucherForm from '@/components/vendor/voucher-form';
import { StatusBadge } from '@/components/vendor/status-badge';
import { Pagination as SharedPagination } from '@/components/shared/pagination';
import BatchActionBar from '@/components/vendor/batch-action-bar';
import { useActionFeedback } from '@/components/providers/action-feedback';
import { useAppDialog } from '@/components/providers/app-dialog';
import ActionConfirmationDialog from '@/components/vendor/action-confirmation-dialog';
import type { VoucherCsvDraftRecord } from '@/components/vendor/voucher-csv-builder';

const VoucherCsvBuilder = dynamic(
  () => import('@/components/vendor/voucher-csv-builder'),
  {
    ssr: false,
    loading: () => (
      <div className="fixed inset-0 z-[70] flex items-center justify-center bg-slate-950/35 backdrop-blur-[2px] dark:bg-black/60">
        <span className="h-6 w-6 animate-spin rounded-full border-2 border-primary border-t-transparent" />
      </div>
    ),
  },
);
import { VoucherTicket } from '@/components/vouchers/voucher-ticket';
import { voucherConfirmationCopy } from '@/lib/vendor/voucher-ui';
import { buildVoucherCsv } from '@/lib/vendor/voucher-csv-builder';
import { parseVoucherCsv } from '@/lib/vendor/voucher-csv';
import type { VoucherCsvDraftDocument } from '@/lib/vendor/voucher-csv-draft';
import { DEMO_VOUCHER_PREFIX } from "@/lib/i18n/invariant-tokens";
import { formatMYR, formatMYRNumber, displayDateLocale } from "@/lib/i18n/format";
import { getMalaysiaDateRangeDefaults } from "@/lib/datetime/date-input";
import { getMalaysiaTodayDate, shiftMalaysiaDate } from "@/lib/datetime/malaysia";
import { Button } from '@/components/ui/button';
import { Switch } from '@/components/ui/switch';
import CenteredDetailModal from '@/components/ui/centered-detail-modal';
import { VendorPageHeader } from '@/components/vendor/vendor-page-header';
import {
  MobilePageSelectionBar,
  PageSelectionCheckbox,
  VendorCopyButton,
  VendorMetricStrip,
  VendorSlideOver,
} from '@/components/vendor/vendor-primitives';
import { MobileFilterToggle } from '@/components/vendor/compact-filter-bar';
import { VendorListFilters } from '@/components/vendor/vendor-list-filters';
import { VendorMobileRecordCard } from '@/components/vendor/mobile-record-card';
import { requestErrorMessage } from '@/lib/request-error-message';
import { voucherRowIssueText, type VoucherRowIssue } from '@/lib/vendor/voucher-row-issues';

type FailedVoucherRow = { row: number; issues: VoucherRowIssue[] };

interface VoucherData { id: string; updated_at: string; code: string; name: string; voucher_type: string; discount_value: number; min_spend: number; max_uses: number | null; uses_count: number; valid_from: string | null; valid_until: string | null; is_active: boolean; status: string; vendor_review_status?: string | null; vendor_review_note?: string | null; owner_review_due_at?: string | null; buy_quantity?: number | null; free_quantity?: number | null; product_id?: string | null; outlets?: { id?: string; name?: string; city?: string; state?: string } | null }
interface VoucherAnalytics { voucherId: string; code: string; name: string; outletName: string; views: number; entries: number; applies: number; redemptions: number; uniqueCustomers: number; redemptionRate: number | null; discount: number; revenue: number; revenueImpact: number }
interface OutletOption { id: string; name: string; coverUrl?: string | null }
interface ProductOption { id: string; name: string }
interface Pagination { page: number; pageSize: number; total: number; totalPages: number }
const statuses = ['all', 'pending_review', 'draft', 'active', 'scheduled', 'inactive', 'expired'] as const;

function dateLabel(value: string | null, locale: string, fallback: string) { return value ? new Date(value).toLocaleDateString(displayDateLocale(locale), { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'Asia/Kuala_Lumpur' }) : fallback; }

function shortDateLabel(value: string, locale: string) { return new Date(value).toLocaleDateString(displayDateLocale(locale), { day: 'numeric', month: 'short', timeZone: 'Asia/Kuala_Lumpur' }); }

type PendingAction =
  | { kind: 'toggle'; voucher: VoucherData; nextActive: boolean }
  | { kind: 'batch'; action: 'activate' | 'deactivate'; count: number }
  | null;

export default function VendorVouchersPage() {
  const { t, i18n } = useTranslation('vendor');
  const locale = i18n.resolvedLanguage || i18n.language;
  const searchParams = useSearchParams();
  const requestedOutletId = searchParams.get('outletId') || undefined;
  const requestedCreate = searchParams.get('create') === '1';
  const discountLabel = (voucher: VoucherData) => voucher.voucher_type === 'fixed'
    ? t('ui.vouchers.fixedDiscount', { amount: formatMYRNumber(Number(voucher.discount_value)) })
    : voucher.voucher_type === 'percent'
      ? t('ui.vouchers.percentDiscount', { percent: Number(voucher.discount_value) })
      : voucher.voucher_type === 'bogo'
        ? t('ui.vouchers.bogoDiscount', { buy: voucher.buy_quantity || 1, free: voucher.free_quantity || 1 })
        : t('ui.vouchers.offer');
  const { user, isVendorOwner, isOutletManager } = useAuth();
  const readOnly = useVendorReadOnly();
  const { showFeedback } = useActionFeedback();
  const vendorId = user?.activeVendorId;
  const managedOutletIds = user?.activeOutletIds ?? [];
  // A manager of several outlets chooses one, unless the link names it.
  const managerOutletId = managedOutletIds.length === 1
    ? managedOutletIds[0]
    : managedOutletIds.find((id) => id === requestedOutletId);
  const [vouchers, setVouchers] = useState<VoucherData[]>([]);
  const [selectedVoucher, setSelectedVoucher] = useState<VoucherData | null>(null);
  const [pagination, setPagination] = useState<Pagination>({ page: 1, pageSize: 10, total: 0, totalPages: 1 });
  const [stats, setStats] = useState<Record<string, number>>({});
  const [status, setStatus] = useState<string>('all');
  const [q, setQ] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [showForm, setShowForm] = useState(false);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [allFilteredSelected, setAllFilteredSelected] = useState(false);
  const [batchBusy, setBatchBusy] = useState(false);
  const [batchMessage, setBatchMessage] = useState('');
  const [analytics, setAnalytics] = useState<VoucherAnalytics[]>([]);
  const [outlets, setOutlets] = useState<OutletOption[]>([]);
  const [products, setProducts] = useState<ProductOption[]>([]);
  const [analyticsRange, setAnalyticsRange] = useState<'all' | '7d' | '30d' | '12m' | 'custom'>('30d');
  const [analyticsFrom, setAnalyticsFrom] = useState('');
  const [analyticsTo, setAnalyticsTo] = useState('');
  const [analyticsOutlet, setAnalyticsOutlet] = useState('');
  const [performanceFiltersOpen, setPerformanceFiltersOpen] = useState(false);
  const performanceFilterCount = Number(analyticsRange !== '30d') + Number(Boolean(analyticsOutlet)) + Number(analyticsRange === 'custom' && Boolean(analyticsFrom)) + Number(analyticsRange === 'custom' && Boolean(analyticsTo));
  const [bulkMessage, setBulkMessage] = useState('');
  const [bulkFailedRows, setBulkFailedRows] = useState<string[]>([]);
  const [uploadOpen, setUploadOpen] = useState(false);
  const [csvBuilderOpen, setCsvBuilderOpen] = useState(false);
  const [csvDrafts, setCsvDrafts] = useState<VoucherCsvDraftRecord[]>([]);
  const [csvDraft, setCsvDraft] = useState<VoucherCsvDraftRecord | null>(null);
  const [importDraftId, setImportDraftId] = useState<string | undefined>();
  const [uploadFile, setUploadFile] = useState<File | null>(null);
  const [isDraggingCsv, setIsDraggingCsv] = useState(false);
  const [generatedCsv, setGeneratedCsv] = useState<string | null>(null);
  const [autoGenerate, setAutoGenerate] = useState(true);
  const [codePrefix, setCodePrefix] = useState('TRAVEL');
  const [uploadBusy, setUploadBusy] = useState(false);
  const [copiedCode, setCopiedCode] = useState<string | null>(null);
  const [pendingAction, setPendingAction] = useState<PendingAction>(null);
  const [reviewBusy, setReviewBusy] = useState(false);
  const { prompt } = useAppDialog();
  const [actionBusy, setActionBusy] = useState(false);

  function primeAnalyticsDateRange() {
    const defaults = getMalaysiaDateRangeDefaults();
    setAnalyticsFrom((value) => value || defaults.from);
    setAnalyticsTo((value) => value || defaults.to);
  }
  const analyticsTotals = analytics.reduce((totals, item) => ({
    views: totals.views + item.views,
    entries: totals.entries + item.entries,
    applies: totals.applies + item.applies,
    redemptions: totals.redemptions + item.redemptions,
    uniqueCustomers: totals.uniqueCustomers + item.uniqueCustomers,
    discount: totals.discount + item.discount,
    revenue: totals.revenue + item.revenue,
    revenueImpact: totals.revenueImpact + item.revenueImpact,
  }), { views: 0, entries: 0, applies: 0, redemptions: 0, uniqueCustomers: 0, discount: 0, revenue: 0, revenueImpact: 0 });

  const vouchersAbortRef = useRef<AbortController | null>(null);

  const loadVouchers = useCallback(async (page = 1) => {
    if (!vendorId) return;
    vouchersAbortRef.current?.abort();
    const controller = new AbortController();
    vouchersAbortRef.current = controller;
    setLoading(true); setError('');
    try {
      const params = new URLSearchParams({ page: String(page), pageSize: '10', q, status });
      const response = await fetch(`/api/vendors/${vendorId}/vouchers?${params}`, { cache: 'no-store', signal: controller.signal });
      const payload = await response.json();
      if (controller.signal.aborted) return;
      if (!response.ok) throw new Error(payload.error?.message || t('ui.vouchers.loadFailed'));
      setVouchers(payload.data?.items || []); setPagination(payload.data?.pagination || { page, pageSize: 10, total: 0, totalPages: 1 }); setStats(payload.data?.stats || {});
    } catch (requestError) {
      if (controller.signal.aborted) return;
      setError(requestErrorMessage(requestError, t('ui.vouchers.loadFailed')));
    } finally {
      if (!controller.signal.aborted) setLoading(false);
    }
  }, [q, status, t, vendorId]);

  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => { setSelectedIds([]); setAllFilteredSelected(false); loadVouchers(1); return () => { vouchersAbortRef.current?.abort(); }; }, [loadVouchers]);
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => { if (requestedCreate && vendorId) setShowForm(true); }, [requestedCreate, vendorId]);
  useEffect(() => {
    if (!vendorId) return;
    Promise.all([
      fetch(`/api/vendors/${vendorId}/outlets?page=1&pageSize=100&sort=name`, { cache: 'no-store' }),
      fetch(`/api/vendors/${vendorId}/products?view=listing_metadata&page=1&pageSize=100&sort=name`, { cache: 'no-store' }),
    ])
      .then(async ([outletResponse, productResponse]) => {
        const [outletPayload, productPayload] = await Promise.all([outletResponse.json(), productResponse.json()]);
        if (!outletResponse.ok) throw new Error(outletPayload.error?.message || t('ui.vouchers.loadOutletsFailed'));
        if (!productResponse.ok) throw new Error(productPayload.error?.message || t('ui.vouchers.loadProductsFailed'));
        setOutlets((outletPayload.data?.items || []).map((outlet: OutletOption) => ({ id: outlet.id, name: outlet.name, coverUrl: outlet.coverUrl ?? null })));
        setProducts((productPayload.data?.items || []).map((product: ProductOption) => ({ id: product.id, name: product.name })));
      })
      .catch((requestError) => setError(requestErrorMessage(requestError, t('ui.vouchers.loadOptionsFailed'))));
  }, [t, vendorId]);
  const loadAnalytics = useCallback(async () => {
    if (!vendorId || !isVendorOwner) return;
    const params = new URLSearchParams();
    if (analyticsOutlet) params.set('outletId', analyticsOutlet);
    if (analyticsRange !== 'all') {
      const today = getMalaysiaTodayDate();
      const end = analyticsRange === 'custom' ? analyticsTo : today;
      const start = analyticsRange === 'custom' ? analyticsFrom : shiftMalaysiaDate(-(analyticsRange === '7d' ? 6 : analyticsRange === '12m' ? 364 : 29));
      if (start) params.set('from', start);
      if (end) params.set('to', end);
    }
    try {
      const response = await fetch(`/api/vendors/${vendorId}/vouchers/analytics?${params.toString()}`, { cache: 'no-store' });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error?.message || t('ui.vouchers.loadAnalyticsFailed'));
      setAnalytics(payload.data || []);
    } catch (requestError) {
      setError(requestErrorMessage(requestError, t('ui.vouchers.loadAnalyticsFailed')));
    }
  }, [analyticsFrom, analyticsOutlet, analyticsRange, analyticsTo, isVendorOwner, t, vendorId]);
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => { void loadAnalytics(); }, [loadAnalytics]);

  const pageIds = vouchers.map((voucher) => voucher.id);
  const selectedOnPageCount = pageIds.filter((id) => selectedIds.includes(id)).length;
  const allOnPageSelected = pageIds.length > 0 && selectedOnPageCount === pageIds.length;
  const someOnPageSelected = selectedOnPageCount > 0 && !allOnPageSelected;

  function toggleSelectCurrentPage() {
    setAllFilteredSelected(false);
    if (allOnPageSelected) {
      setSelectedIds((current) => current.filter((id) => !pageIds.includes(id)));
    } else {
      setSelectedIds((current) => [...new Set([...current, ...pageIds])]);
    }
  }

  async function toggleActive(voucher: VoucherData) {
    if (!vendorId) return false;
    try {
      const response = await fetch(`/api/vendors/${vendorId}/vouchers/${voucher.id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ isActive: !voucher.is_active }) });
      if (!response.ok) { const payload = await response.json(); const message = payload.error?.message || t('ui.vouchers.updateFailed'); setError(message); showFeedback('error', message); return false; }
      showFeedback('success', voucher.is_active ? t('ui.vouchers.deactivated') : t('ui.vouchers.activated'));
      setSelectedVoucher(null);
      await Promise.all([loadVouchers(pagination.page), loadAnalytics()]);
      return true;
    } catch { setError(t('ui.vouchers.updateFailed')); showFeedback('error', t('ui.vouchers.updateTryAgain')); return false; }
  }

  async function reviewVoucher(voucher: VoucherData, action: 'approve' | 'reject') {
    if (!vendorId || reviewBusy) return;
    let note: string | undefined;
    if (action === 'reject') {
      const reason = await prompt(t('ui.vouchers.rejectReason', { code: voucher.code }));
      if (reason === null) return;
      note = reason.trim().slice(0, 500);
      if (!note) {
        showFeedback('error', t('ui.vouchers.rejectReasonRequired'));
        return;
      }
    }
    setReviewBusy(true);
    try {
      const response = await fetch(`/api/vendors/${vendorId}/vouchers/${voucher.id}/review`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action, version: voucher.updated_at, note }) });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error?.message || t('ui.vouchers.reviewFailed'));
      setSelectedVoucher(null);
      await loadVouchers(pagination.page);
      showFeedback('success', t(action === 'reject' ? 'ui.vouchers.rejected' : payload.data?.is_active ? 'ui.vouchers.approvedLive' : 'ui.vouchers.approved'));
    } catch (requestError) {
      const message = requestErrorMessage(requestError, t('ui.vouchers.reviewFailed'));
      setError(message);
      showFeedback('error', message);
    } finally {
      setReviewBusy(false);
    }
  }

  async function sendToOwner(voucher: VoucherData) {
    if (!vendorId || reviewBusy) return;
    setReviewBusy(true);
    try {
      const response = await fetch(`/api/vendors/${vendorId}/vouchers/${voucher.id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ submitForReview: true }) });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error?.code === 'VOUCHER_ENDED' ? t('ui.vouchers.endedCannotSend') : payload.error?.message || t('ui.vouchers.sendFailed'));
      setSelectedVoucher(null);
      await loadVouchers(pagination.page);
      showFeedback('success', t('ui.vouchers.sentToOwner'));
    } catch (requestError) {
      showFeedback('error', requestErrorMessage(requestError, t('ui.vouchers.sendFailed')));
    } finally {
      setReviewBusy(false);
    }
  }

  // Only the owner can switch a voucher on or off, and only once it has been approved.
  function canToggle(voucher: VoucherData) {
    return isVendorOwner && !readOnly && !['draft', 'pending_review', 'rejected', 'change_requested'].includes(voucher.status);
  }

  function canReview(voucher: VoucherData) {
    return isVendorOwner && !readOnly && voucher.status === 'pending_review' && voucher.vendor_review_status === 'pending';
  }

  function canSendToOwner(voucher: VoucherData) {
    return !isVendorOwner && isOutletManager && voucher.status === 'draft';
  }

  function decisionDeadline(voucher: VoucherData) {
    if (!voucher.owner_review_due_at) return null;
    return (
      <span className="mt-1 block text-[11.5px] leading-4 tabular-nums text-muted-foreground">
        {t('ui.vouchers.decisionBy', { date: shortDateLabel(voucher.owner_review_due_at, locale) })}
      </span>
    );
  }

  function requestToggle(voucher: VoucherData) {
    setPendingAction({ kind: 'toggle', voucher, nextActive: !voucher.is_active });
  }

  async function copyCode(code: string) {
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(code);
      } else {
        const textarea = document.createElement('textarea');
        textarea.value = code;
        textarea.setAttribute('readonly', '');
        textarea.style.position = 'fixed';
        textarea.style.opacity = '0';
        document.body.appendChild(textarea);
        textarea.select();
        const copied = document.execCommand('copy');
        textarea.remove();
        if (!copied) throw new Error('Clipboard is unavailable');
      }
      setCopiedCode(code);
      window.setTimeout(() => setCopiedCode((current) => current === code ? null : current), 1600);
      showFeedback('success', t('ui.vouchers.codeCopied', { code }));
    } catch {
      setError(t('ui.vouchers.copyManual'));
      showFeedback('error', t('ui.vouchers.copyFailed'));
    }
  }

  function openUploadDialog() {
    setUploadFile(null);
    setGeneratedCsv(null);
    setCsvDraft(null);
    setImportDraftId(undefined);
    clearBulkResult();
    setUploadOpen(true);
  }

  function closeUploadDialog() {
    if (uploadBusy) return;
    setUploadOpen(false);
    setUploadFile(null);
    setGeneratedCsv(null);
  }

  useEffect(() => {
    if (!uploadOpen) return;
    function closeOnEscape(event: KeyboardEvent) {
      if (event.key !== 'Escape' || uploadBusy) return;
      setUploadOpen(false); setUploadFile(null); setGeneratedCsv(null);
    }
    document.addEventListener('keydown', closeOnEscape);
    return () => document.removeEventListener('keydown', closeOnEscape);
  }, [uploadOpen, uploadBusy]);

  function openCsvBuilder() {
    setUploadOpen(false);
    setCsvBuilderOpen(true);
    void loadCsvDrafts();
  }

  function returnToUpload() {
    setCsvBuilderOpen(false);
    setUploadOpen(true);
  }

  function useBuiltCsv(document: VoucherCsvDraftDocument, draftId?: string) {
    setGeneratedCsv(buildVoucherCsv(document.rows));
    clearBulkResult();
    setUploadFile(null);
    setCodePrefix(document.codePrefix);
    setAutoGenerate(document.autoGenerate);
    setImportDraftId(draftId);
    setCsvBuilderOpen(false);
    setUploadOpen(true);
  }

  async function loadCsvDrafts() {
    if (!vendorId) return;
    try {
      const response = await fetch(`/api/vendors/${vendorId}/vouchers/drafts`, { cache: 'no-store' });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error?.message || t('ui.vouchers.draftsLoadFailed'));
      setCsvDrafts(payload.data || []);
    } catch (requestError) {
      setError(requestErrorMessage(requestError, t('ui.vouchers.draftsLoadFailed')));
    }
  }

  async function loadCsvDraft(id: string) {
    if (!vendorId) return null;
    const response = await fetch(`/api/vendors/${vendorId}/vouchers/drafts?id=${encodeURIComponent(id)}`, { cache: 'no-store' });
    const payload = await response.json();
    if (!response.ok) throw new Error(payload.error?.message || t('ui.vouchers.draftLoadFailed'));
    const loaded = payload.data as VoucherCsvDraftRecord;
    setCsvDraft(loaded);
    return loaded;
  }

  async function saveCsvDraft(input: { id?: string; document: VoucherCsvDraftDocument; expectedDraftVersion?: number }) {
    if (!vendorId) return null;
    const response = await fetch(`/api/vendors/${vendorId}/vouchers/drafts`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input) });
    const payload = await response.json();
    if (!response.ok) throw new Error(payload.error?.message || t('ui.vouchers.draftSaveFailed'));
    const saved = payload.data as VoucherCsvDraftRecord;
    setCsvDraft(saved);
    setCsvDrafts((current) => [saved, ...current.filter((draft) => draft.id !== saved.id)]);
    return saved;
  }

  async function deleteCsvDraft(id: string) {
    if (!vendorId) return false;
    const response = await fetch(`/api/vendors/${vendorId}/vouchers/drafts?id=${encodeURIComponent(id)}`, { method: 'DELETE' });
    const payload = await response.json();
    if (!response.ok) {
      showFeedback('error', payload.error?.message || t('ui.vouchers.draftDiscardFailed'));
      return false;
    }
    setCsvDrafts((current) => current.filter((draft) => draft.id !== id));
    if (csvDraft?.id === id) setCsvDraft(null);
    return true;
  }

  function failedRowLines(failed: FailedVoucherRow[] | undefined) {
    return (failed || []).map((item) => t('ui.vouchers.failedRow', {
      row: item.row,
      issues: item.issues.map((issue) => voucherRowIssueText(issue, t)).join(' '),
    }));
  }

  const failedRowList = bulkFailedRows.length > 0 ? (
    <ul className="mt-2 max-h-40 space-y-1 overflow-y-auto text-xs leading-5">
      {bulkFailedRows.map((line) => <li key={line}>{line}</li>)}
    </ul>
  ) : null;

  function clearBulkResult() {
    setBulkMessage('');
    setBulkFailedRows([]);
  }

  async function uploadCsv() {
    if (!vendorId || (!uploadFile && !generatedCsv)) return false;
    const prefix = codePrefix.trim().toUpperCase();
    setUploadBusy(true);
    clearBulkResult();
    try {
      const csv = generatedCsv || (uploadFile ? await uploadFile.text() : '');
      const rows = parseVoucherCsv(csv.trim());
      const headers = (rows.shift() || []).map((header) => header.toLowerCase());
      const codeColumn = headers.indexOf('code');
      const hasBlankCodes = codeColumn < 0 || rows.some((row) => !(row[codeColumn] || '').trim());
      if (autoGenerate && hasBlankCodes && prefix.length < 2) {
        setBulkMessage(t('ui.vouchers.addCodePrefix'));
        return false;
      }
      const codePrefix = autoGenerate && prefix.length >= 2 ? prefix : undefined;
      const response = await fetch(`/api/vendors/${vendorId}/vouchers/bulk`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ csv, codePrefix }) });
      const payload = await response.json();
      if (!response.ok) {
        const failed = payload.error?.details?.failed as FailedVoucherRow[] | undefined;
        const failedRows = failedRowLines(failed);
        const reason = failedRows.length ? t('ui.vouchers.noValidRows') : payload.error?.message || t('ui.vouchers.uploadFailed');
        setBulkMessage(reason);
        setBulkFailedRows(failedRows);
        showFeedback('error', reason);
        return false;
      }
      const failed = payload.data?.failed as FailedVoucherRow[] | undefined;
      const generated = payload.data?.generated ? t('ui.vouchers.generatedCodes', { count: payload.data.generated, prefix: codePrefix }) : '';
      setBulkMessage([t(isOutletManager ? 'ui.vouchers.uploadedForReview' : 'ui.vouchers.uploaded', { count: payload.data?.inserted || 0 }), generated].filter(Boolean).join(' '));
      setBulkFailedRows(failedRowLines(failed));
      showFeedback('success', t('ui.vouchers.uploaded', { count: payload.data?.inserted || 0 }));
      setUploadOpen(false);
      setUploadFile(null);
      setGeneratedCsv(null);
      if (importDraftId) {
        const draftCleared = await deleteCsvDraft(importDraftId);
        if (!draftCleared) showFeedback('error', t('ui.vouchers.draftClearFailed'));
        setImportDraftId(undefined);
      }
      await Promise.all([loadVouchers(1), loadAnalytics()]);
      return true;
    } catch {
      setBulkMessage(t('ui.vouchers.uploadCheckFailed'));
      showFeedback('error', t('ui.vouchers.uploadTryAgain'));
      return false;
    } finally {
      setUploadBusy(false);
    }
  }
  function toggleSelected(voucherId: string) { setAllFilteredSelected(false); setSelectedIds((current) => current.includes(voucherId) ? current.filter((id) => id !== voucherId) : [...current, voucherId]); }
  function requestBatchAction(action: string) {
    if (action !== 'activate' && action !== 'deactivate') return;
    const count = allFilteredSelected ? pagination.total : selectedIds.length;
    if (!count) return;
    setPendingAction({ kind: 'batch', action, count });
  }

  async function applyBatch(action: 'activate' | 'deactivate') {
    if (!vendorId) return false;
    setBatchBusy(true); setBatchMessage(''); setError('');
    try {
      const response = await fetch('/api/vendors/' + vendorId + '/batch', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ entity: 'vouchers', action, ids: selectedIds, selectAllFiltered: allFilteredSelected, filters: { q, status } }) });
      const payload = await response.json();
      if (!response.ok) { const message = payload.error?.message || t('ui.vouchers.batchFailed'); setError(message); showFeedback('error', message); return false; }
      setBatchMessage(payload.data?.skipped ? t('ui.vouchers.batchUpdatedSkipped', { updated: payload.data.updated, skipped: payload.data.skipped }) : t('ui.vouchers.batchUpdated', { count: payload.data?.updated || 0 }));
      setSelectedIds([]); setAllFilteredSelected(false);
      await Promise.all([loadVouchers(1), loadAnalytics()]);
      showFeedback('success', action === 'activate' ? t('ui.vouchers.batchActivated', { count: payload.data?.updated || 0 }) : t('ui.vouchers.batchDeactivated', { count: payload.data?.updated || 0 }));
      return true;
    } catch {
      setError(t('ui.vouchers.batchFailed'));
      showFeedback('error', t('ui.vouchers.batchTryAgain'));
      return false;
    } finally {
      setBatchBusy(false);
    }
  }

  async function confirmPendingAction() {
    if (!pendingAction) return;
    setActionBusy(true);
    const action = pendingAction;
    const succeeded = action.kind === 'toggle'
      ? await toggleActive(action.voucher)
      : await applyBatch(action.action);
    setActionBusy(false);
    if (succeeded) setPendingAction(null);
  }

  const confirmationCopy = pendingAction
    ? pendingAction.kind === 'toggle'
      ? voucherConfirmationCopy({ action: pendingAction.nextActive ? 'activate' : 'deactivate', code: pendingAction.voucher.code })
      : voucherConfirmationCopy({ action: pendingAction.action })
    : null;

  const showOutletMeta = outlets.length > 1;
  const summaryStripItems = [
    { key: 'active', label: t('ui.status.active'), value: stats.active || 0, tone: 'primary' as const, active: status === 'active', onClick: () => { setStatus((current) => (current === 'active' ? 'all' : 'active')); setPagination((current) => ({ ...current, page: 1 })); } },
    { key: 'scheduled', label: t('ui.status.scheduled'), value: stats.scheduled || 0, active: status === 'scheduled', onClick: () => { setStatus((current) => (current === 'scheduled' ? 'all' : 'scheduled')); setPagination((current) => ({ ...current, page: 1 })); } },
    { key: 'expired', label: t('ui.status.expired'), value: stats.expired || 0, active: status === 'expired', onClick: () => { setStatus((current) => (current === 'expired' ? 'all' : 'expired')); setPagination((current) => ({ ...current, page: 1 })); } },
    { key: 'inactive', label: t('ui.status.inactive'), value: stats.inactive || 0, active: status === 'inactive', onClick: () => { setStatus((current) => (current === 'inactive' ? 'all' : 'inactive')); setPagination((current) => ({ ...current, page: 1 })); } },
  ];

  const hasPerformanceConversions = analyticsTotals.redemptions > 0;
  const bestVoucher = hasPerformanceConversions
    ? analytics.find((item) => item.redemptions > 0) ?? null
    : null;
  const bestPerformingHeading = t('ui.vouchers.bestPerformingPrefix').replace(/[\s·•]+$/, '');
  const selectedVoucherOutletImages = selectedVoucher
    ? outlets
      .filter((outlet) => (!selectedVoucher.outlets?.id || outlet.id === selectedVoucher.outlets.id) && Boolean(outlet.coverUrl))
      .slice(0, 4)
      .map((outlet) => ({ src: outlet.coverUrl!, alt: outlet.name }))
    : [];

  // A button with words needs more room than the on/off switch.
  const tableColumns = vouchers.some((voucher) => canSendToOwner(voucher) || canReview(voucher))
    ? 'grid-cols-[32px_minmax(150px,1.25fr)_minmax(150px,1.6fr)_104px_112px_104px_136px]'
    : 'grid-cols-[32px_minmax(185px,1.25fr)_minmax(190px,1.6fr)_116px_136px_108px_44px]';

  return (
    <div className="min-w-0 space-y-7 overflow-x-clip text-foreground">
      <VendorPageHeader
        title={t('ui.vouchers.title')}
        actions={(
          <>
            {!readOnly && (isVendorOwner || isOutletManager) && (
              <Button
                type="button"
                variant="outline"
                onClick={openUploadDialog}
                aria-label={t('ui.vouchers.uploadCsv')}
                title={t('ui.vouchers.uploadCsv')}
                className="size-9 p-0 text-xs font-semibold sm:h-10 sm:w-auto sm:px-4 sm:text-sm"
              >
                <UploadMinimalisticIcon size={16} className="vp-ico-tilt" aria-hidden="true" />
                <span className="hidden sm:inline">{t('ui.vouchers.uploadCsv')}</span>
              </Button>
            )}
            {!readOnly && <Button type="button" onClick={() => setShowForm(true)} className="h-9 gap-1.5 px-3 text-xs font-semibold sm:h-10 sm:px-4 sm:text-sm">
              <AddCircleIcon size={16} className="vp-ico-plus" aria-hidden="true" /> {t('ui.vouchers.createVoucher')}
            </Button>}
          </>
        )}
      />
      {bulkMessage && !uploadOpen && <div className="rounded-2xl border border-primary/10 bg-secondary/70 px-4 py-3 text-sm text-primary">{bulkMessage} <span className="ml-1 text-xs">{t('ui.vouchers.csvColumns')}</span>{failedRowList}</div>}

      <div data-voucher-workspace="summary">
        <VendorMetricStrip ariaLabel={t('ui.vouchers.title')} items={summaryStripItems} className="gap-x-6 gap-y-2 sm:gap-x-10" />
      </div>

      {isVendorOwner && !readOnly && <BatchActionBar dock selectedCount={selectedIds.length} total={pagination.total} allFilteredSelected={allFilteredSelected} onSelectAllFiltered={() => { setAllFilteredSelected(true); setSelectedIds(vouchers.map((voucher) => voucher.id)); }} onClear={() => { setSelectedIds([]); setAllFilteredSelected(false); setBatchMessage(''); }} onApply={requestBatchAction} actions={[{ value: 'activate', label: t('ui.vouchers.activateSelected') }, { value: 'deactivate', label: t('ui.vouchers.deactivateSelected') }]} busy={batchBusy || actionBusy} message={batchMessage} />}

      {error && <div className="rounded-xl border border-red-200 dark:border-red-500/30 bg-red-50 dark:bg-red-500/10 px-4 py-3 text-sm text-red-700 dark:text-red-200">{error}</div>}

      <section data-voucher-workspace="list" className="min-w-0">
        <div data-voucher-workspace="filters">
          <VendorListFilters
            embedded
            query={q}
            onQueryChange={setQ}
            placeholder={t('ui.vouchers.searchPlaceholder')}
            tabs={{
              ariaLabel: t('ui.vouchers.statusFilter'),
              value: status,
              onChange: (nextStatus) => { setStatus(nextStatus); setPagination((current) => ({ ...current, page: 1 })); },
              options: statuses.map((item) => ({
                value: item,
                label: t(`ui.vouchers.statuses.${item}`),
                ...(item !== 'all' && typeof stats[item] === 'number' ? { count: stats[item] } : {}),
              })),
            }}
            chips={[]}
            onClearAll={() => { setQ(''); setStatus('all'); setPagination((current) => ({ ...current, page: 1 })); }}
            drawerTitle={t('ui.listFilters.drawerTitle')}
          />
        </div>

        {loading ? (
          <div className="grid gap-3 py-3 sm:grid-cols-2 xl:grid-cols-1 xl:gap-3 xl:p-5">
            {Array.from({ length: 6 }).map((_, index) => (
              <div key={index} className="h-44 animate-pulse rounded-2xl bg-muted xl:h-14 xl:rounded-xl" />
            ))}
          </div>
        ) : vouchers.length === 0 ? (
          <div className="px-6 py-16 text-center text-sm text-muted-foreground">
            <SaleIcon className="mx-auto mb-3 text-primary opacity-30" size={32} aria-hidden="true" />
            <p>{t('ui.vouchers.noMatches')}</p>
          </div>
        ) : (
          <>
            <MobilePageSelectionBar
              checked={allOnPageSelected}
              indeterminate={someOnPageSelected}
              onChange={() => toggleSelectCurrentPage()}
              label={t('ui.vouchers.selectCurrentPage')}
              selectedCount={selectedOnPageCount}
              pageCount={vouchers.length}
            />

            {/* Mobile (< 640px: 1-col) & Tablet (640px-1279px: 2-col) voucher card grid */}
            <div data-mobile-voucher-list className="grid gap-3 py-3 sm:grid-cols-2 xl:hidden">
              {vouchers.map((voucher) => {
                const hasMinSpend = Number(voucher.min_spend) > 0;
                const isSelected = selectedIds.includes(voucher.id);
                const usagePercent = voucher.max_uses
                  ? Math.min(100, Math.round((voucher.uses_count / voucher.max_uses) * 100))
                  : 0;
                const handleCardClick = (event: React.MouseEvent<HTMLElement>) => {
                  if ((event.target as HTMLElement).closest('button, a, input, select, textarea, label')) return;
                  setSelectedVoucher(voucher);
                };

                return (
                  <VendorMobileRecordCard
                    key={voucher.id}
                    onClick={handleCardClick}
                    className={
                      isSelected
                        ? 'cursor-pointer border-primary/35 bg-primary/[0.025] dark:bg-primary/[0.06]'
                        : 'cursor-pointer hover:border-foreground/15'
                    }
                    header={
                      <div className="flex w-full min-w-0 items-center gap-2">
                        <label
                          onClick={(event) => event.stopPropagation()}
                          className="-ml-1.5 flex size-9 shrink-0 cursor-pointer items-center justify-center rounded-lg hover:bg-muted/60"
                        >
                          <input
                            type="checkbox"
                            checked={isSelected}
                            onChange={() => toggleSelected(voucher.id)}
                            aria-label={t('ui.vouchers.selectVoucher', { code: voucher.code })}
                          />
                        </label>
                        <div className="flex min-w-0 flex-1 items-center gap-1.5" onClick={(event) => event.stopPropagation()}>
                          <span
                            title={voucher.code}
                            className="vp-ticket-stub block min-w-0 max-w-full truncate rounded-lg bg-primary/[0.08] px-2.5 py-1 font-mono text-xs font-semibold tracking-[0.05em] text-primary dark:bg-white/[0.09] dark:text-foreground"
                          >
                            {voucher.code}
                          </span>
                          <VendorCopyButton
                            alwaysVisible
                            value={voucher.code}
                            label={t('ui.vouchers.copyCodeValue', { code: voucher.code })}
                            copiedLabel={t('ui.vouchers.codeCopied', { code: voucher.code })}
                            onCopied={(code) => showFeedback('success', t('ui.vouchers.codeCopied', { code }))}
                            onCopyError={() => {
                              setError(t('ui.vouchers.copyManual'));
                              showFeedback('error', t('ui.vouchers.copyFailed'));
                            }}
                          />
                        </div>
                      </div>
                    }
                    footer={
                      <div className="flex items-center justify-between gap-2">
                        <div className="min-w-0">
                          <StatusBadge status={voucher.status} />
                          {decisionDeadline(voucher)}
                        </div>
                        {canSendToOwner(voucher) && (
                          <Button type="button" variant="outline" size="sm" onClick={() => setSelectedVoucher(voucher)} aria-label={t('ui.vouchers.sendVoucherToOwner', { code: voucher.code })}>{t('ui.vouchers.sendToOwner')}</Button>
                        )}
                        {canReview(voucher) && (
                          <Button type="button" variant="outline" size="sm" onClick={() => setSelectedVoucher(voucher)} aria-label={t('ui.vouchers.reviewVoucher', { code: voucher.code })}>{t('ui.vouchers.review')}</Button>
                        )}
                        {canToggle(voucher) && <button
                          type="button"
                          title={voucher.is_active ? t('ui.vouchers.deactivate') : t('ui.vouchers.activate')}
                          aria-label={`${voucher.is_active ? t('ui.vouchers.deactivate') : t('ui.vouchers.activate')} ${voucher.code}`}
                          onClick={(event) => {
                            event.stopPropagation();
                            requestToggle(voucher);
                          }}
                          className={`inline-flex h-8.5 shrink-0 cursor-pointer items-center gap-1.5 rounded-full px-3 text-xs font-semibold transition-colors active:scale-[0.97] motion-reduce:transform-none ${
                            voucher.is_active
                              ? 'text-rose-700 hover:bg-rose-50 dark:text-rose-300 dark:hover:bg-rose-500/15'
                              : 'text-primary hover:bg-secondary'
                          }`}
                        >
                          {voucher.is_active ? <ToggleRightIcon size={16} aria-hidden="true" /> : <ToggleLeftIcon size={16} aria-hidden="true" />}
                          <span>{voucher.is_active ? t('ui.vouchers.deactivate') : t('ui.vouchers.activate')}</span>
                        </button>}
                      </div>
                    }
                  >
                    <div className="min-w-0">
                      <p className="line-clamp-2 text-[14.5px] font-semibold leading-snug text-foreground">
                        {voucher.name}
                      </p>
                      {showOutletMeta && (
                        <p className="mt-0.5 truncate text-xs text-muted-foreground">
                          {voucher.outlets?.name || t('ui.vouchers.allOutlets')}
                        </p>
                      )}
                    </div>

                    <div className="rounded-xl bg-[var(--vp-soft,#f3f4f6)] px-3 py-2.5 dark:bg-white/[0.04]">
                      <div className="flex items-baseline justify-between gap-3">
                        <div className="min-w-0">
                          <span className="text-[15px] font-semibold tabular-nums text-foreground">
                            {discountLabel(voucher)}
                          </span>
                          {hasMinSpend && (
                            <span className="ml-1.5 text-xs text-muted-foreground">
                              {t('ui.vouchers.minimumAmount', { amount: formatMYRNumber(Number(voucher.min_spend)) })}
                            </span>
                          )}
                        </div>
                        <span className="shrink-0 text-xs font-medium tabular-nums text-muted-foreground">
                          {voucher.max_uses ? `${voucher.uses_count} / ${voucher.max_uses}` : t('ui.vouchers.usesCount', { count: voucher.uses_count })}
                        </span>
                      </div>
                      {voucher.max_uses ? (
                        <div className="vp-progress-rail mt-2">
                          <div className="h-full rounded-full bg-primary transition-[width] duration-500" style={{ width: `${usagePercent}%` }} />
                        </div>
                      ) : null}
                      <span className="mt-1.5 block text-[11.5px] text-muted-foreground/85">
                        {t('ui.vouchers.endsOn', { date: dateLabel(voucher.valid_until, locale, t('ui.vouchers.noEndDate')) })}
                      </span>
                    </div>
                  </VendorMobileRecordCard>
                );
              })}
            </div>

            {/* Desktop (>= 1280px) data table */}
            <div className="hidden overflow-x-auto xl:block">
              <div className="xl:min-w-[880px]">
                <div className={`grid ${tableColumns} items-center gap-4 border-b border-border bg-transparent px-2 py-3 text-[11px] font-semibold uppercase tracking-[0.06em] text-muted-foreground`}>
                  <div className="flex items-center">
                    <PageSelectionCheckbox
                      checked={allOnPageSelected}
                      indeterminate={someOnPageSelected}
                      onChange={() => toggleSelectCurrentPage()}
                      ariaLabel={t('ui.vouchers.selectCurrentPage')}
                    />
                  </div>
                  <span>{t('ui.vouchers.code')}</span>
                  <span>{t('ui.vouchers.campaign')}</span>
                  <span>{t('ui.vouchers.discount')}</span>
                  <span>{t('ui.vouchers.usage')}</span>
                  <span>{t('ui.vouchers.status')}</span>
                  <span className="text-right">{t('ui.vouchers.action')}</span>
                </div>

                <div className="divide-y divide-border">
                  {vouchers.map((voucher) => {
                    const hasMinSpend = Number(voucher.min_spend) > 0;
                    return (
                      <article
                        key={voucher.id}
                        onClick={() => setSelectedVoucher(voucher)}
                        className={`group vp-row-interactive grid cursor-pointer ${tableColumns} items-center gap-4 px-2 py-4.5`}
                      >
                        <div onClick={(event) => event.stopPropagation()}>
                          <input type="checkbox" checked={selectedIds.includes(voucher.id)} onChange={() => toggleSelected(voucher.id)} aria-label={t('ui.vouchers.selectVoucher', { code: voucher.code })} />
                        </div>

                        <div className="flex min-w-0 items-center gap-1.5" onClick={(event) => event.stopPropagation()}>
                          <span
                            title={voucher.code}
                            className="vp-ticket-stub block min-w-0 max-w-full truncate rounded-lg bg-primary/[0.08] px-3 py-1 font-mono text-xs font-semibold tracking-[0.06em] text-primary transition-colors group-hover:bg-primary/[0.13] dark:bg-white/[0.09] dark:text-foreground"
                          >
                            {voucher.code}
                          </span>
                          <VendorCopyButton
                            value={voucher.code}
                            label={t('ui.vouchers.copyCodeValue', { code: voucher.code })}
                            copiedLabel={t('ui.vouchers.codeCopied', { code: voucher.code })}
                            onCopied={(code) => showFeedback('success', t('ui.vouchers.codeCopied', { code }))}
                            onCopyError={() => {
                              setError(t('ui.vouchers.copyManual'));
                              showFeedback('error', t('ui.vouchers.copyFailed'));
                            }}
                          />
                        </div>

                        <div className="min-w-0">
                          <p className="truncate font-semibold text-foreground">{voucher.name}</p>
                          {showOutletMeta && (
                            <p className="mt-0.5 truncate text-xs text-muted-foreground">{voucher.outlets?.name || t('ui.vouchers.allOutlets')}</p>
                          )}
                        </div>

                        <div className="min-w-0 text-sm font-semibold tabular-nums text-foreground">
                          {discountLabel(voucher)}
                          {hasMinSpend && (
                            <span className="mt-0.5 block text-xs font-normal text-muted-foreground">
                              {t('ui.vouchers.minimumAmount', { amount: formatMYRNumber(Number(voucher.min_spend)) })}
                            </span>
                          )}
                        </div>

                        <div className="min-w-0 text-xs tabular-nums text-muted-foreground">
                          {voucher.max_uses ? `${voucher.uses_count} / ${voucher.max_uses}` : t('ui.vouchers.usesCount', { count: voucher.uses_count })}
                          {voucher.max_uses ? (
                            <div className="vp-progress-rail mt-1.5 max-w-24">
                              <div className="h-full rounded-full bg-primary transition-[width] duration-500" style={{ width: `${Math.min(100, Math.round((voucher.uses_count / voucher.max_uses) * 100))}%` }} />
                            </div>
                          ) : null}
                          <span className="mt-1 block text-muted-foreground/80">
                            {t('ui.vouchers.endsOn', { date: dateLabel(voucher.valid_until, locale, t('ui.vouchers.noEndDate')) })}
                          </span>
                        </div>

                        <div>
                          <StatusBadge status={voucher.status} />
                          {decisionDeadline(voucher)}
                        </div>

                        <div className="flex justify-end" onClick={(event) => event.stopPropagation()}>
                          {canSendToOwner(voucher) && (
                            <Button type="button" variant="outline" size="sm" className="h-auto min-h-8 whitespace-normal py-1" onClick={() => setSelectedVoucher(voucher)} aria-label={t('ui.vouchers.sendVoucherToOwner', { code: voucher.code })}>{t('ui.vouchers.sendToOwner')}</Button>
                          )}
                          {canReview(voucher) && (
                            <Button type="button" variant="outline" size="sm" onClick={() => setSelectedVoucher(voucher)} aria-label={t('ui.vouchers.reviewVoucher', { code: voucher.code })}>{t('ui.vouchers.review')}</Button>
                          )}
                          {canToggle(voucher) && <Button
                            type="button"
                            variant="ghost"
                            size="icon"
                            title={voucher.is_active ? t('ui.vouchers.deactivate') : t('ui.vouchers.activate')}
                            aria-label={`${voucher.is_active ? t('ui.vouchers.deactivate') : t('ui.vouchers.activate')} ${voucher.code}`}
                            onClick={() => requestToggle(voucher)}
                            className={voucher.is_active ? 'text-rose-600 hover:bg-rose-50 dark:text-rose-300 dark:hover:bg-rose-500/10' : 'text-primary hover:bg-secondary'}
                          >
                            {voucher.is_active ? <ToggleRightIcon size={18} /> : <ToggleLeftIcon size={18} />}
                          </Button>}
                        </div>
                      </article>
                    );
                  })}
                </div>
              </div>
            </div>

            <SharedPagination
              currentPage={pagination.page}
              totalPages={pagination.totalPages}
              totalItems={pagination.total}
              pageSize={pagination.pageSize}
              onPageChange={(page) => { setPagination((current) => ({ ...current, page })); loadVouchers(page); }}
              className="mt-0 border-t border-border px-0 py-3"
            />
          </>
        )}
      </section>

      {isVendorOwner && (
        <section data-voucher-workspace="performance" className="vp-stage-tint overflow-hidden rounded-[22px] p-6">
          <div className="mb-5 flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
            <h2 className="text-[1.0625rem] font-semibold leading-6 tracking-[-0.018em] text-foreground">{t('ui.vouchers.performance')}</h2>
            <div className="hidden flex-wrap items-center gap-2 lg:flex">
              <select
                value={analyticsRange}
                onChange={(event) => setAnalyticsRange(event.target.value as typeof analyticsRange)}
                aria-label={t('ui.vouchers.performance')}
                className="vp-select-pill h-9 cursor-pointer pl-3.5 text-xs font-semibold outline-none"
              >
                <option value="all">{t('ui.vouchers.allTime')}</option>
                <option value="7d">{t('ui.vouchers.last7Days')}</option>
                <option value="30d">{t('ui.vouchers.last30Days')}</option>
                <option value="12m">{t('ui.vouchers.last12Months')}</option>
                <option value="custom">{t('ui.vouchers.customDates')}</option>
              </select>
              {showOutletMeta && (
                <select
                  value={analyticsOutlet}
                  onChange={(event) => setAnalyticsOutlet(event.target.value)}
                  aria-label={t('ui.vouchers.allOutlets')}
                  className="vp-select-pill h-9 max-w-48 cursor-pointer pl-3.5 text-xs font-medium outline-none"
                >
                  <option value="">{t('ui.vouchers.allOutlets')}</option>
                  {outlets.map((outlet) => <option key={outlet.id} value={outlet.id}>{outlet.name}</option>)}
                </select>
              )}
              {analyticsRange === 'custom' && (
                <>
                  <input type="date" aria-label={t('ui.orders.fromDate')} value={analyticsFrom} onFocus={primeAnalyticsDateRange} onChange={(event) => setAnalyticsFrom(event.target.value)} className="vp-date-pill h-9 px-3.5 text-xs outline-none" />
                  <input type="date" aria-label={t('ui.orders.toDate')} value={analyticsTo} min={analyticsFrom || undefined} onFocus={primeAnalyticsDateRange} onChange={(event) => setAnalyticsTo(event.target.value)} className="vp-date-pill h-9 px-3.5 text-xs outline-none" />
                </>
              )}
            </div>
            <div className="lg:hidden">
              <MobileFilterToggle controlId="voucher-performance-filters" isOpen={performanceFiltersOpen} selectedFilterCount={performanceFilterCount} onToggle={() => setPerformanceFiltersOpen((open) => !open)} />
              <div id="voucher-performance-filters" className={`${performanceFiltersOpen ? 'grid' : 'hidden'} mt-2 gap-2 sm:grid-cols-2`}>
                <select value={analyticsRange} onChange={(event) => setAnalyticsRange(event.target.value as typeof analyticsRange)} aria-label={t('ui.vouchers.performance')} className="vp-select-pill h-10 min-w-0 cursor-pointer pl-3.5 text-sm font-semibold outline-none">
                  <option value="all">{t('ui.vouchers.allTime')}</option>
                  <option value="7d">{t('ui.vouchers.last7Days')}</option>
                  <option value="30d">{t('ui.vouchers.last30Days')}</option>
                  <option value="12m">{t('ui.vouchers.last12Months')}</option>
                  <option value="custom">{t('ui.vouchers.customDates')}</option>
                </select>
                {showOutletMeta && (
                  <select value={analyticsOutlet} onChange={(event) => setAnalyticsOutlet(event.target.value)} aria-label={t('ui.vouchers.allOutlets')} className="vp-select-pill h-10 min-w-0 cursor-pointer pl-3.5 text-sm outline-none">
                    <option value="">{t('ui.vouchers.allOutlets')}</option>
                    {outlets.map((outlet) => <option key={outlet.id} value={outlet.id}>{outlet.name}</option>)}
                  </select>
                )}
                {analyticsRange === 'custom' && (
                  <>
                    <input type="date" aria-label={t('ui.orders.fromDate')} value={analyticsFrom} onFocus={primeAnalyticsDateRange} onChange={(event) => setAnalyticsFrom(event.target.value)} className="vp-date-pill h-10 min-w-0 px-3.5 text-sm outline-none" />
                    <input type="date" aria-label={t('ui.orders.toDate')} value={analyticsTo} min={analyticsFrom || undefined} onFocus={primeAnalyticsDateRange} onChange={(event) => setAnalyticsTo(event.target.value)} className="vp-date-pill h-10 min-w-0 px-3.5 text-sm outline-none" />
                  </>
                )}
              </div>
            </div>
          </div>

          {!hasPerformanceConversions ? (
            <div className="py-8 text-center text-sm text-muted-foreground">
              {t('ui.vouchers.noAnalyticsMatches')}
            </div>
          ) : (
            <>
              {/* Airy 4-metric borderless strip aligned with Dashboard & Analytics */}
              <div className="grid grid-cols-2 gap-x-6 gap-y-5 sm:grid-cols-4 sm:gap-x-8">
                <div>
                  <p className="text-[12.5px] font-medium text-muted-foreground">{t('ui.vouchers.metrics.redemptions')}</p>
                  <p className="mt-1.5 text-[1.625rem] font-semibold leading-none tracking-[-0.03em] tabular-nums text-foreground sm:text-[1.75rem]">{analyticsTotals.redemptions}</p>
                </div>
                <div>
                  <p className="text-[12.5px] font-medium text-muted-foreground">{t('ui.vouchers.salesGenerated')}</p>
                  <p className="mt-1.5 text-[1.625rem] font-semibold leading-none tracking-[-0.03em] tabular-nums text-primary sm:text-[1.75rem]">{formatMYR(analyticsTotals.revenue)}</p>
                </div>
                <div>
                  <p className="text-[12.5px] font-medium text-muted-foreground">{t('ui.vouchers.discountCost')}</p>
                  <p className="mt-1.5 text-[1.625rem] font-semibold leading-none tracking-[-0.03em] tabular-nums text-muted-foreground sm:text-[1.75rem]">{formatMYR(analyticsTotals.discount)}</p>
                </div>
                <div>
                  <p className="text-[12.5px] font-medium text-muted-foreground">{t('ui.vouchers.netRevenueImpact')}</p>
                  <p className={`mt-1.5 text-[1.625rem] font-semibold leading-none tracking-[-0.03em] tabular-nums sm:text-[1.75rem] ${analyticsTotals.revenueImpact > 0 ? 'text-emerald-700 dark:text-emerald-300' : 'text-foreground'}`}>
                    {formatMYR(analyticsTotals.revenueImpact)}
                  </p>
                </div>
              </div>

              {bestVoucher && (
                <div className="vp-ticket-rule mt-6 flex flex-wrap items-center justify-between gap-3 pt-4 text-xs text-muted-foreground">
                  <div className="flex min-w-0 flex-wrap items-center gap-2.5">
                    <span className="vp-live-dot" aria-hidden="true" />
                    <span className="font-semibold text-primary">{bestPerformingHeading}</span>
                    <span
                      title={bestVoucher.code}
                      className="vp-ticket-stub max-w-full truncate rounded-lg bg-primary/[0.08] px-2.5 py-0.5 font-mono font-semibold tracking-[0.05em] text-foreground dark:bg-white/[0.1]"
                    >
                      {bestVoucher.code}
                    </span>
                    <span className="font-medium text-foreground">{bestVoucher.name}</span>
                  </div>
                  <span className="tabular-nums">
                    {t('ui.vouchers.bestVoucherSummary', {
                      count: bestVoucher.redemptions,
                      revenue: formatMYRNumber(bestVoucher.revenue),
                      discount: formatMYRNumber(bestVoucher.discount),
                      impact: formatMYRNumber(bestVoucher.revenueImpact),
                    })}
                  </span>
                </div>
              )}
            </>
          )}
        </section>
      )}

      <VendorSlideOver
        inspector
        open={Boolean(showForm && vendorId)}
        onClose={() => setShowForm(false)}
        title={t('voucher.form.create')}
        subtitle={
          isOutletManager
            ? (() => {
                if (managedOutletIds.length > 1) return undefined;
                const assignedName = outlets.find((outlet) => outlet.id === managedOutletIds[0])?.name;
                return assignedName
                  ? `${t('voucher.form.assignedOutlet')} · ${assignedName}`
                  : t('voucher.form.assignedOutlet');
              })()
            : undefined
        }
        closeLabel={t('actions.close')}
        maxWidthClass="max-w-xl"
        bodyClassName="flex min-h-0 flex-1 flex-col overflow-hidden p-0 sm:p-0"
      >
        {vendorId && (
          <VoucherForm
            vendorId={vendorId}
            initialOutletId={isOutletManager ? managerOutletId : requestedOutletId}
            isOutletManager={isOutletManager}
            embedded
            onSuccess={() => { setShowForm(false); void Promise.all([loadVouchers(1), loadAnalytics()]); }}
            onClose={() => setShowForm(false)}
          />
        )}
      </VendorSlideOver>
      {selectedVoucher && <CenteredDetailModal eyebrow={t('ui.vouchers.voucherDetails')} title={selectedVoucher.name} subtitle={selectedVoucher.outlets?.name || t('ui.vouchers.allOutlets')} closeLabel={t('ui.vouchers.closeDetails')} onClose={() => setSelectedVoucher(null)} size="xl">
        <div className="mt-6">
          <VoucherTicket offer={{ brandName: selectedVoucher.outlets?.name || t('ui.vouchers.allOutlets'), name: selectedVoucher.name, code: selectedVoucher.code, codeLabel: t('ui.vouchers.code'), codeCopyLabels: { copy: t('ui.vouchers.copyCode'), copied: t('ui.vouchers.copied') }, discountLabel: discountLabel(selectedVoucher), minSpendLabel: Number(selectedVoucher.min_spend) > 0 ? t('ui.vouchers.minimumSpend', { amount: formatMYRNumber(Number(selectedVoucher.min_spend)) }) : '', expiryLabel: t('ui.vouchers.validRange', { from: dateLabel(selectedVoucher.valid_from, locale, t('ui.vouchers.noEndDate')), until: dateLabel(selectedVoucher.valid_until, locale, t('ui.vouchers.noEndDate')) }), availabilityLabel: selectedVoucher.max_uses ? `${selectedVoucher.uses_count} / ${selectedVoucher.max_uses}` : t('ui.vouchers.usesCount', { count: selectedVoucher.uses_count }), scopeLabel: t('ui.vouchers.outletValue', { outlet: selectedVoucher.outlets?.name || t('ui.vouchers.allOutlets') }), identityLabel: t('ui.vouchers.campaignControl'), status: <StatusBadge status={selectedVoucher.status} />, images: selectedVoucherOutletImages, fallback: null }}>
            {null}
          </VoucherTicket>
        </div>
        {selectedVoucher.status === 'pending_review' && <div className="mt-5 rounded-xl border border-amber-200 dark:border-amber-500/30 bg-amber-50/70 dark:bg-amber-500/10 px-4 py-3 text-sm text-amber-900 dark:text-amber-200">
          <p className="font-semibold">{t('ui.vouchers.status')}</p>
          <p className="mt-1 text-xs leading-5 text-amber-800 dark:text-amber-200">{selectedVoucher.vendor_review_status === 'pending' ? t('ui.vouchers.awaitingVendorApproval') : t('ui.vouchers.awaitingSuperAdminReview')}</p>
          {selectedVoucher.owner_review_due_at && <p className="mt-1 text-xs leading-5 text-amber-800 dark:text-amber-200">{t('ui.vouchers.returnsToDraft', { date: dateLabel(selectedVoucher.owner_review_due_at, locale, '') })}</p>}
        </div>}
        {selectedVoucher.status === 'draft' && <p className="mt-5 rounded-xl border border-border bg-muted/45 px-4 py-3 text-sm text-foreground">{t('ui.vouchers.returnedToDraft')}</p>}
        {selectedVoucher.status === 'rejected' && selectedVoucher.vendor_review_note && <p className="mt-5 rounded-xl border border-destructive/25 bg-destructive/5 px-4 py-3 text-sm text-foreground">{t('ui.vouchers.rejectedBecause', { reason: selectedVoucher.vendor_review_note })}</p>}
        <div className="mt-6 flex flex-col-reverse gap-2 border-t border-border pt-4 sm:flex-row">
          {canSendToOwner(selectedVoucher) && <Button type="button" disabled={reviewBusy} onClick={() => void sendToOwner(selectedVoucher)} className="flex-1 px-4 py-2.5 font-semibold">
            {t('ui.vouchers.sendToOwner')}
          </Button>}
          <Button type="button" variant={canSendToOwner(selectedVoucher) ? 'outline' : 'default'} onClick={() => void copyCode(selectedVoucher.code)} className="flex-1 px-4 py-2.5 font-semibold">
            {copiedCode === selectedVoucher.code ? <CheckIcon size={15} /> : <CopyIcon size={15} />}
            {copiedCode === selectedVoucher.code ? t('ui.vouchers.copied') : t('ui.vouchers.copyCode')}
          </Button>
          {canToggle(selectedVoucher) && <Button type="button" variant="outline" data-tone={selectedVoucher.is_active ? 'destructive' : undefined} onClick={() => requestToggle(selectedVoucher)} className="px-4 py-2.5 font-semibold">
            {selectedVoucher.is_active ? t('ui.vouchers.deactivate') : t('ui.vouchers.activate')}
          </Button>}
        </div>
      </CenteredDetailModal>}
      {uploadOpen && (
        <div
          className="vp-scrim-in fixed inset-0 z-[60] flex items-center justify-center bg-slate-950/35 p-4 backdrop-blur-[2px] dark:bg-black/60"
          onClick={() => { if (!uploadBusy) { setIsDraggingCsv(false); closeUploadDialog(); } }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="voucher-upload-title"
            className="vp-sheet-up-in max-h-[92vh] w-full max-w-lg overflow-y-auto rounded-[24px] border border-border bg-card p-6 shadow-[0_24px_60px_-18px_rgba(15,23,42,0.22)] dark:shadow-2xl"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-4">
              <div className="min-w-0">
                <p className="text-[11px] font-semibold uppercase tracking-[0.07em] text-primary">{t('ui.vouchers.bulkCreation')}</p>
                <h2 id="voucher-upload-title" className="mt-1 text-xl font-bold tracking-[-0.015em] text-foreground">{t('ui.vouchers.uploadVoucherCsv')}</h2>
                <p className="mt-1.5 text-sm leading-5 text-muted-foreground">{t(isOutletManager ? 'ui.vouchers.awaitingVendorApproval' : 'ui.vouchers.csvPublishNotice')}</p>
              </div>
              <button
                type="button"
                onClick={() => { setIsDraggingCsv(false); closeUploadDialog(); }}
                className="vp-btn-secondary group inline-flex size-9 shrink-0 cursor-pointer items-center justify-center outline-none"
                aria-label={t('ui.vouchers.closeCsvUpload')}
              >
                <CloseIcon size={17} className="vp-ico-close" />
              </button>
            </div>

            <div className="mt-5 space-y-4">
              <button
                type="button"
                onClick={openCsvBuilder}
                className="vp-stage-tint vp-card-interactive flex w-full cursor-pointer items-center justify-between gap-4 rounded-[18px] px-4 py-3.5 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <span className="min-w-0">
                  <span className="block text-sm font-semibold text-foreground">{t('ui.vouchers.createCsvHere')}</span>
                  <span className="mt-0.5 block text-xs leading-5 text-muted-foreground">{t('ui.vouchers.csvBuilderDescription')}</span>
                </span>
                <span className="shrink-0 text-xs font-semibold text-primary">{t('ui.vouchers.openBuilder')}</span>
              </button>

              <div className="flex items-center gap-3 text-xs text-muted-foreground">
                <span className="h-px flex-1 bg-[#E5E8F0] dark:bg-border" />
                <span>{t('ui.vouchers.orUploadExisting')}</span>
                <span className="h-px flex-1 bg-[#E5E8F0] dark:bg-border" />
              </div>

              <div>
                <label htmlFor="voucher-csv-file-input" className="block text-sm font-semibold text-foreground">
                  {t('ui.vouchers.csvFile')}
                </label>
                <input
                  id="voucher-csv-file-input"
                  type="file"
                  accept=".csv,text/csv"
                  onChange={(event) => {
                    setGeneratedCsv(null);
                    setUploadFile(event.target.files?.[0] || null);
                    clearBulkResult();
                    setIsDraggingCsv(false);
                  }}
                  className="sr-only"
                />
                {uploadFile || generatedCsv ? (
                  <div className="mt-2 flex items-center justify-between gap-3 rounded-xl border border-[#DCE1EE] bg-[#FAFBFD] px-3.5 py-3 dark:border-border dark:bg-muted/30">
                    <div className="flex min-w-0 items-center gap-2.5">
                      <span className="inline-flex size-8 shrink-0 items-center justify-center rounded-full bg-emerald-500/12 text-emerald-700 dark:text-emerald-300">
                        <CheckIcon size={15} aria-hidden="true" />
                      </span>
                      <div className="min-w-0">
                        <p className="truncate text-sm font-semibold text-foreground">{generatedCsv ? 'created-vouchers.csv' : uploadFile?.name}</p>
                        <p className="text-xs text-muted-foreground">{t('ui.vouchers.ready')}</p>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => { setUploadFile(null); setGeneratedCsv(null); clearBulkResult(); }}
                      className="inline-flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-rose-50 hover:text-rose-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring dark:hover:bg-rose-500/10 dark:hover:text-rose-300"
                      aria-label={t('ui.vouchers.removeCsvFile')}
                      title={t('ui.vouchers.removeCsvFile')}
                    >
                      <CloseIcon size={15} />
                    </button>
                  </div>
                ) : (
                  <label
                    htmlFor="voucher-csv-file-input"
                    onDragOver={(event) => { event.preventDefault(); setIsDraggingCsv(true); }}
                    onDragLeave={() => setIsDraggingCsv(false)}
                    onDrop={(event) => {
                      event.preventDefault();
                      setIsDraggingCsv(false);
                      const dropped = event.dataTransfer.files?.[0];
                      if (dropped) {
                        setGeneratedCsv(null);
                        setUploadFile(dropped);
                        clearBulkResult();
                      }
                    }}
                    className={`mt-2 flex cursor-pointer flex-col items-center justify-center gap-1.5 rounded-xl border border-dashed px-4 py-6 text-center transition-colors focus-within:ring-2 focus-within:ring-ring ${isDraggingCsv ? 'border-primary bg-primary/[0.05]' : 'border-[#CBD5E1] bg-[#FAFBFD] hover:border-primary/40 hover:bg-[#F3F6FD] dark:border-border dark:bg-muted/30 dark:hover:border-primary/50'}`}
                  >
                    <span className="inline-flex size-9 items-center justify-center rounded-full bg-primary/[0.08] text-primary dark:bg-secondary">
                      <UploadMinimalisticIcon size={18} aria-hidden="true" />
                    </span>
                    <span className="text-sm font-semibold text-foreground">{t('ui.vouchers.csvDropzoneTitle')}</span>
                    <span className="text-xs text-muted-foreground">{t('ui.vouchers.csvDropzoneHint')}</span>
                  </label>
                )}
              </div>

              <div className="space-y-4 border-t border-[#F1F3F7] pt-4 dark:border-border">
                <div className="flex items-start justify-between gap-4">
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-foreground">{t('ui.vouchers.generateCodes')}</p>
                    <p className="mt-0.5 text-xs leading-5 text-muted-foreground">{t('ui.vouchers.generateCodesDescription')}</p>
                  </div>
                  <Switch
                    checked={autoGenerate}
                    onCheckedChange={setAutoGenerate}
                    aria-label={t('ui.vouchers.generateCodes')}
                    className="mt-0.5"
                  />
                </div>

                {autoGenerate && (
                  <label className="block text-sm font-semibold text-foreground">
                    {t('ui.vouchers.codePrefix')}
                    <input
                      value={codePrefix}
                      onChange={(event) => setCodePrefix(event.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 20))}
                      className="mt-1.5 h-10 w-full rounded-lg border border-[#D1D5DB] bg-card px-3 font-mono text-sm font-medium uppercase text-foreground outline-none transition-colors hover:border-[#9CA3AF] focus-visible:border-primary focus-visible:ring-2 focus-visible:ring-primary/15 dark:border-border"
                      placeholder={DEMO_VOUCHER_PREFIX}
                      aria-describedby="voucher-prefix-help"
                    />
                    <span id="voucher-prefix-help" className="mt-1.5 block text-xs font-normal text-muted-foreground">
                      {t('ui.vouchers.codePrefixHelp')}
                    </span>
                  </label>
                )}
              </div>

              <p className="text-xs leading-5 text-muted-foreground">{t('ui.vouchers.csvFormatHelp')}</p>
            </div>

            {bulkMessage && !uploadBusy && (
              <div role="alert" className="mt-5 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700 dark:border-red-500/30 dark:bg-red-500/10 dark:text-red-200">
                <p className="font-semibold">{bulkMessage}</p>
                {failedRowList}
              </div>
            )}

            <div className="mt-6 flex items-center justify-end gap-2.5 border-t border-[#F1F3F7] pt-4 dark:border-border">
              <Button
                type="button"
                variant="outline"
                onClick={() => { setIsDraggingCsv(false); closeUploadDialog(); }}
                disabled={uploadBusy}
                className="min-h-10 px-4 text-sm font-semibold"
              >
                {t('ui.vouchers.cancel')}
              </Button>
              <Button
                type="button"
                onClick={() => void uploadCsv()}
                disabled={(!uploadFile && !generatedCsv) || uploadBusy || (autoGenerate && codePrefix.trim().length < 2)}
                className="min-h-10 px-5 text-sm font-semibold"
              >
                {uploadBusy ? t('ui.vouchers.uploading') : t('ui.vouchers.uploadCsv')}
              </Button>
            </div>
          </div>
        </div>
      )}
      {vendorId && csvBuilderOpen && <VoucherCsvBuilder key={`open:${csvDraft?.id || 'new'}`} open={csvBuilderOpen} outlets={outlets} products={products} isOutletManager={isOutletManager} assignedOutletIds={isOutletManager ? user?.activeOutletIds : undefined} drafts={csvDrafts} initialDraft={csvDraft} onLoadDraft={loadCsvDraft} onSaveDraft={saveCsvDraft} onDeleteDraft={deleteCsvDraft} onBack={returnToUpload} onUseCsv={useBuiltCsv} />}
      <ActionConfirmationDialog open={Boolean(pendingAction)} title={confirmationCopy?.title || ''} description={confirmationCopy?.description || ''} confirmLabel={confirmationCopy?.confirmLabel || t('ui.vouchers.confirm')} tone={confirmationCopy?.tone} busy={actionBusy} onCancel={() => { if (!actionBusy) setPendingAction(null); }} onConfirm={() => void confirmPendingAction()} />
      {selectedVoucher && canReview(selectedVoucher) && <div className="vp-sheet-up-in fixed inset-x-0 bottom-5 z-[70] mx-auto flex max-w-md gap-2 rounded-full border border-border bg-card p-2.5 shadow-[0_18px_42px_-12px_rgba(15,23,42,0.22)]"><button type="button" disabled={reviewBusy} onClick={() => void reviewVoucher(selectedVoucher, 'approve')} className="inline-flex flex-1 cursor-pointer items-center justify-center rounded-full bg-emerald-600 px-4 py-2.5 text-sm font-semibold text-emerald-50 transition-[background-color,transform] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] hover:bg-emerald-700 active:scale-[0.97] motion-reduce:transform-none">{t('ui.vouchers.approve')}</button><button type="button" disabled={reviewBusy} onClick={() => void reviewVoucher(selectedVoucher, 'reject')} className="inline-flex flex-1 cursor-pointer items-center justify-center rounded-full bg-destructive/10 px-4 py-2.5 text-sm font-semibold text-destructive transition-[background-color,transform] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] hover:bg-destructive/15 active:scale-[0.97] motion-reduce:transform-none">{t('ui.vouchers.reject')}</button></div>}
    </div>
  );
}
