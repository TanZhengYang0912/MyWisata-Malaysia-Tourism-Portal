import type { Metadata } from "next";
import Link from "next/link";
import { BackLink } from "@/components/shared/back-link";
import { Breadcrumbs } from "@/components/shared/breadcrumbs";
import { notFound } from "next/navigation";
import { ArrowLeft, Clock, MapPin, ShieldCheck } from "lucide-react";
import { createClient } from "@/lib/supabase/server";
import { getComputedActivity, getBookingSlots, getProductReviews } from "@/backend/domains/catalogue";
import { ActivityReviews } from "@/components/customer/activity-reviews";
import { CustomerSectionHeader } from "@/components/customer/customer-page-shell";
import { ProductChatButton } from "@/components/customer/product-chat-button";
import { LocalizedContent } from "@/components/customer/localized-content";
import { formatMYR } from "@/lib/i18n/format";
import { ExperienceBookingSidebar } from "./experience-booking-sidebar";
import { getRequestLocale, getServerTranslation } from "@/lib/i18n/server";
import { createServiceClient } from "@/lib/supabase/service";
import { resolvePublicContentTranslations } from "@/lib/content-translations/server";
import type { PublicTranslationResult } from "@/lib/content-translations/contract";
import { sourceHash } from "@/lib/recommendations/content-localization";
import { BRAND_NAME } from "@/lib/i18n/invariant-tokens";
import { getVendorHref } from "@/lib/customer/navigation-context";
import { getOutletShopHref } from "@/lib/customer/shop-navigation";
import { localizeMalaysiaLocation } from "@/lib/i18n/malaysia-states";

export const dynamic = "force-dynamic";

interface Props {
  params: Promise<{ experienceId: string }>;
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { experienceId } = await params;
  const db = await createClient();
  const experience = await getComputedActivity(experienceId, undefined, db);
  const { t } = await getServerTranslation("customer");
  if (!experience) return { title: t("ui.experience.notFound") };
  const vendorName = experience.outlet?.vendorName;
  return {
    title: `${experience.name}${vendorName ? ` by ${vendorName}` : ""} — ${BRAND_NAME}`,
    description:
      experience.description ||
      t("ui.experience.metaDescription", { name: experience.name }),
  };
}

export default async function ExperiencePage({ params }: Props) {
  const { experienceId } = await params;
  const db = await createClient();
  const experience = await getComputedActivity(experienceId, undefined, db);
  
  if (!experience) notFound();
  const { t } = await getServerTranslation("customer");
  const { t: tCommon } = await getServerTranslation("common");

  const [slots, reviews, locale] = await Promise.all([
    experience.requiresBooking ? getBookingSlots(experience.id, db) : Promise.resolve([]),
    getProductReviews(experience.id, db, { outletId: experience.outletId }),
    getRequestLocale(),
  ]);

  let initialProductTranslations: PublicTranslationResult[] = [];
  try {
    const translations = await resolvePublicContentTranslations(
      createServiceClient(),
      locale,
      [{ entityType: "product", entityId: experience.id, fields: ["name", "description"] }],
      async () => false,
      { enqueue: false, missingJobIsPending: true },
    );
    initialProductTranslations = translations.map((translation) => {
      const sourceText = translation.field === "name" ? experience.name : experience.description;
      if (translation.sourceHash === sourceHash(sourceText)) return translation;
      return { ...translation, translatedText: null, pending: false, status: "unavailable" };
    });
  } catch {
    // Keep page available when translation cache is unavailable.
  }
  const initialNameTranslation = initialProductTranslations.find((item) => item.field === "name");
  const initialDescriptionTranslation = initialProductTranslations.find((item) => item.field === "description");

  const vendor = {
    id: experience.outlet.vendorId,
    name: experience.outlet.vendorName,
    verified: experience.outlet.verified,
  };
  
  const location = localizeMalaysiaLocation(experience.outlet.city, experience.outlet.state, t) || t("ui.labels.malaysia");

  return (
    <main className="min-h-screen bg-background">
      <div className="mx-auto max-w-7xl px-4 py-8 sm:px-6">
        <Breadcrumbs className="mb-4" label={t("ui.place.breadcrumb")} items={[
          { label: t("navigation.home"), href: "/customer" },
          { label: t("navigation.explore"), href: "/customer/explore?tab=experiences" },
          { label: <LocalizedContent entityType="product" entityId={experience.id} field="name" sourceText={experience.name} initialLocale={locale} initialResult={initialNameTranslation} pollPending /> },
        ]} />
        <BackLink
          fallbackHref="/customer/explore"
          className="mb-6 inline-flex items-center gap-1.5 text-sm font-semibold text-muted-foreground hover:text-primary"
        >
          <ArrowLeft size={15} />
          {tCommon("actions.back")}
        </BackLink>

        <div className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_360px]">
          {/* Main content */}
          <div>
            {/* Cover */}
            <div className="relative aspect-[2] overflow-hidden rounded-3xl bg-primary/10">
              {experience.image ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={experience.image}
                  alt={experience.name}
                  className="absolute inset-0 h-full w-full object-cover"
                />
              ) : (
                <div className="absolute inset-0 flex items-center justify-center bg-gradient-to-br from-primary/20 to-primary/5">
                  <span className="text-4xl font-black text-primary/30">
                    {experience.name.charAt(0)}
                  </span>
                </div>
              )}
            </div>

            {/* Title block */}
            <div className="mt-6">
              {experience.category && (
                <p className="text-xs font-bold uppercase tracking-[0.2em] text-primary">
                  {experience.category}
                </p>
              )}
              <h1 className="mt-2 font-[family-name:var(--font-display)] text-3xl font-bold text-foreground sm:text-4xl">
                <LocalizedContent
                  entityType="product"
                  entityId={experience.id}
                  field="name"
                  sourceText={experience.name}
                  initialLocale={locale}
                  initialResult={initialNameTranslation}
                  pollPending
                />
              </h1>
              <div className="mt-3 flex flex-wrap items-center gap-3 text-sm text-muted-foreground">
                <span className="inline-flex items-center gap-1.5">
                  <MapPin size={14} className="text-primary" />
                  {location}
                </span>
                {experience.requiresBooking && (
                  <span className="inline-flex items-center gap-1.5 rounded-full bg-primary/10 px-2.5 py-1 text-xs font-semibold text-primary">
                    <Clock size={12} />
                    {t("ui.experience.bookable")}
                  </span>
                )}
              </div>
            </div>

            {/* Description */}
            {experience.description && (
              <section className="mt-8">
                <h2 className="text-base font-bold text-foreground">
                  {t("ui.experience.about")}
                </h2>
                <p className="mt-3 text-sm leading-7 text-muted-foreground whitespace-pre-wrap">
                  <LocalizedContent
                    entityType="product"
                    entityId={experience.id}
                    field="description"
                    sourceText={experience.description}
                    initialLocale={locale}
                    initialResult={initialDescriptionTranslation}
                    requireTranslation
                    pollPending
                  />
                </p>
              </section>
            )}

            {/* Things to Know / Cancellation Policy */}
            <section className="mt-8">
              <h2 className="text-base font-bold text-foreground">{t("ui.experience.thingsToKnow")}</h2>
              <div className="mt-4 grid gap-4 sm:grid-cols-2">
                <div className="rounded-xl border border-border p-4">
                  <h3 className="font-semibold text-foreground">{t("ui.experience.cancellationPolicy")}</h3>
                  <p className="mt-1 text-sm text-muted-foreground">
                    {t("ui.experience.freeCancellation")}
                  </p>
                </div>
                <div className="rounded-xl border border-border p-4">
                  <h3 className="font-semibold text-foreground">{t("ui.experience.whatToBring")}</h3>
                  <p className="mt-1 text-sm text-muted-foreground">
                    {t("ui.experience.bringDescription")}
                  </p>
                </div>
              </div>
            </section>

            {/* Vendor */}
            {vendor.id && (
              <section className="mt-8 rounded-2xl border border-border p-5">
                <p className="text-xs font-bold uppercase tracking-[0.16em] text-muted-foreground">
                  {t("ui.experience.providedBy")}
                </p>
                <Link
                  href={getVendorHref(vendor.id)}
                  className="mt-3 flex items-center gap-3 hover:opacity-80"
                >
                  <span className="flex h-12 w-12 items-center justify-center rounded-xl bg-primary/10 text-lg font-bold text-primary">
                    {vendor.name?.charAt(0) || "V"}
                  </span>
                  <div>
                    <p className="font-bold text-foreground">{vendor.name ? <LocalizedContent entityType="vendor" entityId={vendor.id} field="name" sourceText={vendor.name} pollPending /> : t("ui.experience.verifiedVendorFallback")}</p>
                    {vendor.verified && (
                      <p className="mt-0.5 flex items-center gap-1 text-xs text-primary">
                        <ShieldCheck size={12} />
                        {t("ui.experience.verifiedVendor")}
                      </p>
                    )}
                  </div>
                </Link>
                <div className="mt-3">
                  <ProductChatButton
                    outletId={experience.outletId}
                    product={{ id: experience.id, name: experience.name, priceLabel: formatMYR(experience.price), imageUrl: experience.image ?? null }}
                  />
                </div>
              </section>
            )}

            {/* Outlet */}
            <section className="mt-4 rounded-2xl border border-border p-5">
              <p className="text-xs font-bold uppercase tracking-[0.16em] text-muted-foreground">
                {t("ui.experience.location")}
              </p>
              <Link
                href={getOutletShopHref(experience.outletId)}
                className="mt-2 block hover:opacity-80"
              >
                <p className="font-semibold text-foreground"><LocalizedContent entityType="outlet" entityId={experience.outletId} field="name" sourceText={experience.outlet.name} pollPending /></p>
                <p className="mt-0.5 text-xs text-muted-foreground">
                  {localizeMalaysiaLocation(experience.outlet.city, experience.outlet.state, t)}
                </p>
              </Link>
            </section>
            
            {/* Reviews Section */}
            <section className="mt-10">
              <CustomerSectionHeader title={t("ui.experience.guestReviews")} />
              <ActivityReviews 
                productId={experience.id} 
                rating={experience.rating} 
                totalReviews={experience.reviews} 
                initialReviews={reviews} 
              />
            </section>
          </div>

          <ExperienceBookingSidebar 
            experience={experience} 
            slots={slots} 
            outletId={experience.outletId} 
          />
        </div>
      </div>
    </main>
  );
}
