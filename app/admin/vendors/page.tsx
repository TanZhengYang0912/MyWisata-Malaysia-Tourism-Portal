'use client';

import { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { format } from 'date-fns';
import { formatCsvCell } from '@/lib/export-csv';
import {
  Archive,
  Check,
  ChevronRight,
  Clipboard,
  Copy,
  ExternalLink,
  FileText,
  Filter,
  Layers,
  Mail,
  MapPin,
  Package,
  RefreshCw,
  Search,
  ShieldCheck,
  Store,
  UserRound,
  X,
  XCircle,
} from 'lucide-react';
import { Pagination } from '@/components/shared/pagination';
import { StatusBadge } from '@/components/shared/status-badge';
import { AiDraftEmailModal } from '@/components/admin/ai-draft-email-modal';
import { VendorReasonModal } from '@/components/admin/vendor-reason-modal';
import { ReviewWait } from '@/components/admin/review-wait';
import type { ReviewReasonCategory } from '@/lib/validation/review-reasons';
import { AdminSegmentedFilter } from '@/components/admin/segmented-filter';
import { AdminFilterBar, adminFilterControlClassName } from '@/components/admin/filter-bar';
import { AdminMetricGrid, AdminPageHeader, AdminPageShell } from '@/components/admin/admin-page-shell';
import { AdminMobileRecordCard } from '@/components/admin/admin-mobile-record-card';
import { useAppDialog } from '@/components/providers/app-dialog';
import { useActionFeedback } from '@/components/providers/action-feedback';
import { useTranslation } from 'react-i18next';
import Link from 'next/link';
import { formatMYRFromSen } from '@/lib/i18n/format';
import { feeLabel, type FeeTier } from '@/lib/vendor/fee-tiers';
import { CreateEventVendorModal } from './create-event-vendor-modal';
import { Button } from '@/components/ui/button';
import { useVisibleReviewRefresh } from '@/hooks/use-visible-review-refresh';
import { ReviewRefreshStatus } from '@/components/admin/review-refresh-status';

type VendorStatus = 'pending' | 'approved' | 'rejected' | 'suspended';
// 'welcomed' is UI-only — not a real vendors.status value. It's a narrower
// view of the 'approved' rows: those that have already received the
// AI-drafted approval email (approval_email_sent_at IS NOT NULL). See the
// migration comment in supabase/migrations/20260807010000_... for why this
// isn't a new status value.
type FilterStatus = 'all' | VendorStatus | 'welcomed';
type KycFilter = 'all' | 'unverified' | 'pending' | 'approved' | 'rejected';
type ActionType = 'approve' | 'reject' | 'request_information' | 'accept_information' | 'suspend' | 'unsuspend';

interface VendorOwner {
  full_name: string | null;
  email: string | null;
  kyc_status?: string | null;
}

interface VendorData {
  id: string;
  name: string;
  slug: string;
  status: VendorStatus;
  /** 'event' vendors sell only at events; approval needs the owner's KYC. */
  kind?: 'shop' | 'event';
  created_at: string;
  /** Set only while the application waits for staff. */
  waiting_since?: string | null;
  description: string | null;
  business_type: string | null;
  business_types?: string[] | null;
  logo_url: string | null;
  cover_url: string | null;
  approved_at: string | null;
  approval_email_sent_at: string | null;
  rejection_reason: string | null;
  users: VendorOwner | VendorOwner[] | null;
  outlets: { count: number }[];
  products: { count: number }[];
  vendor_onboarding_profiles?: { legal_business_name: string | null; registration_number: string | null; contact_name: string | null; contact_email: string | null; contact_phone: string | null; business_address: string | null; status: string; review_note: string | null; review_reason_category?: ReviewReasonCategory | null; information_due_at?: string | null } | { legal_business_name: string | null; registration_number: string | null; contact_name: string | null; contact_email: string | null; contact_phone: string | null; business_address: string | null; status: string; review_note: string | null; review_reason_category?: ReviewReasonCategory | null; information_due_at?: string | null }[] | null;
  vendor_documents?: { count: number }[];
}

interface ApprovedRec {
  id: string;
  vendor_name: string;
}

const PAGE_SIZE = 10;
const STATUS_FILTERS: { value: FilterStatus; label: string; tone: string }[] = [
  { value: 'all', label: 'ui.vendors.filters.all', tone: 'text-muted-foreground' },
  { value: 'pending', label: 'ui.vendors.filters.needsReview', tone: 'text-amber-700 dark:text-amber-400' },
  { value: 'approved', label: 'ui.vendors.status.approved', tone: 'text-primary' },
  { value: 'welcomed', label: 'ui.vendors.status.welcomed', tone: 'text-teal-700 dark:text-teal-400' },
  { value: 'rejected', label: 'ui.vendors.status.rejected', tone: 'text-destructive' },
  { value: 'suspended', label: 'ui.vendors.status.suspended', tone: 'text-muted-foreground' },
];

const STATES = [
  'Johor', 'Kedah', 'Kelantan', 'Kuala Lumpur', 'Labuan', 'Melaka',
  'Negeri Sembilan', 'Pahang', 'Penang', 'Perak', 'Perlis', 'Putrajaya',
  'Sabah', 'Sarawak', 'Selangor', 'Terengganu',
];

const KYC_OPTIONS: { value: KycFilter; label: string }[] = [
  { value: 'all', label: 'ui.vendors.filters.allKyc' },
  { value: 'approved', label: 'ui.vendors.filters.kycApproved' },
  { value: 'pending', label: 'ui.vendors.filters.kycPending' },
  { value: 'unverified', label: 'ui.vendors.filters.kycUnverified' },
  { value: 'rejected', label: 'ui.vendors.filters.kycRejected' },
];

function countOf(value: { count: number }[] | undefined) {
  return value?.[0]?.count ?? 0;
}

function ownerOf(vendor: VendorData): VendorOwner {
  return Array.isArray(vendor.users) ? vendor.users[0] ?? { full_name: null, email: null } : vendor.users ?? { full_name: null, email: null };
}

/** An event vendor has no page to send documents from once it is approved. */
function canRequestInformation(vendor: VendorData): boolean {
  return vendor.status === 'pending' || (vendor.status === 'approved' && vendor.kind !== 'event');
}

function canApproveVendor(vendor: VendorData) {
  if (vendor.status === 'pending') return true;
  if (vendor.status !== 'rejected') return false;
  if (vendor.kind === 'event') return ownerOf(vendor).kyc_status === 'approved';
  const onboarding = Array.isArray(vendor.vendor_onboarding_profiles)
    ? vendor.vendor_onboarding_profiles[0]
    : vendor.vendor_onboarding_profiles;
  return countOf(vendor.vendor_documents) > 0 || onboarding?.status === 'submitted' || onboarding?.status === 'under_review';
}

function initials(name: string) {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase())
    .join('') || 'V';
}

export default function AdminVendorsPage() {
  const { t } = useTranslation('admin');
  const searchParams = useSearchParams();
  const { confirm, prompt } = useAppDialog();
  const { showFeedback } = useActionFeedback();
  const [vendors, setVendors] = useState<VendorData[]>([]);
  const [counts, setCounts] = useState<Record<FilterStatus, number>>({ all: 0, pending: 0, approved: 0, welcomed: 0, rejected: 0, suspended: 0 });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<FilterStatus>(() => searchParams.get('filter') === 'pending' ? 'pending' : 'all');
  const [search, setSearch] = useState('');
  const [stateFilter, setStateFilter] = useState('all');
  const [kycFilter, setKycFilter] = useState<KycFilter>('all');
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [activeVendor, setActiveVendor] = useState<VendorData | null>(null);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [approvedRecs, setApprovedRecs] = useState<ApprovedRec[]>([]);
  const [linkingVendor, setLinkingVendor] = useState<string | null>(null);
  const [selectedRec, setSelectedRec] = useState<Record<string, string>>({});
  const [approvalEmailTarget, setApprovalEmailTarget] = useState<{ id: string; name: string; defaultEmail?: string } | null>(null);
  const [eventVendorOpen, setEventVendorOpen] = useState(false);
  const [reasonModal, setReasonModal] = useState<{ vendors: VendorData[]; isBatch: boolean; action: 'reject' | 'suspend' | 'request_information' } | null>(null);
  const [loadedAt, setLoadedAt] = useState(0);

  const loadVendors = useCallback(async (signal?: AbortSignal) => {
    if (!signal) setLoading(true);
    setError(null);

    try {
      const query = new URLSearchParams({
        page: String(page),
        filter,
        search,
        state: stateFilter,
        kyc: kycFilter,
      });
      if (signal) query.set("refresh", "1");
      const response = await fetch(`/api/admin/vendors?${query}`, { cache: 'no-store', signal });
      if (response.status === 401 || response.status === 403) { setVendors([]); setSelectedIds([]); throw Object.assign(new Error(t("reviewRefresh.denied")), { status: response.status }); }
      const payload = await response.json().catch(() => ({})) as {
        data?: {
          vendors: VendorData[];
          total: number;
          counts: Record<FilterStatus, number>;
          approvedRecommendations: ApprovedRec[];
        };
        error?: { message?: string };
      };
      if (!response.ok || !payload.data) throw new Error(payload.error?.message ?? t('ui.vendors.errors.load'));

      setVendors(payload.data.vendors);
      setLoadedAt(Date.now());
      setTotal(payload.data.total);
      setCounts(payload.data.counts);
      if (payload.data.approvedRecommendations) setApprovedRecs(payload.data.approvedRecommendations);
      const visibleIds = new Set(payload.data.vendors.map((vendor) => vendor.id));
      setSelectedIds((current) => current.filter((id) => visibleIds.has(id)));
    } catch (reason) {
      if (signal) throw reason;
      setError(reason instanceof Error ? reason.message : t('ui.vendors.errors.load'));
      setVendors([]);
      setTotal(0);
    } finally {
      if (!signal) setLoading(false);
    }
  }, [filter, kycFilter, page, search, stateFilter, t]);

  const reviewRefresh = useVisibleReviewRefresh({ enabled: true, onRefresh: loadVendors });

  useEffect(() => {
    const timer = window.setTimeout(() => void loadVendors(), search ? 250 : 0);
    return () => window.clearTimeout(timer);
  }, [loadVendors, search]);

  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(null), 3500);
    return () => window.clearTimeout(timer);
  }, [notice]);

  const pageCount = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const currentPageSelected = vendors.filter((vendor) => selectedIds.includes(vendor.id));
  const allCurrentPageSelected = vendors.length > 0 && vendors.every((vendor) => selectedIds.includes(vendor.id));
  const pendingCount = counts.pending;

  function toggleSelected(id: string) {
    setSelectedIds((current) => current.includes(id) ? current.filter((item) => item !== id) : [...current, id]);
  }

  function togglePageSelection() {
    setSelectedIds((current) => allCurrentPageSelected
      ? current.filter((id) => !vendors.some((vendor) => vendor.id === id))
      : [...new Set([...current, ...vendors.map((vendor) => vendor.id)])]);
  }


  async function requestAction(
    vendorId: string,
    action: ActionType,
    reason?: string,
    overrideMissingDocuments = false,
    reasonCategory?: ReviewReasonCategory,
  ) {
    const endpoint = action !== 'suspend' && action !== 'unsuspend'
      ? `/api/admin/vendors/${vendorId}/approve`
      : `/api/admin/vendors/${vendorId}/suspend`;
    const body = action === 'unsuspend'
      ? { action }
      : {
          action,
          ...(reason ? { reason } : {}),
          ...(reasonCategory ? { reasonCategory } : {}),
          ...(overrideMissingDocuments ? { overrideMissingDocuments: true } : {}),
        };
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const result = await response.json().catch(() => ({})) as { error?: { code?: string; message?: string } | string; message?: string };
    if (!response.ok) {
      const failure = typeof result.error === 'object' ? result.error : null;
      const errMessage = failure?.code === 'OWNER_KYC_REQUIRED'
        ? t('ui.vendors.errors.ownerKycRequired')
        : failure?.code === 'BUSINESS_DOCUMENT_REQUIRED'
          ? t('ui.vendors.errors.businessDocumentRequired')
          : failure?.code === 'OVERRIDE_REASON_REQUIRED'
            ? t('ui.vendors.errors.overrideReasonRequired')
            : (failure?.message ?? (typeof result.error === 'string' ? result.error : undefined) ?? result.message ?? t('ui.vendors.errors.action'));
      throw Object.assign(new Error(errMessage), { code: failure?.code });
    }
    showFeedback('success', result.message ?? t('ui.actions.' + action));
  }

  async function runAction(
    vendor: VendorData,
    action: ActionType,
    reason?: string,
    overrideMissingDocuments = false,
    reasonCategory?: ReviewReasonCategory,
  ) {
    const actionLabel = action === 'unsuspend' ? t('ui.actions.reactivate') : t(`ui.actions.${action}`);
    setBusyAction(`${action}:${vendor.id}`);
    try {
      await requestAction(vendor.id, action, reason, overrideMissingDocuments, reasonCategory);
      setNotice(t('ui.vendors.actionSuccess', { name: vendor.name, action: actionLabel }));
      setActiveVendor(null);
      await loadVendors();
    } catch (requestError) {
      const code = (requestError as { code?: string } | null)?.code;
      if (action === 'approve' && !overrideMissingDocuments && code === 'BUSINESS_DOCUMENT_REQUIRED') {
        const overrideReason = await prompt(t('ui.vendors.confirm.overrideMissingDocumentsPrompt', { name: vendor.name }));
        if (overrideReason === null) {
          setError(requestError instanceof Error ? requestError.message : t('ui.vendors.errors.businessDocumentRequired'));
          return;
        }
        const trimmedReason = overrideReason.trim();
        if (trimmedReason.length < 5) {
          setError(t('ui.vendors.errors.overrideReasonRequired'));
          return;
        }
        await requestAction(vendor.id, 'approve', trimmedReason, true);
        setNotice(t('ui.vendors.actionSuccess', { name: vendor.name, action: actionLabel }));
        setActiveVendor(null);
        await loadVendors();
        return;
      }
      setError(requestError instanceof Error ? requestError.message : t('ui.vendors.errors.action'));
    } finally {
      setBusyAction(null);
    }
  }

  async function handleAction(vendor: VendorData, action: ActionType) {
    if (action === 'approve' && !(await confirm(t('ui.vendors.confirm.approve', { name: vendor.name })))) return;
    if (action === 'unsuspend' && !(await confirm(t('ui.vendors.confirm.reactivate', { name: vendor.name })))) return;
    if (action === 'reject' || action === 'suspend' || action === 'request_information') {
      setReasonModal({ vendors: [vendor], isBatch: false, action });
      return;
    }
    await runAction(vendor, action);
  }

  async function runBatch(action: ActionType) {
    const eligible = currentPageSelected.filter((vendor) => (
      action === 'approve' ? canApproveVendor(vendor) :
      action === 'reject' ? vendor.status === 'pending' :
      action === 'request_information' ? canRequestInformation(vendor) :
      action === 'suspend' ? vendor.status === 'approved' :
      vendor.status === 'suspended'
    ));
    if (!eligible.length) {
      setNotice(t('ui.vendors.batch.noneEligible', { action: action === 'unsuspend' ? t('ui.actions.reactivate') : t(`ui.actions.${action}`) }));
      return;
    }
    if (action === 'reject' || action === 'suspend' || action === 'request_information') {
      setReasonModal({ vendors: eligible, isBatch: true, action });
      return;
    }
    if (!(await confirm(t('ui.vendors.batch.confirm', { action: action === 'unsuspend' ? t('ui.actions.reactivate') : t(`ui.actions.${action}`), count: eligible.length })))) return;
    await applyBatch(eligible, action);
  }

  async function applyBatch(eligible: VendorData[], action: ActionType, reason?: string, reasonCategory?: ReviewReasonCategory) {
    setBusyAction(`batch:${action}`);
    try {
      const results = await Promise.allSettled(eligible.map((vendor) => requestAction(vendor.id, action, reason, false, reasonCategory)));
      const failed = results.filter((result) => result.status === 'rejected').length;
      setNotice(failed
        ? t('ui.vendors.batch.partial', { updated: eligible.length - failed, failed })
        : t('ui.vendors.batch.success', { count: eligible.length }));
      await loadVendors();
    } finally {
      setBusyAction(null);
    }
  }

  function exportCurrentView() {
    const header = ['Vendor ID', 'Vendor', 'Owner', 'Email', 'Status', 'Outlets', 'Listings', 'Submitted'];
    const rows = vendors.map((vendor) => {
      const owner = ownerOf(vendor);
      return [vendor.id, vendor.name, owner.full_name ?? '', owner.email ?? '', vendor.status, countOf(vendor.outlets), countOf(vendor.products), vendor.created_at];
    });
    const csv = '\uFEFF' + [header, ...rows].map((row) => row.map((cell) => formatCsvCell(cell)).join(',')).join('\r\n');
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = 'vendor-management.csv';
    link.click();
    URL.revokeObjectURL(url);
  }

  async function copyVendorId(id: string) {
    await navigator.clipboard?.writeText(id);
    setNotice(t('ui.vendors.vendorIdCopied'));
  }

  async function handleLinkRecommendation(vendorId: string) {
    const recommendationId = selectedRec[vendorId];
    if (!recommendationId) {
      setNotice(t('ui.vendors.recommendations.selectFirst'));
      return;
    }
    setLinkingVendor(vendorId);
    try {
      const response = await fetch('/api/admin/vendors/link-recommendation', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ vendorId, recommendationId }),
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(payload?.error?.message ?? t('ui.vendors.recommendations.linkError'));
      setApprovedRecs((current) => current.filter((recommendation) => recommendation.id !== recommendationId));
      setSelectedRec((current) => {
        const next = { ...current };
        delete next[vendorId];
        return next;
      });
      setNotice(t('ui.vendors.recommendations.linked'));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : t('ui.vendors.recommendations.linkError'));
    } finally {
      setLinkingVendor(null);
    }
  }

  function onOpenApprovalEmail(vendor: VendorData) {
    const owner = ownerOf(vendor);
    const onboarding = Array.isArray(vendor.vendor_onboarding_profiles) ? vendor.vendor_onboarding_profiles[0] : vendor.vendor_onboarding_profiles;
    setApprovalEmailTarget({ id: vendor.id, name: vendor.name, defaultEmail: onboarding?.contact_email ?? owner.email ?? undefined });
  }

  return (
    <AdminPageShell className="text-foreground">
      <div className="flex flex-wrap items-center gap-3 text-xs text-muted-foreground"><Button type="button" size="sm" variant="outline" onClick={reviewRefresh.refresh}>{t("actions.refresh")}</Button><ReviewRefreshStatus refresh={reviewRefresh} /></div>
        <AdminPageHeader
          eyebrow={<><Store size={16} /> {t('ui.vendors.eyebrow')}</>}
          title={t('ui.vendors.title')}
          actions={<>
            <Link href="/admin/vendors/platform-fees" className="inline-flex items-center gap-2 rounded-xl border border-border bg-card px-4 py-2.5 text-sm font-semibold text-muted-foreground shadow-sm transition hover:border-ring hover:text-primary">
              <Layers size={16} /> {t('ui.platformFees.title')}
            </Link>
            <button type="button" onClick={() => setEventVendorOpen(true)} className="inline-flex items-center gap-2 rounded-xl border border-border bg-card px-4 py-2.5 text-sm font-semibold text-muted-foreground shadow-sm transition hover:border-ring hover:text-primary">
              <Mail size={16} /> {t('ui.vendors.eventVendor.open')}
            </button>
            <button type="button" onClick={exportCurrentView} className="inline-flex items-center gap-2 rounded-xl border border-border bg-card px-4 py-2.5 text-sm font-semibold text-muted-foreground shadow-sm transition hover:border-ring hover:text-primary">
              <ExternalLink size={16} /> {t('ui.vendors.export')}
            </button>
            <button type="button" onClick={() => void loadVendors()} className="inline-flex items-center gap-2 rounded-xl bg-primary px-4 py-2.5 text-sm font-semibold text-primary-foreground shadow-sm transition hover:bg-primary/90">
              <RefreshCw size={16} className={loading ? 'animate-spin' : ''} /> {t('ui.actions.refresh')}
            </button>
          </>}
        />

        <div aria-label={t('ui.vendors.summary')}>
          <AdminMetricGrid items={[
            { label: t('ui.vendors.stats.total'), value: counts.all.toLocaleString() },
            { label: t('ui.vendors.stats.needsReview'), value: pendingCount.toLocaleString(), detail: pendingCount ? t('ui.vendors.stats.actionNeeded') : t('ui.vendors.stats.queueClear') },
            { label: t('ui.vendors.status.approved'), value: (counts.approved + counts.welcomed).toLocaleString(), detail: t('ui.vendors.stats.live') },
            { label: t('ui.vendors.status.suspended'), value: counts.suspended.toLocaleString(), detail: counts.suspended ? t('ui.vendors.stats.needsAttention') : t('ui.vendors.stats.noActiveHolds') },
          ]} />
        </div>

        <section className="overflow-hidden rounded-2xl border border-border bg-card shadow-[0_12px_40px_rgba(1,0,102,0.06)]">
          <div className="border-b border-border px-5 pt-5 sm:px-6">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-bold">{t('ui.vendors.applications.title')}</h2>
              </div>
              <span className="rounded-full bg-secondary px-3 py-1.5 text-xs font-semibold text-primary">{t('ui.vendors.matching', { count: total })}</span>
            </div>
            <div className="mt-5">
              <AdminSegmentedFilter
                value={filter}
                ariaLabel={t('ui.vendors.statusLabel')}
                items={STATUS_FILTERS.map((item) => ({ value: item.value, label: t(item.label), count: counts[item.value] }))}
                onChange={(value) => { setPage(1); setFilter(value as FilterStatus); }}
              />
            </div>
          </div>

          <AdminFilterBar className="rounded-none border-x-0 border-t-0">
            <label className="relative min-w-[220px] flex-1">
              <Search size={17} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-muted-foreground" />
              <input value={search} onChange={(event) => { setPage(1); setSearch(event.target.value); }} placeholder={t('ui.vendors.searchPlaceholder')} className={`${adminFilterControlClassName} w-full pl-10 pr-4`} />
            </label>
            <div className="flex shrink-0 flex-wrap gap-3">
              <label className="relative">
                <MapPin size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
                <select value={stateFilter} onChange={(event) => { setPage(1); setStateFilter(event.target.value); }} className={`${adminFilterControlClassName} min-w-[155px] appearance-none pl-9 pr-8 text-muted-foreground`}>
                  <option value="all">{t('ui.vendors.filters.allStates')}</option>
                  {STATES.map((state) => <option key={state} value={state}>{state}</option>)}
                </select>
              </label>
              <label className="relative">
                <ShieldCheck size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
                <select value={kycFilter} onChange={(event) => { setPage(1); setKycFilter(event.target.value as KycFilter); }} className={`${adminFilterControlClassName} min-w-[165px] appearance-none pl-9 pr-8 text-muted-foreground`}>
                  {KYC_OPTIONS.map((option) => <option key={option.value} value={option.value}>{t(option.label)}</option>)}
                </select>
              </label>
              <button type="button" onClick={() => { setPage(1); setSearch(''); setStateFilter('all'); setKycFilter('all'); setFilter('all'); }} className="inline-flex h-11 items-center gap-2 rounded-xl border border-border bg-card px-3.5 text-sm font-semibold text-muted-foreground hover:text-primary">
                <Filter size={15} /> {t('ui.actions.clear')}
              </button>
            </div>
          </AdminFilterBar>

          {selectedIds.length > 0 && (
            <div className="flex flex-wrap items-center gap-2 border-b border-border bg-secondary px-4 py-3 sm:px-5">
              <span className="mr-2 text-sm font-semibold text-primary">{t('ui.batch.selected', { count: selectedIds.length })}</span>
              <BatchButton label={t('ui.actions.approve')} icon={Check} onClick={() => void runBatch('approve')} disabled={busyAction !== null} />
              <BatchButton label={t('ui.actions.reject')} icon={XCircle} onClick={() => void runBatch('reject')} disabled={busyAction !== null} tone="danger" />
              <BatchButton label={t('ui.actions.requestInfo')} icon={Clipboard} onClick={() => void runBatch('request_information')} disabled={busyAction !== null} />
              <BatchButton label={t('ui.actions.suspend')} icon={Archive} onClick={() => void runBatch('suspend')} disabled={busyAction !== null} tone="danger" />
              <BatchButton label={t('ui.actions.reactivate')} icon={RefreshCw} onClick={() => void runBatch('unsuspend')} disabled={busyAction !== null} />
              <button type="button" onClick={() => setSelectedIds([])} className="ml-auto text-xs font-semibold text-muted-foreground hover:text-foreground">{t('ui.batch.clearSelection')}</button>
            </div>
          )}

          {error && <div className="mx-5 mt-4 rounded-xl border border-destructive/30 bg-destructive/10 px-4 py-3 text-sm text-destructive">{error}</div>}
          {notice && <div className="mx-5 mt-4 rounded-xl border border-border bg-secondary px-4 py-3 text-sm text-primary">{notice}</div>}

          <div className="hidden overflow-x-auto lg:block">
            <table className="w-full min-w-[920px] text-left text-sm">
              <thead className="bg-muted text-[11px] uppercase tracking-[0.14em] text-muted-foreground">
                <tr>
                  <th className="w-12 px-5 py-4"><input type="checkbox" checked={allCurrentPageSelected} onChange={togglePageSelection} aria-label={t('ui.vendors.selectAllPage')} className="h-4 w-4 rounded border-border accent-[#010066]" /></th>
                  <th className="px-3 py-4">{t('ui.table.vendor')}</th>
                  <th className="px-3 py-4">{t('ui.table.owner')}</th>
                  <th className="px-3 py-4">{t('ui.table.footprint')}</th>
                  <th className="px-3 py-4">{t('ui.table.kyc')}</th>
                  <th className="px-3 py-4">{t('ui.table.status')}</th>
                  <th className="px-3 py-4">{t('ui.table.submitted')}</th>
                  <th className="px-5 py-4 text-center">{t('ui.table.action')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-border">
                {loading ? (
                  <tr><td colSpan={8} className="px-5 py-16 text-center text-sm text-muted-foreground">{t('ui.vendors.loading')}</td></tr>
                ) : vendors.length === 0 ? (
                  <tr><td colSpan={8} className="px-5 py-16 text-center"><div className="mx-auto flex max-w-xs flex-col items-center"><div className="mb-3 rounded-2xl bg-muted p-3 text-muted-foreground"><Search size={22} /></div><p className="font-semibold text-foreground">{t('ui.vendors.empty.title')}</p><p className="mt-1 text-xs text-muted-foreground">{t('ui.vendors.empty.description')}</p></div></td></tr>
                ) : vendors.map((vendor) => {
                  const owner = ownerOf(vendor);
                  const isSelected = selectedIds.includes(vendor.id);
                  return (
                    <tr key={vendor.id} className={`group transition hover:bg-muted/60 ${isSelected ? 'bg-secondary' : ''}`}>
                      <td className="px-5 py-4 align-top"><input type="checkbox" checked={isSelected} onChange={() => toggleSelected(vendor.id)} aria-label={t('ui.vendors.selectVendor', { name: vendor.name })} className="mt-1 h-4 w-4 rounded border-border accent-[#010066]" /></td>
                      <td className="px-3 py-4 align-top">
                        <button type="button" onClick={() => setActiveVendor(vendor)} className="flex max-w-[290px] items-start gap-3 text-left">
                          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-secondary text-sm font-bold text-primary">{initials(vendor.name)}</div>
                          <span className="min-w-0"><span className="block truncate font-bold text-foreground group-hover:text-primary">{vendor.name}</span>{vendor.kind === 'event' && <span className="mt-1 inline-flex rounded-full bg-amber-100 dark:bg-amber-500/15 px-2 py-0.5 text-[10px] font-bold text-amber-900 dark:text-amber-200">{t('ui.vendors.eventVendor.badge')}</span>}<span className="mt-1 flex items-center gap-1 font-mono text-[11px] text-muted-foreground">{vendor.id.slice(0, 8)}… <Copy size={11} /></span></span>
                        </button>
                      </td>
                      <td className="px-3 py-4 align-top"><div className="flex items-start gap-2"><UserRound size={15} className="mt-0.5 shrink-0 text-muted-foreground" /><span><span className="block font-semibold text-foreground">{owner.full_name ?? t('ui.vendors.ownerUnnamed')}</span><span className="mt-1 block max-w-[210px] truncate text-xs text-muted-foreground">{owner.email ?? t('ui.vendors.noEmail')}</span></span></div></td>
                      <td className="px-3 py-4 align-top"><div className="flex gap-3 text-xs text-muted-foreground"><span className="inline-flex items-center gap-1"><MapPin size={14} /> {t('ui.vendors.outlets', { count: countOf(vendor.outlets) })}</span><span className="inline-flex items-center gap-1"><Package size={14} /> {t('ui.vendors.listings', { count: countOf(vendor.products) })}</span></div></td>
                      <td className="px-3 py-4 align-top"><span className={`inline-flex items-center gap-1.5 text-xs font-semibold ${owner.kyc_status === 'approved' ? 'text-primary' : owner.kyc_status === 'pending' ? 'text-amber-700 dark:text-amber-400' : 'text-muted-foreground'}`}><span className="h-1.5 w-1.5 rounded-full bg-current" />{t(`ui.users.status.${owner.kyc_status ?? 'unverified'}`)}</span></td>
                      <td className="px-3 py-4 align-top">
                        <StatusBadge status={vendor.status} label={vendor.status === 'suspended' ? t('ui.vendors.status.suspended') : undefined} />
                        {vendor.status === 'approved' && vendor.approval_email_sent_at && <span className="ml-1.5 text-[10px] font-semibold text-teal-700 dark:text-teal-400"><span aria-hidden="true">·</span> {t('ui.vendors.status.welcomed')}</span>}
                      </td>
                      <td className="whitespace-nowrap px-3 py-4 align-top text-xs text-muted-foreground">{format(new Date(vendor.created_at), 'd MMM yyyy')}{vendor.waiting_since && <span className="mt-1 block">{t('reviewReason.waiting')}: <ReviewWait since={vendor.waiting_since} now={loadedAt} /></span>}</td>
                      <td className="px-5 py-4 align-top text-center"><button type="button" onClick={() => setActiveVendor(vendor)} className="inline-flex items-center gap-1.5 rounded-lg border border-border px-2.5 py-1.5 text-xs font-semibold text-muted-foreground opacity-70 transition hover:border-ring hover:text-primary group-hover:opacity-100">{t('ui.actions.review')} <ChevronRight size={14} /></button></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          <div className="space-y-3 p-3 lg:hidden">
            <label className="flex min-h-11 items-center gap-3 rounded-xl border border-border bg-background px-3 text-sm font-medium text-foreground">
              <input type="checkbox" checked={allCurrentPageSelected} onChange={togglePageSelection} aria-label={t('ui.vendors.selectAllPage')} className="h-4 w-4 rounded border-border accent-[#010066]" />
              {t('ui.vendors.selectAllPage')}
            </label>
            {loading ? (
              <div className="space-y-3">{Array.from({ length: 5 }).map((_, index) => <div key={index} className="h-44 animate-pulse rounded-2xl bg-muted" />)}</div>
            ) : vendors.length === 0 ? (
              <div className="rounded-xl border border-dashed border-border px-4 py-10 text-center">
                <Search size={22} className="mx-auto mb-3 text-muted-foreground" />
                <p className="font-semibold text-foreground">{t('ui.vendors.empty.title')}</p>
                <p className="mt-1 text-xs text-muted-foreground">{t('ui.vendors.empty.description')}</p>
              </div>
            ) : vendors.map((vendor) => {
              const owner = ownerOf(vendor);
              const isSelected = selectedIds.includes(vendor.id);
              return (
                <AdminMobileRecordCard
                  key={vendor.id}
                  header={
                    <div className="flex min-w-0 flex-1 items-start gap-3">
                      <label className="flex h-11 w-11 shrink-0 items-center justify-center">
                        <input type="checkbox" checked={isSelected} onChange={() => toggleSelected(vendor.id)} aria-label={t('ui.vendors.selectVendor', { name: vendor.name })} className="h-4 w-4 rounded border-border accent-[#010066]" />
                      </label>
                      <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-secondary text-sm font-bold text-primary">{initials(vendor.name)}</div>
                      <div className="min-w-0 flex-1">
                        <p className="break-words font-bold text-foreground">{vendor.name}</p>
                        {vendor.kind === 'event' && <span className="mt-1 inline-flex rounded-full bg-amber-100 dark:bg-amber-500/15 px-2 py-0.5 text-[10px] font-bold text-amber-900 dark:text-amber-200">{t('ui.vendors.eventVendor.badge')}</span>}
                        <div className="mt-1 flex min-w-0 items-center gap-1 text-[11px] text-muted-foreground">
                          <code className="min-w-0 break-all font-mono">{vendor.id}</code>
                          <button type="button" onClick={() => void copyVendorId(vendor.id)} aria-label={t('ui.vendors.drawer.copyId')} className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-primary hover:bg-secondary"><Copy size={15} aria-hidden="true" /></button>
                        </div>
                      </div>
                    </div>
                  }
                  footer={
                    <button type="button" onClick={() => setActiveVendor(vendor)} className="inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-xl border border-border px-3 text-sm font-semibold text-foreground transition hover:bg-secondary">
                      {t('ui.actions.review')} <ChevronRight size={16} aria-hidden="true" />
                    </button>
                  }
                >
                  <dl className="grid grid-cols-2 gap-x-4 gap-y-3 text-sm">
                    <div className="col-span-2 min-w-0">
                      <dt className="text-xs font-medium text-muted-foreground">{t('ui.table.owner')}</dt>
                      <dd className="mt-1 break-words font-semibold text-foreground">{owner.full_name ?? t('ui.vendors.ownerUnnamed')}</dd>
                      <dd className="mt-0.5 break-all text-xs text-muted-foreground">{owner.email ?? t('ui.vendors.noEmail')}</dd>
                    </div>
                    <div>
                      <dt className="text-xs font-medium text-muted-foreground">{t('ui.table.footprint')}</dt>
                      <dd className="mt-1 text-foreground">{t('ui.vendors.outlets', { count: countOf(vendor.outlets) })}</dd>
                      <dd className="mt-0.5 text-foreground">{t('ui.vendors.listings', { count: countOf(vendor.products) })}</dd>
                    </div>
                    <div>
                      <dt className="text-xs font-medium text-muted-foreground">{t('ui.table.kyc')}</dt>
                      <dd className={`mt-1 break-words text-sm font-semibold ${owner.kyc_status === 'approved' ? 'text-primary' : owner.kyc_status === 'pending' ? 'text-amber-700 dark:text-amber-400' : 'text-muted-foreground'}`}>{t(`ui.users.status.${owner.kyc_status ?? 'unverified'}`)}</dd>
                    </div>
                    <div>
                      <dt className="text-xs font-medium text-muted-foreground">{t('ui.table.status')}</dt>
                      <dd className="mt-1 flex flex-wrap items-center gap-1"><StatusBadge status={vendor.status} label={vendor.status === 'suspended' ? t('ui.vendors.status.suspended') : undefined} />{vendor.status === 'approved' && vendor.approval_email_sent_at && <span className="text-[10px] font-semibold text-teal-700 dark:text-teal-400">{t('ui.vendors.status.welcomed')}</span>}</dd>
                    </div>
                    <div>
                      <dt className="text-xs font-medium text-muted-foreground">{t('ui.table.submitted')}</dt>
                      <dd className="mt-1 text-foreground">{format(new Date(vendor.created_at), 'd MMM yyyy')}</dd>
                    </div>
                    {vendor.waiting_since && <div>
                      <dt className="text-xs font-medium text-muted-foreground">{t('reviewReason.waiting')}</dt>
                      <dd className="mt-1 text-foreground"><ReviewWait since={vendor.waiting_since} now={loadedAt} /></dd>
                    </div>}
                  </dl>
                </AdminMobileRecordCard>
              );
            })}
          </div>

          {total === 0 ? <p className="border-t border-border px-5 py-4 text-xs text-muted-foreground">{t('ui.vendors.noResults')}</p> : <Pagination currentPage={page} totalPages={pageCount} totalItems={total} pageSize={PAGE_SIZE} onPageChange={setPage} disabled={loading} className="mt-0 border-t border-border px-5 py-3" />}
        </section>
      {activeVendor && <VendorDrawer vendor={activeVendor} busyAction={busyAction} onClose={() => setActiveVendor(null)} onAction={(action) => void handleAction(activeVendor, action)} onCopy={() => void copyVendorId(activeVendor.id)} approvedRecs={approvedRecs} selectedRecommendation={selectedRec[activeVendor.id] ?? ''} linkingRecommendation={linkingVendor === activeVendor.id} onSelectRecommendation={(value) => setSelectedRec((current) => ({ ...current, [activeVendor.id]: value }))} onLinkRecommendation={() => void handleLinkRecommendation(activeVendor.id)} onOpenApprovalEmail={() => onOpenApprovalEmail(activeVendor)} />}

      <AiDraftEmailModal
        open={!!approvalEmailTarget}
        target={approvalEmailTarget}
        title={approvalEmailTarget ? t('ui.vendors.approvalEmail.title', { name: approvalEmailTarget.name }) : ''}
        draftUrl={approvalEmailTarget ? `/api/admin/vendors/${approvalEmailTarget.id}/approval-email/draft` : ''}
        sendUrl={approvalEmailTarget ? `/api/admin/vendors/${approvalEmailTarget.id}/approval-email` : ''}
        sendLabel={t('ui.vendors.approvalEmail.send')}
        linkHint={t('ui.vendors.approvalEmail.hint')}
        onClose={() => setApprovalEmailTarget(null)}
        onSent={() => {
          setApprovalEmailTarget(null);
          setActiveVendor(null);
          setNotice(t('ui.vendors.approvalEmail.sent'));
          void loadVendors();
        }}
      />

      <CreateEventVendorModal
        open={eventVendorOpen}
        onClose={() => setEventVendorOpen(false)}
        onSent={(email) => {
          setEventVendorOpen(false);
          setNotice(t('ui.vendors.eventVendor.sent', { email }));
        }}
      />

      <VendorReasonModal
        open={!!reasonModal}
        action={reasonModal?.action ?? null}
        vendors={reasonModal?.vendors ?? []}
        confirmLabel={reasonModal ? (reasonModal.action === 'request_information' ? t('ui.actions.requestInfo') : t(`ui.actions.${reasonModal.action}`)) : ''}
        onClose={() => setReasonModal(null)}
        onConfirm={(reason, reasonCategory) => {
          if (!reasonModal) return;
          setReasonModal(null);
          if (reasonModal.isBatch) void applyBatch(reasonModal.vendors, reasonModal.action, reason, reasonCategory);
          else void runAction(reasonModal.vendors[0], reasonModal.action, reason, false, reasonCategory);
        }}
      />
    </AdminPageShell>
  );
}

function BatchButton({ label, icon: Icon, onClick, disabled, tone = 'default' }: { label: string; icon: typeof Check; onClick: () => void; disabled: boolean; tone?: 'default' | 'danger' }) {
  return <button type="button" onClick={onClick} disabled={disabled} className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold transition disabled:cursor-wait disabled:opacity-50 ${tone === 'danger' ? 'border-destructive/30 bg-card text-destructive hover:bg-destructive/10' : 'border-border bg-card text-primary hover:bg-secondary'}`}><Icon size={14} /> {label}</button>;
}

function VendorDrawer({ vendor, busyAction, onClose, onAction, onCopy, approvedRecs, selectedRecommendation, linkingRecommendation, onSelectRecommendation, onLinkRecommendation, onOpenApprovalEmail }: { vendor: VendorData; busyAction: string | null; onClose: () => void; onAction: (action: ActionType) => void; onCopy: () => void; approvedRecs: ApprovedRec[]; selectedRecommendation: string; linkingRecommendation: boolean; onSelectRecommendation: (value: string) => void; onLinkRecommendation: () => void; onOpenApprovalEmail: () => void }) {
  const { t } = useTranslation('admin');
  const { t: tCommon } = useTranslation('common');
  const owner = ownerOf(vendor);
  const onboarding = Array.isArray(vendor.vendor_onboarding_profiles) ? vendor.vendor_onboarding_profiles[0] : vendor.vendor_onboarding_profiles;
  const actionBusy = busyAction?.endsWith(`:${vendor.id}`);
  const businessTypeSummary = (vendor.business_types && vendor.business_types.length > 0
    ? vendor.business_types
    : vendor.business_type
      ? [vendor.business_type]
      : []
  ).map((value) => value.replaceAll('_', ' ')).join(', ');
  return <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/30 p-4 backdrop-blur-[2px] sm:p-6" role="dialog" aria-modal="true" aria-label={t('ui.vendors.detailsAria', { name: vendor.name })} onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
    <aside className="flex max-h-[calc(100dvh-2rem)] w-full max-w-3xl flex-col overflow-y-auto overscroll-contain rounded-2xl border border-border bg-card shadow-2xl sm:max-h-[calc(100dvh-3rem)]">
      <div className="sticky top-0 z-10 flex items-start justify-between gap-3 border-b border-border bg-card px-6 py-5"><div className="min-w-0"><p className="text-[11px] font-bold uppercase tracking-[0.18em] text-primary">{t('ui.vendors.drawer.profile')}</p><h2 className="mt-1 break-words text-xl font-bold tracking-[-0.03em] text-foreground">{vendor.name}</h2><p className="mt-1 break-all text-xs text-muted-foreground">/{vendor.slug}</p></div><button type="button" onClick={onClose} aria-label={t('ui.vendors.drawer.closeDetails')} className="shrink-0 rounded-lg p-2 text-muted-foreground hover:bg-muted hover:text-foreground"><X size={19} /></button></div>
      <div className="flex-1 space-y-6 px-6 py-6">
        <div className="flex items-center justify-between"><span className="flex items-center"><StatusBadge status={vendor.status} label={vendor.status === 'suspended' ? t('ui.vendors.status.suspended') : undefined} />{vendor.status === 'approved' && vendor.approval_email_sent_at && <span className="ml-1.5 text-[10px] font-semibold text-teal-700 dark:text-teal-400"><span aria-hidden="true">·</span> {t('ui.vendors.status.welcomed')}</span>}</span><span className="text-xs text-muted-foreground">{t('ui.vendors.drawer.added', { date: format(new Date(vendor.created_at), 'd MMM yyyy') })}</span></div>
        <div className="min-w-0 rounded-2xl bg-muted p-4"><p className="text-[11px] font-bold uppercase tracking-[0.14em] text-muted-foreground">{t('ui.vendors.drawer.id')}</p><div className="mt-2 flex items-center justify-between gap-3"><code className="min-w-0 break-all text-xs text-foreground">{vendor.id}</code><button type="button" onClick={onCopy} className="shrink-0 rounded-lg bg-card p-2 text-primary shadow-sm hover:bg-secondary" aria-label={t('ui.vendors.drawer.copyId')}><Copy size={15} /></button></div></div>
        <div><h3 className="mb-3 text-sm font-bold text-foreground">{t('ui.vendors.drawer.ownerVerification')}</h3><div className="flex flex-wrap items-center gap-3 rounded-xl border border-border p-3"><div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-secondary text-sm font-bold text-primary">{initials(owner.full_name ?? t('ui.vendors.ownerUnnamed'))}</div><div className="min-w-0 flex-1"><p className="break-words text-sm font-semibold text-foreground">{owner.full_name ?? t('ui.vendors.ownerUnnamed')}</p><p className="break-all text-xs text-muted-foreground">{owner.email ?? t('ui.vendors.noEmail')}</p></div><span className="shrink-0 text-right text-[11px] font-semibold text-muted-foreground">{t('ui.vendors.kyc')}<br /><span className={owner.kyc_status === 'approved' ? 'text-primary' : 'text-amber-700 dark:text-amber-400'}>{t(`ui.users.status.${owner.kyc_status ?? 'unverified'}`)}</span></span></div></div>
        <div><h3 className="mb-3 text-sm font-bold text-foreground">{t('ui.vendors.drawer.footprint')}</h3><div className="grid grid-cols-2 gap-3"><Metric icon={MapPin} label={t('ui.vendors.outletLabel')} value={countOf(vendor.outlets)} /><Metric icon={Package} label={t('ui.vendors.listingLabel')} value={countOf(vendor.products)} /></div></div>
        <div><h3 className="mb-2 text-sm font-bold text-foreground">{t('ui.vendors.drawer.businessOnboarding')}</h3><dl className="divide-y divide-slate-100 dark:divide-border rounded-xl border border-border text-sm"><DetailRow label={t('ui.vendors.details.businessType')} value={businessTypeSummary || t('ui.vendors.notProvided')} /><DetailRow label={t('ui.vendors.details.legalName')} value={onboarding?.legal_business_name ?? t('ui.vendors.notProvided')} /><DetailRow label={t('ui.vendors.details.registration')} value={onboarding?.registration_number ?? t('ui.vendors.notProvided')} /><DetailRow label={t('ui.vendors.details.contact')} value={onboarding?.contact_name ?? onboarding?.contact_email ?? t('ui.vendors.notProvided')} /><DetailRow label={t('ui.vendors.details.onboarding')} value={onboarding?.status ?? t('ui.vendors.notStarted')} /><DetailRow label={t('ui.vendors.details.documents')} value={String(countOf(vendor.vendor_documents))} />{onboarding?.information_due_at && <DetailRow label={t('ui.vendors.details.documentsDue')} value={format(new Date(onboarding.information_due_at), 'd MMM yyyy')} />}<DetailRow label={t('ui.vendors.details.approvedOn')} value={vendor.approved_at ? format(new Date(vendor.approved_at), 'd MMM yyyy') : t('ui.vendors.notApproved')} />{onboarding?.review_reason_category && <DetailRow label={t('reviewReason.category')} value={tCommon(`reviewReasons.${onboarding.review_reason_category}`)} />}<DetailRow label={t('ui.vendors.details.reviewNote')} value={onboarding?.review_note ?? vendor.rejection_reason ?? t('ui.vendors.noNote')} /></dl></div>
        <VendorDocuments vendorId={vendor.id} />
        <VendorFeeTier vendorId={vendor.id} />
        {vendor.status === 'approved' && approvedRecs.length > 0 && <div><h3 className="mb-2 text-sm font-bold text-foreground">{t('ui.vendors.recommendations.title')}</h3><p className="mb-2 text-xs leading-5 text-muted-foreground">{t('ui.vendors.recommendations.description')}</p><div className="flex gap-2"><select value={selectedRecommendation} onChange={(event) => onSelectRecommendation(event.target.value)} className="min-w-0 flex-1 rounded-xl border border-border bg-card px-3 py-2.5 text-xs text-muted-foreground"><option value="">{t('ui.vendors.recommendations.select')}</option>{approvedRecs.map((recommendation) => <option key={recommendation.id} value={recommendation.id}>{recommendation.vendor_name}</option>)}</select><button type="button" onClick={onLinkRecommendation} disabled={linkingRecommendation || !selectedRecommendation} className="rounded-xl bg-secondary px-3 py-2.5 text-xs font-semibold text-primary disabled:opacity-40">{linkingRecommendation ? t('ui.vendors.recommendations.linking') : t('ui.vendors.recommendations.link')}</button></div></div>}
        {vendor.description && <div><h3 className="mb-2 text-sm font-bold text-foreground">{t('ui.vendors.details.description')}</h3><p className="rounded-xl bg-muted p-3 text-sm leading-6 text-muted-foreground">{vendor.description}</p></div>}
      </div>
      <div className="sticky bottom-0 z-10 border-t border-border bg-card px-6 py-5"><div className="flex flex-wrap gap-2">{vendor.status === 'pending' && <><DrawerAction label={t('ui.vendors.actions.approveVendor')} icon={Check} onClick={() => onAction('approve')} tone="primary" disabled={Boolean(actionBusy)} /><DrawerAction label={t('ui.actions.requestInfo')} icon={Clipboard} onClick={() => onAction('request_information')} tone="primary" disabled={Boolean(actionBusy)} /><DrawerAction label={t('ui.actions.reject')} icon={XCircle} onClick={() => onAction('reject')} tone="danger" disabled={Boolean(actionBusy)} /></>}{vendor.status === 'rejected' && canApproveVendor(vendor) && <DrawerAction label={t('ui.vendors.actions.approveVendor')} icon={Check} onClick={() => onAction('approve')} tone="primary" disabled={Boolean(actionBusy)} />}{vendor.status === 'approved' && !vendor.approval_email_sent_at && <DrawerAction label={t('ui.vendors.approvalEmail.send')} icon={Mail} onClick={onOpenApprovalEmail} tone="primary" disabled={Boolean(actionBusy)} />}{vendor.status === 'approved' && canRequestInformation(vendor) && <DrawerAction label={t('ui.actions.requestInfo')} icon={Clipboard} onClick={() => onAction('request_information')} tone="primary" disabled={Boolean(actionBusy)} />}{vendor.status === 'approved' && onboarding?.information_due_at && <DrawerAction label={t('ui.actions.accept_information')} icon={Check} onClick={() => onAction('accept_information')} tone="primary" disabled={Boolean(actionBusy)} />}{vendor.status === 'approved' && <DrawerAction label={t('ui.vendors.actions.suspendVendor')} icon={Archive} onClick={() => onAction('suspend')} tone="danger" disabled={Boolean(actionBusy)} />}{vendor.status === 'suspended' && <DrawerAction label={t('ui.vendors.actions.reactivateVendor')} icon={RefreshCw} onClick={() => onAction('unsuspend')} tone="primary" disabled={Boolean(actionBusy)} />}<button type="button" onClick={onClose} className="ml-auto rounded-xl border border-border px-4 py-2.5 text-sm font-semibold text-muted-foreground hover:bg-muted">{t('ui.actions.close')}</button></div></div>
    </aside>
  </div>;
}

type AdminVendorDocument = {
  id: string;
  document_type: string;
  original_name: string;
  mime_type: string;
  file_size: number;
  status: string;
  created_at: string;
  url: string | null;
  expires_at?: string | null;
};

function VendorDocuments({ vendorId }: { vendorId: string }) {
  const { t } = useTranslation('admin');
  const [documents, setDocuments] = useState<AdminVendorDocument[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [openingId, setOpeningId] = useState<string | null>(null);
  const [openError, setOpenError] = useState<string | null>(null);

  const refreshDocuments = useCallback(async () => {
    setRefreshing(true);
    setOpenError(null);
    try {
      const response = await fetch(`/api/admin/vendors/${vendorId}/documents`, { cache: 'no-store' });
      const body = await response.json().catch(() => ({})) as { data?: AdminVendorDocument[] };
      if (response.ok && Array.isArray(body.data)) {
        setFailed(false);
        setDocuments(body.data);
      } else {
        setFailed(true);
      }
    } catch {
      setFailed(true);
    } finally {
      setRefreshing(false);
    }
  }, [vendorId]);

  useEffect(() => {
    let active = true;
    fetch(`/api/admin/vendors/${vendorId}/documents`, { cache: 'no-store' })
      .then(async (response) => {
        const body = await response.json().catch(() => ({})) as { data?: AdminVendorDocument[] };
        if (!active) return;
        if (response.ok && Array.isArray(body.data)) {
          setFailed(false);
          setDocuments(body.data);
        } else {
          setFailed(true);
        }
      })
      .catch(() => {
        if (active) setFailed(true);
      });
    return () => { active = false; };
  }, [vendorId]);

  async function openDocumentWithFreshUrl(doc: AdminVendorDocument) {
    setOpeningId(doc.id);
    setOpenError(null);
    try {
      const response = await fetch(
        `/api/admin/vendors/${vendorId}/documents?documentId=${encodeURIComponent(doc.id)}`,
        { cache: 'no-store' },
      );
      const body = await response.json().catch(() => ({})) as { data?: AdminVendorDocument | null };
      const freshUrl = response.ok ? body.data?.url : null;
      if (!freshUrl) {
        setOpenError(t('ui.vendors.documents.refreshError'));
        return;
      }
      setDocuments((current) =>
        current
          ? current.map((item) => (item.id === doc.id ? { ...item, url: freshUrl, expires_at: body.data?.expires_at ?? item.expires_at } : item))
          : current,
      );
      window.open(freshUrl, '_blank', 'noopener,noreferrer');
    } catch {
      setOpenError(t('ui.vendors.documents.refreshError'));
    } finally {
      setOpeningId(null);
    }
  }

  return <div>
    <div className="mb-2 flex items-center justify-between gap-2">
      <h3 className="text-sm font-bold text-foreground">{t('ui.vendors.documents.title')}</h3>
      <button
        type="button"
        onClick={() => void refreshDocuments()}
        disabled={refreshing}
        className="inline-flex items-center gap-1 rounded-lg border border-border bg-card px-2 py-1 text-[11px] font-semibold text-muted-foreground transition hover:border-ring hover:text-primary disabled:opacity-50"
      >
        <RefreshCw size={11} className={refreshing ? 'animate-spin' : ''} aria-hidden="true" />
        {t('ui.actions.refresh')}
      </button>
    </div>
    {openError && <p role="alert" className="mb-2 text-xs text-destructive">{openError}</p>}
    {failed ? (
      <p className="text-xs text-destructive">{t('ui.vendors.documents.loadError')}</p>
    ) : documents === null ? (
      <p className="text-xs text-muted-foreground">{t('ui.vendors.documents.loading')}</p>
    ) : documents.length === 0 ? (
      <p className="rounded-xl border border-dashed border-border px-3 py-2.5 text-xs text-muted-foreground">{t('ui.vendors.documents.empty')}</p>
    ) : (
      <ul className="divide-y divide-slate-100 rounded-xl border border-border dark:divide-border">
        {documents.map((doc) => (
          <li key={doc.id} className="flex items-center justify-between gap-3 px-3 py-2.5 text-xs">
            <div className="flex min-w-0 items-center gap-2.5">
              <FileText size={15} className="shrink-0 text-primary" aria-hidden="true" />
              <div className="min-w-0">
                <p className="truncate font-semibold text-foreground">{doc.original_name}</p>
                <p className="text-[11px] text-muted-foreground">
                  {[
                    doc.document_type.replaceAll('_', ' '),
                    `${Math.max(1, Math.round(doc.file_size / 1024))} KB`,
                    format(new Date(doc.created_at), 'd MMM yyyy'),
                  ].join(' · ')}
                </p>
              </div>
            </div>
            {doc.url ? (
              <button
                type="button"
                disabled={openingId === doc.id}
                onClick={() => void openDocumentWithFreshUrl(doc)}
                className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-lg border border-border bg-card px-2.5 py-1.5 font-semibold text-primary transition hover:bg-secondary disabled:cursor-wait disabled:opacity-60"
              >
                {t('ui.vendors.documents.view')} <ExternalLink size={12} aria-hidden="true" />
              </button>
            ) : (
              <span className="shrink-0 text-[11px] text-muted-foreground">{t('ui.vendors.documents.unavailable')}</span>
            )}
          </li>
        ))}
      </ul>
    )}
  </div>;
}

type VendorFee = { rank: number; pinnedRank: number | null; salesSen: number; tiers: FeeTier[] };

function VendorFeeTier({ vendorId }: { vendorId: string }) {
  const { t } = useTranslation('admin');
  const [fee, setFee] = useState<VendorFee | null>(null);
  const [failed, setFailed] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let active = true;
    fetch(`/api/admin/vendors/${vendorId}/fee-tier`, { cache: 'no-store' })
      .then(async (response) => {
        const body = await response.json() as { data?: VendorFee };
        if (!active) return;
        if (response.ok && body.data) setFee(body.data); else setFailed(true);
      })
      .catch(() => { if (active) setFailed(true); });
    return () => { active = false; };
  }, [vendorId]);

  async function pin(value: string) {
    if (!fee) return;
    setSaving(true);
    try {
      const response = await fetch(`/api/admin/vendors/${vendorId}/fee-tier`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pinnedRank: value ? Number(value) : null, expectedPinnedRank: fee.pinnedRank }),
      });
      const body = await response.json() as { data?: Omit<VendorFee, 'tiers'> };
      if (response.ok && body.data) setFee({ ...fee, ...body.data }); else setFailed(true);
    } finally {
      setSaving(false);
    }
  }

  if (failed) return <p className="text-xs text-destructive">{t('ui.platformFees.drawer.error')}</p>;
  if (!fee) return null;
  const tier = fee.tiers.find((row) => row.rank === (fee.pinnedRank ?? fee.rank));
  return <div>
    <h3 className="mb-2 text-sm font-bold text-foreground">{t('ui.platformFees.drawer.title')}</h3>
    <dl className="divide-y divide-slate-100 dark:divide-border rounded-xl border border-border text-sm">
      <DetailRow label={t('ui.platformFees.drawer.current')} value={tier ? `${tier.name} · ${feeLabel(tier, (sen) => formatMYRFromSen(sen), t('ui.platformFees.perItem'))}` : '—'} />
      <DetailRow label={t('ui.platformFees.drawer.sales')} value={formatMYRFromSen(fee.salesSen)} />
    </dl>
    <label className="mt-2 block text-xs text-muted-foreground">
      <span className="mb-1 block">{t('ui.platformFees.drawer.pin')}</span>
      <select value={fee.pinnedRank ?? ''} disabled={saving} onChange={(event) => void pin(event.target.value)} className="w-full rounded-xl border border-border bg-card px-3 py-2.5 text-xs text-muted-foreground">
        <option value="">{t('ui.platformFees.drawer.bySales')}</option>
        {fee.tiers.map((row) => <option key={row.rank} value={row.rank}>{t('ui.platformFees.drawer.pinTo', { name: row.name })}</option>)}
      </select>
    </label>
  </div>;
}

function Metric({ icon: Icon, label, value }: { icon: typeof MapPin; label: string; value: number }) {
  return <div className="rounded-xl border border-border bg-card p-3"><Icon size={16} className="text-primary" /><p className="mt-3 text-2xl font-bold text-foreground">{value}</p><p className="text-xs text-muted-foreground">{label}</p></div>;
}

function DetailRow({ label, value }: { label: string; value: string }) {
  return <div className="flex items-start justify-between gap-4 px-3 py-2.5"><dt className="text-xs text-muted-foreground">{label}</dt><dd className="max-w-[60%] text-right text-xs font-semibold capitalize text-muted-foreground">{value}</dd></div>;
}

function DrawerAction({ label, icon: Icon, onClick, tone, disabled }: { label: string; icon: typeof Check; onClick: () => void; tone: 'primary' | 'danger'; disabled: boolean }) {
  return <button type="button" onClick={onClick} disabled={disabled} className={`inline-flex items-center gap-2 rounded-xl px-4 py-2.5 text-sm font-semibold transition disabled:opacity-50 ${tone === 'primary' ? 'bg-primary text-primary-foreground hover:bg-primary/90' : 'border border-destructive/30 bg-destructive/10 text-destructive hover:bg-destructive/15'}`}><Icon size={16} /> {label}</button>;
}
