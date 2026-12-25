import type { Metadata } from "next";
import { cache } from "react";
import Link from "next/link";
import { BackLink } from "@/components/shared/back-link";
import { notFound, redirect } from "next/navigation";
import { ArrowLeft, MapPin, Search, ShieldCheck } from "lucide-react";
import { createClient } from "@/lib/supabase/server";
import { MALAYSIA_DESTINATIONS } from "@/lib/customer/malaysia-destinations";
import { getPlaceBySlug } from "@/backend/domains/places";
import { getServerTranslation } from "@/lib/i18n/server";
import { localizeMalaysiaDestination, localizeMalaysiaState } from "@/lib/i18n/malaysia-states";
import { Breadcrumbs } from "@/components/shared/breadcrumbs";
import { ProductCard } from "@/components/customer/product-card";
import { SeeMoreLink } from "@/components/customer/see-more-link";
import { CUSTOMER_ROW_CLASS, CustomerSectionHeader } from "@/components/customer/customer-page-shell";
import { getDestinationProductCards } from "@/backend/domains/destination-products";
import { createServiceClient } from "@/lib/supabase/service";
import { getOutletShopHref } from "@/lib/customer/shop-navigation";
import { LocalizedContent } from "@/components/customer/localized-content";

export const dynamic = "force-dynamic";

interface Props {
  params: Promise<{ destinationId: string }>;
}

function slugToState(slug: string): string {
  // "kuala-lumpur" → "Kuala Lumpur", "penang" → "Penang"
  return decodeURIComponent(slug)
    .split("-")
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(" ");
}

function stateToSlug(state: string): string {
  return state.toLowerCase().replace(/\s+/g, "-");
}

const PLACE_FIRST_DESTINATION_SLUGS = new Set(["kuala-lumpur", "putrajaya", "labuan"]);

function getDestinationById(destinationId: string) {
  const stateName = slugToState(destinationId);
  return MALAYSIA_DESTINATIONS.find(
    (d) => stateToSlug(d.state) === destinationId || d.state === stateName
  );
}

const getDestinationData = cache(async (destinationId: string) => {
  const destination = getDestinationById(destinationId);
  if (!destination) return null;

  const db = await createClient();

  // Outlets in this state (via outlet.state field)
  const [{ data: outletRows }, products] = await Promise.all([
    db
      .from("outlets")
      .select(
        "id,name,address,city,state,vendors!outlets_vendor_id_fkey(id,name,logo_url,status)"
      )
      .eq("state", destination.state)
      .eq("status", "active")
      .eq("review_status", "approved")
      .limit(8),
    getDestinationProductCards(destination.state, db, createServiceClient()),
  ]);

  return { destination, outlets: outletRows ?? [], products };
});

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { destinationId } = await params;
  if (PLACE_FIRST_DESTINATION_SLUGS.has(destinationId)) {
    const { t } = await getServerTranslation("customer");
    const destination = getDestinationById(destinationId);
    if (!destination) return { title: t("ui.destination.notFound") };
    const localized = localizeMalaysiaDestination(destination, t);
    return {
      title: t("ui.destination.metaTitle", { state: localized.state }),
      description:
        localized.intro ||
        t("ui.destination.metaDescription", { state: localized.state }),
      openGraph: {
        title: t("ui.destination.metaExploreTitle", { state: localized.state }),
        description: localized.intro,
        images: destination.image ? [{ url: destination.image }] : undefined,
      },
    };
  }

  const result = await getDestinationData(destinationId);
  const { t } = await getServerTranslation("customer");
  if (!result) return { title: t("ui.destination.notFound") };
  const { destination } = result;
  const localized = localizeMalaysiaDestination(destination, t);
  return {
    title: t("ui.destination.metaTitle", { state: localized.state }),
    description:
      localized.intro ||
      t("ui.destination.metaDescription", { state: localized.state }),
    openGraph: {
      title: t("ui.destination.metaExploreTitle", { state: localized.state }),
      description: localized.intro,
      images: destination.image ? [{ url: destination.image }] : undefined,
    },
  };
}

export default async function DestinationPage({ params }: Props) {
  const { destinationId } = await params;
  if (PLACE_FIRST_DESTINATION_SLUGS.has(destinationId)) {
    redirect(`/customer/place/${destinationId}`);
  }

  const result = await getDestinationData(destinationId);
  if (!result) notFound();

  const { destination, outlets, products } = result;
  const { t } = await getServerTranslation("customer");
  const { t: tCommon } = await getServerTranslation("common");
  const localized = localizeMalaysiaDestination(destination, t);

  // D7: a state renders the new place-first page only once it has places rows;
  // every other state falls through to this page unchanged. No flag day.
  const stateSlug = stateToSlug(destination.state);
  if (await getPlaceBySlug(stateSlug)) {
    redirect(`/customer/place/${stateSlug}`);
  }

  return (
    <main className="min-h-screen bg-background">
      <div className={`${CUSTOMER_ROW_CLASS} pb-6`}><Breadcrumbs label={t("ui.place.breadcrumb")} items={[
        { label: t("navigation.home"), href: "/customer" },
        { label: t("navigation.explore"), href: "/customer/explore?tab=destinations" },
        { label: localized.state },
      ]} /></div>
      {/* Hero */}
      <section className="relative isolate overflow-hidden bg-primary/10">
        {destination.image && (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={destination.image}
            alt={localized.state}
            className="absolute inset-0 -z-10 h-full w-full object-cover opacity-40"
          />
        )}
        <div className="absolute inset-0 -z-10 bg-gradient-to-t from-black/70 via-black/30 to-transparent" />
        <div className="mx-auto max-w-7xl px-4 py-16 sm:px-6 sm:py-24">
          <BackLink
            fallbackHref="/customer/explore"
            className="mb-6 inline-flex items-center gap-1.5 text-sm font-semibold text-white/80 hover:text-white"
          >
            <ArrowLeft size={15} />
            {tCommon("actions.back")}
          </BackLink>
          <p className="text-xs font-bold uppercase tracking-[0.2em] text-primary-foreground/60 dark:text-white/60">
            {localized.zone}
          </p>
          <h1 className="mt-2 font-[family-name:var(--font-display)] text-4xl font-black text-white sm:text-6xl">
            {localized.state}
          </h1>
          <p className="mt-3 max-w-2xl text-sm leading-7 text-white/80">{localized.intro}</p>
          <div className="mt-6 flex flex-wrap items-center gap-2">
            {localized.highlights.map((highlight) => (
              <span
                key={highlight}
                className="rounded-full border border-white/30 bg-white/10 dark:bg-card/10 px-3 py-1.5 text-xs font-bold text-white backdrop-blur-sm"
              >
                {highlight}
              </span>
            ))}
          </div>
          <div className="mt-8 flex flex-wrap gap-3">
            <Link
              href={`/customer/explore`}
              className="inline-flex items-center gap-2 rounded-2xl bg-white dark:bg-card px-5 py-3 text-sm font-bold text-primary shadow-sm transition hover:bg-white/90 dark:hover:bg-card/90"
            >
              <MapPin size={15} />
              {t("ui.destination.viewOnMap")}
            </Link>
            <Link
              href={`/customer/explore?tab=experiences&state=${encodeURIComponent(destination.state)}`}
              className="inline-flex items-center gap-2 rounded-2xl border border-white/40 bg-white/10 dark:bg-card/10 px-5 py-3 text-sm font-bold text-white backdrop-blur-sm transition hover:bg-white/20 dark:hover:bg-card/20"
            >
              <Search size={15} />
              {t("ui.destination.findPartners")}
            </Link>
          </div>
        </div>
      </section>

      <div className="mx-auto max-w-7xl px-4 py-10 sm:px-6 space-y-14">
        {/* Popular Experiences */}
        <section>
          <CustomerSectionHeader
            eyebrow={t("ui.destination.thingsToDo")}
            title={t("ui.destination.popularExperiences", { state: localized.state })}
            action={<SeeMoreLink href="/customer/explore" />}
          />
          {products.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-border p-10 text-center text-sm text-muted-foreground">
              {t("ui.destination.noExperiences", { state: localized.state })}
            </div>
          ) : (
            <div className="grid grid-cols-2 gap-x-3.5 gap-y-6 lg:grid-cols-4 lg:gap-x-6 lg:gap-y-7">
              {products.map((product) => <ProductCard key={product.id} listing={product} returnTo={`/customer/destination/${destinationId}`} />)}
            </div>
          )}
        </section>

        {/* Local Outlets & Partners */}
        <section>
          <CustomerSectionHeader
            eyebrow={t("ui.destination.localPartners")}
            title={t("ui.destination.outletsIn", { state: localized.state })}
            action={<SeeMoreLink href={`/customer/explore?tab=experiences&state=${encodeURIComponent(destination.state)}`} ariaLabel={t("ui.destination.allPartners")} />}
          >
            <p className="text-sm text-muted-foreground">
              {t("ui.destination.vendorOutletsDescription")}
            </p>
          </CustomerSectionHeader>
          {outlets.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-border p-10 text-center text-sm text-muted-foreground">
              {t("ui.destination.noVerifiedOutlets", { state: localized.state })}
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
              {outlets.map((outlet) => {
                const vendor = Array.isArray(outlet.vendors) ? outlet.vendors[0] : outlet.vendors;
                return (
                  <Link
                    key={outlet.id}
                    href={getOutletShopHref(outlet.id)}
                    className="group flex items-center gap-3 rounded-2xl border border-border bg-card p-4 shadow-sm transition hover:-translate-y-0.5 hover:border-primary/30 hover:shadow-md"
                  >
                    {vendor?.logo_url ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={vendor.logo_url} alt="" className="h-11 w-11 rounded-xl object-cover shrink-0" />
                    ) : (
                      <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-lg font-black text-primary">
                        {(vendor?.name ?? outlet.name).charAt(0)}
                      </span>
                    )}
                    <div className="min-w-0 break-words whitespace-normal">
                      <p className="break-words whitespace-normal text-sm font-bold text-foreground"><LocalizedContent entityType="outlet" entityId={outlet.id} field="name" sourceText={outlet.name} pollPending /></p>
                      {vendor && (
                        <p className="mt-0.5 break-words whitespace-normal text-xs text-muted-foreground"><LocalizedContent entityType="vendor" entityId={vendor.id} field="name" sourceText={vendor.name} pollPending /></p>
                      )}
                      {vendor?.status === "approved" && (
                        <p className="mt-0.5 flex items-center gap-1 text-[10px] font-bold text-primary">
                          <ShieldCheck size={10} />
                          {t("ui.destination.verified")}
                        </p>
                      )}
                    </div>
                  </Link>
                );
              })}
            </div>
          )}
        </section>

        {/* Other destinations */}
        <section>
          <CustomerSectionHeader title={t("ui.destination.exploreMore")} />
          <div className="flex flex-wrap gap-2">
            {MALAYSIA_DESTINATIONS.filter((d) => d.state !== destination.state)
              .slice(0, 8)
              .map((dest) => (
                <Link
                  key={dest.state}
                  href={`/customer/destination/${stateToSlug(dest.state)}`}
                  className="rounded-full border border-border px-4 py-2 text-sm font-semibold text-foreground transition hover:border-primary/40 hover:text-primary"
                >
                  {localizeMalaysiaState(dest.state, t)}
                </Link>
              ))}
          </div>
        </section>
      </div>
    </main>
  );
}
