"use client";

import { useState } from "react";
import { useTranslation } from "react-i18next";
import { CardPrice } from "@/components/customer/product-card";
import { Compass } from "lucide-react";
import type { PlaceProduct } from "@/backend/core/types";
import { PlaceActivityCard } from "@/components/customer/place-activity-card";
import { CustomerCardGrid, CustomerSectionHeader } from "@/components/customer/customer-page-shell";
import { ProductSaveButton } from "@/components/customer/product-save-button";
import { PhotoRatingBadge } from "@/components/customer/photo-rating-badge";
import { ShareButton } from "@/components/shared/share-button";
import { Pagination, getPageRange } from "@/components/shared/pagination";
import { canonicalCategorySlug, getDiscoveryCategoryLabelKey } from "@/lib/customer/discovery-categories";
import { buildActivityPath } from "@/lib/customer/navigation-context";
import {
  filterPlaceActivities,
  getPlaceActivityFilterCounts,
  type PlaceActivityFilter,
} from "@/lib/customer/place-list";

const FILTERS: { value: PlaceActivityFilter; key: string }[] = [
  { value: "all", key: "ui.placeActivity.filters.all" },
  { value: "admission", key: "ui.placeActivity.filters.admission" },
  { value: "guide_service", key: "ui.placeActivity.filters.guideService" },
  { value: "addon", key: "ui.placeActivity.filters.addon" },
];

/** Long cards, two per row: page only above six. */
const PAGE_SIZE = 6;

export function PlaceActivitySection({ products, returnTo }: { products: PlaceProduct[]; returnTo: string }) {
  const { t } = useTranslation("customer");
  const [filter, setFilter] = useState<PlaceActivityFilter>("all");
  const counts = getPlaceActivityFilterCounts(products);
  const filtered = filterPlaceActivities(products, filter);
  const [page, setPage] = useState(1);
  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const currentPage = Math.min(page, totalPages);
  const { from, to } = getPageRange(currentPage, PAGE_SIZE, filtered.length);
  const providerCount = new Set(products.map(({ vendor }) => vendor.id)).size;

  return (
    <section aria-labelledby="place-activities-heading">
      <CustomerSectionHeader
        id="place-activities-heading"
        eyebrow={t("ui.outlet.planVisit")}
        title={t("ui.placeActivity.title")}
        action={
          <div className="flex max-w-full overflow-x-auto rounded-full border border-border bg-card p-1 shadow-sm hide-scrollbar" role="group" aria-label={t("ui.placeActivity.filterLabel")}>
            {FILTERS.map(({ value, key }) => {
              const count = counts[value];
              const isActive = filter === value;
              return (
                <button
                  key={value}
                  type="button"
                  aria-pressed={isActive}
                  onClick={() => { setFilter(value); setPage(1); }}
                  className={`shrink-0 rounded-full px-3 py-2 text-xs font-bold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40 sm:px-3.5 ${
                    isActive ? "bg-primary text-white shadow-sm" : "text-muted-foreground hover:bg-secondary hover:text-foreground"
                  }`}
                >
                  {t(key)} <span className={isActive ? "text-white/75" : "text-muted-foreground/70"}>({count})</span>
                </button>
              );
            })}
          </div>
        }
      >
        <p className="mt-2 text-sm text-muted-foreground">
          {t("ui.placeActivity.summary", { experiences: t("ui.place.activityCount", { count: products.length }), providers: t("ui.place.vendorCount", { count: providerCount }) })}
        </p>
      </CustomerSectionHeader>

      {filtered.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-border bg-secondary/30 px-6 py-10 text-center">
          <p className="font-semibold text-foreground">{t("ui.placeActivity.empty")}</p>
          <button type="button" onClick={() => setFilter("all")} className="mt-2 text-sm font-bold text-primary hover:underline">
            {t("ui.actions.clearFilters")}
          </button>
        </div>
      ) : (
        <CustomerCardGrid className="items-start lg:grid-cols-2">
          {filtered.slice(from - 1, to).map(({ product, vendor }) => {
            const activityHref = buildActivityPath(product.id, returnTo);
            return (
              <PlaceActivityCard
                key={product.id}
                href={activityHref}
                imageUrl={product.image}
                imageAlt={product.name}
                imageFallback={<Compass size={24} className="text-primary/30" />}
                actions={<>
                  <ProductSaveButton productId={product.id} productName={product.name} compact />
                  <ShareButton compact shareType="product" contentId={product.id} title={product.name} />
                </>}
                rating={<PhotoRatingBadge rating={product.rating} reviews={product.reviews} />}
                meta={[t(getDiscoveryCategoryLabelKey(canonicalCategorySlug(product.categorySlug) ?? "activity")), vendor.name].join(" · ")}
                title={product.name}
                description={product.description}
                translation={{ entityType: "product", entityId: product.id, titleField: "name" }}
                footer={product.price === 0
                  ? <span className="text-xs font-bold text-emerald-700 dark:text-emerald-300">{t("ui.placeActivity.free")}</span>
                  : <CardPrice amount={product.price} from={(product.offers?.length ?? 0) > 1} />}
              />
            );
          })}
        </CustomerCardGrid>
      )}
      {totalPages > 1 && <Pagination ariaLabel={t("ui.placeActivity.title")} currentPage={currentPage} onPageChange={setPage} pageSize={PAGE_SIZE} totalItems={filtered.length} totalPages={totalPages} />}
    </section>
  );
}
