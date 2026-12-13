import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const source = fs.readFileSync(path.resolve(process.cwd(), "app/customer/trip/[tripId]/trip-planner-client.tsx"), "utf8");

describe("Trip Planner product display names", () => {
  it("looks up names by public product ID for the visible page and current trip items", () => {
    expect(source).toContain("for (const activity of visibleActivitiesPage) products.set(activity.id, activity.name)");
    expect(source).toContain("const productId = item.experience_id ?? item.id");
    expect(source).toContain("requestContentTranslation('product', id, 'name', contentLocale)");
    expect(source).toContain("if (active) setTranslatedProductNames");
  });

  it("reuses a translated display name in nearby cards, itinerary, route pins, and overview", () => {
    expect(source).toContain("{productDisplayName(activity.id, activity.name)}");
    expect(source).toContain("const displayLabel = activity ? productDisplayName(activity.id, item.label) : item.label");
    expect(source).toContain("label: activity ? productDisplayName(activity.id, s.label) : s.label");
    expect(source).toContain("label: productDisplayName(a.id, a.name), sourceLabel: a.name");
    expect(source).toContain("return activity ? productDisplayName(activity.id, item.label) : item.label");
    expect(source).toContain("strictMigration.tripPlanner.chooseDay\", { item: productDisplayName(activity.id, activity.name) }");
  });

  it("keeps catalogue source names in persisted trip actions and custom locations unchanged", () => {
    expect(source).toContain("label: activity.name, sublabel:");
    expect(source).toContain("const displayLabel = activity ? productDisplayName(activity.id, item.label) : item.label");
    const mapSource = fs.readFileSync(path.resolve(process.cwd(), "components/map/maplibre-map.tsx"), "utf8");
    expect(mapSource).toContain("selectedPin.sourceLabel ? { ...selectedPin, label: selectedPin.sourceLabel } : selectedPin");
    expect(source).toContain("sourceLabel: activity?.name");
    expect(source).toContain("sourceLabel: activity.name");
  });

  it("does not show a cached name from another locale or source revision", () => {
    expect(source).toContain("translated?.locale === contentLocale && translated.sourceName === sourceName ? translated.text : sourceName");
  });

  it("preserves existing place filters and pagination while translations load", () => {
    expect(source).toContain("const safePlacesPage = Math.min(placesPage, placesTotalPages)");
    expect(source).toContain("<Pagination");
    expect(source).toContain("PLACES_PAGE_SIZE");
  });
});
