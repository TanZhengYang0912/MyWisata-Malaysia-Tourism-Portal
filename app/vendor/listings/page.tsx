"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { ArrowRightUpIcon } from "@solar-icons/react/linear/arrow-right-up";
import { useAuth } from "@/components/providers/auth";
import { EmptyState } from "@/components/shared/empty-state";
import { formatMYR } from "@/lib/i18n/format";
import { VendorMobileRecordCard } from "@/components/vendor/mobile-record-card";
import { VendorPageHeader } from "@/components/vendor/vendor-page-header";

interface Listing {
  id: string;
  name: string;
  outlet_id: string;
  outlet: { id: string; name: string };
  category: string;
  requires_booking: boolean;
  price: number;
}

interface ListingPage {
  items: Listing[];
  totalPages: number;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function isListing(value: unknown): value is Listing {
  if (!isRecord(value) || !isRecord(value.outlet)) return false;
  return typeof value.id === "string"
    && typeof value.name === "string"
    && typeof value.outlet_id === "string"
    && typeof value.outlet.id === "string"
    && typeof value.outlet.name === "string"
    && typeof value.category === "string"
    && typeof value.requires_booking === "boolean"
    && typeof value.price === "number";
}

function parseListingPage(payload: unknown): ListingPage | null {
  if (!isRecord(payload) || !isRecord(payload.data)) return null;
  const items = payload.data.items;
  const pagination = payload.data.pagination;
  if (!Array.isArray(items) || !items.every(isListing) || !isRecord(pagination)) return null;
  if (typeof pagination.totalPages !== "number" || !Number.isInteger(pagination.totalPages) || pagination.totalPages < 1) return null;
  return { items, totalPages: pagination.totalPages };
}

export default function VendorListingsPage() {
  const { t } = useTranslation("vendor");
  const { activeVendorId, activeOutletIds } = useAuth();
  // The API already limits a manager to the assigned outlets.
  const activeOutletId = activeOutletIds?.length === 1 ? activeOutletIds[0] : undefined;
  const scopeKey = `${activeVendorId ?? ""}:${activeOutletId ?? ""}`;
  const [listingState, setListingState] = useState<{ scopeKey: string; items: Listing[] }>({ scopeKey: "", items: [] });

  useEffect(() => {
    if (!activeVendorId) return;

    const controller = new AbortController();
    const requestPage = async (page: number): Promise<ListingPage> => {
      const params = new URLSearchParams({
        view: "listing_metadata",
        status: "active",
        review_status: "approved",
        page: String(page),
        pageSize: "100",
      });
      if (activeOutletId) params.set("outlet_id", activeOutletId);

      const response = await fetch(`/api/vendors/${encodeURIComponent(activeVendorId)}/products?${params}`, {
        cache: "no-store",
        signal: controller.signal,
      });
      if (!response.ok) throw new Error(`Vendor listings request failed with status ${response.status}`);
      const result = parseListingPage(await response.json());
      if (!result) throw new Error("Vendor listings response did not match the expected shape");
      return result;
    };

    void (async () => {
      try {
        const firstPage = await requestPage(1);
        const items = [...firstPage.items];
        for (let page = 2; page <= firstPage.totalPages; page += 1) {
          const nextPage = await requestPage(page);
          items.push(...nextPage.items);
        }
        if (!controller.signal.aborted) setListingState({ scopeKey: `${activeVendorId}:${activeOutletId ?? ""}`, items });
      } catch (error) {
        if (!controller.signal.aborted) {
          console.error("Failed to load vendor listings", error);
          setListingState({ scopeKey: `${activeVendorId}:${activeOutletId ?? ""}`, items: [] });
        }
      }
    })();

    return () => controller.abort();
  }, [activeOutletId, activeVendorId]);

  const listings = listingState.scopeKey === scopeKey ? listingState.items : [];
  const showOutletColumn = new Set(listings.map((listing) => listing.outlet_id)).size > 1;

  return (
    <div className="space-y-7">
      <VendorPageHeader
        title={t("ui.listings.title")}
        description={listings.length > 0 ? (
          <span className="inline-flex items-center gap-2 tabular-nums">
            <span className="vp-live-dot" aria-hidden="true" />
            <span className="font-semibold text-foreground">{listings.length}</span>
            <span>{t("ui.listings.listing")}</span>
          </span>
        ) : undefined}
        actions={(
          <Link
            href="/vendor/products"
            className="vp-btn-secondary inline-flex h-9 items-center justify-center gap-1.5 px-3 text-xs font-semibold outline-none sm:min-h-10 sm:px-4 sm:py-2"
          >
            <span>{t("ui.products.title")}</span>
            <ArrowRightUpIcon size={14} className="vp-ico-arrow-ur" aria-hidden="true" />
          </Link>
        )}
      />
      {listings.length === 0 ? (
        <EmptyState title={t("ui.listings.emptyTitle")} description={t("ui.listings.emptyDescription")} />
      ) : (
        <div className="min-w-0 border-t border-border/60">
          <div data-mobile-listing-list className="grid gap-3 py-3 sm:grid-cols-2 xl:hidden">
            {listings.map((listing) => (
              <VendorMobileRecordCard
                key={listing.id}
                header={
                  <div className="flex min-w-0 flex-1 items-start justify-between gap-2">
                    <div className="min-w-0">
                      <h2 className="break-words text-sm font-semibold leading-snug text-foreground">{listing.name}</h2>
                      {showOutletColumn && (
                        <p className="mt-0.5 truncate text-xs text-muted-foreground">{listing.outlet.name}</p>
                      )}
                    </div>
                    <p className="shrink-0 text-sm font-semibold tabular-nums text-primary">{formatMYR(listing.price)}</p>
                  </div>
                }
              >
                <dl className="grid grid-cols-2 gap-3 rounded-xl bg-[var(--vp-soft,#f3f4f6)] px-3 py-2.5 text-xs dark:bg-white/[0.04]">
                  <div className="min-w-0">
                    <dt className="text-[11px] text-muted-foreground">{t("ui.listings.category")}</dt>
                    <dd className="mt-0.5 break-words font-medium text-foreground">{listing.category}</dd>
                  </div>
                  <div className="min-w-0">
                    <dt className="text-[11px] text-muted-foreground">{t("ui.listings.bookingRequired")}</dt>
                    <dd className="mt-0.5 font-medium text-foreground">{listing.requires_booking ? t("ui.common.yes") : t("ui.common.no")}</dd>
                  </div>
                </dl>
              </VendorMobileRecordCard>
            ))}
          </div>
          <div className="hidden overflow-x-auto xl:block">
            <table className="w-full min-w-[640px]">
              <thead>
                <tr className="border-b border-border/60 bg-transparent">
                  {[
                    t("ui.listings.listing"),
                    ...(showOutletColumn ? [t("ui.listings.outlet")] : []),
                    t("ui.listings.category"),
                    t("ui.listings.bookingRequired"),
                    t("ui.listings.price"),
                  ].map((heading) => (
                    <th key={heading} className="px-4 py-3.5 text-left text-[11px] font-semibold uppercase tracking-[0.06em] text-muted-foreground first:pl-2 last:pr-2">{heading}</th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-border/60">
                {listings.map((listing) => (
                  <tr key={listing.id} className="vp-row-interactive">
                    <td className="py-4.5 pl-2 pr-4 text-sm font-semibold text-foreground">{listing.name}</td>
                    {showOutletColumn && (
                      <td className="px-4 py-4.5 text-sm text-muted-foreground">{listing.outlet.name}</td>
                    )}
                    <td className="px-4 py-4.5 text-sm text-muted-foreground">{listing.category}</td>
                    <td className="px-4 py-4.5 text-sm text-muted-foreground">{listing.requires_booking ? t("ui.common.yes") : t("ui.common.no")}</td>
                    <td className="py-4.5 pl-4 pr-2 text-sm font-semibold tabular-nums text-primary">{formatMYR(listing.price)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
