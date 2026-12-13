"use client";

import { useEffect, useMemo, useState } from "react";
import Image from "next/image";
import Link from "next/link";
import { BackLink } from "@/components/shared/back-link";
import { Breadcrumbs } from "@/components/shared/breadcrumbs";
import { getProductBreadcrumbAncestors } from "@/lib/customer/breadcrumbs";
import { useRouter, useSearchParams } from "next/navigation";
import { useTranslation } from "react-i18next";
import { ArrowLeft, CheckCircle, Clock3, ImageOff, MapPin, MessageCircle, Sparkles, Star, Store } from "lucide-react";
import { useAuth } from "@/components/providers/auth";
import { useCart } from "@/components/providers/cart";
import { unitPrice } from "@/backend/core/helpers";
import { AiTag } from "@/components/customer/ai-tag";
import { EmptyState } from "@/components/shared/empty-state";
import { ShareButton } from "@/components/shared/share-button";
import { Button } from "@/components/ui/button";
import { SeeMoreLink } from "@/components/customer/see-more-link";
import { CustomerSectionHeader } from "@/components/customer/customer-page-shell";
import { ActivityReviews } from "@/components/customer/activity-reviews";
import { ProductCard } from "@/components/customer/product-card";
import { toOutletCatalogueCard } from "@/lib/customer/product-catalogue";
import type { BookingSlot, ComputedActivity, ProductReview } from "@/backend/core/types";
import type { OutletChoice } from "@/backend/domains/catalogue";
import { getOutletShopHref } from "@/lib/customer/shop-navigation";
import { getActivityCommerceMode, getCategoryChips, getPriceUnit, isPlaceBound } from "@/lib/customer/category-details";
import { outletRepeatsVendor, outletShortName } from "@/lib/outlet-display";
import { getPlaceActivityImage } from "@/lib/customer/place-activity";
import { isOptimizableImageUrl, storageImageLoader } from "@/lib/storage/optimizable-image";
import { buildActivityPath, getCustomerReturnPath } from "@/lib/customer/navigation-context";
import { getEffectiveOutletCount } from "@/lib/customer/activity-commerce";
import { getSelectedOutletStock } from "@/lib/customer/outlet-shop";
import { formatMYR } from "@/lib/i18n/format";
import { getDetailBody } from "./bodies";
import { ReferencePrice } from "@/components/shared/reference-price";
import { useCustomerCapabilityGate } from "@/components/customer/use-customer-capability-gate";
import { CUSTOMER_CAPABILITY } from "@/lib/auth/customer-capabilities";
import type { AppLocale } from "@/lib/i18n/locale";
import type { PublicTranslationResult } from "@/lib/content-translations/contract";
import { requestContentTranslation } from "@/lib/content-translations/client-batcher";
import { isAppLocale } from "@/lib/i18n/locale";
import { ProductChatButton } from "@/components/customer/product-chat-button";
import { LocalizedContent } from "@/components/customer/localized-content";
import { OperatingHoursSummary } from "@/components/customer/operating-hours-summary";
import { localizeMalaysiaCity, localizeMalaysiaLocation } from "@/lib/i18n/malaysia-states";
import { ProductSaveButton } from "@/components/customer/product-save-button";
import { useOutletOpenStatus } from "@/components/customer/vendor-location-list";

/** City, then the outlet's live status; before mount (or without hours) only the server's closed flag. */
function OutletChoiceStatus({ choice, status }: { choice: OutletChoice; status: ReturnType<typeof useOutletOpenStatus> }) {
  const { t } = useTranslation("customer");
  const live = choice.operatingHours ? status(choice.operatingHours) : null;
  return <>{localizeMalaysiaCity(choice.city, t)}{live ? <> · {live}</> : !choice.open && ` · ${t("ui.labels.currentlyClosed")}`}</>;
}

export function ActivityDetailClient({
  initialActivity,
  initialSlots,
  initialReviews,
  outletChoices = [],
  relatedProducts = [],
  relatedScope = "outlet",
  initialContentLocale = "en",
  initialProductTranslations = [],
  initialEntityTranslations = {},
}: {
  initialActivity: ComputedActivity | null;
  initialSlots: BookingSlot[];
  initialReviews: ProductReview[];
  /** Empty for a single-outlet product; otherwise every outlet selling it. */
  outletChoices?: OutletChoice[];
  relatedProducts?: ComputedActivity[];
  /** "vendor" when the visitor arrived from a vendor page; "outlet" otherwise. */
  relatedScope?: "vendor" | "outlet";
  initialContentLocale?: AppLocale;
  initialProductTranslations?: PublicTranslationResult[];
  initialEntityTranslations?: Record<string, PublicTranslationResult>;
}) {
  const { t, i18n } = useTranslation("customer");
  const outletStatus = useOutletOpenStatus();
  const router = useRouter();
  const searchParams = useSearchParams();
  const { currentUser } = useAuth();
  const gate = useCustomerCapabilityGate();
  const { addItem } = useCart();
  const returnTo = getCustomerReturnPath(searchParams.get("returnTo"));
  const vendorDiscovery = searchParams.get("source") === "vendor";
  const effectiveOutletCount = getEffectiveOutletCount(initialActivity?.outletId ?? "", outletChoices);
  const requestedOutletId = searchParams.get("outletId");
  const initialOutletId = requestedOutletId && outletChoices.some((choice) => choice.outletId === requestedOutletId)
    ? requestedOutletId
    : initialActivity?.outletId ?? "";

  const [activity] = useState<ComputedActivity | null>(initialActivity);
  const initialNameTranslation = initialProductTranslations.find((item) => item.field === "name");
  const initialDescriptionTranslation = initialProductTranslations.find((item) => item.field === "description");
  const [reviews] = useState<ProductReview[]>(initialReviews);
  const locale = isAppLocale(i18n?.resolvedLanguage) ? i18n.resolvedLanguage : initialContentLocale;
  const [translatedName, setTranslatedName] = useState<{ locale: AppLocale; text: string } | null>(() => (
    initialNameTranslation?.translatedText
      ? { locale: initialContentLocale, text: initialNameTranslation.translatedText }
      : null
  ));
  useEffect(() => {
    if (!activity) return;
    let active = true;
    void requestContentTranslation("product", activity.id, "name", locale).then((result) => {
      if (active) setTranslatedName(result.translatedText ? { locale, text: result.translatedText } : null);
    });
    return () => { active = false; };
  }, [activity, locale]);
  const productDisplayName = translatedName?.locale === locale ? translatedName.text : activity?.name ?? "";

  const [variantId, setVariantId] = useState<string>(initialActivity?.variants[0]?.id ?? "");
  const [slotId, setSlotId] = useState<string>("");
  const [qty, setQty] = useState(1);
  const [adding, setAdding] = useState(false);
  const [added, setAdded] = useState(false);
  const [addError, setAddError] = useState<string | null>(null);
  // Which outlet the customer is buying from. Price and stock are per-outlet,
  // so this is required before the item can go in the cart.
  const [outletId] = useState<string>(initialOutletId);
  const slots = initialSlots.filter((slot) => slot.outletId === outletId);
  const selectedStock = getSelectedOutletStock(activity, outletId);

  // §11.2.7 view signal: beacon dwell time on unmount (best-effort, ignored for guests).
  useEffect(() => {
    if (!activity || !currentUser) return;
    const enteredAt = Date.now();
    const productId = activity.id;
    return () => {
      const dwellMs = Date.now() - enteredAt;
      const body = JSON.stringify({ event: "view", entityType: "product", entityId: productId, dwellMs });
      // sendBeacon survives navigation; Blob keeps the JSON content-type.
      navigator.sendBeacon?.("/api/interactions", new Blob([body], { type: "application/json" }));
    };
  }, [activity, currentUser]);

  const selectedChoice = outletChoices.find((choice) => choice.outletId === outletId);
  const selectedVendorId = selectedChoice?.vendorId ?? activity?.outlet.vendorId ?? "";
  const initialVendorNameTranslation = selectedVendorId ? initialEntityTranslations[`vendor:${selectedVendorId}:name`] : undefined;
  const [translatedVendorState, setTranslatedVendorState] = useState<{ locale: AppLocale; vendorId: string; text: string } | null>(() => (
    initialVendorNameTranslation?.translatedText && selectedVendorId
      ? { locale: initialContentLocale, vendorId: selectedVendorId, text: initialVendorNameTranslation.translatedText }
      : null
  ));
  useEffect(() => {
    if (!selectedVendorId) return;
    let active = true;
    void requestContentTranslation("vendor", selectedVendorId, "name", locale).then((result) => {
      if (active && result.translatedText) {
        setTranslatedVendorState({ locale, vendorId: selectedVendorId, text: result.translatedText });
      }
    });
    return () => { active = false; };
  }, [selectedVendorId, locale]);
  const translatedVendorName = translatedVendorState?.locale === locale && translatedVendorState.vendorId === selectedVendorId
    ? translatedVendorState.text
    : undefined;
  const outletNameTranslation = (targetOutletId?: string | null) =>
    targetOutletId ? initialEntityTranslations[`outlet:${targetOutletId}:name`] : undefined;
  // Every outlet-scoped display (city, rating, verified badge, reviews…) reads
  // from this, not from activity.outlet — activity.outlet is frozen to
  // whichever outlet toComputed() picked (nearest, or cheapest), not the one
  // the customer has selected on this page. Falls back to activity.outlet for
  // the common single-outlet product, where outletChoices is empty.
  const selectedOutlet = useMemo<OutletChoice | null>(() => {
    if (selectedChoice) return selectedChoice;
    if (!activity) return null;
    return {
      outletId: activity.outlet.id,
      outletName: activity.outlet.name,
      city: activity.outlet.city,
      state: activity.outlet.state,
      price: activity.price,
      open: activity.outlet.open,
      currentlyOpen: activity.outlet.currentlyOpen,
      hours: activity.outlet.hours,
      operatingHours: activity.outlet.operatingHours,
      verified: activity.outlet.verified,
      vendorId: activity.outlet.vendorId,
      vendorName: activity.outlet.vendorName,
      rating: activity.rating,
      reviews: activity.reviews,
      badgeSlugs: activity.outlet.badgeSlugs ?? [],
      accommodationTypeSlugs: activity.outlet.accommodationTypeSlugs ?? [],
    };
  }, [activity, selectedChoice]);
  // A trail can be a public place or a paid guide-led experience. Never expose
  // commerce controls when the provider relationship is missing.
  const placeBound = activity ? isPlaceBound(activity) : false;
  const vendorBacked = activity ? getActivityCommerceMode(activity) === "vendor" : false;
  const publicPlace = placeBound && !vendorBacked;
  // Variant deltas are shared across outlets; only the base price differs.
  const price = useMemo(() => {
    if (!activity || publicPlace) return 0;
    const base = unitPrice(activity, variantId);
    return selectedChoice ? base - activity.price + selectedChoice.price : base;
  }, [activity, publicPlace, variantId, selectedChoice]);
  const selectedSlot = slots.find((s) => s.id === slotId);
  const seatsLeft = selectedSlot ? selectedSlot.capacity - selectedSlot.booked : undefined;
  const quantityExceedsStock = activity !== null && !activity.requiresBooking && selectedStock !== undefined && qty > selectedStock;

  // A slot switch can leave qty above the new slot's remaining seats — clamp down.
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (selectedSlot) setQty((q) => Math.min(q, Math.max(1, selectedSlot.capacity - selectedSlot.booked)));
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [slotId]);

  const chips = useMemo(() => (activity ? getCategoryChips(activity, t, selectedOutlet ?? undefined) : []), [activity, selectedOutlet, t]);
  // What varies by category lives in the body; everything around it is shared.
  const body = getDetailBody(activity?.categorySlug);
  const namesOutlet = activity ? !placeBound && !outletRepeatsVendor(selectedOutlet?.outletName, selectedOutlet?.vendorName) : true;

  if (activity === null) {
    return <EmptyState title={t("ui.activity.notFound")} description={t("ui.activity.removed")} />;
  }

  async function handleAddToCart() {
    if (adding) return; // double-submit guard
    if (!gate(CUSTOMER_CAPABILITY.CART_MUTATION)) return;
    if (publicPlace) {
      setAddError(t("ui.activity.noVendorBooking"));
      return;
    }
    if (activity!.requiresBooking && !slotId) return;
    if (!activity!.requiresBooking && selectedStock !== undefined && selectedStock < qty) {
      setAddError(t(selectedStock === 0 ? "ui.activityDetail.outOfStock" : "ui.activityDetail.quantityExceedsStock"));
      return;
    }
    // Sold at several outlets → the customer must pick one; price and stock
    // belong to the outlet, not to the shared product.
    if (effectiveOutletCount > 1 && !outletId) return;
    if (!variantId && !slotId) {
      setAddError(t("ui.activity.cartUnavailable"));
      return;
    }
    setAdding(true);
    setAddError(null);
    try {
      await addItem({ activityId: activity!.id, variantId, slotId: slotId || undefined, outletId: outletId || activity!.outletId, qty });
      setAdded(true);
    } catch (error) {
      setAdded(false);
      setAddError(error instanceof Error && error.message === "cart_item_requires_variant_or_slot"
        ? t("ui.activity.cartUnavailable")
        : t("ui.activity.cartError"));
    } finally {
      setAdding(false);
    }
  }


  const heroImage = placeBound ? getPlaceActivityImage(activity) : activity.image;

  return (
    <div className="mx-auto max-w-7xl px-4 py-5 sm:px-6 sm:py-7">
      <Breadcrumbs className="mb-3" label={t("ui.place.breadcrumb")} items={[
        { label: t("navigation.home"), href: "/customer" },
        ...getProductBreadcrumbAncestors({ vendorId: selectedOutlet?.vendorId ?? "", vendorName: selectedOutlet?.vendorName ?? t("ui.labels.localVendor"), outletId: selectedOutlet?.outletId ?? "", outletName: selectedOutlet?.outletName ?? "" }, publicPlace).map((item, index) => {
          if (index === 0) return { ...item, label: t(publicPlace ? "navigation.explore" : "navigation.search") };
          if (!publicPlace && index === 1 && selectedOutlet?.vendorId && selectedOutlet?.vendorName) {
            return {
              ...item,
              label: <LocalizedContent entityType="vendor" entityId={selectedOutlet.vendorId} field="name" sourceText={selectedOutlet.vendorName} initialLocale={initialContentLocale} initialResult={initialVendorNameTranslation}>{({ text }) => text}</LocalizedContent>,
            };
          }
          if (!publicPlace && index === 2 && selectedOutlet?.outletId && selectedOutlet?.outletName) {
            return {
              ...item,
              label: <LocalizedContent entityType="outlet" entityId={selectedOutlet.outletId} field="name" sourceText={selectedOutlet.outletName} initialLocale={initialContentLocale} initialResult={outletNameTranslation(selectedOutlet.outletId)}>{({ text }) => text}</LocalizedContent>,
            };
          }
          return item;
        }),
        { label: <LocalizedContent entityType="product" entityId={activity.id} field="name" sourceText={activity.name} initialLocale={initialContentLocale} initialResult={initialNameTranslation} /> },
      ]} />
      <div className="mb-4">
        <BackLink fallbackHref={returnTo} className="inline-flex items-center gap-2 rounded-lg px-2 py-1.5 text-sm font-semibold text-primary transition hover:bg-primary/5 focus:outline-none focus:ring-2 focus:ring-primary/30">
          <ArrowLeft size={16} aria-hidden="true" /> {t("actions.back", { ns: "common" })}
        </BackLink>
      </div>

      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1.35fr)_minmax(340px,0.65fr)]">
      <div className="min-w-0">
      <div className="relative mb-4 h-44 shrink-0 overflow-hidden rounded-2xl sm:h-52 lg:h-64">
        {heroImage ? (
          <Image src={heroImage} alt={productDisplayName} fill sizes="(min-width: 1024px) 820px, 100vw" loading="eager" fetchPriority="high" unoptimized={!isOptimizableImageUrl(heroImage)} loader={storageImageLoader(heroImage)} className="w-full h-full object-cover" />
        ) : (
          <div className="flex h-full w-full items-center justify-center bg-secondary text-muted-foreground">
            <ImageOff size={32} strokeWidth={1.5} aria-hidden="true" />
          </div>
        )}
        <div className="absolute inset-0" style={{ background: "linear-gradient(to top, rgba(36,49,58,0.65) 0%, transparent 50%)" }} />
        <ProductSaveButton productId={activity.id} productName={productDisplayName} className="absolute right-3 top-3 z-10" />
        {selectedOutlet?.badgeSlugs.includes("hidden_gem") && (
          <div className="absolute top-4 left-5 flex items-center gap-1.5 px-3 py-1.5 rounded-full text-sm font-semibold text-white" style={{ backgroundColor: "var(--highlight-yellow, #D97706)" }}>
            <Sparkles size={13} /> {t("ui.labels.hiddenGem")}
          </div>
        )}
        {!placeBound && selectedOutlet!.verified && (
          <div className="absolute bottom-4 left-5 flex items-center gap-1.5 px-3 py-1.5 rounded-full text-sm font-semibold text-white bg-primary">
            <CheckCircle size={13} /> {t("ui.labels.verifiedVendor")}
          </div>
        )}
        {placeBound && (
          <div className="absolute bottom-4 left-5 flex items-center gap-1.5 px-3 py-1.5 rounded-full text-sm font-semibold text-white bg-[#163d69]">
            <MapPin size={13} /> {publicPlace ? t("ui.labels.publicPlace") : t("ui.labels.placeBasedExperience")}
          </div>
        )}
      </div>

      <section className="min-w-0">
          <div className="flex items-start justify-between gap-4 mb-4 flex-wrap shrink-0">
            <div>
              <h1 className="text-2xl sm:text-3xl font-bold leading-tight mb-2 text-foreground font-[family-name:var(--font-display)]"><LocalizedContent entityType="product" entityId={activity.id} field="name" sourceText={activity.name} initialLocale={initialContentLocale} initialResult={initialNameTranslation} /></h1>
              {placeBound ? (
                <p className="mb-2 flex flex-wrap items-center gap-x-1.5 gap-y-1 text-sm font-semibold text-primary">
                  <MapPin size={14} /> {publicPlace ? t("ui.labels.publicPlace") : t("ui.labels.placeBasedExperience")} · {localizeMalaysiaLocation(selectedOutlet!.city, selectedOutlet!.state, t) || t("ui.labels.malaysia")}
                  {vendorBacked && selectedOutlet!.vendorName ? (
                    <span className="font-normal text-muted-foreground">
                      {selectedOutlet!.vendorId ? (
                        <LocalizedContent entityType="vendor" entityId={selectedOutlet!.vendorId} field="name" sourceText={selectedOutlet!.vendorName} initialLocale={initialContentLocale} initialResult={initialVendorNameTranslation} pollPending>
                          {({ text }) => t("ui.labels.guidedBy", { vendor: text })}
                        </LocalizedContent>
                      ) : t("ui.labels.guidedBy", { vendor: selectedOutlet!.vendorName })}
                    </span>
                  ) : null}
                </p>
              ) : vendorDiscovery ? (
                <p className="mb-2 flex flex-wrap items-center gap-x-1.5 gap-y-1 text-sm font-semibold text-primary">
                  <Store size={14} />{" "}
                  {selectedOutlet!.vendorId && selectedOutlet!.vendorName ? (
                    <LocalizedContent entityType="vendor" entityId={selectedOutlet!.vendorId} field="name" sourceText={selectedOutlet!.vendorName} initialLocale={initialContentLocale} initialResult={initialVendorNameTranslation} pollPending>
                      {({ text }) => t("ui.labels.offeredThrough", { vendor: text })}
                    </LocalizedContent>
                  ) : t("ui.labels.offeredThrough", { vendor: selectedOutlet!.vendorName ?? t("ui.labels.localVendor") })}
                </p>
              ) : (
                <p className="mb-2 flex flex-wrap items-center gap-x-1.5 gap-y-1 text-sm font-semibold text-primary">
                  <Store size={14} />{" "}
                  {selectedOutlet!.vendorId && selectedOutlet!.vendorName ? (
                    <LocalizedContent entityType="vendor" entityId={selectedOutlet!.vendorId} field="name" sourceText={selectedOutlet!.vendorName} initialLocale={initialContentLocale} initialResult={initialVendorNameTranslation} pollPending>
                      {({ text }) => t("ui.labels.providedBy", { vendor: text })}
                    </LocalizedContent>
                  ) : t("ui.labels.providedBy", { vendor: selectedOutlet!.vendorName ?? t("ui.labels.localVendor") })}
                  {namesOutlet && (
                    <>
                      {" — "}
                      <LocalizedContent entityType="outlet" entityId={selectedOutlet!.outletId} field="name" sourceText={selectedOutlet!.outletName} initialLocale={initialContentLocale} initialResult={outletNameTranslation(selectedOutlet!.outletId)} pollPending>
                        {({ text }) => outletShortName(text, translatedVendorName ?? selectedOutlet!.vendorName)}
                      </LocalizedContent>{" "}
                      {t("ui.map.outlet")}
                      <SeeMoreLink href={getOutletShopHref(selectedOutlet!.outletId)} ariaLabel={t("ui.actions.visitOutlet")} />
                    </>
                  )}
                </p>
              )}
              <div className="flex items-center gap-4 flex-wrap text-sm">
                <div className="flex items-center gap-1.5 text-muted-foreground"><MapPin size={13} /> {localizeMalaysiaLocation(selectedOutlet!.city, selectedOutlet!.state, t)}</div>
                {publicPlace ? <div className="font-semibold text-primary">{t("ui.labels.publicAccess")}</div> : <>
                  <div className="flex items-center gap-1.5">
                    <Star size={13} fill="var(--highlight-yellow)" stroke="none" />
                    <span className="font-bold text-foreground">{selectedOutlet!.rating}</span>
                    <span className="text-muted-foreground">{t("strictMigration.activityDetail.reviewCount", { count: selectedOutlet!.reviews })}</span>
                  </div>
                   {selectedOutlet!.operatingHours ? <OperatingHoursSummary hours={selectedOutlet!.operatingHours} currentlyOpen={selectedOutlet!.currentlyOpen ?? selectedOutlet!.open} compact /> : <>
                     <div className="flex items-center gap-1.5" style={{ color: (selectedOutlet!.currentlyOpen ?? selectedOutlet!.open) ? "var(--nature-green-ink)" : "#64748b" }}>
                       <span className="h-2 w-2 rounded-full" style={{ backgroundColor: (selectedOutlet!.currentlyOpen ?? selectedOutlet!.open) ? "var(--nature-green)" : "#94a3b8" }} />
                       {(selectedOutlet!.currentlyOpen ?? selectedOutlet!.open) ? t("ui.labels.openNow") : t("ui.labels.currentlyClosed")}
                     </div>
                     {selectedOutlet!.hours && <div className="flex items-center gap-1.5 text-muted-foreground"><Clock3 size={13} /> <span><span className="font-semibold text-foreground">{t("common:format.label", { text: t("ui.labels.operatingHours") })}</span> {selectedOutlet!.hours}</span></div>}
                   </>}
                 </>}
              </div>
        </div>
      </div>

      <div>
        <div className="shrink-0">
          {activity.aiTag && <div className="mb-4"><AiTag text={activity.aiTag} /></div>}

              <p className="text-sm leading-relaxed mb-6 text-foreground/80"><LocalizedContent entityType="product" entityId={activity.id} field="description" sourceText={activity.description} initialLocale={initialContentLocale} initialResult={initialDescriptionTranslation} requireTranslation pollPending /></p>
        </div>

        <div>
          <ActivityReviews productId={activity.id} outletId={selectedOutlet!.outletId} rating={selectedOutlet!.rating} totalReviews={selectedOutlet!.reviews} initialReviews={reviews} />
        </div>
      </div>

      </section>
      </div>

      <aside>
        <div className="rounded-3xl border border-border bg-card p-5 shadow-[0_12px_35px_rgba(1,0,102,0.08)]">
          <div className="mb-5 flex items-start justify-between gap-3 border-b border-border pb-4">
            <div>
              <p className="text-[10px] font-bold uppercase tracking-[0.16em] text-primary">{t(body.panelKickerKey)}</p>
              <h2 className="mt-1 text-lg font-bold text-foreground">{t(body.panelTitleKey(activity))}</h2>
            </div>
            <div className="text-right">
              {publicPlace ? <><p className="text-lg font-bold text-primary">{t("ui.labels.freeToExplore")}</p><p className="text-[11px] text-muted-foreground">{t("ui.labels.publicAccess")}</p></> : <><ReferencePrice amountMYR={price} className="tabular-nums text-2xl font-bold text-primary" /><p className="text-[11px] text-muted-foreground">{getPriceUnit(activity.categorySlug, t)}</p></>}
            </div>
          </div>

           <div className="mb-4 flex flex-wrap items-start justify-between gap-2 border-b border-border pb-4 text-xs">
             <span className="min-w-0 break-words whitespace-normal text-muted-foreground">
               {placeBound ? <MapPin size={12} className="mr-1 inline align-[-1px]" /> : <Store size={12} className="mr-1 inline align-[-1px]" />}
               {publicPlace
                 ? t("strictMigration.activityDetail.noVendorRequired")
                 : placeBound
                   ? t("strictMigration.activityDetail.placeDetails")
                   : selectedOutlet!.vendorId && selectedOutlet!.vendorName
                     ? <LocalizedContent entityType="vendor" entityId={selectedOutlet!.vendorId} field="name" sourceText={selectedOutlet!.vendorName} initialLocale={initialContentLocale} initialResult={initialVendorNameTranslation} pollPending />
                     : (selectedOutlet!.vendorName ?? t("strictMigration.activityDetail.localVendor"))}
             </span>
             {!placeBound && <SeeMoreLink href={`/customer/vendors/${selectedOutlet!.vendorId}`} ariaLabel={t("ui.actions.visitVendor")} />}
           </div>

          {publicPlace ? <div className="rounded-2xl border border-[#cbd7f2] bg-[#f3f5ff] p-4 text-sm text-muted-foreground">{t("ui.activity.publicPlaceAccess")}</div> : <>
          {effectiveOutletCount > 1 && outletChoices.length > 0 && (
            <div className="mb-4">
              <label className="mb-2 block text-xs font-semibold text-muted-foreground">
                {t("strictMigration.activityDetail.availableAtChoose", { count: outletChoices.length })}
              </label>
              <div className="flex flex-col gap-2">
                {outletChoices.map((choice) => {
                  const selected = choice.outletId === outletId;
                  return (
                    <button
                      key={choice.outletId}
                      type="button"
                      onClick={() => router.replace(buildActivityPath(activity.id, returnTo, choice.outletId, searchParams.get("source") ?? undefined))}
                      aria-pressed={selected}
                      className="flex items-center justify-between gap-3 rounded-xl border px-3 py-2.5 text-left transition-colors"
                      style={{
                        borderColor: selected ? "var(--primary)" : "var(--border)",
                        backgroundColor: selected ? "color-mix(in srgb, var(--primary) 6%, transparent)" : "transparent",
                      }}
                    >
                      <span className="min-w-0">
                        <span className="block break-words whitespace-normal text-sm font-semibold text-foreground">
                          <LocalizedContent
                            entityType="outlet"
                            entityId={choice.outletId}
                            field="name"
                            sourceText={choice.outletName}
                            initialLocale={initialContentLocale}
                            initialResult={outletNameTranslation(choice.outletId)}
                            pollPending
                          >
                            {({ text }) => outletShortName(text, translatedVendorName ?? choice.vendorName)}
                          </LocalizedContent>
                        </span>
                        <span className="text-xs text-muted-foreground">
                          <OutletChoiceStatus choice={choice} status={outletStatus} />
                        </span>
                      </span>
                      <span className="shrink-0 text-sm font-bold text-primary tabular-nums">
                        <ReferencePrice amountMYR={choice.price} />
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {activity.variants.length > 1 && (
            <div className="mb-4">
            <label className="mb-2 block text-xs font-semibold text-muted-foreground">{t("ui.labels.package")}</label>
              <div className="flex flex-wrap gap-2">
                {activity.variants.map((v) => (
                  <button
                    key={v.id}
                    type="button"
                    onClick={() => { setVariantId(v.id); setAdded(false); }}
                    aria-pressed={variantId === v.id}
                    className="rounded-xl border px-3 py-2 text-xs font-semibold transition-colors"
                    style={{
                      borderColor: variantId === v.id ? "var(--primary)" : "var(--border)",
                      backgroundColor: variantId === v.id ? "var(--primary)" : "transparent",
                      color: variantId === v.id ? "white" : "var(--foreground)",
                    }}
                  >
                        {v.label} {v.priceDelta !== 0 && <> (<ReferencePrice amountMYR={Math.abs(v.priceDelta)} />)</>}
                  </button>
                ))}
              </div>
            </div>
          )}

          {body.Options && <body.Options activity={activity} slots={slots} slotId={slotId} onSlotChange={(nextSlotId) => { setSlotId(nextSlotId); setAdded(false); }} />}

          <div className="mb-5 flex items-center justify-between rounded-2xl bg-muted px-3 py-2.5">
            <label className="text-xs font-semibold text-muted-foreground">{t("ui.labels.quantity")}</label>
            <div className="flex items-center gap-2">
              <button type="button" onClick={() => setQty((q) => Math.max(1, q - 1))} aria-label={t("ui.activityDetail.decreaseQuantity")} className="h-8 w-8 rounded-lg border border-border bg-card text-foreground">−</button>
              <span className="w-6 text-center text-sm font-bold text-foreground">{qty}</span>
              <button
                type="button"
                onClick={() => setQty((q) => Math.min(seatsLeft ?? Number.MAX_SAFE_INTEGER, selectedStock ?? Number.MAX_SAFE_INTEGER, q + 1))}
                aria-label={t("ui.activityDetail.increaseQuantity")}
                disabled={(seatsLeft !== undefined && qty >= seatsLeft) || (selectedStock !== undefined && qty >= selectedStock)}
                className="h-8 w-8 rounded-lg border border-border bg-card text-foreground disabled:cursor-not-allowed disabled:opacity-40"
              >
                +
              </button>
            </div>
          </div>

          {seatsLeft !== undefined && <p className="-mt-3 mb-4 text-right text-[11px] text-muted-foreground">{t("ui.cart.seatsLeft", { count: seatsLeft })}</p>}
           <Button
            type="button"
            onClick={handleAddToCart}
            disabled={adding || (activity.requiresBooking && !slotId) || (!activity.requiresBooking && (selectedStock === 0 || quantityExceedsStock))}
            className="h-12 w-full rounded-full text-base"
           >
             {added ? t("ui.states.addedToCart") : activity.requiresBooking ? t("ui.actions.addBookingToCart") : t("ui.actions.addToCart")}
           </Button>

           {!activity.requiresBooking && selectedStock === 0 && <p role="status" className="mt-2 text-center text-xs text-destructive">{t("ui.activityDetail.outOfStock")}{effectiveOutletCount > 1 ? ` ${t("ui.activityDetail.chooseOtherOutlet")}` : ""}</p>}
           {!activity.requiresBooking && selectedStock !== undefined && selectedStock > 0 && <p role="status" className={`mt-2 text-center text-xs ${quantityExceedsStock ? "text-amber-700 dark:text-amber-200" : "text-muted-foreground"}`}>{quantityExceedsStock ? t("ui.activityDetail.quantityExceedsStock") : t("ui.activityDetail.stockAvailable", { count: selectedStock })}</p>}

           {addError && <p role="alert" className="mt-3 rounded-2xl bg-destructive/10 p-3 text-center text-xs font-semibold text-destructive">{addError}</p>}

           {added && (
            <div role="status" aria-live="polite" className="mt-3 rounded-2xl bg-primary/5 p-3 text-center">
              <p className="text-sm font-semibold text-primary">{t("ui.activity.addedPrompt")}</p>
              <div className="mt-2 flex flex-wrap justify-center gap-3 text-xs font-bold">
                <Link href="/customer/cart" className="rounded-full bg-primary px-3 py-2 text-white">{t("ui.actions.viewCart")}</Link>
                <Link href={returnTo} className="rounded-full border border-primary/20 px-3 py-2 text-primary">{t("ui.actions.continueExploring")}</Link>
              </div>
            </div>
          )}

          </>}
          {!publicPlace && (
            <div className="mt-3 flex justify-center">
              <ShareButton
                shareType="product"
                contentId={activity.id}
                title={productDisplayName}
                leading={
                  vendorBacked ? (
                    <ProductChatButton
                      outletId={selectedOutlet!.outletId}
                      product={{ id: activity.id, name: productDisplayName, priceLabel: formatMYR(activity.price), imageUrl: activity.image ?? null }}
                      className="flex h-12 w-12 items-center justify-center rounded-full border-2 border-border text-foreground transition hover:bg-secondary"
                    >
                      <MessageCircle size={18} />
                    </ProductChatButton>
                  ) : undefined
                }
              />
            </div>
          )}
        </div>

        {chips.length > 0 && (
          <div className="mt-4 rounded-3xl border border-border bg-card p-5 shadow-[0_12px_35px_rgba(1,0,102,0.08)]">
            <h2 className="mb-4 text-sm font-bold text-foreground">{t("ui.labels.details")}</h2>
            <div className="space-y-3">
              {chips.map((d) => {
                const content = (
                  <>
                    <d.icon size={15} className="mt-0.5 shrink-0 text-teal" />
                    <div className="min-w-0">
                      <p className="text-[10px] uppercase tracking-wide text-muted-foreground">{d.label}</p>
                      <p className="text-sm font-semibold text-foreground">{d.value}</p>
                    </div>
                  </>
                );
                return d.href ? (
                  <a key={d.label} href={d.href} className="flex items-start gap-2.5">{content}</a>
                ) : (
                  <div key={d.label} className="flex items-start gap-2.5">{content}</div>
                );
              })}
            </div>
          </div>
        )}
      </aside>
      </div>

      {relatedProducts.length > 0 && selectedOutlet && (
        <section className="mt-10" aria-labelledby="more-from-outlet-heading">
          <CustomerSectionHeader
            id="more-from-outlet-heading"
            eyebrow={relatedScope === "vendor" ? undefined : t("ui.activity.moreFromOutlet")}
            title={relatedScope === "vendor" ? t("ui.activity.moreFromVendor") : t("ui.activity.moreFromOutlet")}
            action={relatedScope === "vendor"
              ? <SeeMoreLink href={returnTo !== "/customer" ? returnTo : `/customer/vendors/${selectedOutlet.vendorId}`} ariaLabel={t("ui.actions.visitVendor")} />
              : <SeeMoreLink href={getOutletShopHref(selectedOutlet.outletId)} ariaLabel={t("ui.actions.visitOutlet")} />}
          >
            {relatedScope !== "vendor" && (
              <p className="mt-1 text-sm text-muted-foreground">
                <LocalizedContent
                  entityType="outlet"
                  entityId={selectedOutlet.outletId}
                  field="name"
                  sourceText={selectedOutlet.outletName}
                  initialLocale={initialContentLocale}
                  initialResult={outletNameTranslation(selectedOutlet.outletId)}
                >
                  {({ text }) => t("ui.activity.chooseOutletForMoreProducts", { outlet: text })}
                </LocalizedContent>
              </p>
            )}
          </CustomerSectionHeader>
          <div className="grid grid-cols-2 gap-3 sm:gap-5 xl:grid-cols-4">
            {relatedProducts.map((product) => (
              <ProductCard
                key={product.id}
                listing={toOutletCatalogueCard(product)}
                returnTo={returnTo !== "/customer" ? returnTo : `/customer/vendors/${selectedOutlet.vendorId}`}
                source={relatedScope === "vendor" ? "vendor" : undefined}
              />
            ))}
          </div>
        </section>
      )}

       {!publicPlace && <div className="fixed inset-x-0 bottom-0 z-30 border-t border-border bg-card/95 p-3 shadow-[0_-8px_24px_rgba(1,0,102,0.12)] backdrop-blur-md md:hidden">
        <div className="mx-auto flex max-w-7xl items-center gap-3">
          <div className="min-w-0">
            <p className="break-words whitespace-normal text-xs text-muted-foreground">{t(body.quantityLabelKey, { count: qty })}</p>
            <ReferencePrice amountMYR={price * qty} className="tabular-nums text-lg font-bold text-primary" />
          </div>
          {added ? (
            <Link href="/customer/cart" className="inline-flex h-11 flex-1 items-center justify-center rounded-full bg-primary px-4 text-sm font-bold text-white">{t("ui.activityDetail.viewCart")}</Link>
          ) : (
            <Button type="button" onClick={handleAddToCart} disabled={adding || (activity.requiresBooking && !slotId) || (!activity.requiresBooking && selectedStock === 0)} className="h-11 flex-1 rounded-full">
              {activity.requiresBooking ? t("ui.activityDetail.addBooking") : t("ui.actions.addToCart")}
            </Button>
          )}
        </div>
      </div>}
    </div>
  );
}
