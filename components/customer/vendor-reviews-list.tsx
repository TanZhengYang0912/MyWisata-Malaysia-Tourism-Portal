"use client";

import { useRef, useState } from "react";
import Link from "next/link";
import { useTranslation } from "react-i18next";
import { Pagination } from "@/components/shared/pagination";
import type { ScopedReviewItem, ReviewRatingBucket } from "@/backend/domains/vendor-reviews";
import { FeedbackCollection, FIRST_REVIEW_VIEW, ReviewsPanel, type FeedbackReviewItem, type ReviewView } from "@/components/customer/feedback/feedback-collection";
import { LocalizedContent } from "@/components/customer/localized-content";
import { formatDate } from "@/lib/i18n/format";
import { DEFAULT_LOCALE, isAppLocale, type AppLocale } from "@/lib/i18n/locale";
import type { PublicTranslationResult } from "@/lib/content-translations/contract";
import { requestErrorMessage } from "@/lib/request-error-message";

export type VendorReviewItem = ScopedReviewItem;

interface VendorReviewsListProps {
  reviews: VendorReviewItem[];
  ratingBuckets: ReviewRatingBucket[];
  totalReviews: number;
  /** Average of every review; null when there are none. */
  rating: number | null;
  /** The vendor's or outlet's reviews API path; it may carry a query. */
  reviewsUrl: string;
  /** The page a product opened from a review goes back to. */
  returnTo: string;
  /** Hotels: a room opens on the hotel page itself, so its reviews name the room only. */
  hideProductLink?: boolean;
  initialContentLocale?: AppLocale;
  initialTranslations?: Record<string, PublicTranslationResult>;
}

const PAGE_SIZE = 6;

export function VendorReviewsList({
  reviews: initialReviews,
  ratingBuckets: initialBuckets,
  totalReviews,
  rating,
  reviewsUrl,
  returnTo,
  hideProductLink = false,
  initialContentLocale,
  initialTranslations,
}: VendorReviewsListProps) {
  const { t, i18n } = useTranslation("customer");
  const locale = isAppLocale(i18n.resolvedLanguage) ? i18n.resolvedLanguage : DEFAULT_LOCALE;
  const [reviews, setReviews] = useState(initialReviews);
  const [ratingBuckets, setRatingBuckets] = useState(initialBuckets);
  const [total, setTotal] = useState(totalReviews);
  const [view, setView] = useState(FIRST_REVIEW_VIEW);
  const [totalPages, setTotalPages] = useState(Math.max(1, Math.ceil(totalReviews / PAGE_SIZE)));
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const latestRequest = useRef(0);

  async function load(next: ReviewView) {
    const request = ++latestRequest.current;
    setView(next);
    setLoading(true);
    setError(null);
    const params = new URLSearchParams({ page: String(next.page), pageSize: String(PAGE_SIZE), sort: next.sort });
    if (next.rating !== null) params.set("rating", String(next.rating));
    try {
      const response = await fetch(`${reviewsUrl}${reviewsUrl.includes("?") ? "&" : "?"}${params}`, { cache: "no-store" });
      const payload = await response.json() as { data?: { items?: VendorReviewItem[]; page?: number; total?: number; totalPages?: number; ratingBuckets?: ReviewRatingBucket[] }; error?: { message?: string } };
      if (!response.ok || !payload.data) throw new Error(payload.error?.message || t("ui.reviews.loadError"));
      // A newer choice was made while this one was loading.
      if (request !== latestRequest.current) return;
      setReviews(payload.data.items ?? []);
      setRatingBuckets(payload.data.ratingBuckets ?? []);
      setTotal(payload.data.total ?? 0);
      setView({ ...next, page: payload.data.page ?? next.page });
      setTotalPages(payload.data.totalPages ?? 1);
    } catch (reason) {
      if (request === latestRequest.current) setError(requestErrorMessage(reason, t("ui.reviews.loadError")));
    } finally {
      if (request === latestRequest.current) setLoading(false);
    }
  }

  function reviewPresentation(review: VendorReviewItem): FeedbackReviewItem {
    const titleTranslation = initialTranslations?.[`review:${review.id}:title`];
    const bodyTranslation = initialTranslations?.[`review:${review.id}:body`];
    const productTranslation = review.productId
      ? initialTranslations?.[`product:${review.productId}:name`]
      : undefined;
    const outletTranslation = review.outletId
      ? initialTranslations?.[`outlet:${review.outletId}:name`]
      : undefined;

    const reviewTitle = review.title
      ? <LocalizedContent entityType="review" entityId={review.id} field="title" sourceText={review.title} initialLocale={initialContentLocale} initialResult={titleTranslation} pollPending>{({ text }) => text}</LocalizedContent>
      : undefined;
    const detailTitle = review.title
      ? <LocalizedContent entityType="review" entityId={review.id} field="title" sourceText={review.title} initialLocale={initialContentLocale} initialResult={titleTranslation} pollPending />
      : undefined;
    const preview = review.body
      ? <LocalizedContent entityType="review" entityId={review.id} field="body" sourceText={review.body} initialLocale={initialContentLocale} initialResult={bodyTranslation} pollPending>{({ text }) => text}</LocalizedContent>
      : reviewTitle ?? t("ui.reviews.guestReview");
    const body = review.body
      ? <LocalizedContent entityType="review" entityId={review.id} field="body" sourceText={review.body} initialLocale={initialContentLocale} initialResult={bodyTranslation} pollPending />
      : null;
    const outletName = hideProductLink ? null : review.outletName;
    const productHref = review.productId && !hideProductLink
      ? `/customer/products/${review.productId}?source=vendor${review.outletId ? `&outletId=${encodeURIComponent(review.outletId)}` : ""}&returnTo=${encodeURIComponent(returnTo)}`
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
      verifiedLabel: t("ui.reviews.verifiedPurchase"),
      metadata: (review.productName || outletName) ? (
        <>
          {review.productName && (
            <span className="rounded-md bg-secondary px-2 py-1 text-[11px] font-semibold text-primary">
              {review.productId ? (
                <LocalizedContent
                  entityType="product"
                  entityId={review.productId}
                  field="name"
                  sourceText={review.productName}
                  initialLocale={initialContentLocale}
                  initialResult={productTranslation}
                >
                  {({ text }) => text}
                </LocalizedContent>
              ) : review.productName}
            </span>
          )}
          {outletName && (
            <span className="text-[11px] text-muted-foreground">
              {review.outletId ? (
                <LocalizedContent
                  entityType="outlet"
                  entityId={review.outletId}
                  field="name"
                  sourceText={outletName}
                  initialLocale={initialContentLocale}
                  initialResult={outletTranslation}
                >
                  {({ text }) => text}
                </LocalizedContent>
              ) : outletName}
            </span>
          )}
        </>
      ) : undefined,
      actions: productHref ? <Link href={productHref} className="text-xs font-semibold text-primary underline-offset-4 hover:underline">{t("ui.vendor.viewProductDetails")}</Link> : undefined,
    };
  }

  return (
    <ReviewsPanel
      rating={rating}
      total={totalReviews}
      buckets={ratingBuckets}
      view={view}
      onViewChange={(next) => void load(next)}
      loading={loading}
      error={error}
      onRetry={() => void load(view)}
    >
      <FeedbackCollection mode="reviews" items={reviews.map(reviewPresentation)} emptyState={<p className="rounded-xl border border-dashed border-border px-4 py-6 text-sm text-muted-foreground">{t(view.rating === null ? "ui.reviews.noWrittenReviews" : "ui.reviews.noReviewsForRating")}</p>} />
      {reviews.length > 0 && <Pagination ariaLabel={t("ui.reviews.pages")} currentPage={view.page} totalPages={totalPages} totalItems={total} pageSize={PAGE_SIZE} onPageChange={(page) => void load({ ...view, page })} />}
    </ReviewsPanel>
  );
}
