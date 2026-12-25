"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { formatMYRNumber } from "@/lib/i18n/format";
import Link from "next/link";
import { ArrowRight, Check, ChevronDown, Gift, MessageCircle, Package, QrCode, Ticket, Compass, Wallet } from "lucide-react";
import { useActionFeedback } from "@/components/providers/action-feedback";
import { useSupportChat } from "@/components/providers/support-chat";
import { Button } from "@/components/ui/button";
import { CustomerCardGrid, CustomerPageHeader, CustomerPageShell, CustomerStack } from "@/components/customer/customer-page-shell";
import { PlatformTicket } from "./platform-ticket";
import { DiscoveryToolbar } from "@/components/customer/discovery-filters";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { VoucherTicket } from "@/components/vouchers/voucher-ticket";
import { VoucherRedeemDialog } from "@/components/customer/voucher-redeem-dialog";
import { Pagination } from "@/components/shared/pagination";
import { buildVoucherUseHref, isClaimUsable, type CustomerVoucher, type CustomerVoucherTab } from "@/lib/customer/voucher-claims";
import { outletShortName } from "@/lib/outlet-display";
import { requestErrorMessage } from "@/lib/request-error-message";

const DEAL_PAGE_SIZE = 12;
const VOUCHER_PAGE_SIZE = 8;

type VoucherFilter = "all" | CustomerVoucher["voucherType"];
type RedemptionFilter = "all" | CustomerVoucher["redemptionMode"];

const FILTERS: Array<{ value: VoucherFilter; labelKey: string }> = [
  { value: "all", labelKey: "ui.voucherHub.filters.all" },
  { value: "percent", labelKey: "ui.voucherHub.filters.percent" },
  { value: "fixed", labelKey: "ui.voucherHub.filters.fixed" },
  { value: "bogo", labelKey: "ui.voucherHub.filters.bogo" },
];

const REDEMPTION_FILTERS: Array<{ value: RedemptionFilter; labelKey: string }> = [
  { value: "all", labelKey: "ui.voucherHub.filters.all" },
  { value: "online", labelKey: "ui.voucherHub.redemption.online" },
  { value: "in_store", labelKey: "ui.voucherHub.redemption.in_store" },
  { value: "both", labelKey: "ui.voucherHub.redemption.both" },
];

function ProductThumb({ src }: { src: string | null }) {
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  return (
    <span className="relative size-7 shrink-0 overflow-hidden rounded-md bg-secondary">
      {src && src !== failedUrl ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={src} alt="" width={56} height={56} loading="lazy" onError={() => setFailedUrl(src)} className="absolute inset-0 h-full w-full object-cover" />
      ) : (
        <Package size={13} aria-hidden="true" className="absolute inset-0 m-auto text-muted-foreground/60" />
      )}
    </span>
  );
}

/**
 * Editorial borderless vendor card matching MYLawatan's CardFrame DNA pixel-for-pixel:
 * 6px-rounded clean photo with a single dark-glass count pill at bottom-right,
 * muted meta line, 21px Fraunces serif navy title with sliding hover underline,
 * location line, and a hairline-separated right-aligned bold navy offer anchor.
 */
function VoucherCard({
  voucher,
  onClaim,
  claiming,
  onShowInStore,
  compact = false,
}: {
  voucher: CustomerVoucher;
  onClaim: (voucher: CustomerVoucher) => void;
  claiming: boolean;
  onShowInStore: (voucher: CustomerVoucher) => void;
  compact?: boolean;
}) {
  const { t: tCustomer, i18n } = useTranslation("customer");
  const [expandedProducts, setExpandedProducts] = useState(false);
  const usableClaim = Boolean(!voucher.unavailable && voucher.claim && isClaimUsable(voucher.claim));
  const actionKey = !voucher.claim ? "claim" : voucher.claim.status === "redeemed" ? "redeemed" : !usableClaim ? "expired" : "claimed";
  const isInactive = actionKey === "redeemed" || actionKey === "expired";
  const canUse = Boolean(usableClaim && ["online", "both"].includes(voucher.redemptionMode));
  const canShowInStore = Boolean(usableClaim && voucher.claim?.storeToken && ["in_store", "both"].includes(voucher.redemptionMode));
  const isOutletVoucher = Boolean(voucher.outletId && !voucher.productId);
  const branchName = voucher.outletName ? outletShortName(voucher.outletName, voucher.vendorName) : null;
  const branchBadge = isOutletVoucher && branchName
    ? tCustomer("ui.voucherHub.branchBadge", { branch: branchName })
    : null;
  const previewLimit = compact ? 2 : 4;
  const visibleProducts = voucher.eligibleProducts.slice(0, previewLimit);
  const remainingProductCount = Math.max(0, voucher.eligibleProductCount - visibleProducts.length);
  const imageAlt = tCustomer("ui.voucherHub.outletImageAlt", { name: voucher.outletName ?? voucher.vendorName });
  const discountLabel = voucher.voucherType === "percent"
    ? tCustomer("ui.voucherHub.percentOff", { value: voucher.discountValue })
    : voucher.voucherType === "fixed"
      ? tCustomer("ui.voucherHub.fixedOff", { value: formatMYRNumber(voucher.discountValue) })
      : voucher.buyQuantity && voucher.freeQuantity ? tCustomer("ui.voucherHub.buyGet", { buy: voucher.buyQuantity, free: voucher.freeQuantity }) : tCustomer("ui.voucherHub.filters.bogo");
  const expiryLabel = voucher.validUntil
    ? tCustomer("ui.voucherHub.ends", { date: new Date(voucher.validUntil).toLocaleDateString(i18n.resolvedLanguage ?? "en-MY", { timeZone: "Asia/Kuala_Lumpur", day: "numeric", month: "short", year: "numeric" }) })
    : tCustomer("ui.voucherHub.noExpiry");
  const remainingLabel = voucher.maxUses === null
    ? tCustomer("ui.voucherHub.limitedTime")
    : tCustomer("ui.voucherHub.remaining", { count: Math.max(0, voucher.maxUses - voucher.usesCount - (voucher.reservedUses ?? 0)) });
  const redemptionLabel = tCustomer(`ui.voucherHub.redemption.${voucher.redemptionMode}`);
  const ticketTitle = voucher.platformCap ? voucher.name : compact
    ? (voucher.name.trim().toLowerCase() !== voucher.vendorName.trim().toLowerCase() ? voucher.name : branchName ?? voucher.vendorName)
    : voucher.vendorName;
  const stackedStrip = compact || expandedProducts;

  if (isInactive) {
    const redeemed = voucher.claim?.status === "redeemed";
    const unavailable = voucher.claim?.status === "revoked" || (voucher.unavailable && !redeemed);
    const date = redeemed ? voucher.claim?.redeemedAt : unavailable ? null : voucher.claim?.expiresAt ?? voucher.validUntil;
    const formattedDate = date
      ? new Date(date).toLocaleDateString(i18n.resolvedLanguage ?? "en-MY", { timeZone: "Asia/Kuala_Lumpur", day: "numeric", month: "short", year: "numeric" })
      : null;
    const details = [branchBadge, voucher.productName ?? voucher.locationLabel, redemptionLabel].filter(Boolean);
    return (
      <details className="group min-w-0">
        <summary className="flex cursor-pointer list-none items-center gap-4 px-5 py-4 transition-colors hover:bg-muted/35 focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary/35 [&::-webkit-details-marker]:hidden sm:gap-6 sm:px-6">
          <span className="w-24 shrink-0 sm:w-28">
            <strong className={`block font-[family-name:var(--font-display)] text-base font-bold leading-tight tabular-nums [overflow-wrap:anywhere] sm:text-lg ${redeemed ? "text-emerald-700 dark:text-emerald-400" : "text-foreground/70"}`}>
              {discountLabel}
            </strong>
          </span>
          <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
            <span className="block text-sm font-semibold leading-snug text-foreground/90 sm:text-[15px]">{ticketTitle}</span>
            {details.length > 0 && (
              <span className="mt-0.5 block text-xs leading-relaxed text-muted-foreground sm:text-[13px]">
                {details.join(" · ")}
              </span>
            )}
            <span className="mt-1.5 flex flex-wrap items-center gap-x-2.5 gap-y-0.5 sm:hidden">
              <span className={`inline-flex items-center gap-1.5 text-xs font-medium ${redeemed ? "text-emerald-700 dark:text-emerald-400" : "text-muted-foreground"}`}>
                <span aria-hidden="true" className={`size-1.5 rounded-full ${redeemed ? "bg-emerald-600 dark:bg-emerald-400" : "bg-muted-foreground/45"}`} />
                {unavailable ? tCustomer("ui.voucherHub.unavailable") : tCustomer(`ui.voucherHub.actions.${actionKey}`)}
              </span>
              {formattedDate && <time dateTime={date!} className="text-xs tabular-nums text-muted-foreground/80">{formattedDate}</time>}
            </span>
          </span>
          <span className="hidden shrink-0 items-center gap-5 sm:flex">
            <span className={`inline-flex items-center gap-1.5 text-xs font-medium ${redeemed ? "text-emerald-700 dark:text-emerald-400" : "text-muted-foreground"}`}>
              <span aria-hidden="true" className={`size-1.5 rounded-full ${redeemed ? "bg-emerald-600 dark:bg-emerald-400" : "bg-muted-foreground/45"}`} />
              {unavailable ? tCustomer("ui.voucherHub.unavailable") : tCustomer(`ui.voucherHub.actions.${actionKey}`)}
            </span>
            {formattedDate && <time dateTime={date!} className="w-24 text-right text-xs tabular-nums text-muted-foreground/80">{formattedDate}</time>}
          </span>
          <ChevronDown size={15} aria-hidden="true" className="shrink-0 text-muted-foreground/60 group-open:rotate-180 motion-safe:transition-transform" />
        </summary>
        <div className="space-y-1.5 border-t border-border/50 bg-muted/20 px-5 py-3.5 text-xs leading-relaxed text-muted-foreground [overflow-wrap:anywhere] sm:px-6 sm:pl-[calc(1.5rem+7rem+1.5rem)] sm:text-[13px]">
          {voucher.name !== ticketTitle && <p className="font-medium text-foreground/90">{voucher.name}</p>}
          <p>{[voucher.platformCap ? tCustomer("ui.voucherHub.platform") : isOutletVoucher ? tCustomer("ui.voucherHub.outletVoucher") : tCustomer("ui.voucherHub.partnerVoucher"),
            voucher.minSpend > 0 && tCustomer("ui.voucherHub.minSpend", { value: formatMYRNumber(voucher.minSpend) }),
            voucher.platformCap && voucher.voucherType === "percent" && tCustomer("ui.voucherHub.cap", { value: formatMYRNumber(voucher.platformCap) }),
            voucher.productName && voucher.locationLabel, expiryLabel].filter(Boolean).join(" · ")}</p>
          {isOutletVoucher && voucher.eligibleProductNames.length > 0 && <p>{tCustomer("ui.voucherHub.productsAvailable", { count: voucher.eligibleProductCount })} · {voucher.eligibleProductNames.join(", ")}</p>}
        </div>
      </details>
    );
  }

  return (
    <VoucherTicket
      compact={compact}
      offer={{
        brandName: voucher.vendorName,
        name: ticketTitle,
        outletBadge: branchBadge,
        code: usableClaim ? voucher.code : null,
        codeLabel: tCustomer("ui.voucherHub.voucherCode"),
        codeCopyLabels: { copy: tCustomer("ui.voucherHub.copyCode"), copied: tCustomer("ui.voucherHub.copied") },
        barcodeValue: usableClaim && ["in_store", "both"].includes(voucher.redemptionMode) ? voucher.claim?.storeToken ?? null : null,
        barcodeLabel: tCustomer("ui.voucherHub.barcode"),
        onBarcodeClick: canShowInStore ? () => onShowInStore(voucher) : undefined,
        discountLabel: voucher.platformCap && voucher.voucherType === "percent"
          ? discountLabel + " · " + tCustomer("ui.voucherHub.cap", { value: formatMYRNumber(voucher.platformCap) })
          : discountLabel,
        minSpendLabel: voucher.minSpend > 0 ? tCustomer("ui.voucherHub.minSpend", { value: formatMYRNumber(voucher.minSpend) }) : null,
        expiryLabel,
        availabilityLabel: isInactive ? "" : remainingLabel,
        muted: isInactive,
        scopeLabel: voucher.platformCap ? tCustomer("ui.voucherHub.platform") : isOutletVoucher ? tCustomer("ui.voucherHub.outletVoucher") : voucher.voucherType === "bogo" ? tCustomer("ui.voucherHub.freebie") : tCustomer("ui.voucherHub.partnerVoucher"),
        scopeDetail: !isOutletVoucher && voucher.productName ? (
          <p className="text-sm font-semibold text-primary">{tCustomer("ui.voucherHub.eligibleProduct", { name: voucher.productName })}</p>
        ) : undefined,
        // Outlet vouchers list what they cover along the bottom as a clean borderless product strip.
        strip: isOutletVoucher && voucher.eligibleProductCount > 0 ? (
          stackedStrip ? (
            <section aria-label={tCustomer("ui.voucherHub.allEligibleProducts")} className="px-4 py-3 sm:px-5">
              <div className="flex items-center justify-between gap-3">
                <span className="text-xs font-semibold text-muted-foreground">{tCustomer("ui.voucherHub.productsAvailable", { count: voucher.eligibleProductCount })}</span>
                {remainingProductCount > 0 && (
                  <button
                    type="button"
                    onClick={() => setExpandedProducts((prev) => !prev)}
                    aria-expanded={expandedProducts}
                    className="rounded-full px-1.5 py-0.5 text-xs font-semibold text-primary underline-offset-4 hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-primary/30"
                  >
                    {expandedProducts ? tCustomer("ui.voucherHub.showLess", "Show less") : tCustomer("ui.voucherHub.moreProducts", { count: remainingProductCount })}
                  </button>
                )}
              </div>
              <ul className={`mt-2.5 ${expandedProducts ? "grid grid-cols-1 gap-x-5 gap-y-2.5 sm:grid-cols-2" : "flex items-center gap-4 overflow-x-auto"}`}>
                {(expandedProducts ? voucher.eligibleProducts : visibleProducts).map((product, index) => (
                  <li
                    key={`${product.name}-${index}`}
                    className={`flex items-center gap-2 ${expandedProducts ? "min-w-0" : "shrink-0"}`}
                  >
                    <ProductThumb src={product.imageUrl} />
                    <span
                      title={product.name}
                      className="min-w-0 break-words text-xs font-medium leading-snug text-foreground/90"
                    >
                      {product.name}
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          ) : (
            <section aria-label={tCustomer("ui.voucherHub.allEligibleProducts")} className="flex items-center gap-4 px-4 py-2.5 sm:gap-5 sm:px-6">
              <span className="shrink-0 text-xs font-semibold text-muted-foreground">{tCustomer("ui.voucherHub.productsAvailable", { count: voucher.eligibleProductCount })}</span>
              <ul className="flex min-w-0 flex-1 items-center gap-5 overflow-x-auto">
                {visibleProducts.map((product, index) => (
                  <li key={`${product.name}-${index}`} className="flex shrink-0 items-center gap-2">
                    <ProductThumb src={product.imageUrl} />
                    <span title={product.name} className="min-w-0 break-words text-xs font-medium leading-snug text-foreground/90">
                      {product.name}
                    </span>
                  </li>
                ))}
              </ul>
              {remainingProductCount > 0 && (
                <button
                  type="button"
                  onClick={() => setExpandedProducts(true)}
                  aria-expanded={false}
                  className="min-h-8 shrink-0 rounded-full px-2 text-xs font-semibold text-primary underline-offset-4 hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-primary/30"
                >
                  {tCustomer("ui.voucherHub.moreProducts", { count: remainingProductCount })}
                </button>
              )}
            </section>
          )
        ) : undefined,
        expiry: { label: tCustomer("ui.voucherHub.endsShort"), endsAt: voucher.validUntil, noEndLabel: tCustomer("ui.voucherHub.noExpiry"), locale: i18n.resolvedLanguage ?? "en" },
        locationLabel: compact ? null : (voucher.locationLabel ?? tCustomer("ui.voucherHub.malaysia")),
        identityLabel: compact ? undefined : tCustomer("ui.labels.verified"),
        image: voucher.outletImageUrl
          ? { src: voucher.outletImageUrl, alt: imageAlt }
          : voucher.vendorCoverUrl
            ? { src: voucher.vendorCoverUrl, alt: voucher.vendorName }
            : null,
        fallback: { logoUrl: voucher.vendorLogoUrl, logoAlt: tCustomer("ui.voucherHub.vendorLogoAlt", { name: voucher.vendorName }), initials: voucher.vendorName.slice(0, 2).toUpperCase() },
      }}
    >
      {canUse && (
        <Button asChild className="min-h-10 w-full px-5">
          <Link href={buildVoucherUseHref(voucher.code, voucher.claim!.id)}>
            {tCustomer("ui.voucherHub.useNow")} <ArrowRight size={14} aria-hidden="true" />
          </Link>
        </Button>
      )}
      {canShowInStore && (
        <Button
          type="button"
          variant={canUse ? "outline" : "default"}
          onClick={() => onShowInStore(voucher)}
          className="min-h-10 w-full px-5"
        >
          <QrCode size={15} aria-hidden="true" />
          {tCustomer("ui.voucherHub.showAtOutlet")}
        </Button>
      )}
      {!canUse && !canShowInStore && (
        <Button
          type="button"
          variant={actionKey === "claim" ? "default" : "secondary"}
          className={`min-h-10 w-full px-6 ${isInactive ? "border-0 bg-secondary/80 text-muted-foreground shadow-none" : ""}`}
          disabled={claiming || actionKey !== "claim"}
          onClick={() => onClaim(voucher)}
        >
          {voucher.unavailable && voucher.claim?.status === "claimed" ? tCustomer("ui.voucherHub.unavailable") : tCustomer(`ui.voucherHub.actions.${actionKey}`)}
        </Button>
      )}
      {usableClaim && canUse ? (
        <span className="inline-flex items-center justify-center gap-1 text-xs font-semibold text-emerald-700 dark:text-emerald-200">
          <Check size={14} aria-hidden="true" /> {tCustomer("ui.voucherHub.saved")}
        </span>
      ) : (
        <span className="text-xs font-semibold text-muted-foreground">{redemptionLabel}</span>
      )}
    </VoucherTicket>
  );
}

export default function VoucherHubClient() {
  const { t: tCustomer } = useTranslation("customer");
  const { t: tCommon } = useTranslation("common");
  const tCustomerRef = useRef(tCustomer);
  useEffect(() => {
    tCustomerRef.current = tCustomer;
  }, [tCustomer]);

  const { showFeedback } = useActionFeedback();
  const { selectChat, unreadChatCount } = useSupportChat();
  const [tab, setTab] = useState<CustomerVoucherTab>("deals");
  const [ready, setReady] = useState(false);
  const [claimVersion, setClaimVersion] = useState(0);
  const [vouchers, setVouchers] = useState<CustomerVoucher[]>([]);
  const tabCacheRef = useRef<Partial<Record<CustomerVoucherTab, CustomerVoucher[]>>>({});
  const [filter, setFilter] = useState<VoucherFilter>("all");
  const [redemptionFilter, setRedemptionFilter] = useState<RedemptionFilter>("all");
  const [locationFilter, setLocationFilter] = useState<string>("all");
  const [filterOpen, setFilterOpen] = useState(false);
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [claimingId, setClaimingId] = useState<string | null>(null);
  const claimingRef = useRef<string | null>(null);
  const [redeemVoucher, setRedeemVoucher] = useState<CustomerVoucher | null>(null);
  const [showPastVouchers, setShowPastVouchers] = useState(false);
  useEffect(() => {
    const initialTab = new URLSearchParams(window.location.search).get("tab");
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setReady(true);
    if (initialTab === "mine" || initialTab === "deals") setTab(initialTab);
  }, []);

  useEffect(() => {
    if (!ready) return;
    let active = true;
    const controller = new AbortController();
    const cached = tabCacheRef.current[tab];
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setError(null);
    if (cached) {
      setVouchers(cached);
      setLoading(false);
    } else {
      setLoading(true);
    }
    fetch(`/api/customer/vouchers?tab=${tab}`, { cache: "no-store", signal: controller.signal })
      .then(async (response) => {
        const payload = (await response.json().catch(() => null)) as { data?: { vouchers?: CustomerVoucher[] }; error?: { message?: string } } | null;
        if (!response.ok) throw new Error(payload?.error?.message ?? tCustomerRef.current("ui.voucherHub.loadFailed"));
        if (controller.signal.aborted || !active) return;
        const rows = payload?.data?.vouchers ?? [];
        const list = tab === "deals" ? rows.filter((row) => row.platformCap && !row.claim) : rows;
        tabCacheRef.current[tab] = list;
        setVouchers(list);
      })
      .catch((requestError) => {
        if (controller.signal.aborted || !active || cached) return;
        setError(requestErrorMessage(requestError, tCustomerRef.current("ui.voucherHub.loadFailed")));
      })
      .finally(() => { if (active && !controller.signal.aborted) setLoading(false); });
    return () => {
      active = false;
      controller.abort();
    };
  }, [tab, claimVersion, ready]);

  async function claim(voucher: CustomerVoucher) {
    if (claimingRef.current) return;
    claimingRef.current = voucher.id;
    setClaimingId(voucher.id);
    try {
      const response = await fetch("/api/customer/vouchers/claim", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ voucherId: voucher.id }) });
      const payload = (await response.json().catch(() => null)) as { error?: { code?: string } } | null;
      if (!response.ok) throw new Error(tCustomer([`ui.voucherHub.claimErrors.${payload?.error?.code}`, "ui.voucherHub.claimFailed"]));
      setVouchers((current) => current.filter((item) => item.id !== voucher.id || item.claim));
      showFeedback("success", tCustomer("ui.voucherHub.claimSuccess"));
      // Refresh only the visible tab through the same abortable load as tab changes.
      tabCacheRef.current = {};
      setClaimVersion((version) => version + 1);
    } catch (claimError) {
      showFeedback("error", requestErrorMessage(claimError, tCustomer("ui.voucherHub.claimFailed")));
    } finally {
      claimingRef.current = null;
      setClaimingId(null);
    }
  }

  const availableLocations = useMemo(() => {
    const seen = new Set<string>();
    for (const voucher of vouchers) {
      if (voucher.locationLabel) seen.add(voucher.locationLabel);
    }
    return Array.from(seen).sort((a, b) => a.localeCompare(b));
  }, [vouchers]);

  const effectiveLocationFilter = locationFilter !== "all" && availableLocations.includes(locationFilter) ? locationFilter : "all";

  const searchMatchedVouchers = useMemo(() => {
    const needle = search.trim().toLowerCase();
    if (!needle) return vouchers;
    return vouchers.filter((voucher) =>
      `${voucher.name} ${voucher.vendorName} ${voucher.outletName ?? ""} ${voucher.code} ${voucher.eligibleProductNames.join(" ")}`.toLowerCase().includes(needle),
    );
  }, [search, vouchers]);

  const typeCounts = useMemo(() => {
    const counts: Record<VoucherFilter, number> = { all: 0, percent: 0, fixed: 0, bogo: 0 };
    for (const voucher of searchMatchedVouchers) {
      if (redemptionFilter !== "all" && voucher.redemptionMode !== redemptionFilter) continue;
      if (effectiveLocationFilter !== "all" && voucher.locationLabel !== effectiveLocationFilter) continue;
      counts.all += 1;
      counts[voucher.voucherType] += 1;
    }
    return counts;
  }, [effectiveLocationFilter, redemptionFilter, searchMatchedVouchers]);

  const redemptionCounts = useMemo(() => {
    const counts: Record<RedemptionFilter, number> = { all: 0, online: 0, in_store: 0, both: 0 };
    for (const voucher of searchMatchedVouchers) {
      if (filter !== "all" && voucher.voucherType !== filter) continue;
      if (effectiveLocationFilter !== "all" && voucher.locationLabel !== effectiveLocationFilter) continue;
      counts.all += 1;
      counts[voucher.redemptionMode] += 1;
    }
    return counts;
  }, [effectiveLocationFilter, filter, searchMatchedVouchers]);

  const visibleVouchers = useMemo(() => {
    return searchMatchedVouchers.filter((voucher) => {
      if (filter !== "all" && voucher.voucherType !== filter) return false;
      if (redemptionFilter !== "all" && voucher.redemptionMode !== redemptionFilter) return false;
      if (effectiveLocationFilter !== "all" && voucher.locationLabel !== effectiveLocationFilter) return false;
      return true;
    });
  }, [effectiveLocationFilter, filter, redemptionFilter, searchMatchedVouchers]);

  const activeFilterCount = (filter !== "all" ? 1 : 0) + (redemptionFilter !== "all" ? 1 : 0) + (effectiveLocationFilter !== "all" ? 1 : 0);

  function clearAllFilters() {
    setFilter("all");
    setRedemptionFilter("all");
    setLocationFilter("all");
  }

  const { activeMyVouchers, pastMyVouchers } = useMemo(() => {
    const active: CustomerVoucher[] = [];
    const past: CustomerVoucher[] = [];
    for (const voucher of visibleVouchers) {
      if (!voucher.unavailable && voucher.claim && isClaimUsable(voucher.claim)) active.push(voucher);
      else past.push(voucher);
    }
    return { activeMyVouchers: active, pastMyVouchers: past };
  }, [visibleVouchers]);

  // A new tab, filter or search starts at page 1; a claim refresh keeps the page (clamped below).
  const listKey = `${tab}|${filter}|${redemptionFilter}|${effectiveLocationFilter}|${search}`;
  const [pageState, setPageState] = useState({ key: listKey, page: 1 });
  const page = pageState.key === listKey ? pageState.page : 1;

  const dealTotalPages = Math.max(1, Math.ceil(visibleVouchers.length / DEAL_PAGE_SIZE));
  const safeDealPage = Math.min(page, dealTotalPages);
  const dealPageStart = (safeDealPage - 1) * DEAL_PAGE_SIZE;

  const pageDeals = visibleVouchers.slice(dealPageStart, dealPageStart + DEAL_PAGE_SIZE);
  const activeTotalPages = Math.max(1, Math.ceil(activeMyVouchers.length / VOUCHER_PAGE_SIZE));
  const safeActivePage = Math.min(page, activeTotalPages);
  const activePageStart = (safeActivePage - 1) * VOUCHER_PAGE_SIZE;

  const [pastPageState, setPastPageState] = useState({ key: listKey, page: 1 });
  const pastPage = pastPageState.key === listKey ? pastPageState.page : 1;
  const pastTotalPages = Math.max(1, Math.ceil(pastMyVouchers.length / VOUCHER_PAGE_SIZE));
  const safePastPage = Math.min(pastPage, pastTotalPages);
  const pastPageStart = (safePastPage - 1) * VOUCHER_PAGE_SIZE;

  const pastExpanded = activeMyVouchers.length === 0 || showPastVouchers;

  function switchTab(next: CustomerVoucherTab) {
    if (next === tab) return;
    setLoading(true);
    setVouchers([]);
    setSearch("");
    clearAllFilters();
    setTab(next);
  }

  return (
    <CustomerPageShell wide className="min-h-full">
      <CustomerPageHeader
        eyebrow={tCustomer("ui.voucherHub.eyebrow")}
        title={tCustomer("ui.voucherHub.title")}
        actions={(
          <Button type="button" variant="outline" onClick={() => selectChat({ kind: "support" })} aria-label={tCommon("accessibility.openChat")} title={tCommon("chatbot.openChat")} className="relative min-h-10 px-3 text-sm font-semibold md:hidden sm:px-4">
            <MessageCircle size={16} aria-hidden="true" /> <span className="max-sm:sr-only">{tCommon("chatbot.openChat")}</span>
            {unreadChatCount > 0 && (
              <span className="absolute -right-1 -top-1 min-w-4 rounded-full bg-destructive px-1 text-center text-[0.5625rem] font-bold leading-4 text-white">
                {unreadChatCount > 99 ? "99+" : unreadChatCount}
              </span>
            )}
          </Button>
        )}
      />

      <div
        onKeyDown={(event) => {
          if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
          event.preventDefault();
          const next = event.key === "Home" || (event.key !== "End" && tab === "mine") ? "deals" : "mine";
          switchTab(next);
          event.currentTarget.querySelectorAll("button")[next === "mine" ? 1 : 0]?.focus();
        }}
        className="flex items-center gap-7 border-b border-border/80"
        role="tablist" aria-label={tCustomer("ui.voucherHub.viewsLabel")}
      >
        {(["deals", "mine"] as const).map((value) => {
          const Icon = value === "deals" ? Compass : Wallet;
          return (
            <button
              key={value}
              type="button"
              role="tab"
              id={`voucher-tab-${value}`}
              aria-controls="voucher-results"
              aria-selected={tab === value}
              tabIndex={tab === value ? 0 : -1}
              onClick={() => switchTab(value)}
              className="relative -mt-[calc(1.125rem-0.5cap)] inline-flex min-h-11 shrink-0 items-center gap-2 whitespace-nowrap pb-3 pt-1 text-sm font-medium text-muted-foreground outline-none transition-colors hover:text-foreground focus:outline-none focus-visible:rounded-md focus-visible:ring-2 focus-visible:ring-primary/35 aria-selected:font-semibold aria-selected:text-primary after:pointer-events-none after:absolute after:inset-x-0 after:-bottom-px after:h-0.5 after:rounded-full after:bg-primary after:opacity-0 after:transition-opacity aria-selected:after:opacity-100"
            >
              <Icon size={15.5} strokeWidth={1.75} aria-hidden="true" className="shrink-0" />
              <span className="trim-text">{value === "deals" ? tCustomer("ui.voucherHub.browseDeals") : tCustomer("ui.voucherHub.myVouchers")}</span>
            </button>
          );
        })}
      </div>

      <div id="voucher-results" role="tabpanel" aria-labelledby={`voucher-tab-${tab}`}>
        {(vouchers.length > (tab === "deals" ? 1 : 0) || Boolean(search) || activeFilterCount > 0) && (
          <Dialog open={filterOpen} onOpenChange={setFilterOpen}>
            <DiscoveryToolbar
              className="mb-6"
              query={search}
              onQueryChange={setSearch}
              placeholder={tCustomer(tab === "mine" ? "ui.voucherHub.searchMine" : "ui.voucherHub.searchPlaceholder")}
              searchLabel={tCustomer("ui.voucherHub.searchLabel")}
              filterCount={activeFilterCount}
            />
            <DialogContent
              id="voucher-type-filter-panel"
              aria-describedby={undefined}
              onOpenAutoFocus={(event) => event.preventDefault()}
              className="flex max-h-[85dvh] w-[calc(100vw-2rem)] max-w-[480px] flex-col gap-0 overflow-hidden rounded-2xl border border-border/60 bg-white p-0 shadow-[0_24px_70px_-16px_rgba(1,0,102,0.22)] dark:bg-card sm:max-w-[480px]"
            >
              <DialogHeader className="shrink-0 border-b border-border/60 px-6 py-5 pr-14 text-left">
                <DialogTitle className="font-[family-name:var(--font-display)] text-[22px] font-semibold tracking-[-0.01em] text-primary">
                  {tCustomer("ui.explore.filters")}
                </DialogTitle>
              </DialogHeader>
              <div className="min-h-0 flex-1 space-y-6 overflow-y-auto px-6 py-5">
                <div>
                  <p className="mb-3 text-[11px] font-bold uppercase tracking-[0.12em] text-muted-foreground">
                    {tCustomer("ui.voucherHub.filterLabel")}
                  </p>
                  <div role="group" aria-label={tCustomer("ui.voucherHub.filterLabel")} className="grid grid-cols-2 gap-2.5">
                    {FILTERS.filter((item) => tab === "mine" || item.value !== "bogo").map((item) => {
                      const selected = filter === item.value;
                      return (
                        <button
                          key={item.value}
                          type="button"
                          aria-pressed={selected}
                          onClick={() => setFilter(item.value)}
                          className={`flex min-h-11 items-center justify-between gap-2 rounded-xl px-3.5 py-2.5 text-left text-[13px] font-semibold transition focus:outline-none focus-visible:ring-2 focus-visible:ring-primary/35 ${selected ? "bg-primary text-primary-foreground shadow-[0_4px_14px_-4px_rgba(1,0,102,0.45)]" : "bg-secondary/65 text-foreground hover:bg-secondary"}`}
                        >
                          <span className="min-w-0 break-words">{tCustomer(item.labelKey)}</span>
                          <span className={`shrink-0 text-xs font-semibold tabular-nums ${selected ? "text-primary-foreground/80" : "text-muted-foreground"}`}>
                            {typeCounts[item.value]}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="border-t border-border/50 pt-5">
                  <p className="mb-3 text-[11px] font-bold uppercase tracking-[0.12em] text-muted-foreground">
                    {tCustomer("ui.voucherHub.redemptionFilterLabel")}
                  </p>
                  <div role="group" aria-label={tCustomer("ui.voucherHub.redemptionFilterLabel")} className="grid grid-cols-2 gap-2.5">
                    {REDEMPTION_FILTERS.filter((item) => tab === "mine" || item.value === "all" || item.value === "online").map((item) => {
                      const selected = redemptionFilter === item.value;
                      return (
                        <button
                          key={item.value}
                          type="button"
                          aria-pressed={selected}
                          onClick={() => setRedemptionFilter(item.value)}
                          className={`flex min-h-11 items-center justify-between gap-2 rounded-xl px-3.5 py-2.5 text-left text-[13px] font-semibold transition focus:outline-none focus-visible:ring-2 focus-visible:ring-primary/35 ${selected ? "bg-primary text-primary-foreground shadow-[0_4px_14px_-4px_rgba(1,0,102,0.45)]" : "bg-secondary/65 text-foreground hover:bg-secondary"}`}
                        >
                          <span className="min-w-0 break-words">{tCustomer(item.labelKey)}</span>
                          <span className={`shrink-0 text-xs font-semibold tabular-nums ${selected ? "text-primary-foreground/80" : "text-muted-foreground"}`}>
                            {redemptionCounts[item.value]}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {availableLocations.length > 1 && (
                  <div className="border-t border-border/50 pt-5">
                    <p className="mb-3 text-[11px] font-bold uppercase tracking-[0.12em] text-muted-foreground">
                      {tCustomer("ui.voucherHub.locationFilterLabel")}
                    </p>
                    <div role="group" aria-label={tCustomer("ui.voucherHub.locationFilterLabel")} className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        aria-pressed={effectiveLocationFilter === "all"}
                        onClick={() => setLocationFilter("all")}
                        className={`inline-flex min-h-9 items-center rounded-full px-3.5 py-1.5 text-xs font-semibold transition focus:outline-none focus-visible:ring-2 focus-visible:ring-primary/35 ${effectiveLocationFilter === "all" ? "bg-primary text-primary-foreground" : "bg-secondary/65 text-foreground/85 hover:bg-secondary"}`}
                      >
                        {tCustomer("ui.voucherHub.filters.all")}
                      </button>
                      {availableLocations.map((location) => {
                        const selected = effectiveLocationFilter === location;
                        return (
                          <button
                            key={location}
                            type="button"
                            aria-pressed={selected}
                            onClick={() => setLocationFilter(location)}
                            className={`inline-flex min-h-9 items-center rounded-full px-3.5 py-1.5 text-xs font-semibold transition focus:outline-none focus-visible:ring-2 focus-visible:ring-primary/35 ${selected ? "bg-primary text-primary-foreground" : "bg-secondary/65 text-foreground/85 hover:bg-secondary"}`}
                          >
                            {location}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>
              <div className="flex shrink-0 items-center justify-between gap-4 border-t border-border/60 bg-white px-6 py-4 dark:bg-card">
                <button
                  type="button"
                  onClick={clearAllFilters}
                  disabled={activeFilterCount === 0}
                  className="px-0.5 py-1.5 text-[13px] font-semibold text-primary underline underline-offset-4 transition hover:text-primary/70 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary/40 disabled:cursor-not-allowed disabled:no-underline disabled:opacity-40"
                >
                  {tCustomer("ui.actions.clearFilters")}
                </button>
                <Button type="button" className="h-11 px-6 text-sm font-semibold" onClick={() => setFilterOpen(false)}>
                  {loading ? tCustomer("ui.actions.apply") : tCustomer("ui.explore.showResultsCount", { count: visibleVouchers.length })}
                </Button>
              </div>
            </DialogContent>
          </Dialog>
        )}

        {loading ? (
          <div className="space-y-4" aria-busy="true">
            {Array.from({ length: 2 }, (_, index) => <div key={index} className="h-48 rounded-2xl bg-muted motion-safe:animate-pulse" />)}
          </div>
        ) : error ? (
          <div className="rounded-2xl border border-destructive/20 bg-white p-8 text-center dark:bg-card">
            <Gift className="mx-auto text-destructive" />
            <p className="mt-3 text-sm font-semibold text-destructive">{error}</p>
            <button type="button" onClick={() => window.location.reload()} className="mt-4 text-sm font-bold text-primary hover:underline">{tCustomer("ui.voucherHub.tryAgain")}</button>
          </div>
        ) : vouchers.length === 0 ? (
          <section className="flex flex-col items-center justify-center rounded-2xl border border-border/80 bg-card px-6 py-14 text-center sm:px-10 sm:py-16">
            <span className="inline-flex size-12 items-center justify-center rounded-full bg-primary/[0.06] text-primary">
              <Ticket size={22} strokeWidth={1.75} aria-hidden="true" />
            </span>
            <p className="mt-4 text-[11px] font-semibold uppercase tracking-[0.14em] text-primary/70">
              {tCustomer(tab === "deals" ? "ui.voucherHub.eyebrow" : "ui.voucherHub.myVouchers")}
            </p>
            <h2 className="mt-2 max-w-[26ch] text-balance font-[family-name:var(--font-display)] text-2xl font-bold leading-snug tracking-tight text-foreground sm:text-3xl">
              {tCustomer(tab === "deals" ? "ui.voucherHub.quiet" : "ui.voucherHub.emptyMineTitle")}
            </h2>
            <Button className="mt-6 min-h-10 px-6 text-sm font-semibold" onClick={() => switchTab(tab === "deals" ? "mine" : "deals")}>
              {tab === "deals" ? tCustomer("ui.voucherHub.viewMine") : tCustomer("ui.voucherHub.browseDeals")} <ArrowRight size={15} aria-hidden="true" />
            </Button>
          </section>
        ) : visibleVouchers.length === 0 ? (
          <section className="py-12 text-center">
            <h2 className="text-lg font-bold">{tCustomer("ui.voucherHub.emptyDealsTitle")}</h2>
            <p className="mt-2 text-sm text-muted-foreground">{tCustomer("ui.voucherHub.emptyDealsDescription")}</p>
            <Button variant="outline" className="mt-4" onClick={() => { setSearch(""); clearAllFilters(); }}>{tCustomer("ui.voucherHub.resetSearch")}</Button>
          </section>
        ) : tab === "deals" ? (
          <>
            <CustomerCardGrid className="lg:grid-cols-2">
              {pageDeals.map((voucher, index) => (
                <PlatformTicket key={voucher.id} voucher={voucher} featured={index === 0 && pageDeals.length % 2 === 1} onClaim={claim} busy={claimingId !== null} />
              ))}
            </CustomerCardGrid>
            {dealTotalPages > 1 && <Pagination
              currentPage={safeDealPage}
              onPageChange={(next) => setPageState({ key: listKey, page: next })}
              pageSize={DEAL_PAGE_SIZE}
              totalItems={visibleVouchers.length}
              totalPages={dealTotalPages}
            />}
          </>
        ) : (
          <CustomerStack gap="section">
            {activeMyVouchers.length > 0 && (
              <section aria-label={tCustomer("ui.voucherHub.activeVouchers", { count: activeMyVouchers.length })}>
                {pastMyVouchers.length > 0 && (
                  <p className="mb-3.5 text-xs font-bold uppercase tracking-[0.12em] text-muted-foreground">
                    {tCustomer("ui.voucherHub.activeVouchers", { count: activeMyVouchers.length })}
                  </p>
                )}
                <div className="space-y-4">
                  {activeMyVouchers.slice(activePageStart, activePageStart + VOUCHER_PAGE_SIZE).map((voucher) => (
                    <VoucherCard key={voucher.id} voucher={voucher} onClaim={claim} claiming={claimingId === voucher.id} onShowInStore={setRedeemVoucher} />
                  ))}
                </div>
                <Pagination
                  currentPage={safeActivePage}
                  onPageChange={(next) => setPageState({ key: listKey, page: next })}
                  pageSize={VOUCHER_PAGE_SIZE}
                  totalItems={activeMyVouchers.length}
                  totalPages={activeTotalPages}
                />
              </section>
            )}

            {pastMyVouchers.length > 0 && (
              <section className={activeMyVouchers.length > 0 ? "border-t border-border/50 pt-6" : undefined}>
                {activeMyVouchers.length > 0 ? (
                  <button
                    type="button"
                    onClick={() => setShowPastVouchers((prev) => !prev)}
                    aria-expanded={pastExpanded}
                    className="inline-flex min-h-10 items-center gap-2 text-xs font-bold uppercase tracking-[0.12em] text-muted-foreground transition-colors hover:text-foreground focus:outline-none focus-visible:ring-2 focus-visible:ring-primary/30"
                  >
                    <span>{tCustomer("ui.voucherHub.pastVouchers", { count: pastMyVouchers.length })}</span>
                    <ChevronDown size={15} aria-hidden="true" className={`transition-transform duration-200 ${pastExpanded ? "rotate-180" : ""}`} />
                  </button>
                ) : (
                  <p className="mb-3.5 text-xs font-bold uppercase tracking-[0.12em] text-muted-foreground">
                    {tCustomer("ui.voucherHub.pastVouchers", { count: pastMyVouchers.length })}
                  </p>
                )}

                {pastExpanded && (
                  <div className={activeMyVouchers.length > 0 ? "mt-4" : undefined}>
                    <div className="divide-y divide-border/70 overflow-hidden rounded-2xl border border-border/80 bg-card">
                      {pastMyVouchers.slice(pastPageStart, pastPageStart + VOUCHER_PAGE_SIZE).map((voucher) => (
                        <VoucherCard key={voucher.id} voucher={voucher} onClaim={claim} claiming={claimingId === voucher.id} onShowInStore={setRedeemVoucher} />
                      ))}
                    </div>
                    <Pagination
                      currentPage={safePastPage}
                      onPageChange={(next) => setPastPageState({ key: listKey, page: next })}
                      pageSize={VOUCHER_PAGE_SIZE}
                      totalItems={pastMyVouchers.length}
                      totalPages={pastTotalPages}
                    />
                  </div>
                )}
              </section>
            )}
          </CustomerStack>
        )}

      </div>
      <VoucherRedeemDialog open={Boolean(redeemVoucher)} onOpenChange={(open) => { if (!open) setRedeemVoucher(null); }} voucher={redeemVoucher} />
    </CustomerPageShell>
  );
}
