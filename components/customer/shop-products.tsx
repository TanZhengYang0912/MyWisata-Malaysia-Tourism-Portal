"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { useSearchParams } from "next/navigation";
import { useTranslation } from "react-i18next";
import { Search } from "lucide-react";
import { CustomerCardGrid, CustomerSectionHeader } from "@/components/customer/customer-page-shell";
import { ProductCard } from "@/components/customer/product-card";
import { SortSelect } from "@/components/customer/sort-select";
import { EmptyState } from "@/components/shared/empty-state";
import { Pagination } from "@/components/shared/pagination";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { ProductCatalogueCardData } from "@/lib/customer/product-catalogue";

const PAGE_SIZE = 8;
const SORTS = ["recommended", "name", "priceLow", "rating"] as const;
type ProductSort = (typeof SORTS)[number];

// Array sorting is stable, so ties keep the shop's own order.
const COMPARE: Record<Exclude<ProductSort, "recommended">, (left: ProductCatalogueCardData, right: ProductCatalogueCardData) => number> = {
  name: (left, right) => left.name.localeCompare(right.name, "en", { numeric: true, sensitivity: "base" }),
  priceLow: (left, right) => left.sales.fromPrice - right.sales.fromPrice,
  rating: (left, right) => right.rating - left.rating,
};

/** The search lives in the address; Next.js passes replaceState on to useSearchParams without reloading the page. */
function writeQuery(value: string) {
  const url = new URL(window.location.href);
  const query = value.trim();
  if (query) url.searchParams.set("q", query);
  else url.searchParams.delete("q");
  window.history.replaceState(null, "", url);
}

/** The three most reviewed products of a shop with more than three; a product without reviews never counts. */
export function popularProductIds(listings: ProductCatalogueCardData[]): Set<string> {
  if (listings.length <= 3) return new Set();
  return new Set(listings
    .filter((listing) => listing.reviews > 0)
    .sort((left, right) => right.reviews - left.reviews || right.rating - left.rating)
    .slice(0, 3)
    .map((listing) => listing.id));
}

/** The shop's product search; ShopProducts on the same page reads the result from ?q=. */
export function ShopSearch({ placeholder }: { placeholder: string }) {
  const { t } = useTranslation("customer");
  const query = useSearchParams().get("q") ?? "";
  const [draft, setDraft] = useState(query);
  const [syncedQuery, setSyncedQuery] = useState(query);
  // Follow the address when the query changes elsewhere, e.g. Show All Products.
  if (syncedQuery !== query) {
    setSyncedQuery(query);
    setDraft(query);
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    // Writing the same address again would only jump the page to the top.
    if (draft.trim() !== query) writeQuery(draft);
    document.getElementById("products")?.scrollIntoView();
  }

  return (
    <form role="search" onSubmit={handleSubmit} className="flex gap-2">
      <div className="relative min-w-0 flex-1">
        <Search size={16} aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
        <Input
          type="search"
          enterKeyHint="search"
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          aria-label={placeholder}
          placeholder={placeholder}
          className="h-11 rounded-[8px] border-border bg-card pl-9 dark:bg-card"
        />
      </div>
      <Button type="submit" className="h-11">{t("ui.shop.search")}</Button>
    </form>
  );
}

/** A shop's products: name search from ?q=, sort, tile cards and a pager. readOnly (vendor previews) shows the first eight with no controls. */
export function ShopProducts({ listings, returnTo, source, readOnly = false }: {
  listings: ProductCatalogueCardData[];
  returnTo: string;
  source?: "vendor";
  readOnly?: boolean;
}) {
  const { t } = useTranslation("customer");
  // A vendor preview can render outside a customer route, where there are no search params.
  const searchQuery = useSearchParams()?.get("q")?.trim().toLowerCase() ?? "";
  const query = readOnly ? "" : searchQuery;
  const [sort, setSort] = useState<ProductSort>("recommended");
  // The page belongs to the query it was chosen for, so a new search starts at page 1.
  const [paging, setPaging] = useState({ query, page: 1 });

  const sectionRef = useRef<HTMLElement>(null);
  const shownQuery = useRef(query);
  useEffect(() => {
    if (shownQuery.current === query) return;
    shownQuery.current = query;
    // RouteScrollReset jumps to the top whenever the address changes; come back to the results after it.
    const frame = requestAnimationFrame(() => sectionRef.current?.scrollIntoView({ behavior: "instant" }));
    return () => cancelAnimationFrame(frame);
  }, [query]);

  const popular = popularProductIds(listings);
  const found = listings.filter((listing) => listing.name.toLowerCase().includes(query));
  const sorted = sort === "recommended" ? found : found.sort(COMPARE[sort]);
  const totalPages = Math.max(1, Math.ceil(sorted.length / PAGE_SIZE));
  const page = paging.query === query ? Math.min(paging.page, totalPages) : 1;
  const pageStart = (page - 1) * PAGE_SIZE;

  return (
    <section ref={sectionRef} id="products" aria-labelledby="products-title" className="scroll-mt-[calc(var(--customer-header-h,4.25rem)+76px)]">
      <CustomerSectionHeader
        id="products-title"
        className="flex-nowrap items-center"
        title={<>{t("ui.shop.products")}{found.length > 0 && <span className="ml-2 font-[family-name:var(--font-sans)] text-[15px] font-medium text-muted-foreground">{found.length}</span>}</>}
        action={!readOnly && listings.length > 1 && (
          // Centred on the title; the margin cancels the button's 40px, so it adds no height.
          <div className="-my-5 flex">
            <SortSelect
              label={t("ui.shop.sortBy")}
              value={sort}
              onChange={(next) => { setSort(next); setPaging({ query, page: 1 }); }}
              options={SORTS.map((value) => ({ value, label: t(`ui.shop.sort.${value}`) }))}
            />
          </div>
        )}
      />
      {listings.length === 0 ? (
        <EmptyState title={t("ui.shop.empty")} />
      ) : found.length === 0 ? (
        <EmptyState title={t("ui.shop.noProducts")} action={<Button variant="outline" className="mt-4 h-10" onClick={() => writeQuery("")}>{t("ui.shop.showAll")}</Button>} />
      ) : (
        <CustomerCardGrid className="grid-cols-2 gap-x-3.5 gap-y-6 lg:grid-cols-4 lg:gap-x-6 lg:gap-y-7">
          {sorted.slice(pageStart, pageStart + PAGE_SIZE).map((listing) => (
            <ProductCard key={listing.id} tile popular={popular.has(listing.id)} listing={listing} returnTo={returnTo} source={source} />
          ))}
        </CustomerCardGrid>
      )}
      {!readOnly && sorted.length > PAGE_SIZE && (
        <Pagination ariaLabel={t("ui.shop.products")} currentPage={page} onPageChange={(next) => setPaging({ query, page: next })} pageSize={PAGE_SIZE} totalItems={sorted.length} totalPages={totalPages} />
      )}
    </section>
  );
}
