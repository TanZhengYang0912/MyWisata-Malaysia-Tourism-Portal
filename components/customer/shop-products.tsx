"use client";

import { useEffect, useRef, useState, useSyncExternalStore, type FormEvent } from "react";
import { useSearchParams } from "next/navigation";
import { useTranslation } from "react-i18next";
import { CustomerCardGrid, CustomerSectionHeader } from "@/components/customer/customer-page-shell";
import { DiscoverySearchField } from "@/components/customer/discovery-filters";
import { ProductCard } from "@/components/customer/product-card";
import { SortSelect } from "@/components/customer/sort-select";
import { EmptyState } from "@/components/shared/empty-state";
import { Pagination } from "@/components/shared/pagination";
import { Button } from "@/components/ui/button";
import type { ProductCatalogueCardData } from "@/lib/customer/product-catalogue";

const PAGE_SIZE = 8;
const SORTS = ["recommended", "name", "priceLow", "rating"] as const;
type ProductSort = (typeof SORTS)[number];

// Array sorting is stable, so ties keep the shop's own order.
const COMPARE: Record<Exclude<ProductSort, "recommended">, (left: ProductCatalogueCardData, right: ProductCatalogueCardData) => number> = {
  name: (left, right) => left.name.localeCompare(right.name, "en", { numeric: true, sensitivity: "base" }),
  priceLow: (left, right) => left.sales.fromPrice - right.sales.fromPrice,
  rating: (left, right) => right.rating - left.rating || right.reviews - left.reviews,
};

/*
 * ShopSearch and ShopProducts sit in different parts of a server page, so they share the typed text here. Until
 * something is typed, or once the page closes, the text is the address's ?q=.
 */
let typedText: string | null = null;
let writtenQuery: string | null = null;
const listeners = new Set<() => void>();

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

function setTypedText(text: string | null) {
  typedText = text;
  listeners.forEach((listener) => listener());
}

function useShopSearch() {
  // A vendor preview can render outside a customer route, where there are no search params.
  const addressQuery = useSearchParams()?.get("q") ?? "";
  const text = useSyncExternalStore(subscribe, () => typedText ?? addressQuery, () => addressQuery);
  return { text, addressQuery };
}

/** Puts the text in the address and moves to the products. Typing never does, because RouteScrollReset jumps to the top on every address change. */
function submitSearch(text: string, addressQuery: string) {
  const query = text.trim();
  setTypedText(query);
  if (query === addressQuery) {
    // After the next paint, when a restored list is long enough to scroll to.
    requestAnimationFrame(() => document.getElementById("products")?.scrollIntoView({ behavior: "instant" }));
    return;
  }
  writtenQuery = query;
  const url = new URL(window.location.href);
  if (query) url.searchParams.set("q", query);
  else url.searchParams.delete("q");
  // Next.js passes replaceState on to useSearchParams without reloading the page; ShopProducts then scrolls.
  window.history.replaceState(null, "", url);
}

/** The three most reviewed products of a shop with more than three, in rank order; a product without reviews never counts. */
export function topProductIds(listings: ProductCatalogueCardData[]): string[] {
  if (listings.length <= 3) return [];
  return listings
    .filter((listing) => listing.reviews > 0)
    .sort((left, right) => right.reviews - left.reviews || right.rating - left.rating)
    .slice(0, 3)
    .map((listing) => listing.id);
}

/** The shop's product search: ShopProducts on the same page filters while the customer types, and Enter moves to it. */
export function ShopSearch({ placeholder }: { placeholder: string }) {
  const { text, addressQuery } = useShopSearch();

  // Back or a link can change the address; the text then follows it. Our own write keeps what was typed since.
  useEffect(() => {
    if (addressQuery !== writtenQuery) setTypedText(null);
    writtenQuery = null;
  }, [addressQuery]);
  useEffect(() => () => setTypedText(null), []);

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    submitSearch(text, addressQuery);
  }

  return (
    <form role="search" onSubmit={handleSubmit} className="flex">
      <DiscoverySearchField value={text} onChange={setTypedText} placeholder={placeholder} ariaLabel={placeholder} />
    </form>
  );
}

/** A shop's products: filtered by ShopSearch, sort, tile cards and a pager. readOnly (vendor previews) shows the first eight with no controls. */
export function ShopProducts({ listings, returnTo, source, readOnly = false }: {
  listings: ProductCatalogueCardData[];
  returnTo: string;
  source?: "vendor";
  readOnly?: boolean;
}) {
  const { t } = useTranslation("customer");
  const { text, addressQuery } = useShopSearch();
  const query = readOnly ? "" : text.trim().toLowerCase();
  const [sort, setSort] = useState<ProductSort>("recommended");
  // The page belongs to the query it was chosen for, so a new search starts at page 1.
  const [paging, setPaging] = useState({ query, page: 1 });

  const sectionRef = useRef<HTMLElement>(null);
  const shownQuery = useRef(addressQuery);
  useEffect(() => {
    if (shownQuery.current === addressQuery) return;
    shownQuery.current = addressQuery;
    // RouteScrollReset jumps to the top whenever the address changes; come back to the results after it.
    const frame = requestAnimationFrame(() => sectionRef.current?.scrollIntoView({ behavior: "instant" }));
    return () => cancelAnimationFrame(frame);
  }, [addressQuery]);

  const top = topProductIds(listings);
  const rankOf = (listing: ProductCatalogueCardData) => (top.indexOf(listing.id) + 1 || undefined) as 1 | 2 | 3 | undefined;
  const found = listings.filter((listing) => listing.name.toLowerCase().includes(query));
  const sorted = found.sort(sort === "recommended" ? (left, right) => (rankOf(left) ?? 4) - (rankOf(right) ?? 4) : COMPARE[sort]);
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
        <EmptyState title={t("ui.shop.noProducts")} action={<Button variant="outline" className="mt-4 h-10" onClick={() => submitSearch("", addressQuery)}>{t("ui.shop.showAll")}</Button>} />
      ) : (
        <CustomerCardGrid className="grid-cols-2 gap-x-3.5 gap-y-6 lg:grid-cols-4 lg:gap-x-6 lg:gap-y-7">
          {sorted.slice(pageStart, pageStart + PAGE_SIZE).map((listing) => (
            <ProductCard key={listing.id} showSeller={false} rank={rankOf(listing)} listing={listing} returnTo={returnTo} source={source} />
          ))}
        </CustomerCardGrid>
      )}
      {!readOnly && sorted.length > PAGE_SIZE && (
        <Pagination ariaLabel={t("ui.shop.products")} currentPage={page} onPageChange={(next) => setPaging({ query, page: next })} pageSize={PAGE_SIZE} totalItems={sorted.length} totalPages={totalPages} />
      )}
    </section>
  );
}
