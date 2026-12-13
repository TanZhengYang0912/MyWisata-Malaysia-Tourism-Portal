import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const pageSource = readFileSync(
  resolve(process.cwd(), "app/customer/place/[slug]/page.tsx"),
  "utf8",
);

describe("place page layout and copy", () => {
  it("matches the sticky nav's container width", () => {
    expect(pageSource).toContain("mx-auto max-w-7xl px-4 py-6 sm:px-6");
    expect(pageSource).not.toContain("max-w-6xl");
  });

  it("uses the shared activity section for place experiences", () => {
    expect(pageSource).toContain("PlaceActivitySection");
    expect(pageSource).toContain("products.length > 0 ?");
  });

  it("renders verified public access without turning it into a vendor product", () => {
    expect(pageSource).toContain("getPlaceAccesses");
    expect(pageSource).toContain("getPlaceInformationalActivities");
    expect(pageSource).toContain("PlaceAccessSection");
    expect(pageSource).toContain("PlaceInformationalActivitySection");
    expect(pageSource).toContain("accesses.length > 0 || informationalActivities.length > 0 || products.length > 0");
    expect(pageSource).not.toContain("imageUrl={place.imageUrl}");
  });

  it("keeps verification sources internal instead of linking customers away", () => {
    const accessSource = readFileSync(resolve(process.cwd(), "components/customer/place-access-section.tsx"), "utf8");
    expect(accessSource).toContain("access.sourceTitle");
    expect(accessSource).not.toContain("href={access.sourceUrl}");
    expect(accessSource).not.toContain('target="_blank"');
  });

  it("uses each free activity's own image instead of repeating the place hero", () => {
    const accessSource = readFileSync(resolve(process.cwd(), "components/customer/place-access-section.tsx"), "utf8");
    expect(accessSource).toContain('from "@/components/customer/place-activity-card"');
    expect(accessSource).toContain("<PlaceActivityCard");
    expect(accessSource).toContain("imageUrl={access.imageUrl}");
    expect(accessSource).not.toContain("imageUrl={place.imageUrl}");
    expect(accessSource).toContain("description={access.description}");
  });

  it("singularises the activity and vendor counts", () => {
    const activitySource = readFileSync(resolve(process.cwd(), "components/customer/place-activity-section.tsx"), "utf8");
    expect(activitySource).toContain('from "@/components/customer/place-activity-card"');
    expect(activitySource).toContain("<PlaceActivityCard");
    expect(activitySource).toContain('t("ui.place.activityCount"');
    expect(activitySource).toContain("count: products.length");
    expect(activitySource).toContain('t("ui.place.vendorCount"');
    expect(activitySource).toContain("count: providerCount");
  });

  it("uses localised labels for every activity filter instead of rendering translation keys", () => {
    const activitySource = readFileSync(resolve(process.cwd(), "components/customer/place-activity-section.tsx"), "utf8");
    expect(activitySource).toContain('key: "ui.placeActivity.filters.all"');
    expect(activitySource).toContain('key: "ui.placeActivity.filters.guideService"');
    expect(activitySource).not.toContain("fallback:");
  });

  it("uses customer-facing access copy, omits empty operator metadata, and keeps a compact hero", () => {
    // Entry wording matches the place cards: not specified / free / reference price.
    expect(pageSource).toContain('t("ui.place.entryNotSpecified")');
    expect(pageSource).toContain('<ReferencePrice amountMYR={place.entryFee} /> {t("ui.place.referenceEntry")}');
    expect(pageSource).not.toContain('t("ui.place.noGate")');
    expect(pageSource).not.toContain('t("ui.place.entryFee"');
    expect(pageSource).toContain("{operator &&");
    expect(pageSource).not.toContain('t("ui.place.noOperator")');
    expect(pageSource).toContain("absolute inset-0 h-full w-full object-cover");
    expect(pageSource).toContain("min-h-[330px]");
  });

  it("gives state and region pages the landscape hero and keeps the old hero for POIs", () => {
    const heroCss = readFileSync(
      resolve(process.cwd(), "app/customer/place/[slug]/place-area-hero.module.css"),
      "utf8",
    );
    expect(pageSource).toContain("<PlaceAreaHero");
    expect(pageSource).toContain('place.level === "poi" ?');
    expect(heroCss).toContain("prefers-reduced-motion");
    expect(heroCss).toContain("var(--hero-focus-x");
  });

  it("localizes known state labels without a public operator fallback", () => {
    expect(pageSource).toContain("getMalaysiaStateTranslationKey");
    expect(pageSource).not.toContain("noOperator");
    expect(pageSource).not.toContain('?? "Open destination"');
  });
});

describe("place page discovery controls", () => {
  it("uses explicit all, bookable, and free-entry filters with visible actions", () => {
    const listSource = readFileSync(resolve(process.cwd(), "components/customer/place-list.tsx"), "utf8");
    const cardSource = readFileSync(resolve(process.cwd(), "components/customer/place-card.tsx"), "utf8");
    expect(listSource).toContain('useState<PlaceAvailabilityFilter>("all")');
    expect(listSource).toContain('ui.place.filterAvailabilityLabel');
    expect(listSource).toContain('t("ui.place.allAreas"');
    expect(listSource).toContain('className="mt-14"');
    expect(listSource).toContain("mt-6 rounded-2xl");
    expect(listSource).toContain("mt-6 grid grid-cols-1 items-start gap-6 lg:grid-cols-2");
    // A POI is one whole-card link on the shared place card: no View Details / Choose Options buttons.
    expect(cardSource).toContain("<PlaceActivityCard");
    expect(cardSource).toContain("href={`/customer/place/${place.slug}`}");
    expect(cardSource).not.toContain('t("ui.outletMenu.chooseOptions"');
    expect(cardSource).not.toContain('t("ui.actions.viewDetails")');
    expect(cardSource).not.toContain("productCount === 0");
    expect(pageSource).toContain('<CustomerSectionHeader title={t("ui.place.placesToVisit", { count: bookableChildren.length })} />\n          <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-2">');
  });

  it("lists only bookable places on state and region pages, with an empty line otherwise", () => {
    expect(pageSource).toContain("keepBookablePlaces(");
    expect(pageSource).toContain('t("ui.place.noBookablePlaces")');
    const regionFilterAt = pageSource.indexOf("regionGroups.filter(");
    expect(regionFilterAt).toBeGreaterThan(-1);
    expect(regionFilterAt).toBeLessThan(pageSource.indexOf("regions={"));
  });
});

describe("place page nearby-business filtering", () => {
  it("drops the operating vendor's own outlets from the nearby list", () => {
    expect(pageSource).toContain("place.managedByVendorId");
    expect(pageSource).toContain("entry.outlet.vendorId !== place.managedByVendorId");
    expect(pageSource).toContain("outlets={nearbyBusinesses}");
  });
});
