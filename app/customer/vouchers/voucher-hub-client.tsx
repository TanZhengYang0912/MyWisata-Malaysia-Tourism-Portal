"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { formatMYRNumber } from "@/lib/i18n/format";
import Link from "next/link";
import { ArrowRight, Check, ChevronDown, Gift, MessageCircle, Package, QrCode, Ticket } from "lucide-react";
import { useActionFeedback } from "@/components/providers/action-feedback";
import { useSupportChat } from "@/components/providers/support-chat";
import { Button } from "@/components/ui/button";
import { CustomerPageHeader, CustomerPageShell } from "@/components/customer/customer-page-shell";
import { CardLocation } from "@/components/customer/card-frame";
import { DiscoveryToolbar } from "@/components/customer/discovery-filters";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { VoucherTicket } from "@/components/vouchers/voucher-ticket";
import { VoucherRedeemDialog } from "@/components/customer/voucher-redeem-dialog";
import { Pagination } from "@/components/shared/pagination";
import { buildVoucherUseHref, isClaimUsable, type CustomerVoucher, type CustomerVoucherTab } from "@/lib/customer/voucher-claims";
import { outletShortName } from "@/lib/outlet-display";

const VENDOR_PAGE_SIZE = 12;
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

export type VendorBestOffer =
  | { kind: "percent"; value: number; isRange: boolean }
  | { kind: "fixed"; value: number; isRange: boolean }
  | { kind: "bogo"; value: number; isRange: boolean };

export type VendorVoucherGroup = {
  vendorId: string;
  vendorName: string;
  vendorLogoUrl: string | null;
  coverImageUrl: string | null;
  locations: string[];
  branches: Array<{ id: string; label: string }>;
  redemptionMode: CustomerVoucher["redemptionMode"];
  vouchers: CustomerVoucher[];
  bestOffer: VendorBestOffer;
};

/** Group deals by partner while preserving server order and summarizing each partner's strongest offer. */
export function groupVouchersByVendor(vouchers: CustomerVoucher[]): VendorVoucherGroup[] {
  const byVendor = new Map<string, CustomerVoucher[]>();
  for (const voucher of vouchers) {
    const existing = byVendor.get(voucher.vendorId);
    if (existing) existing.push(voucher);
    else byVendor.set(voucher.vendorId, [voucher]);
  }

  const groups: VendorVoucherGroup[] = [];
  for (const [vendorId, items] of byVendor.entries()) {
    const lead = items[0];
    let vendorLogoUrl: string | null = null;
    let coverImageUrl: string | null = null;
    let firstOutletImage: string | null = null;
    const locations: string[] = [];
    const seenLocations = new Set<string>();
    const branches: Array<{ id: string; label: string }> = [];
    const seenBranches = new Set<string>();
    const types = new Set<CustomerVoucher["voucherType"]>();
    const modes = new Set<CustomerVoucher["redemptionMode"]>();
    const percents: number[] = [];
    const fixeds: number[] = [];

    for (const item of items) {
      if (!vendorLogoUrl && item.vendorLogoUrl) vendorLogoUrl = item.vendorLogoUrl;
      if (!coverImageUrl && item.vendorCoverUrl) coverImageUrl = item.vendorCoverUrl;
      if (!firstOutletImage && item.outletImageUrl) firstOutletImage = item.outletImageUrl;
      if (item.locationLabel && !seenLocations.has(item.locationLabel)) {
        seenLocations.add(item.locationLabel);
        locations.push(item.locationLabel);
      }
      if (item.outletId && item.outletName && !seenBranches.has(item.outletId)) {
        seenBranches.add(item.outletId);
        branches.push({ id: item.outletId, label: outletShortName(item.outletName, lead.vendorName) });
      }
      types.add(item.voucherType);
      modes.add(item.redemptionMode);
      if (item.voucherType === "percent") percents.push(item.discountValue);
      if (item.voucherType === "fixed") fixeds.push(item.discountValue);
    }

    let bestOffer: VendorBestOffer;
    if (percents.length > 0) {
      const maxPercent = Math.max(...percents);
      const minPercent = Math.min(...percents);
      bestOffer = { kind: "percent", value: maxPercent, isRange: items.length > 1 && (types.size > 1 || minPercent !== maxPercent) };
    } else if (fixeds.length > 0) {
      const maxFixed = Math.max(...fixeds);
      const minFixed = Math.min(...fixeds);
      bestOffer = { kind: "fixed", value: maxFixed, isRange: items.length > 1 && (types.size > 1 || minFixed !== maxFixed) };
    } else {
      bestOffer = { kind: "bogo", value: 0, isRange: false };
    }

    const redemptionMode: CustomerVoucher["redemptionMode"] =
      modes.has("both") || (modes.has("online") && modes.has("in_store"))
        ? "both"
        : modes.has("in_store")
          ? "in_store"
          : "online";

    groups.push({
      vendorId,
      vendorName: lead.vendorName,
      vendorLogoUrl,
      coverImageUrl: coverImageUrl ?? firstOutletImage,
      locations,
      branches,
      redemptionMode,
      vouchers: items,
      bestOffer,
    });
  }
  return groups;
}

/** Small product photo for the strip; a quiet tile when there is no photo or it fails to load. */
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
function VendorDealCard({
  group,
  onSelect,
}: {
  group: VendorVoucherGroup;
  onSelect: (vendorId: string) => void;
}) {
  const { t: tCustomer } = useTranslation("customer");
  const [failedCoverUrl, setFailedCoverUrl] = useState<string | null>(null);
  const [failedLogoUrl, setFailedLogoUrl] = useState<string | null>(null);

  const coverAvailable = Boolean(group.coverImageUrl && failedCoverUrl !== group.coverImageUrl);
  const logoAvailable = Boolean(group.vendorLogoUrl && failedLogoUrl !== group.vendorLogoUrl);
  const primaryImage = coverAvailable
    ? group.coverImageUrl
    : logoAvailable
      ? group.vendorLogoUrl
      : null;
  const primaryLocation = group.locations[0] ?? tCustomer("ui.voucherHub.malaysia");
  const redemptionText = tCustomer(`ui.voucherHub.redemption.${group.redemptionMode}`);
  const metaParts = [
    redemptionText,
    group.branches.length > 1 ? tCustomer("ui.voucherHub.branchCount", { count: group.branches.length }) : null,
  ].filter(Boolean);
  const offerHeadline = group.bestOffer.kind === "percent"
    ? tCustomer(group.bestOffer.isRange ? "ui.voucherHub.upToPercentOff" : "ui.voucherHub.percentOff", { value: group.bestOffer.value })
    : group.bestOffer.kind === "fixed"
      ? tCustomer(group.bestOffer.isRange ? "ui.voucherHub.upToFixedOff" : "ui.voucherHub.fixedOff", { value: formatMYRNumber(group.bestOffer.value) })
      : tCustomer("ui.voucherHub.filters.bogo");

  return (
    <button
      type="button"
      onClick={() => onSelect(group.vendorId)}
      className="group/card flex h-full w-full flex-col rounded-[6px] text-left focus:outline-none focus-visible:outline-[3px] focus-visible:outline-offset-[3px] focus-visible:outline-primary"
    >
      <div className="relative aspect-[1.3] w-full overflow-hidden rounded-[6px] bg-secondary">
        {primaryImage ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={primaryImage}
            alt={group.vendorName}
            width={640}
            height={492}
            loading="lazy"
            onError={() => {
              if (coverAvailable && group.coverImageUrl) setFailedCoverUrl(group.coverImageUrl);
              else if (group.vendorLogoUrl) setFailedLogoUrl(group.vendorLogoUrl);
            }}
            className="h-full w-full object-cover transition-transform duration-[450ms] ease-out motion-reduce:transition-none [@media(hover:hover)_and_(pointer:fine)]:group-hover/card:scale-[1.04]"
          />
        ) : (
          <div className="flex h-full w-full items-center justify-center bg-primary/[0.045]">
            <span className="font-[family-name:var(--font-display)] text-4xl font-semibold tracking-wide text-primary/35">
              {group.vendorName.slice(0, 2).toUpperCase()}
            </span>
          </div>
        )}

        <span className="pointer-events-none absolute bottom-3 right-3 inline-flex items-center gap-1.5 whitespace-nowrap rounded-full bg-[rgba(15,15,30,.62)] px-2.5 py-[4px] text-[11px] font-bold leading-none text-white backdrop-blur-[8px]">
          <Ticket size={12} aria-hidden="true" className="opacity-85" />
          {tCustomer("ui.voucherHub.voucherCount", { count: group.vouchers.length })}
        </span>
      </div>

      <div className="flex min-w-0 flex-1 flex-col pt-3.5">
        <p className="mb-1 min-w-0 break-words text-xs text-muted-foreground max-sm:text-[11px]">
          {metaParts.join(" · ")}
        </p>

        <h2
          title={group.vendorName}
          className="min-h-[2.36em] min-w-0 break-words font-[family-name:var(--font-display)] text-[21px] font-semibold leading-[1.18] tracking-[-0.01em] text-primary max-sm:text-base"
        >
          <span className="bg-[linear-gradient(currentColor,currentColor)] bg-[length:0_2px] bg-[position:0_100%] bg-no-repeat transition-[background-size] duration-[250ms] group-hover/card:bg-[length:100%_2px] motion-reduce:transition-none">
            {group.vendorName}
          </span>
        </h2>

        <div className="mt-2.5 min-w-0 text-[13px] text-muted-foreground max-sm:text-[11px]">
          <CardLocation>{primaryLocation}</CardLocation>
        </div>

        <div className="mt-auto pt-3">
          <div className="flex items-baseline justify-end border-t border-border pt-3">
            <span className="text-[19px] font-extrabold leading-[1.25] tracking-[-0.35px] tabular-nums text-primary max-sm:text-base">
              {offerHeadline}
            </span>
          </div>
        </div>
      </div>
    </button>
  );
}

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
  const usableClaim = Boolean(voucher.claim && isClaimUsable(voucher.claim));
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
      : tCustomer("ui.voucherHub.filters.bogo");
  const expiryLabel = voucher.validUntil
    ? tCustomer("ui.voucherHub.ends", { date: new Date(voucher.validUntil).toLocaleDateString(i18n.resolvedLanguage ?? "en-MY", { day: "numeric", month: "short", year: "numeric" }) })
    : tCustomer("ui.voucherHub.noExpiry");
  const remainingLabel = voucher.maxUses === null
    ? tCustomer("ui.voucherHub.limitedTime")
    : tCustomer("ui.voucherHub.remaining", { count: Math.max(0, voucher.maxUses - voucher.usesCount - (voucher.reservedUses ?? 0)) });
  const redemptionLabel = tCustomer(`ui.voucherHub.redemption.${voucher.redemptionMode}`);
  // Inside a vendor's drawer, avoid repeating the vendor name when a distinct voucher or branch name exists.
  const ticketTitle = compact
    ? (voucher.name.trim().toLowerCase() !== voucher.vendorName.trim().toLowerCase() ? voucher.name : branchName ?? voucher.vendorName)
    : voucher.vendorName;
  const stackedStrip = compact || expandedProducts;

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
        discountLabel,
        minSpendLabel: voucher.minSpend > 0 ? tCustomer("ui.voucherHub.minSpend", { value: formatMYRNumber(voucher.minSpend) }) : null,
        expiryLabel,
        availabilityLabel: isInactive ? "" : remainingLabel,
        muted: isInactive,
        scopeLabel: isOutletVoucher ? tCustomer("ui.voucherHub.outletVoucher") : voucher.voucherType === "bogo" ? tCustomer("ui.voucherHub.freebie") : tCustomer("ui.voucherHub.partnerVoucher"),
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
        <Button asChild className="min-h-10 w-full rounded-full px-5">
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
          className={`min-h-10 w-full rounded-full px-5 ${canUse ? "border-primary/20 bg-white text-primary hover:bg-secondary dark:bg-card" : ""}`}
        >
          <QrCode size={15} aria-hidden="true" />
          {tCustomer("ui.voucherHub.showAtOutlet")}
        </Button>
      )}
      {!canUse && !canShowInStore && (
        <Button
          type="button"
          variant={actionKey === "claim" ? "default" : "secondary"}
          className={`min-h-10 w-full rounded-full px-6 ${isInactive ? "border-0 bg-secondary/80 text-muted-foreground shadow-none" : ""}`}
          disabled={claiming || actionKey !== "claim"}
          onClick={() => onClaim(voucher)}
        >
          {tCustomer(`ui.voucherHub.actions.${actionKey}`)}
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
  const [selectedVendorId, setSelectedVendorId] = useState<string | null>(null);
  const [selectedBranchId, setSelectedBranchId] = useState<string>("all");
  const [showPastVouchers, setShowPastVouchers] = useState(false);
  const [failedDrawerCoverUrl, setFailedDrawerCoverUrl] = useState<string | null>(null);
  const [failedDrawerLogoUrl, setFailedDrawerLogoUrl] = useState<string | null>(null);

  useEffect(() => {
    const initialTab = new URLSearchParams(window.location.search).get("tab");
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (initialTab === "mine" || initialTab === "deals") setTab(initialTab);
  }, []);

  useEffect(() => {
    let active = true;
    const controller = new AbortController();
    const cached = tabCacheRef.current[tab];
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setError(null);
    setSelectedVendorId(null);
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
        const list = payload?.data?.vouchers ?? [];
        tabCacheRef.current[tab] = list;
        setVouchers(list);
      })
      .catch((requestError) => {
        if (controller.signal.aborted || !active || cached) return;
        setError(requestError instanceof Error ? requestError.message : tCustomerRef.current("ui.voucherHub.loadFailed"));
      })
      .finally(() => { if (active && !controller.signal.aborted) setLoading(false); });
    return () => {
      active = false;
      controller.abort();
    };
  }, [tab, claimVersion]);

  async function claim(voucher: CustomerVoucher) {
    if (claimingRef.current) return;
    claimingRef.current = voucher.id;
    setClaimingId(voucher.id);
    try {
      const response = await fetch("/api/customer/vouchers/claim", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ voucherId: voucher.id }) });
      const payload = (await response.json().catch(() => null)) as { error?: { message?: string } } | null;
      if (!response.ok) throw new Error(payload?.error?.message ?? tCustomer("ui.voucherHub.claimFailed"));
      showFeedback("success", tCustomer("ui.voucherHub.claimSuccess"));
      // Refresh only the visible tab through the same abortable load as tab changes.
      tabCacheRef.current = {};
      setClaimVersion((version) => version + 1);
    } catch (claimError) {
      showFeedback("error", claimError instanceof Error ? claimError.message : tCustomer("ui.voucherHub.claimFailed"));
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

  const vendorGroups = useMemo(() => groupVouchersByVendor(visibleVouchers), [visibleVouchers]);

  const selectedVendorGroup = useMemo(
    () => (selectedVendorId ? vendorGroups.find((group) => group.vendorId === selectedVendorId) ?? null : null),
    [selectedVendorId, vendorGroups],
  );
  const drawerCoverAvailable = Boolean(
    selectedVendorGroup?.coverImageUrl && failedDrawerCoverUrl !== selectedVendorGroup.coverImageUrl,
  );
  const drawerLogoAvailable = Boolean(
    selectedVendorGroup?.vendorLogoUrl && failedDrawerLogoUrl !== selectedVendorGroup.vendorLogoUrl,
  );
  const drawerImageUrl = drawerCoverAvailable
    ? (selectedVendorGroup?.coverImageUrl ?? null)
    : drawerLogoAvailable
      ? (selectedVendorGroup?.vendorLogoUrl ?? null)
      : null;

  const activeBranchFilter = useMemo(() => {
    if (!selectedVendorGroup || selectedBranchId === "all") return "all";
    return selectedVendorGroup.branches.some((branch) => branch.id === selectedBranchId) ? selectedBranchId : "all";
  }, [selectedBranchId, selectedVendorGroup]);

  const drawerVouchers = useMemo(() => {
    if (!selectedVendorGroup) return [];
    if (activeBranchFilter === "all") return selectedVendorGroup.vouchers;
    return selectedVendorGroup.vouchers.filter((voucher) => voucher.outletId === activeBranchFilter);
  }, [activeBranchFilter, selectedVendorGroup]);

  const { activeMyVouchers, pastMyVouchers } = useMemo(() => {
    const active: CustomerVoucher[] = [];
    const past: CustomerVoucher[] = [];
    for (const voucher of visibleVouchers) {
      if (voucher.claim && isClaimUsable(voucher.claim)) active.push(voucher);
      else past.push(voucher);
    }
    return { activeMyVouchers: active, pastMyVouchers: past };
  }, [visibleVouchers]);

  // A new tab, filter or search starts at page 1; a claim refresh keeps the page (clamped below).
  const listKey = `${tab}|${filter}|${redemptionFilter}|${effectiveLocationFilter}|${search}`;
  const [pageState, setPageState] = useState({ key: listKey, page: 1 });
  const page = pageState.key === listKey ? pageState.page : 1;

  const vendorTotalPages = Math.max(1, Math.ceil(vendorGroups.length / VENDOR_PAGE_SIZE));
  const safeVendorPage = Math.min(page, vendorTotalPages);
  const vendorPageStart = (safeVendorPage - 1) * VENDOR_PAGE_SIZE;

  const activeTotalPages = Math.max(1, Math.ceil(activeMyVouchers.length / VOUCHER_PAGE_SIZE));
  const safeActivePage = Math.min(page, activeTotalPages);
  const activePageStart = (safeActivePage - 1) * VOUCHER_PAGE_SIZE;

  const [pastPageState, setPastPageState] = useState({ key: listKey, page: 1 });
  const pastPage = pastPageState.key === listKey ? pastPageState.page : 1;
  const pastTotalPages = Math.max(1, Math.ceil(pastMyVouchers.length / VOUCHER_PAGE_SIZE));
  const safePastPage = Math.min(pastPage, pastTotalPages);
  const pastPageStart = (safePastPage - 1) * VOUCHER_PAGE_SIZE;

  const pastExpanded = activeMyVouchers.length === 0 || showPastVouchers;

  function openVendorDrawer(vendorId: string) {
    setSelectedVendorId(vendorId);
    setSelectedBranchId("all");
  }

  return (
    <CustomerPageShell wide className="min-h-full">
      <CustomerPageHeader
        eyebrow={tCustomer("ui.voucherHub.eyebrow")}
        title={tCustomer(tab === "deals" ? "ui.voucherHub.dealsTitle" : "ui.voucherHub.mineTitle")}
        className="mb-5 gap-4 border-b-0 pb-0"
        actions={(
          <div className="flex w-full flex-col gap-2 lg:w-auto lg:items-end">
            <div className="inline-flex w-full items-center gap-6 lg:w-auto" role="tablist" aria-label={tCustomer("ui.voucherHub.viewsLabel")}>
              <button type="button" role="tab" aria-selected={tab === "deals"} onClick={() => setTab("deals")} className={`min-h-10 flex-1 border-b-2 px-1 pb-2 text-sm font-semibold transition focus:outline-none focus-visible:ring-2 focus-visible:ring-primary/30 lg:flex-none ${tab === "deals" ? "border-primary text-primary" : "border-transparent text-muted-foreground hover:text-foreground"}`}>{tCustomer("ui.voucherHub.browseDeals")}</button>
              <button type="button" role="tab" aria-selected={tab === "mine"} onClick={() => setTab("mine")} className={`min-h-10 flex-1 border-b-2 px-1 pb-2 text-sm font-semibold transition focus:outline-none focus-visible:ring-2 focus-visible:ring-primary/30 lg:flex-none ${tab === "mine" ? "border-primary text-primary" : "border-transparent text-muted-foreground hover:text-foreground"}`}>{tCustomer("ui.voucherHub.myVouchers")}</button>
            </div>
            <Button type="button" variant="outline" onClick={() => selectChat({ kind: "support" })} aria-label={tCommon("accessibility.openChat")} title={tCommon("chatbot.openChat")} className="relative min-h-11 self-end rounded-full px-3 text-sm font-semibold text-primary md:hidden sm:px-4">
              <MessageCircle size={16} aria-hidden="true" /> <span className="max-sm:sr-only">{tCommon("chatbot.openChat")}</span>
              {unreadChatCount > 0 && (
                <span className="absolute -right-1 -top-1 min-w-4 rounded-full bg-destructive px-1 text-center text-[0.5625rem] font-bold leading-4 text-white">
                  {unreadChatCount > 99 ? "99+" : unreadChatCount}
                </span>
              )}
            </Button>
          </div>
        )}
      />

      <Dialog open={filterOpen} onOpenChange={setFilterOpen}>
        <DiscoveryToolbar
          className="mb-7"
          query={search}
          onQueryChange={setSearch}
          placeholder={tCustomer("ui.voucherHub.searchPlaceholder")}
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
                {FILTERS.map((item) => {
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
                {REDEMPTION_FILTERS.map((item) => {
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
            <Button type="button" className="h-11 rounded-full px-6 text-sm font-semibold" onClick={() => setFilterOpen(false)}>
              {loading ? tCustomer("ui.actions.apply") : tCustomer("ui.explore.showResultsCount", { count: visibleVouchers.length })}
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      {loading ? (
        tab === "deals" ? (
          <div className="grid grid-cols-1 gap-x-6 gap-y-9 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4" aria-busy="true">
            {Array.from({ length: 8 }, (_, index) => (
              <div key={index} className="flex flex-col">
                <div className="aspect-[1.3] w-full rounded-[6px] bg-muted" />
                <div className="mt-3.5 h-3 w-24 rounded bg-muted" />
                <div className="mt-2 h-5 w-4/5 rounded bg-muted" />
                <div className="mt-3 h-3 w-1/2 rounded bg-muted" />
                <div className="mt-4 border-t border-border/60 pt-3">
                  <div className="ml-auto h-5 w-20 rounded bg-muted" />
                </div>
              </div>
            ))}
          </div>
        ) : (
          <div className="space-y-5" aria-busy="true">
            {Array.from({ length: 3 }, (_, index) => <div key={index} className="h-48 rounded-2xl bg-muted" />)}
          </div>
        )
      ) : error ? (
        <div className="rounded-2xl border border-destructive/20 bg-white p-8 text-center dark:bg-card">
          <Gift className="mx-auto text-destructive" />
          <p className="mt-3 text-sm font-semibold text-destructive">{error}</p>
          <button type="button" onClick={() => window.location.reload()} className="mt-4 text-sm font-bold text-primary hover:underline">{tCustomer("ui.voucherHub.tryAgain")}</button>
        </div>
      ) : visibleVouchers.length === 0 ? (
        <div className="rounded-2xl bg-white p-10 text-center shadow-[0_2px_18px_rgba(1,0,102,0.04)] ring-1 ring-primary/[0.06] dark:bg-card">
          <Gift className="mx-auto text-primary" />
          <h2 className="mt-3 text-lg font-bold text-foreground">{tCustomer(tab === "mine" ? "ui.voucherHub.emptyMineTitle" : "ui.voucherHub.emptyDealsTitle")}</h2>
          <p className="mt-2 text-sm text-muted-foreground">{tCustomer(tab === "mine" ? "ui.voucherHub.emptyMineDescription" : "ui.voucherHub.emptyDealsDescription")}</p>
          {tab === "mine" && <button type="button" onClick={() => setTab("deals")} className="mt-4 text-sm font-bold text-primary hover:underline">{tCustomer("ui.voucherHub.browseDeals")}</button>}
        </div>
      ) : tab === "deals" ? (
        <>
          <div className="grid grid-cols-1 gap-x-6 gap-y-9 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
            {vendorGroups.slice(vendorPageStart, vendorPageStart + VENDOR_PAGE_SIZE).map((group) => (
              <VendorDealCard key={group.vendorId} group={group} onSelect={openVendorDrawer} />
            ))}
          </div>
          <Pagination
            currentPage={safeVendorPage}
            onPageChange={(next) => setPageState({ key: listKey, page: next })}
            pageSize={VENDOR_PAGE_SIZE}
            totalItems={vendorGroups.length}
            totalPages={vendorTotalPages}
          />
        </>
      ) : (
        <div className="space-y-8">
          {activeMyVouchers.length > 0 && (
            <section aria-label={tCustomer("ui.voucherHub.activeVouchers", { count: activeMyVouchers.length })}>
              {pastMyVouchers.length > 0 && (
                <p className="mb-3.5 text-xs font-bold uppercase tracking-[0.12em] text-muted-foreground">
                  {tCustomer("ui.voucherHub.activeVouchers", { count: activeMyVouchers.length })}
                </p>
              )}
              <div className="space-y-5">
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
                  <div className="space-y-5">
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
        </div>
      )}

      <Dialog open={Boolean(selectedVendorGroup)} onOpenChange={(open) => { if (!open) setSelectedVendorId(null); }}>
        <DialogContent
          aria-describedby={undefined}
          className="fixed inset-y-0 right-0 left-auto top-0 z-50 flex h-dvh max-h-dvh w-full max-w-[660px] translate-x-0 translate-y-0 flex-col gap-0 overflow-hidden rounded-none border-y-0 border-r-0 bg-[#EEF2FA] p-0 shadow-2xl duration-200 data-[state=open]:slide-in-from-right data-[state=closed]:slide-out-to-right dark:bg-background sm:max-w-[660px]"
        >
          {selectedVendorGroup && (
            <>
              <DialogHeader className="shrink-0 border-b border-border/70 bg-white px-5 py-5 pr-14 text-left dark:bg-card sm:px-6">
                <div className="flex items-center gap-3.5">
                  <div className="relative size-13 shrink-0 overflow-hidden rounded-[10px] bg-secondary ring-1 ring-black/5">
                    {drawerImageUrl ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={drawerImageUrl}
                        alt={tCustomer("ui.voucherHub.vendorLogoAlt", { name: selectedVendorGroup.vendorName })}
                        width={104}
                        height={104}
                        onError={() => {
                          if (drawerCoverAvailable && selectedVendorGroup.coverImageUrl) {
                            setFailedDrawerCoverUrl(selectedVendorGroup.coverImageUrl);
                          } else if (selectedVendorGroup.vendorLogoUrl) {
                            setFailedDrawerLogoUrl(selectedVendorGroup.vendorLogoUrl);
                          }
                        }}
                        className="h-full w-full object-cover"
                      />
                    ) : (
                      <div className="flex h-full w-full items-center justify-center bg-primary/[0.06]">
                        <span className="font-[family-name:var(--font-display)] text-lg font-bold text-primary/60">
                          {selectedVendorGroup.vendorName.slice(0, 2).toUpperCase()}
                        </span>
                      </div>
                    )}
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="min-w-0 break-words text-xs font-medium text-muted-foreground">
                      {selectedVendorGroup.locations[0] ?? tCustomer("ui.voucherHub.malaysia")}
                      {" · "}
                      {tCustomer("ui.voucherHub.voucherCount", { count: selectedVendorGroup.vouchers.length })}
                      {selectedVendorGroup.branches.length > 1 && (
                        <> · {tCustomer("ui.voucherHub.branchCount", { count: selectedVendorGroup.branches.length })}</>
                      )}
                    </p>
                    <DialogTitle className="mt-0.5 min-w-0 break-words font-[family-name:var(--font-display)] text-xl font-semibold leading-snug text-primary sm:text-[22px]">
                      {selectedVendorGroup.vendorName}
                    </DialogTitle>
                  </div>
                </div>

                {selectedVendorGroup.branches.length > 1 && (
                  <div className="mt-4 flex items-center gap-2 overflow-x-auto pb-0.5" role="group" aria-label={tCustomer("ui.voucherHub.allBranches")}>
                    <button
                      type="button"
                      aria-pressed={activeBranchFilter === "all"}
                      onClick={() => setSelectedBranchId("all")}
                      className={`inline-flex min-h-8 shrink-0 items-center rounded-full px-3.5 py-1 text-xs font-semibold transition focus:outline-none focus-visible:ring-2 focus-visible:ring-primary/30 ${activeBranchFilter === "all" ? "bg-primary text-primary-foreground" : "bg-secondary/80 text-muted-foreground hover:bg-secondary hover:text-foreground"}`}
                    >
                      {tCustomer("ui.voucherHub.allBranches")}
                    </button>
                    {selectedVendorGroup.branches.map((branch) => (
                      <button
                        key={branch.id}
                        type="button"
                        aria-pressed={activeBranchFilter === branch.id}
                        onClick={() => setSelectedBranchId(branch.id)}
                        className={`inline-flex min-h-8 shrink-0 items-center rounded-full px-3.5 py-1 text-xs font-semibold transition focus:outline-none focus-visible:ring-2 focus-visible:ring-primary/30 ${activeBranchFilter === branch.id ? "bg-primary text-primary-foreground" : "bg-secondary/80 text-muted-foreground hover:bg-secondary hover:text-foreground"}`}
                      >
                        {branch.label}
                      </button>
                    ))}
                  </div>
                )}
              </DialogHeader>

              <div className="min-h-0 flex-1 overflow-y-auto px-5 py-5 sm:px-6">
                <div className="space-y-5">
                  {drawerVouchers.map((voucher) => (
                    <VoucherCard
                      key={voucher.id}
                      voucher={voucher}
                      compact
                      onClaim={claim}
                      claiming={claimingId === voucher.id}
                      onShowInStore={(target) => {
                        setSelectedVendorId(null);
                        setRedeemVoucher(target);
                      }}
                    />
                  ))}
                </div>
              </div>
            </>
          )}
        </DialogContent>
      </Dialog>

      <VoucherRedeemDialog open={Boolean(redeemVoucher)} onOpenChange={(open) => { if (!open) setRedeemVoucher(null); }} voucher={redeemVoucher} />
    </CustomerPageShell>
  );
}
