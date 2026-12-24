import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const source = readFileSync(
  resolve(process.cwd(), "app/customer/activity/[id]/activity-detail-client.tsx"),
  "utf8",
);
const reviewsSource = readFileSync(
  resolve(process.cwd(), "components/customer/activity-reviews.tsx"),
  "utf8",
);

describe("activity detail booking layout", () => {
  it("keeps product content and recommendations in natural document flow", () => {
    const wrapper = source.match(/<div className="mx-auto max-w-7xl px-4 pt-6 pb-12[^"]*"/)?.[0] ?? "";
    const grid = source.match(/<div className="grid items-start gap-6[^"]*"/)?.[0] ?? "";
    for (const classes of [wrapper, grid]) {
      expect(classes).not.toBe("");
      expect(classes).not.toMatch(/\bh-\[|lg:h-|lg:overflow-hidden/);
    }
    expect(source.indexOf("<CustomerBackLink")).toBeGreaterThan(-1);
    expect(source.indexOf("<CustomerBackLink")).toBeLessThan(source.indexOf('<section className="min-w-0">'));
    expect(source.indexOf("{relatedProducts.length > 0")).toBeGreaterThan(source.indexOf("<aside>"));
  });
  it("places the shorter hero and content before the desktop booking card inside one grid", () => {
    const gridIndex = source.indexOf('className="grid items-start gap-6');
    const heroIndex = source.indexOf("h-44");
    const sectionIndex = source.indexOf('<section className="min-w-0">');
    const asideIndex = source.indexOf("<aside>");

    expect(gridIndex).toBeGreaterThanOrEqual(0);
    expect(heroIndex).toBeGreaterThan(gridIndex);
    expect(sectionIndex).toBeGreaterThan(heroIndex);
    expect(asideIndex).toBeGreaterThan(sectionIndex);
  });

  it("keeps the mobile fixed add-to-cart action", () => {
    expect(source).toContain("md:hidden");
    expect(source).toContain('t("ui.actions.addToCart")');
  });

  it("provides a safe in-app return path and clear next steps after adding", () => {
    expect(source).toContain("useSearchParams");
    expect(source).toContain("getCustomerReturnPath");
    expect(source).toContain('<CustomerBackLink fallbackHref={returnTo}');
    expect(source).toContain('role="status"');
    expect(source).toContain('t("ui.actions.viewCart")');
    expect(source).toContain('t("ui.actions.continueExploring")');
  });

  it("gives booking controls explicit accessible state", () => {
    expect(source).toContain('aria-pressed={selected}');
    expect(source).toContain('aria-label={t("ui.activityDetail.decreaseQuantity")}');
    expect(source).toContain('aria-label={t("ui.activityDetail.increaseQuantity")}');
  });

  it("pages reviews in place instead of opening a dialog", () => {
    expect(source).toContain("<ActivityReviews");
    expect(reviewsSource).toContain("<Pagination");
    expect(reviewsSource).not.toContain('aria-modal="true"');
  });

  it("moves the Visit vendor action into the booking aside", () => {
    const asideIndex = source.indexOf("<aside className=");
    const visitVendorIndex = source.indexOf('t("ui.actions.visitVendor")');
    expect(visitVendorIndex).toBeGreaterThan(asideIndex);
  });

  it("names the outlet only when the place is not the product itself", () => {
    const namesOutletIndex = source.indexOf("const namesOutlet =");
    const visitOutletIndex = source.indexOf('t("ui.actions.visitOutlet")');
    expect(namesOutletIndex).toBeGreaterThanOrEqual(0);
    expect(source).toContain("isPlaceBound");
    // The outlet name and its link are inside the namesOutlet branch.
    expect(source.indexOf("{namesOutlet && (")).toBeGreaterThan(namesOutletIndex);
    expect(visitOutletIndex).toBeGreaterThan(source.indexOf("{namesOutlet && ("));
  });

  it("reads the price unit from the category instead of hardcoding per person", () => {
    expect(source).not.toContain(">per person<");
    expect(source).toContain("getPriceUnit(activity.categorySlug, t)");
  });

  it("shows a Hidden Gem badge driven by the currently selected outlet", () => {
    expect(source).toContain('selectedOutlet?.badgeSlugs.includes("hidden_gem")');
    expect(source).toContain('t("ui.labels.hiddenGem")');
    expect(source).toContain("getCategoryChips(activity, t, selectedOutlet ?? undefined)");
  });

  it("has no Details/Map toggle or map-only view remnants", () => {
    expect(source).not.toContain('"details", "map"');
    expect(source).not.toContain("MapView");
    expect(source).not.toContain("TRAVEL_MODES");
    expect(source).not.toContain("Add to trip");
    expect(source).not.toContain("useTrip");
  });

  it("renders the category chips as a Details card inside the aside", () => {
    const asideIndex = source.indexOf("<aside className=");
    const detailsCardIndex = source.indexOf('t("ui.labels.details")');
    const chipsIndex = source.indexOf("chips.map");
    expect(detailsCardIndex).toBeGreaterThan(asideIndex);
    expect(chipsIndex).toBeGreaterThan(detailsCardIndex);
  });

  it("evaluates category chips before the empty-activity early return", () => {
    const chipsHookIndex = source.indexOf("const chips = useMemo");
    const emptyActivityGuardIndex = source.indexOf("if (activity === null)");

    expect(chipsHookIndex).toBeGreaterThanOrEqual(0);
    expect(emptyActivityGuardIndex).toBeGreaterThanOrEqual(0);
    expect(chipsHookIndex).toBeLessThan(emptyActivityGuardIndex);
  });
});
