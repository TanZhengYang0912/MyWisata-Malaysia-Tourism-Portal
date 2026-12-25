"use client";

import { useState, type ReactNode } from "react";
import { Star } from "lucide-react";
import { useTranslation } from "react-i18next";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { CustomerSectionHeader } from "@/components/customer/customer-page-shell";
import { SortSelect } from "@/components/customer/sort-select";
import type { ReviewRatingBucket, ReviewSort } from "@/backend/domains/vendor-reviews";

interface FeedbackItemBase {
  id: string;
  anchorId?: string;
  author: string;
  date: ReactNode;
  preview: ReactNode;
  content: ReactNode;
  title?: ReactNode;
  detailTitle?: ReactNode;
  avatar?: ReactNode;
  metadata?: ReactNode;
  verifiedLabel?: ReactNode;
  actions?: ReactNode;
}

export interface FeedbackReviewItem extends FeedbackItemBase {
  rating: number;
  ratingLabel: string;
}

export interface FeedbackTipItem extends FeedbackItemBase {
  rating?: never;
  ratingLabel?: never;
  verifiedLabel?: never;
}

type FeedbackCollectionProps =
  | {
      mode: "reviews";
      items: FeedbackReviewItem[];
      controls?: ReactNode;
      emptyState?: ReactNode;
    }
  | {
      mode: "tips";
      items: FeedbackTipItem[];
      controls?: ReactNode;
      emptyState?: ReactNode;
    };

function RatingStars({ rating, label }: { rating: number; label: string }) {
  return (
    <span className="inline-flex items-center gap-1.5" aria-label={label}>
      <span className="inline-flex items-center gap-0.5" aria-hidden="true">
        {[1, 2, 3, 4, 5].map((star) => (
          <Star
            key={star}
            size={14}
            className={star <= rating ? "fill-[var(--highlight-yellow)] text-[var(--highlight-yellow)]" : "text-muted-foreground/40"}
          />
        ))}
      </span>
      <span className="text-sm font-semibold text-foreground">{label}</span>
    </span>
  );
}

export interface ReviewView {
  page: number;
  rating: number | null;
  sort: ReviewSort;
}

export const FIRST_REVIEW_VIEW: ReviewView = { page: 1, rating: null, sort: "newest" };

// The pager sits 16px under the cards. Its text and its page number are smaller than their boxes, so that blank space is cancelled.
const PAGER = "[&>nav]:mt-4 max-sm:[&>nav]:gap-4 [&>nav>p]:trim-text [&>nav>div]:-my-[10.3px] sm:[&>nav>div]:-my-[6.3px]";

/** The frame of the vendor, outlet and product review lists: title, rating filters, sort and the list states. */
export function ReviewsPanel({ rating, total, buckets, view, onViewChange, loading, error, onRetry, children }: {
  rating: number | null;
  /** Reviews of every rating, not of the chosen one. */
  total: number;
  buckets: ReviewRatingBucket[];
  view: ReviewView;
  onViewChange: (view: ReviewView) => void;
  loading: boolean;
  error: string | null;
  onRetry: () => void;
  children: ReactNode;
}) {
  const { t } = useTranslation("customer");
  const ratingOptions: Array<{ value: number | null; label: string; count?: number }> = [
    { value: null, label: t("common:format.total", { text: t("ui.reviews.allRatings"), total }) },
    ...buckets.map((bucket) => ({ value: bucket.rating, count: bucket.count, label: t("ui.reviews.ratingBucketLabel", { rating: bucket.rating, reviewCount: bucket.count }) })),
  ];
  const changeView = (next: Pick<ReviewView, "rating" | "sort">) => {
    if (next.rating !== view.rating || next.sort !== view.sort) onViewChange({ ...next, page: 1 });
  };

  return (
    <section aria-labelledby="reviews-heading" className={`rounded-2xl border border-border bg-card p-4 sm:p-6 ${PAGER}`}>
      <CustomerSectionHeader
        id="reviews-heading"
        title={<>
          {t("ui.reviews.title")}
          {total > 0 && rating !== null && (
            <span className="ml-3 whitespace-nowrap font-sans text-sm font-medium text-muted-foreground">
              <Star size={14} className="mr-1 inline-block align-[-2px] fill-[var(--highlight-yellow)] text-[var(--highlight-yellow)]" aria-hidden="true" />
              {rating.toFixed(1)} ({total})
            </span>
          )}
        </>}
      />
      {total > 1 && (
        <div className="mb-4 flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
          {(buckets.length > 1 || view.rating !== null) && (
            <div role="group" aria-label={t("ui.reviews.allRatings")} className="flex min-w-0 flex-wrap gap-2">
              {ratingOptions.map((option) => (
                <Button
                  key={option.value ?? "all"}
                  type="button"
                  variant={view.rating === option.value ? "default" : "outline"}
                  aria-label={option.label}
                  aria-pressed={view.rating === option.value}
                  className={view.rating === option.value ? "h-10 gap-1" : "h-10 gap-1 border-border text-foreground hover:border-primary"}
                  onClick={() => changeView({ rating: option.value, sort: view.sort })}
                >
                  {option.value === null ? option.label : <>
                    {option.value}
                    <Star aria-hidden="true" className="size-3.5 fill-accent text-accent" />
                    {t("common:format.aside", { text: option.count })}
                  </>}
                </Button>
              ))}
            </div>
          )}
          <div className="ml-auto shrink-0">
            <SortSelect
              value={view.sort}
              onChange={(sort) => changeView({ rating: view.rating, sort })}
              options={[
                { value: "newest", label: t("ui.reviews.sort.newest") },
                { value: "highest", label: t("ui.reviews.sort.highest") },
                { value: "lowest", label: t("ui.reviews.sort.lowest") },
              ]}
              label={t("ui.shop.sortBy")}
            />
          </div>
        </div>
      )}
      {loading ? (
        <p role="status" className="py-10 text-center text-sm text-muted-foreground">{t("ui.reviews.loading")}</p>
      ) : error ? (
        <div role="alert" className="rounded-xl bg-destructive/10 px-4 py-3 text-sm text-destructive">
          {error}
          <button type="button" onClick={onRetry} className="ml-2 font-semibold underline">{t("ui.actions.retry")}</button>
        </div>
      ) : total === 0 ? (
        <p className="rounded-xl border border-dashed border-border px-4 py-6 text-sm text-muted-foreground">{t("ui.shop.noReviews")}</p>
      ) : children}
    </section>
  );
}

export function FeedbackCollection(props: FeedbackCollectionProps) {
  const { t } = useTranslation("customer");
  // Keep only the id: the open item is read from the current list, so a note that was
  // deleted or paged away closes the dialog instead of showing a stale copy.
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const isReviewCollection = props.mode === "reviews";
  const selected: FeedbackItemBase | null = (props.items as FeedbackItemBase[]).find((item) => item.id === selectedId) ?? null;
  const selectedReview = isReviewCollection && selected ? selected as FeedbackReviewItem : null;

  return (
    <>
      {props.controls && <div className="mb-4 flex flex-wrap items-center gap-2">{props.controls}</div>}
      {props.items.length === 0 ? (
        props.emptyState ?? null
      ) : (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          {props.items.map((item) => {
            const review = props.mode === "reviews" ? item as FeedbackReviewItem : null;
            const reviewSpacing = review ? "p-3 sm:p-4" : "p-4";
            const previewSpacing = review ? "mt-1.5 leading-5 sm:mt-2 sm:leading-6" : "mt-2 leading-6";
            const metadataSpacing = review ? "mt-2 sm:mt-3" : "mt-3";
            const verifiedSpacing = review ? "mt-1.5 sm:mt-2" : "mt-2";
            return (
              <article
                key={item.id}
                id={item.anchorId}
                className="group/feedback h-full overflow-hidden rounded-2xl border border-border bg-card transition-colors hover:border-primary/35 hover:shadow-sm"
              >
                <button
                  type="button"
                  data-feedback-trigger
                  aria-label={t(isReviewCollection ? "ui.feedback.openReview" : "ui.feedback.openTip", { author: item.author })}
                  onClick={() => setSelectedId(item.id)}
                  className={`block w-full rounded-t-2xl ${reviewSpacing} text-left outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset`}
                >
                  <div className="flex items-start gap-3">
                    {item.avatar}
                    <div className="min-w-0 flex-1">
                      <div className="flex min-w-0 flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
                        <div className="min-w-0">
                          <p className="truncate font-semibold text-foreground">{item.author}</p>
                          <p className="mt-0.5 text-sm text-muted-foreground">{item.date}</p>
                        </div>
                        {review && <RatingStars rating={review.rating} label={review.ratingLabel} />}
                      </div>
                      <p className={`line-clamp-2 text-sm text-foreground/80 ${previewSpacing}`}>{item.preview}</p>
                      {item.metadata && <div className={`flex flex-wrap items-center gap-2 ${metadataSpacing}`}>{item.metadata}</div>}
                      {item.verifiedLabel && <p className={`text-xs font-semibold text-emerald-600 dark:text-emerald-400 ${verifiedSpacing}`}>{item.verifiedLabel}</p>}
                    </div>
                  </div>
                </button>
                {review && item.actions && <footer className="flex items-center justify-end gap-2 border-t border-border/70 px-4 py-2">{item.actions}</footer>}
              </article>
            );
          })}
        </div>
      )}

      <Dialog open={selected !== null} onOpenChange={(open) => { if (!open) setSelectedId(null); }}>
        <DialogContent className="max-h-[min(85vh,48rem)] overflow-y-auto sm:max-w-2xl">
          {selected && (
            <>
              <DialogHeader>
                <DialogTitle>
                  {selected.detailTitle ?? selected.title ?? t(isReviewCollection ? "ui.feedback.reviewDetails" : "ui.feedback.tipDetails")}
                </DialogTitle>
              </DialogHeader>
              <div className="flex flex-col gap-2 sm:flex-row sm:items-start">
                {selected.avatar}
                <div className="min-w-0 flex-1">
                  <p className="font-semibold text-foreground">{selected.author}</p>
                  <p className="mt-0.5 text-sm text-muted-foreground">{selected.date}</p>
                </div>
                {selectedReview && <RatingStars rating={selectedReview.rating} label={selectedReview.ratingLabel} />}
              </div>
              {selected.metadata && <div className="flex flex-wrap items-center gap-2">{selected.metadata}</div>}
              <div className="whitespace-pre-wrap break-words text-sm leading-7 text-foreground">{selected.content}</div>
              {selected.verifiedLabel && <p className="text-xs font-semibold text-emerald-600 dark:text-emerald-400">{selected.verifiedLabel}</p>}
              {!isReviewCollection && selected.actions && <div className="flex flex-wrap items-center justify-end gap-2 border-t border-border/70 pt-3">{selected.actions}</div>}
            </>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}
