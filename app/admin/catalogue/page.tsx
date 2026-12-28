'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { Pagination } from '@/components/shared/pagination';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Check, ChevronLeft, ChevronRight, ClipboardCheck, Eye, MessageSquare, RefreshCw, X } from 'lucide-react';
import { StatusBadge } from '@/components/shared/status-badge';
import { HotelProfileDiff } from '@/components/admin/hotel-profile-diff';
import { useActionFeedback } from '@/components/providers/action-feedback';
import { ReviewDecisionDialog, type ReviewDecisionDraft } from '@/components/admin/review-decision-dialog';
import { ReviewWait } from '@/components/admin/review-wait';
import { AdminBatchActionBar } from '@/components/admin/batch-action-bar';
import { AdminSegmentedFilter } from '@/components/admin/segmented-filter';
import { AdminFilterBar } from '@/components/admin/filter-bar';
import { AdminPageHeader, AdminPageShell } from '@/components/admin/admin-page-shell';
import { AdminMobileRecordCard } from '@/components/admin/admin-mobile-record-card';
import { useTranslation } from 'react-i18next';
import { DEFAULT_LOCALE, isAppLocale } from '@/lib/i18n/locale';
import { SubmissionDetails } from './submission-details';
import { useVisibleReviewRefresh } from '@/hooks/use-visible-review-refresh';
import { ReviewRefreshStatus } from '@/components/admin/review-refresh-status';

type ReviewItem = {
  id: string;
  entityType: 'outlet' | 'product' | 'product_version' | 'voucher' | 'hotel_profile';
  entityLabel: string;
  live?: Record<string, unknown> | null;
  updated_at: string;
  /** A listing update also changes version when the live listing does, so its own time is separate. */
  submitted_at?: string;
  proposed?: Record<string, unknown> | null;
  context: string;
  vendor_id: string;
  vendors?: { name?: string } | null;
  review_note?: string | null;
  created_at: string;
  display_id?: string | null;
};



const labelKeys: Record<ReviewItem['entityType'], string> = {
  outlet: 'catalogue.entity.outlet',
  product: 'catalogue.entity.listing',
  product_version: 'catalogue.entity.listingUpdate',
  voucher: 'catalogue.entity.voucher',
  hotel_profile: 'catalogue.entity.hotelProfile',
};

// A cancelled reason comes back only for the same record or the same batch.
// Includes the version, so an item that changed after it was ticked has to be ticked again.
const selectionKey = (item: ReviewItem) => `${item.entityType}:${item.id}:${item.updated_at}`;
const draftKey = (items: ReviewItem[]) => items.map((item) => `${item.entityType}:${item.id}`).join(',');

export default function CatalogueReviewPage() {
  const { t, i18n } = useTranslation('admin');
  const locale = isAppLocale(i18n.resolvedLanguage) ? i18n.resolvedLanguage : DEFAULT_LOCALE;
  const { showFeedback } = useActionFeedback();
  const [items, setItems] = useState<ReviewItem[]>([]);
  const [filter, setFilter] = useState<'all' | ReviewItem['entityType']>('all');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [active, setActive] = useState<ReviewItem | null>(null);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [drafts, setDrafts] = useState<Record<string, ReviewDecisionDraft>>({});
  const [loadedAt, setLoadedAt] = useState(0);
  const [voucherCode, setVoucherCode] = useState('');
  const [approvedVoucher, setApprovedVoucher] = useState<ReviewItem | null>(null);
  const [lookingUpVoucher, setLookingUpVoucher] = useState(false);
  // A rejection or change request waits here until the reviewer confirms it. It keeps the items
  // as the reviewer saw them, so a refresh behind the dialog can't swap in an unseen version.
  const [decision, setDecision] = useState<{ action: 'change_requested' | 'reject'; items: ReviewItem[] } | null>(null);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState<10 | 25 | 50>(10);
  const [total, setTotal] = useState(0);
  const [totalPages, setTotalPages] = useState(0);
  const [counts, setCounts] = useState<Partial<Record<'all' | ReviewItem['entityType'], number>>>({});

  const load = useCallback(async (signal?: AbortSignal): Promise<ReviewItem[] | null> => {
    if (!signal) setLoading(true);
    setError(null);
    try {
      const query = new URLSearchParams({ page: String(page), pageSize: String(pageSize) });
      if (filter !== 'all') query.set('entityType', filter);
      const response = await fetch(`/api/admin/catalogue/reviews?${query}`, { cache: 'no-store', signal });
      if (response.status === 401 || response.status === 403) { setItems([]); setActive(null); setSelectedIds(new Set()); throw Object.assign(new Error(t("reviewRefresh.denied")), { status: response.status }); }
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error?.message || t('catalogue.errors.loadQueue'));
      const nextItems = payload.data?.items ?? [];
      const nextTotal = payload.data?.total ?? 0;
      const nextTotalPages = payload.data?.totalPages ?? 0;
      if (page > Math.max(1, nextTotalPages)) {
        setSelectedIds(new Set());
        setTotal(nextTotal);
        setTotalPages(nextTotalPages);
        setCounts(payload.data?.counts ?? {});
        setPage(Math.max(1, nextTotalPages));
        return [];
      }
      setItems(nextItems);
      setLoadedAt(Date.now());
      const currentKeys = new Set(nextItems.map(selectionKey));
      setSelectedIds((current) => new Set([...current].filter((key) => currentKeys.has(key))));
      setTotal(nextTotal);
      setTotalPages(nextTotalPages);
      setCounts(payload.data?.counts ?? {});
      return nextItems;
    } catch (reason) {
      if (signal) throw reason;
      setError(reason instanceof Error ? reason.message : t('catalogue.errors.loadQueue'));
      return null;
    } finally {
      if (!signal) setLoading(false);
    }
  }, [filter, page, pageSize, t]);

  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => { void load(); }, [load]);
  const reviewRefresh = useVisibleReviewRefresh({ enabled: true, onRefresh: load });

  const lookupRequest = useRef<AbortController | null>(null);
  useEffect(() => () => lookupRequest.current?.abort(), []);

  async function lookupApprovedVoucher() {
    if (filter !== 'voucher' || lookupRequest.current) return;
    const controller = new AbortController();
    lookupRequest.current = controller;
    setLookingUpVoucher(true);
    setApprovedVoucher(null);
    try {
      const query = new URLSearchParams({ voucherCode: voucherCode.trim() });
      const response = await fetch(`/api/admin/catalogue/reviews?${query}`, { cache: 'no-store', signal: controller.signal });
      if (controller.signal.aborted) return;
      if (!response.ok) {
        showFeedback('error', response.status === 404 ? t('catalogue.voucherLookup.notFound') : t('catalogue.voucherLookup.failed'));
        return;
      }
      const { data: voucher } = await response.json();
      if (controller.signal.aborted) return;
      setApprovedVoucher({ ...voucher, entityType: 'voucher', entityLabel: `${voucher.code} · ${voucher.name}`, context: '' });
    } catch {
      if (!controller.signal.aborted) showFeedback('error', t('catalogue.voucherLookup.failed'));
    } finally {
      if (lookupRequest.current === controller) {
        lookupRequest.current = null;
        setLookingUpVoucher(false);
      }
    }
  }

  async function performReview(item: ReviewItem, action: 'approve' | 'change_requested' | 'reject', reason?: ReviewDecisionDraft) {
    setBusy(`${action}:${item.id}`);
    try {
      const response = await fetch('/api/admin/catalogue/reviews', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ entityType: item.entityType, entityId: item.id, action, note: reason?.note, reasonCategory: reason?.category, expectedVersion: item.updated_at }),
      });
      const payload = await response.json();
      if (response.status === 409) {
        if (approvedVoucher?.id === item.id && item.entityType === 'voucher') setApprovedVoucher(null);
        const refreshed = await load();
        const current = refreshed?.find((candidate) => candidate.id === item.id && candidate.entityType === item.entityType);
        setActive(current ?? null);
        const message = t('catalogue.errors.reviewConflict');
        setError(message);
        showFeedback('error', message);
        return;
      }
      if (!response.ok) throw new Error(payload.error?.message || t('catalogue.errors.actionFailed'));
      if (approvedVoucher?.id === item.id && item.entityType === 'voucher') setApprovedVoucher(null);
      showFeedback('success', t(`catalogue.success.${action}`, { entity: t(labelKeys[item.entityType]) }));
      setDrafts((current) => {
        const next = { ...current };
        delete next[`${item.entityType}:${item.id}`];
        return next;
      });
      const currentIndex = visible.findIndex((v) => v.id === item.id && v.entityType === item.entityType);
      if (currentIndex >= 0 && currentIndex < visible.length - 1) {
        setActive(visible[currentIndex + 1]);
      } else {
        setActive(null);
      }
      await load();
    } catch (reason) {
      const message = reason instanceof Error ? reason.message : t('catalogue.errors.reviewActionFailed');
      setError(message);
      showFeedback('error', message);
    } finally {
      setBusy(null);
    }
  }

  function review(item: ReviewItem, action: 'approve' | 'change_requested' | 'reject') {
    if (action === 'approve') void performReview(item, action);
    else setDecision({ action, items: [item] });
  }

  function saveDecisionDraft(draft: ReviewDecisionDraft) {
    if (decision) setDrafts((current) => ({ ...current, [draftKey(decision.items)]: draft }));
  }

  async function confirmDecision(draft: ReviewDecisionDraft) {
    if (!decision) return;
    saveDecisionDraft(draft);
    setDecision(null);
    if (decision.items.length === 1) await performReview(decision.items[0], decision.action, draft);
    else await applyBatch(decision.items, decision.action, draft);
  }

  async function applyBatch(selected: ReviewItem[], action: 'approve' | 'change_requested' | 'reject', reason?: ReviewDecisionDraft) {
    if (!selected.length) return;
    setBusy(`batch:${action}`);
    try {
      const results = await Promise.all(selected.map((item) => fetch('/api/admin/catalogue/reviews', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ entityType: item.entityType, entityId: item.id, action, note: reason?.note, reasonCategory: reason?.category, expectedVersion: item.updated_at }),
      })));
      const failed = results.find((response) => !response.ok);
      if (failed) {
        const payload = await failed.json().catch(() => ({}));
        if (failed.status === 409) {
          await load();
          const message = t('catalogue.errors.reviewConflict');
          setError(message);
          showFeedback('error', message);
          return;
        }
        throw new Error(payload.error?.message || t('catalogue.errors.batchFailed'));
      }
      showFeedback('success', t('catalogue.success.batchProcessed', { count: selected.length }));
      setSelectedIds(new Set());
      await load();
    } catch (reason) {
      const message = reason instanceof Error ? reason.message : t('catalogue.errors.batchReviewFailed');
      setError(message);
      showFeedback('error', message);
    } finally {
      setBusy(null);
    }
  }

  const visible = items;
  // The waiting time counts from the last change, so the date next to it does too.
  const submittedDate = (item: ReviewItem) => new Date(item.submitted_at ?? item.updated_at).toLocaleDateString(locale, { day: '2-digit', month: 'short', year: 'numeric' });
  const selectedItems = useMemo(
    () => visible.filter((item) => selectedIds.has(selectionKey(item))),
    [visible, selectedIds]
  );
  const selectedVisibleCount = selectedItems.length;
  const activeIndex = active ? visible.findIndex((item) => item.id === active.id && item.entityType === active.entityType) : -1;
  const isActiveStale = active !== null && !items.some((item) => item.id === active.id && item.entityType === active.entityType && item.updated_at === active.updated_at);
  const hasPrevious = activeIndex > 0;
  const hasNext = activeIndex >= 0 && activeIndex < visible.length - 1;

  function goToPrevious() {
    if (hasPrevious) setActive(visible[activeIndex - 1]);
  }

  function goToNext() {
    if (hasNext) setActive(visible[activeIndex + 1]);
  }

  useEffect(() => {
    if (!active || decision) return;
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === 'ArrowLeft' && hasPrevious) {
        event.preventDefault();
        setActive(visible[activeIndex - 1]);
      } else if (event.key === 'ArrowRight' && hasNext) {
        event.preventDefault();
        setActive(visible[activeIndex + 1]);
      }
    }
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [active, decision, hasPrevious, hasNext, visible, activeIndex]);

  return (
    <AdminPageShell>
      <AdminPageHeader
        eyebrow={<><ClipboardCheck size={15} /> {t('catalogue.eyebrow')}</>}
        title={t('catalogue.title')}
        actions={(
          <>
            <ReviewRefreshStatus refresh={reviewRefresh} className="text-xs text-muted-foreground" />
            <Button variant="outline" size="sm" onClick={reviewRefresh.refresh} disabled={loading || !!busy}>
              <RefreshCw size={14} />{t('actions.refresh')}
            </Button>
            <Button asChild variant="outline" size="sm"><Link href="/admin/catalogue/hotel-amenities">{t('hotelAmenities.manage')}</Link></Button>
            <Button asChild variant="outline" size="sm"><Link href="/admin/catalogue/badges">{t('outletBadges.title')}</Link></Button>
          </>
        )}
      />

        <AdminFilterBar>
          <AdminSegmentedFilter
            value={filter}
            ariaLabel="catalogue.accessibility.itemType"
            fullWidth={false}
            items={(['all', 'outlet', 'product', 'product_version', 'voucher', 'hotel_profile'] as const).map((value) => ({ value, label: value === 'all' ? t('catalogue.filters.allItems') : t(labelKeys[value]), count: counts[value] ?? 0 }))}
            onChange={(value) => {
              if (value === filter) return;
              lookupRequest.current?.abort();
              lookupRequest.current = null;
              setLookingUpVoucher(false);
              setVoucherCode('');
              setApprovedVoucher(null);
              setFilter(value as 'all' | ReviewItem['entityType']);
              setPage(1);
              setSelectedIds(new Set());
            }}
          />
          <select aria-label={t('catalogue.pagination.pageSize')} value={pageSize} onChange={(event) => { setPageSize(Number(event.target.value) as 10 | 25 | 50); setPage(1); setSelectedIds(new Set()); }} className="h-10 rounded-lg border border-border bg-background px-3 text-sm">
            {[10, 25, 50].map((size) => <option key={size} value={size}>{t('catalogue.pagination.perPage', { count: size })}</option>)}
          </select>
        </AdminFilterBar>

        {filter === 'voucher' && (
          <AdminFilterBar>
            <form className="flex flex-wrap items-end gap-2" onSubmit={(event) => { event.preventDefault(); void lookupApprovedVoucher(); }}>
              <label className="grid gap-1 text-sm font-medium">
                {t('catalogue.voucherLookup.code')}
                <Input value={voucherCode} minLength={3} maxLength={50} required disabled={lookingUpVoucher || !!busy} onChange={(event) => { setVoucherCode(event.target.value); setApprovedVoucher(null); }} />
              </label>
              <Button type="submit" variant="outline" disabled={voucherCode.trim().length < 3 || lookingUpVoucher || !!busy}>
                {lookingUpVoucher ? t('catalogue.voucherLookup.searching') : t('catalogue.voucherLookup.search')}
              </Button>
            </form>
            {approvedVoucher && <div className="flex flex-wrap items-center gap-2" aria-live="polite">
              <span className="break-all text-sm font-medium">{approvedVoucher.entityLabel}</span>
              <Button type="button" size="sm" variant="outline" disabled={!!busy} onClick={() => review(approvedVoucher, 'change_requested')}>{t('batchActions.request_changes')}</Button>
              <Button type="button" size="sm" variant="destructive" disabled={!!busy} onClick={() => review(approvedVoucher, 'reject')}>{t('batchActions.reject')}</Button>
            </div>}
          </AdminFilterBar>
        )}

        {error && <div className="rounded-xl border border-destructive/30 bg-destructive/10 px-4 py-3 text-sm text-destructive">{error}</div>}
        <section className="overflow-hidden rounded-2xl border border-border bg-card shadow-sm">
          <div className="border-b border-border bg-muted/50 px-5 py-3"><AdminBatchActionBar selectedCount={selectedVisibleCount} onClear={() => setSelectedIds(new Set())} onApply={(action) => { if (action === 'approve') void applyBatch(selectedItems, action); else if (selectedItems.length > 0) setDecision({ action: action as 'change_requested' | 'reject', items: selectedItems }); }} actions={[{ value: 'approve', label: t('batchActions.approve') }, { value: 'change_requested', label: t('batchActions.request_changes') }, { value: 'reject', label: t('batchActions.reject') }]} busy={Boolean(busy?.startsWith('batch:'))} /></div>
          <div className="hidden lg:block">
            <div className="grid grid-cols-[36px_110px_minmax(180px,1.5fr)_minmax(140px,1fr)_110px_150px_90px] gap-4 border-b border-border bg-muted/50 px-5 py-3 text-xs font-semibold uppercase tracking-[0.12em] text-muted-foreground">
              <span><input type="checkbox" aria-label={t('catalogue.accessibility.selectAll')} checked={visible.length > 0 && selectedVisibleCount === visible.length} onChange={(event) => setSelectedIds((previous) => { const next = new Set(previous); visible.forEach((item) => { const key = selectionKey(item); if (event.target.checked) next.add(key); else next.delete(key); }); return next; })} /></span>
              <span>{t('catalogue.columns.type')}</span>
              <span>{t('catalogue.columns.submission')}</span>
              <span>{t('catalogue.columns.vendorLocation')}</span>
              <span>{t('catalogue.columns.submitted')}</span>
              <span>{t('reviewReason.waiting')}</span>
              <span className="text-right">{t('catalogue.columns.action')}</span>
            </div>
            {loading ? <div className="space-y-3 p-5">{Array.from({ length: 5 }).map((_, index) => <div key={index} className="h-16 animate-pulse rounded-xl bg-muted" />)}</div> : visible.length === 0 ? <div className="px-6 py-20 text-center text-sm text-muted-foreground"><ClipboardCheck className="mx-auto mb-3 opacity-30" size={36} /><p>{t('catalogue.empty')}</p></div> : <div className="divide-y divide-border">{visible.map((item) => { const key = selectionKey(item); return <article key={key} className="grid gap-3 px-4 py-4 lg:grid-cols-[36px_110px_minmax(180px,1.5fr)_minmax(140px,1fr)_110px_150px_90px] lg:items-center lg:gap-4 lg:px-5"><div><input type="checkbox" aria-label={t('catalogue.accessibility.selectItem', { item: item.entityLabel })} checked={selectedIds.has(key)} onChange={(event) => setSelectedIds((previous) => { const next = new Set(previous); if (event.target.checked) next.add(key); else next.delete(key); return next; })} /></div><div><StatusBadge status={t(labelKeys[item.entityType])} /></div><div className="min-w-0"><p className="truncate font-semibold text-foreground">{item.entityLabel}</p><p className="mt-1 truncate text-xs text-muted-foreground">{item.display_id || item.id} · {item.context || t('catalogue.fallback.noLocation')}</p></div><div className="min-w-0"><p className="truncate text-sm font-medium text-foreground">{item.vendors?.name || t('catalogue.fallback.unknownVendor')}</p><p className="mt-1 text-xs text-amber-700 dark:text-amber-400">{t('catalogue.status.pendingReview')}</p></div><div className="text-sm text-muted-foreground">{submittedDate(item)}</div><div className="text-sm text-muted-foreground"><ReviewWait since={item.submitted_at ?? item.updated_at} now={loadedAt} /></div><div className="flex justify-end gap-1"><button type="button" title={t('catalogue.actions.openReview')} onClick={() => setActive(item)} className="rounded-lg p-2 text-muted-foreground hover:bg-secondary hover:text-primary"><Eye size={16} /></button><button type="button" title={t('batchActions.approve')} disabled={!!busy} onClick={() => review(item, 'approve')} className="rounded-lg p-2 text-primary hover:bg-secondary disabled:opacity-40"><Check size={16} /></button></div></article>; })}</div>}
          </div>
          <div className="space-y-3 p-3 lg:hidden">
            <label className="flex min-h-11 items-center gap-3 rounded-xl border border-border bg-background px-3 text-sm font-medium text-foreground">
              <input type="checkbox" aria-label={t('catalogue.accessibility.selectAll')} checked={visible.length > 0 && selectedVisibleCount === visible.length} onChange={(event) => setSelectedIds((previous) => { const next = new Set(previous); visible.forEach((item) => { const key = selectionKey(item); if (event.target.checked) next.add(key); else next.delete(key); }); return next; })} />
              {t('catalogue.accessibility.selectAll')}
            </label>
            {loading ? <div className="space-y-3">{Array.from({ length: 5 }).map((_, index) => <div key={index} className="h-40 animate-pulse rounded-xl bg-muted" />)}</div> : visible.length === 0 ? <div className="px-3 py-10 text-center text-sm text-muted-foreground"><ClipboardCheck className="mx-auto mb-3 opacity-30" size={36} /><p>{t('catalogue.empty')}</p></div> : visible.map((item) => {
              const key = selectionKey(item);
              return (
                <AdminMobileRecordCard
                  key={key}
                  header={
                    <div className="flex min-w-0 flex-1 items-start gap-3">
                      <label className="flex h-11 w-11 shrink-0 items-center justify-center">
                        <input type="checkbox" aria-label={t('catalogue.accessibility.selectItem', { item: item.entityLabel })} checked={selectedIds.has(key)} onChange={(event) => setSelectedIds((previous) => { const next = new Set(previous); if (event.target.checked) next.add(key); else next.delete(key); return next; })} />
                      </label>
                      <div className="min-w-0 flex-1">
                        <StatusBadge status={t(labelKeys[item.entityType])} />
                        <p className="mt-2 break-words font-semibold text-foreground">{item.entityLabel}</p>
                        <p className="mt-1 break-all text-xs text-muted-foreground">{item.display_id || item.id}</p>
                        <p className="mt-1 text-xs font-medium text-amber-700 dark:text-amber-400">{t('catalogue.status.pendingReview')}</p>
                      </div>
                    </div>
                  }
                  footer={
                    <div className="flex flex-wrap justify-end gap-2">
                      <button type="button" onClick={() => setActive(item)} className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-border px-3 text-sm font-semibold text-foreground hover:bg-secondary">
                        <Eye size={16} aria-hidden="true" /> {t('catalogue.actions.openReview')}
                      </button>
                      <button type="button" disabled={!!busy} onClick={() => review(item, 'approve')} className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-primary px-3 text-sm font-semibold text-primary-foreground disabled:opacity-50">
                        <Check size={16} aria-hidden="true" /> {t('batchActions.approve')}
                      </button>
                    </div>
                  }
                >
                  <dl className="grid grid-cols-2 gap-x-4 gap-y-3 text-sm">
                    <div className="col-span-2 min-w-0">
                      <dt className="text-xs font-medium text-muted-foreground">{t('catalogue.columns.vendorLocation')}</dt>
                      <dd className="mt-1 break-words font-medium text-foreground">{item.vendors?.name || t('catalogue.fallback.unknownVendor')} · {item.context || t('catalogue.fallback.noLocation')}</dd>
                    </div>
                    <div>
                      <dt className="text-xs font-medium text-muted-foreground">{t('catalogue.columns.submitted')}</dt>
                      <dd className="mt-1 text-foreground">{submittedDate(item)}</dd>
                    </div>
                    <div>
                      <dt className="text-xs font-medium text-muted-foreground">{t('reviewReason.waiting')}</dt>
                      <dd className="mt-1 text-foreground"><ReviewWait since={item.submitted_at ?? item.updated_at} now={loadedAt} /></dd>
                    </div>
                  </dl>
                </AdminMobileRecordCard>
              );
            })}
          </div>
        </section>
        <Pagination currentPage={page} totalPages={totalPages} totalItems={total} pageSize={pageSize} onPageChange={setPage} disabled={loading} className="mt-0 border-t border-border px-1 py-2" />
      {active && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4 sm:p-6" onClick={() => setActive(null)}>
          <aside role="dialog" aria-modal="true" aria-labelledby="catalogue-review-title" onClick={(event) => event.stopPropagation()} className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-2xl border border-border bg-card p-5 shadow-2xl sm:p-6">
            <div className="flex items-start justify-between gap-4">
              <div>
                <p className="text-xs font-semibold uppercase tracking-[0.16em] text-primary">{t('catalogue.reviewTitle', { entity: t(labelKeys[active.entityType]) })}</p>
                <h2 id="catalogue-review-title" className="mt-1 text-xl font-bold text-foreground">{active.entityLabel}</h2>
              </div>
              <div className="flex items-center gap-2">
                {visible.length > 1 && (
                  <div className="flex items-center gap-1.5 rounded-xl border border-border bg-muted/60 px-2 py-1">
                    <span className="text-xs font-semibold text-muted-foreground">
                      {activeIndex + 1} / {visible.length}
                    </span>
                    <button
                      type="button"
                      disabled={!hasPrevious}
                      onClick={goToPrevious}
                      title={t('actions.previous')}
                      className="rounded-lg p-1 text-muted-foreground hover:bg-card hover:text-foreground disabled:opacity-30"
                    >
                      <ChevronLeft size={16} />
                    </button>
                    <button
                      type="button"
                      disabled={!hasNext}
                      onClick={goToNext}
                      title={t('actions.next')}
                      className="rounded-lg p-1 text-muted-foreground hover:bg-card hover:text-foreground disabled:opacity-30"
                    >
                      <ChevronRight size={16} />
                    </button>
                  </div>
                )}
                <button type="button" aria-label={t('catalogue.actions.closeReview')} onClick={() => setActive(null)} className="rounded-lg p-2 text-muted-foreground hover:bg-muted hover:text-foreground"><X size={18} /></button>
              </div>
            </div>
            {isActiveStale && <p role="alert" className="mt-4 rounded-xl border border-amber-300/60 bg-amber-50 p-3 text-sm text-amber-800 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-300">{t('catalogue.errors.reviewConflict')}</p>}
            <div className="mt-6 space-y-3 text-sm">
              <div className="rounded-xl bg-muted p-4">
                <p className="text-xs text-muted-foreground">{t('catalogue.fields.vendor')}</p>
                <p className="mt-1 font-semibold text-foreground">{active.vendors?.name || t('catalogue.fallback.unknownVendor')}</p>
              </div>
              <div className="rounded-xl bg-muted p-4">
                <p className="text-xs text-muted-foreground">{t('catalogue.fields.reference')}</p>
                <p className="mt-1 break-all font-mono text-xs text-foreground">{active.display_id || active.id}</p>
                <p className="mt-2 text-muted-foreground">{active.context || t('catalogue.fallback.noLocation')}</p>
              </div>
              {active.entityType !== 'hotel_profile' && <SubmissionDetails key={`${active.entityType}:${active.id}`} entityType={active.entityType} entityId={active.id} version={active.updated_at} locale={locale} />}
              {active.entityType === 'hotel_profile' && <HotelProfileDiff live={active.live} proposed={active.proposed} />}
              <div className="rounded-xl border border-primary/20 bg-secondary p-4 text-primary">
                <div className="flex items-center gap-2 font-semibold"><MessageSquare size={15} /> {t('catalogue.checklist.title')}</div>
                <p className="mt-2 text-xs leading-5">{t('catalogue.checklist.description')}</p>
              </div>
            </div>
            <div className="mt-8 grid gap-2 sm:grid-cols-3">
              <button type="button" disabled={!!busy || isActiveStale} onClick={() => review(active, 'approve')} className="rounded-xl bg-primary px-4 py-3 text-sm font-semibold text-primary-foreground disabled:opacity-50">{t('batchActions.approve')}</button>
              <button type="button" disabled={!!busy || isActiveStale} onClick={() => review(active, 'change_requested')} className="rounded-xl border border-amber-300/60 dark:border-amber-500/30 px-4 py-3 text-sm font-semibold text-amber-700 disabled:opacity-50 dark:border-amber-500/40 dark:text-amber-400">{t('batchActions.request_changes')}</button>
              <button type="button" disabled={!!busy || isActiveStale} onClick={() => review(active, 'reject')} className="rounded-xl border border-destructive/30 px-4 py-3 text-sm font-semibold text-destructive disabled:opacity-50">{t('batchActions.reject')}</button>
            </div>
          </aside>
        </div>
      )}
      {decision && (
        <ReviewDecisionDialog
          action={decision.action}
          names={decision.items.map((item) => item.entityLabel)}
          isListingUpdate={decision.items.every((item) => item.entityType === 'product_version')}
          isLiveVoucher={decision.items.some((item) => item.id === approvedVoucher?.id)}
          initialDraft={drafts[draftKey(decision.items)]}
          onCancel={(draft) => { saveDecisionDraft(draft); setDecision(null); }}
          onConfirm={(draft) => void confirmDecision(draft)}
        />
      )}
    </AdminPageShell>
  );
}
