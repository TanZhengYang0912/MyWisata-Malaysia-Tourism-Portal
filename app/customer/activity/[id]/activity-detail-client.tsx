"use client";

import { useEffect, useMemo, useState, type ReactNode } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useTranslation } from "react-i18next";
import { MessageCircle, Star, Store } from "lucide-react";
import { useAuth } from "@/components/providers/auth";
import { AiTag } from "@/components/customer/ai-tag";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/shared/empty-state";
import { Breadcrumbs } from "@/components/shared/breadcrumbs";
import { ShareButton } from "@/components/shared/share-button";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { cn } from "@/components/utils";
import { SeeMoreLink } from "@/components/customer/see-more-link";
import { CustomerCardGrid, CustomerPageShell, CustomerSectionHeader, CustomerStack } from "@/components/customer/customer-page-shell";
import { SHOP_COVER_TITLE_CLASS, ShopCover } from "@/components/customer/shop-header";
import { ActivityReviews } from "@/components/customer/activity-reviews";
import { ProductCard } from "@/components/customer/product-card";
import { toOutletCatalogueCard } from "@/lib/customer/product-catalogue";
import type { BookingSlot, ComputedActivity, ProductReview } from "@/backend/core/types";
import type { OutletChoice } from "@/backend/domains/catalogue";
import { shopTrail } from "@/lib/customer/breadcrumbs";
import { isOperatingHoursOpenNow } from "@/lib/customer/operating-hours";
import { getOutletShopHref } from "@/lib/customer/shop-navigation";
import { GOOD_FOR_BADGES, getActivityCommerceMode, getCategoryChips, getOutletTaxonomyLabels, getTypeLabel, isPlaceBound } from "@/lib/customer/category-details";
import { canonicalCategorySlug, getOptionalDiscoveryCategoryLabelKey } from "@/lib/customer/discovery-categories";
import { getVendorVisual } from "@/lib/customer/vendor-visual";
import { outletRepeatsVendor, outletShortName } from "@/lib/outlet-display";
import { getPlaceActivityImage } from "@/lib/customer/place-activity";
import { appendCustomerQuery, getCustomerReturnPath, getVendorHref } from "@/lib/customer/navigation-context";
import { formatMYR } from "@/lib/i18n/format";
import type { AppLocale } from "@/lib/i18n/locale";
import type { PublicTranslationResult } from "@/lib/content-translations/contract";
import { requestContentTranslation } from "@/lib/content-translations/client-batcher";
import { isAppLocale } from "@/lib/i18n/locale";
import { ProductChatButton } from "@/components/customer/product-chat-button";
import { LocalizedContent } from "@/components/customer/localized-content";
import { localizeMalaysiaLocation, localizeMalaysiaState } from "@/lib/i18n/malaysia-states";
import { ProductSaveButton } from "@/components/customer/product-save-button";
import { ProductGallery } from "./product-gallery";
import { PurchasePanel } from "./purchase-panel";

const PANEL = "rounded-2xl border border-border bg-card p-4 sm:p-6";
const PANEL_TITLE = "trim-text font-[family-name:var(--font-display)] text-xl font-bold text-foreground sm:text-2xl";
// The padding makes a 40px touch area. The link stays inline, so it does not make the row taller and a wrapped name is trimmed correctly.
const ROW_LINK = "py-3 font-semibold text-primary underline-offset-4 hover:text-accent hover:underline";
const MAX_RELATED = 4;
/** Shown elsewhere on the page, or read from the default outlet instead of the chosen one. */
const REPEATED_CHIPS = new Set(["_address", "_type", "_tags", "_contact", "_hours"]);

export function ActivityDetailClient({
  initialActivity,
  initialSlots,
  initialReviews,
  outletChoices = [],
  relatedProducts = [],
  relatedScope = "outlet",
  photos = [],
  vendorLogoUrl = null,
  vendorCoverUrl = null,
  outletContacts = {},
  badgeLabels,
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
  /** The cover first, then the product's other photos. */
  photos?: string[];
  vendorLogoUrl?: string | null;
  vendorCoverUrl?: string | null;
  /** Address and phone of each of the product's own outlets. */
  outletContacts?: Record<string, { address: string | null; phone: string | null }>;
  /** Badge names in the page language, by slug. */
  badgeLabels?: Record<string, string>;
  initialContentLocale?: AppLocale;
  initialProductTranslations?: PublicTranslationResult[];
  initialEntityTranslations?: Record<string, PublicTranslationResult>;
}) {
  const { t, i18n } = useTranslation("customer");
  const searchParams = useSearchParams();
  const { currentUser } = useAuth();
  const returnTo = getCustomerReturnPath(searchParams.get("returnTo"));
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

  // Which outlet the customer is buying from. Price and stock are per-outlet,
  // so this is required before the item can go in the cart.
  const [outletId] = useState<string>(initialOutletId);
  const [now, setNow] = useState<Date | null>(null);
  // Open now is worked out after mount, in the visitor's clock.
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => setNow(new Date()), []);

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
  const chips = useMemo(() => (activity ? getCategoryChips(activity, t, { ...(selectedOutlet ?? activity.outlet), badgeLabels }) : []), [activity, badgeLabels, selectedOutlet, t]);

  if (activity === null) {
    return <EmptyState title={t("ui.activity.notFound")} description={t("ui.activity.removed")} action={<Button asChild><Link href="/customer/explore">{t("ui.actions.continueExploring")}</Link></Button>} />;
  }

  const outlet = selectedOutlet!;
  const contact = outletContacts[outlet.outletId];
  const heroBadges = getOutletTaxonomyLabels({ badgeSlugs: outlet.badgeSlugs, badgeLabels }, t)
    .filter((badge) => !GOOD_FOR_BADGES.some(([slug]) => slug === badge.slug));
  const vendorName = outlet.vendorName;
  const hasVendor = !publicPlace && Boolean(outlet.vendorId && vendorName);
  const vendorPlainName = translatedVendorName ?? vendorName ?? "";
  const vendorVisual = getVendorVisual({ name: vendorPlainName, coverUrl: vendorCoverUrl, logoUrl: vendorLogoUrl });
  const outletHref = getOutletShopHref(outlet.outletId);
  const openNow = now && outlet.operatingHours ? isOperatingHoursOpenNow(outlet.operatingHours, now) : null;
  const heroImage = placeBound ? getPlaceActivityImage(activity) : activity.image;
  // A place shows its destination photo instead of its cover, so the cover does not come back as a thumbnail.
  const images = [...new Set([heroImage, ...photos.filter((photo) => photo !== activity.image)])].filter((image): image is string => Boolean(image));

  const categorySlug = canonicalCategorySlug(activity.categorySlug);
  const categoryLabelKey = getOptionalDiscoveryCategoryLabelKey(categorySlug);
  const typeSlugs = activity.typeSlugs ?? [];

  const outletName = (choice: OutletChoice) => (
    <LocalizedContent entityType="outlet" entityId={choice.outletId} field="name" sourceText={choice.outletName} initialLocale={initialContentLocale} initialResult={outletNameTranslation(choice.outletId)} pollPending>
      {({ text }) => outletShortName(text, translatedVendorName ?? choice.vendorName)}
    </LocalizedContent>
  );
  const vendorNameText = hasVendor && <LocalizedContent entityType="vendor" entityId={outlet.vendorId} field="name" sourceText={vendorName!} initialLocale={initialContentLocale} initialResult={initialVendorNameTranslation} pollPending />;

  const trail = shopTrail({
    home: t("navigation.home"),
    explore: t("navigation.explore"),
    vendor: hasVendor ? { id: outlet.vendorId, name: vendorName!, label: vendorNameText } : null,
    outlet: { id: outlet.outletId, name: outlet.outletName, label: outletName(outlet) },
    product: productDisplayName,
  });
  // Nobody sells a free public place, so its state stands where the shop would.
  if (publicPlace && outlet.state) trail.splice(-1, 0, { label: localizeMalaysiaState(outlet.state, t), href: appendCustomerQuery("/customer/explore", { tab: "experiences", state: outlet.state }) });

  const specifications: Array<{ key: string; label: string; value: ReactNode }> = [
    { key: "category", label: t("ui.product.category"), value: categoryLabelKey && t(categoryLabelKey) },
    { key: "type", label: t("ui.product.type"), value: typeSlugs.map((slug) => getTypeLabel(activity.categorySlug, slug, t)).join(", ") },
    { key: "tags", label: t("ui.product.tags"), value: activity.tags?.join(", ") },
    { key: "soldBy", label: t("ui.product.soldBy"), value: hasVendor && <Link href={getVendorHref(outlet.vendorId)} className={ROW_LINK}>{vendorNameText}</Link> },
    { key: "outlet", label: t("ui.product.outlet"), value: !publicPlace && <Link href={outletHref} className={ROW_LINK}>{outletName(outlet)}</Link> },
    { key: "phone", label: t("ui.product.phone"), value: !publicPlace && contact?.phone && <a href={`tel:${contact.phone}`} className={ROW_LINK}>{contact.phone}</a> },
    ...chips.filter((chip) => !REPEATED_CHIPS.has(chip.key)),
  ].filter((row) => Boolean(row.value));

  const related = publicPlace ? [] : relatedProducts.slice(0, MAX_RELATED);
  const isVendorScope = relatedScope === "vendor";

  return (
    <CustomerPageShell>
      <Breadcrumbs className="trim-text" label={t("ui.place.breadcrumb")} items={trail} />

      <CustomerStack gap="section">
        <div className={cn(PANEL, "grid gap-6 lg:grid-cols-[minmax(0,440px)_minmax(0,1fr)] lg:gap-12")}>
          <ProductGallery
            images={images}
            alt={productDisplayName}
            actions={
              <ShareButton
                shareType="product"
                contentId={activity.id}
                title={productDisplayName}
                earnHint={false}
                trailing={<ProductSaveButton productId={activity.id} productName={productDisplayName} className="size-12! border border-primary bg-transparent! shadow-none! hover:shadow-[inset_0_-6rem_0_var(--secondary)]! [&>svg]:size-[18px]" />}
              />
            }
          />
          <div className="grid min-w-0 content-start gap-6">
            <div>
              {heroBadges.length > 0 && (
                <div className="mb-6 flex flex-wrap gap-2">
                  {heroBadges.map((badge) => <Badge key={badge.slug} variant="secondary" className="flex w-fit rounded-full bg-primary/10 px-3.5 py-1 text-sm text-primary">{badge.label}</Badge>)}
                </div>
              )}
              <h1 className="trim-text break-words font-[family-name:var(--font-display)] text-[26px] font-bold leading-[1.2] text-primary lg:text-[34px]"><LocalizedContent entityType="product" entityId={activity.id} field="name" sourceText={activity.name} initialLocale={initialContentLocale} initialResult={initialNameTranslation} /></h1>
              <div className="trim-text mt-6 text-[15px] text-muted-foreground">
                {outlet.reviews > 0 ? (
                  <a href="#reviews" className="-my-[calc((2.5rem-1cap)/2)] flex min-h-10 w-fit items-center gap-2 rounded-[8px] outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50">
                    <span aria-hidden="true" className="inline-flex gap-0.5">
                      {[1, 2, 3, 4, 5].map((star) => <Star key={star} size={18} className={star <= Math.round(outlet.rating) ? "fill-accent text-accent" : "text-muted-foreground/40"} />)}
                    </span>
                    <span className="sr-only">{t("ui.reviews.ratingOutOfFive", { rating: outlet.rating.toFixed(1) })}</span>
                    <b aria-hidden="true" className="trim-text text-foreground">{outlet.rating.toFixed(1)}</b>
                    <span className="trim-text">({outlet.reviews})</span>
                  </a>
                ) : t("ui.activity.noReviewsYet")}
              </div>
              {activity.aiTag && <div className="mt-6 flex"><AiTag text={activity.aiTag} /></div>}
            </div>
            <PurchasePanel
              activity={activity}
              publicPlace={publicPlace}
              initialSlots={initialSlots}
              outletId={outletId}
              outletChoices={outletChoices}
              outlet={outlet}
              address={contact?.address || localizeMalaysiaLocation(outlet.city, outlet.state, t) || t("ui.labels.malaysia")}
              outletName={outletName}
              returnTo={returnTo}
            />
          </div>
        </div>

        {hasVendor && (
          <section aria-labelledby="product-vendor" className="overflow-hidden rounded-2xl border border-border">
            <ShopCover
              coverUrl={vendorVisual.coverUrl}
              logoUrl={vendorVisual.logoUrl}
              plainName={vendorName ?? ""}
              title={<h2 id="product-vendor" title={vendorPlainName} className={SHOP_COVER_TITLE_CLASS}>{vendorNameText}</h2>}
              meta={<>
                {!outletRepeatsVendor(outlet.outletName, vendorName) && (
                  <Link href={outletHref} className="-my-2.5 inline-flex min-h-10 min-w-0 items-center gap-1.5 hover:underline"><Store size={14} aria-hidden="true" className="shrink-0" /><span className="min-w-0 break-words">{outletName(outlet)}</span></Link>
                )}
                {openNow !== null && (
                  <Badge className={cn("rounded-full bg-card", openNow ? "text-emerald-700 dark:text-emerald-300" : "text-red-700 dark:text-red-300")}>
                    {t(openNow ? "ui.operatingHours.openNow" : "ui.operatingHours.closedNow")}
                  </Badge>
                )}
              </>}
              actions={<>
                {vendorBacked && (
                  <ProductChatButton
                    outletId={outlet.outletId}
                    product={{ id: activity.id, name: productDisplayName, priceLabel: formatMYR(activity.price), imageUrl: activity.image ?? null }}
                    className={buttonVariants({ variant: "onDark", size: "lg" })}
                  >
                    <MessageCircle aria-hidden="true" /> {t("ui.product.chat")}
                  </ProductChatButton>
                )}
                <Link href={outletHref} className={buttonVariants({ variant: "onDark", size: "lg" })}><Store aria-hidden="true" /> {t("ui.actions.visitOutlet")}</Link>
              </>}
            />
          </section>
        )}

        {activity.description?.trim() && (
          <section aria-labelledby="product-description" className={PANEL}>
            <h2 id="product-description" className={PANEL_TITLE}>{t("ui.product.about")}</h2>
            <p className="trim-text mt-6 whitespace-pre-line break-words text-[15px] leading-[1.7] text-foreground"><LocalizedContent entityType="product" entityId={activity.id} field="description" sourceText={activity.description} initialLocale={initialContentLocale} initialResult={initialDescriptionTranslation} pollPending /></p>
          </section>
        )}

        {specifications.length > 0 && (
          <section aria-labelledby="product-specifications" className={PANEL}>
            <h2 id="product-specifications" className={PANEL_TITLE}>{t("ui.product.specifications")}</h2>
            {/* The rows' text is trimmed and its blank space is padding instead, so the first and last row can drop it. */}
            <dl className="mt-6 text-[15px]">
              {specifications.map(({ key, label, value }) => (
                <div key={key} className="grid grid-cols-[88px_minmax(0,1fr)] gap-3 border-b border-border py-[calc(13px+(1lh-1cap)/2)] *:trim-text first:pt-0 last:border-b-0 last:pb-0 sm:grid-cols-[200px_minmax(0,1fr)] sm:gap-4">
                  <dt className="break-words text-muted-foreground">{label}</dt>
                  <dd className="min-w-0 break-words text-foreground">{value}</dd>
                </div>
              ))}
            </dl>
          </section>
        )}

        <div id="reviews" className="scroll-mt-[calc(var(--customer-header-h,4.25rem)+1.5rem)]">
          <ActivityReviews productId={activity.id} outletId={outlet.outletId} rating={outlet.rating} totalReviews={outlet.reviews} initialReviews={reviews} />
        </div>

        {related.length > 0 && (
          <section aria-labelledby="more-from-outlet-heading">
            <CustomerSectionHeader
              id="more-from-outlet-heading"
              title={t(isVendorScope ? "ui.product.sameVendor" : "ui.activity.moreFromOutlet")}
              action={isVendorScope
                ? <SeeMoreLink href={returnTo !== "/customer" ? returnTo : getVendorHref(outlet.vendorId)} ariaLabel={t("ui.actions.visitVendor")} />
                : <SeeMoreLink href={outletHref} ariaLabel={t("ui.actions.visitOutlet")} />}
            />
            <CustomerCardGrid className="grid-cols-2 gap-x-3.5 gap-y-6 lg:grid-cols-4 lg:gap-x-6 lg:gap-y-7">
              {related.map((product) => (
                <ProductCard
                  key={product.id}
                  showSeller={false}
                  listing={toOutletCatalogueCard(product)}
                  returnTo={returnTo !== "/customer" ? returnTo : getVendorHref(outlet.vendorId)}
                  source={isVendorScope ? "vendor" : undefined}
                />
              ))}
            </CustomerCardGrid>
          </section>
        )}
      </CustomerStack>
    </CustomerPageShell>
  );
}
