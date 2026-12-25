"use client";

import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Pagination } from "@/components/shared/pagination";
import type { ProductReview } from "@/backend/core/types";
import { DEFAULT_REVIEW_PAGE_SIZE, getReviewPageState } from "@/lib/customer/review-pagination";
import { formatDate } from "@/lib/i18n/format";
import { DEFAULT_LOCALE, isAppLocale } from "@/lib/i18n/locale";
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
}

function reviewsQueryString(view: ReviewView, outletId?: string): string {
  const params = new URLSearchParams({ page: String(view.page), pageSize: String(DEFAULT_REVIEW_PAGE_SIZE), sort: view.sort });
  if (outletId) params.set("outletId", outletId);
  if (view.rating !== null) params.set("rating", String(view.rating));
  return params.toString();
}

/** Page 1 of all ratings, newest first, is the preview already loaded with the page. */
const isPreviewView = (view: ReviewView) => view.page === 1 && view.rating === null && view.sort === "newest";

export function ActivityReviews({ productId, outletId, rating, totalReviews, initialReviews }: Props) {
  const { t, i18n } = useTranslation("customer");
  const locale = isAppLocale(i18n.resolvedLanguage) ? i18n.resolvedLanguage : DEFAULT_LOCALE;
  const [preview, setPreview] = useState(initialReviews);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [summaryRating, setSummaryRating] = useState(rating);
  const [summaryTotal, setSummaryTotal] = useState(totalReviews);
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

  // The SSR preview remains visible while this request loads the rating counts.
  useEffect(() => {
    const changedOutlet = previousOutletId.current !== outletId;
    previousOutletId.current = outletId;
    if (changedOutlet) {
      showPreview();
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
