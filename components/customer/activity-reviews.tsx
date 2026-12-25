"use client";

import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { PenLine, Star, X } from "lucide-react";
import { Pagination } from "@/components/shared/pagination";
import type { ProductReview } from "@/backend/core/types";
import { DEFAULT_REVIEW_PAGE_SIZE, getReviewPageState } from "@/lib/customer/review-pagination";
import { formatDate } from "@/lib/i18n/format";
import { DEFAULT_LOCALE, isAppLocale } from "@/lib/i18n/locale";
import { useCustomerCapabilityGate } from "@/components/customer/use-customer-capability-gate";
import { CUSTOMER_CAPABILITY } from "@/lib/auth/customer-capabilities";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { LocalizedContent } from "@/components/customer/localized-content";
import { FeedbackCollection, FIRST_REVIEW_VIEW, ReviewsPanel, type FeedbackReviewItem, type ReviewView } from "@/components/customer/feedback/feedback-collection";
import type { ReviewRatingBucket } from "@/backend/domains/vendor-reviews";
import { requestErrorMessage } from "@/lib/request-error-message";

interface Props {
  productId: string;
  /** Reviews are filtered to this outlet when set. Changing it goes back to page 1 of that outlet's reviews. */
  outletId?: string;
  rating: number;
  totalReviews: number;
  initialReviews: ProductReview[];
  /** False on a free public place, which nobody can buy and so nobody can review. */
  canWrite?: boolean;
}

type ReviewViewer = {
  state: "signed_out" | "eligible" | "not_purchased" | "already_reviewed";
  canReview: boolean;
  orderItemId: string | null;
};

function reviewsQueryString(view: ReviewView, outletId?: string): string {
  const params = new URLSearchParams({ page: String(view.page), pageSize: String(DEFAULT_REVIEW_PAGE_SIZE), sort: view.sort });
  if (outletId) params.set("outletId", outletId);
  if (view.rating !== null) params.set("rating", String(view.rating));
  return params.toString();
}

/** Page 1 of all ratings, newest first, is the preview already loaded with the page. */
const isPreviewView = (view: ReviewView) => view.page === 1 && view.rating === null && view.sort === "newest";

export function ActivityReviews({ productId, outletId, rating, totalReviews, initialReviews, canWrite = true }: Props) {
  const { t, i18n } = useTranslation("customer");
  const locale = isAppLocale(i18n.resolvedLanguage) ? i18n.resolvedLanguage : DEFAULT_LOCALE;
  const gate = useCustomerCapabilityGate();
  const [preview, setPreview] = useState(initialReviews);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [summaryRating, setSummaryRating] = useState(rating);
  const [summaryTotal, setSummaryTotal] = useState(totalReviews);
  const [viewer, setViewer] = useState<ReviewViewer | null>(null);
  const [reviewFormOpen, setReviewFormOpen] = useState(false);
  const [reviewRating, setReviewRating] = useState(0);
  const [reviewTitle, setReviewTitle] = useState("");
  const [reviewBody, setReviewBody] = useState("");
  const [reviewSubmitting, setReviewSubmitting] = useState(false);
  const [reviewMessage, setReviewMessage] = useState("");
  const [reviewError, setReviewError] = useState("");
  const [view, setView] = useState(FIRST_REVIEW_VIEW);
  const [reviews, setReviews] = useState<ProductReview[]>([]);
  const [ratingBuckets, setRatingBuckets] = useState<ReviewRatingBucket[]>([]);
  const [loadedTotal, setLoadedTotal] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const showsPreview = isPreviewView(view);
  const listTotal = showsPreview ? summaryTotal : loadedTotal;
  const pageState = getReviewPageState(listTotal, view.page, DEFAULT_REVIEW_PAGE_SIZE);
  const latestRequest = useRef(0);
  const previousOutletId = useRef(outletId);

  /** Shows the preview and drops the answer of any list request still running. */
  function showPreview() {
    latestRequest.current += 1;
    setView(FIRST_REVIEW_VIEW);
    setLoading(false);
    setError("");
  }

  async function refreshPreview() {
    const response = await fetch(`/api/products/${productId}/reviews?${reviewsQueryString(FIRST_REVIEW_VIEW, outletId)}`, { cache: "no-store" });
    const payload = await response.json();
    if (!response.ok || !payload.data) throw new Error(payload.error?.message || t("ui.reviews.loadError"));
    setPreview(payload.data.items);
    setSummaryTotal(payload.data.total);
    setSummaryRating(payload.data.rating);
    setViewer(payload.data.viewer ?? null);
    setRatingBuckets(payload.data.ratingBuckets ?? []);
    // A new review lands on page 1 of all ratings, so the list goes back there.
    showPreview();
  }

  // The SSR preview remains visible while this request also loads the viewer's
  // purchase/review eligibility.
  useEffect(() => {
    const changedOutlet = previousOutletId.current !== outletId;
    previousOutletId.current = outletId;
    if (changedOutlet) {
      showPreview();
      setReviewFormOpen(false);
      setReviewMessage("");
      setReviewError("");
      setSummaryRating(rating);
      setSummaryTotal(totalReviews);
      setRatingBuckets([]);
      setPreviewLoading(true);
    }
    let cancelled = false;
    void fetch(`/api/products/${productId}/reviews?${reviewsQueryString(FIRST_REVIEW_VIEW, outletId)}`, { cache: "no-store" })
      .then(async (response) => {
        const payload = await response.json();
        if (!response.ok || !payload.data) throw new Error(payload.error?.message || t("ui.reviews.loadError"));
        if (!cancelled) {
          setPreview(payload.data.items);
          setSummaryTotal(payload.data.total);
          setSummaryRating(payload.data.rating);
          setViewer(payload.data.viewer ?? null);
          setRatingBuckets(payload.data.ratingBuckets ?? []);
        }
      })
      .catch(() => undefined)
      .finally(() => { if (!cancelled && changedOutlet) setPreviewLoading(false); });
    return () => { cancelled = true; };
  }, [outletId, productId, rating, t, totalReviews]);

  async function loadPage(next: ReviewView) {
    if (isPreviewView(next)) {
      showPreview();
      return;
    }
    const request = ++latestRequest.current;
    setView(next);
    setLoading(true);
    setError("");
    try {
      const response = await fetch(`/api/products/${productId}/reviews?${reviewsQueryString(next, outletId)}`, { cache: "no-store" });
      const payload = await response.json();
      if (!response.ok || !payload.data) throw new Error(payload.error?.message || t("ui.reviews.loadError"));
      // A newer choice or another outlet was picked while this one was loading.
      if (request !== latestRequest.current) return;
      setReviews(payload.data.items);
      setView({ ...next, page: payload.data.page });
      setLoadedTotal(payload.data.total);
      setRatingBuckets(payload.data.ratingBuckets ?? []);
      setViewer(payload.data.viewer ?? null);
    } catch (reason) {
      if (request === latestRequest.current) setError(requestErrorMessage(reason, t("ui.reviews.loadError")));
    } finally {
      if (request === latestRequest.current) setLoading(false);
    }
  }

  function reviewPresentation(review: ProductReview): FeedbackReviewItem {
    const reviewTitle = review.title
      ? <LocalizedContent entityType="review" entityId={review.id} field="title" sourceText={review.title}>{({ text }) => text}</LocalizedContent>
      : undefined;
    const detailTitle = review.title
      ? <LocalizedContent entityType="review" entityId={review.id} field="title" sourceText={review.title} />
      : undefined;
    const preview = review.body
      ? <LocalizedContent entityType="review" entityId={review.id} field="body" sourceText={review.body}>{({ text }) => text}</LocalizedContent>
      : reviewTitle ?? t("ui.reviews.guestReview");
    const body = review.body
      ? <LocalizedContent entityType="review" entityId={review.id} field="body" sourceText={review.body} />
      : null;
    return {
      id: review.id,
      author: review.authorName,
      date: formatDate(review.createdAt, locale),
      title: reviewTitle,
      detailTitle,
      preview,
      content: body ?? reviewTitle ?? t("ui.reviews.guestReview"),
      rating: review.rating,
      ratingLabel: t("ui.reviews.ratingOutOfFive", { rating: review.rating.toFixed(1) }),
      verifiedLabel: review.verifiedPurchase ? t("ui.reviews.verifiedPurchase") : undefined,
    };
  }

  function openReviewForm() {
    if (!gate(CUSTOMER_CAPABILITY.ACCOUNT_MUTATION)) return;
    setReviewMessage("");
    setReviewError("");
    if (viewer?.canReview && viewer.orderItemId) {
      setReviewFormOpen(true);
      return;
    }
    if (viewer?.state === "already_reviewed") setReviewMessage(t("ui.reviews.alreadyReviewed"));
    else if (viewer?.state === "not_purchased") setReviewMessage(t("ui.reviews.notPurchased"));
    else setReviewMessage(t("ui.reviews.reviewStatusLoading"));
  }

  async function submitReview(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!viewer?.canReview || !viewer.orderItemId) return;
    if (!reviewRating) {
      setReviewError(t("ui.reviews.reviewRequired"));
      return;
    }
    setReviewSubmitting(true);
    setReviewError("");
    try {
      const response = await fetch(`/api/products/${productId}/reviews`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          orderItemId: viewer.orderItemId,
          rating: reviewRating,
          ...(reviewTitle.trim() ? { title: reviewTitle.trim() } : {}),
          ...(reviewBody.trim() ? { body: reviewBody.trim() } : {}),
        }),
      });
      const payload = await response.json();
      if (!response.ok) {
        const code = payload.error?.code;
        if (code === "ALREADY_REVIEWED") throw new Error(t("ui.reviews.alreadyReviewed"));
        if (code === "NOT_ELIGIBLE") throw new Error(t("ui.reviews.notPurchased"));
        throw new Error(t("ui.reviews.submitError"));
      }
      const nextTotal = summaryTotal + 1;
      setSummaryTotal(nextTotal);
      setSummaryRating(Math.round(((summaryRating * summaryTotal) + reviewRating) / nextTotal * 10) / 10);
      setViewer({ state: "already_reviewed", canReview: false, orderItemId: null });
      setReviewFormOpen(false);
      setReviewRating(0);
      setReviewTitle("");
      setReviewBody("");
      setReviewMessage(t("ui.reviews.submitted"));
      await refreshPreview();
    } catch (reason) {
      setReviewError(requestErrorMessage(reason, t("ui.reviews.submitError")));
    } finally {
      setReviewSubmitting(false);
    }
  }

  return (
    <ReviewsPanel
      rating={summaryRating}
      total={summaryTotal}
      buckets={ratingBuckets}
      view={view}
      onViewChange={(next) => void loadPage(next)}
      loading={loading || (previewLoading && showsPreview)}
      error={error}
      onRetry={() => void loadPage(view)}
      action={canWrite && (
        <Button type="button" variant="outline" aria-expanded={reviewFormOpen} onClick={openReviewForm} className="h-10 max-sm:size-11 max-sm:rounded-full max-sm:px-0">
          <PenLine aria-hidden="true" />
          <span className="max-sm:sr-only">{t("ui.reviews.writeReview")}</span>
        </Button>
      )}
      notice={canWrite && <>
        {reviewMessage && <p className="trim-text mb-4 text-sm text-muted-foreground" role="status">{reviewMessage}</p>}
        {reviewFormOpen && (
          <form onSubmit={submitReview} className="mb-4 rounded-xl border border-primary/20 bg-secondary/40 p-4" aria-label={t("ui.reviews.shareExperience")}>
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="font-semibold text-foreground">{t("ui.reviews.shareExperience")}</h3>
                <p className="mt-1 text-xs text-muted-foreground">{t("ui.reviews.rateActivity")}</p>
              </div>
              <button type="button" onClick={() => setReviewFormOpen(false)} className="rounded-full p-1 text-muted-foreground hover:bg-muted hover:text-foreground" aria-label={t("ui.reviews.cancel")}><X size={16} /></button>
            </div>
            <div className="mt-3 flex items-center gap-1" role="group" aria-label={t("ui.reviews.rateActivity")}>
              {[1, 2, 3, 4, 5].map((value) => (
                <button key={value} type="button" onClick={() => { setReviewRating(value); setReviewError(""); }} aria-label={t("ui.reviews.selectRating", { rating: value })} aria-pressed={reviewRating === value} className="rounded-md p-1 transition hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary">
                  <Star size={24} fill={value <= reviewRating ? "var(--highlight-yellow)" : "none"} className={value <= reviewRating ? "text-[var(--highlight-yellow)]" : "text-muted-foreground"} />
                </button>
              ))}
            </div>
            <div className="mt-3 space-y-3">
              <Input value={reviewTitle} onChange={(event) => setReviewTitle(event.target.value)} maxLength={255} placeholder={t("ui.reviews.reviewTitlePlaceholder")} aria-label={t("ui.reviews.reviewTitle")} />
              <Textarea value={reviewBody} onChange={(event) => setReviewBody(event.target.value)} maxLength={600} rows={4} placeholder={t("ui.reviews.reviewBodyPlaceholder")} aria-label={t("ui.reviews.reviewBody")} />
            </div>
            {reviewError && <p className="mt-3 text-sm text-red-700 dark:text-red-200" role="alert">{reviewError}</p>}
            <div className="mt-4 flex justify-end gap-2">
              <Button type="button" variant="ghost" onClick={() => setReviewFormOpen(false)}>{t("ui.reviews.cancel")}</Button>
              <Button type="submit" disabled={reviewSubmitting}>{reviewSubmitting ? t("ui.reviews.submitting") : t("ui.reviews.submit")}</Button>
            </div>
          </form>
        )}
      </>}
    >
      <FeedbackCollection
        mode="reviews"
        items={(showsPreview ? preview : reviews).slice(0, DEFAULT_REVIEW_PAGE_SIZE).map(reviewPresentation)}
        emptyState={<p className="rounded-xl border border-dashed border-border px-4 py-6 text-sm text-muted-foreground">{t("ui.reviews.noReviewsForRating")}</p>}
      />
      <Pagination ariaLabel={t("ui.reviews.pages")} currentPage={pageState.page} totalPages={pageState.totalPages} totalItems={listTotal} pageSize={DEFAULT_REVIEW_PAGE_SIZE} onPageChange={(page) => void loadPage({ ...view, page })} />
    </ReviewsPanel>
  );
}
