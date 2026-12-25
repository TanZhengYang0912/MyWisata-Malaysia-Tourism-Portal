import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const read = (file: string) => readFileSync(resolve(process.cwd(), "app/customer/activity/[id]", file), "utf8");
const source = read("activity-detail-client.tsx");
const panelSource = read("purchase-panel.tsx");
const reviewsSource = readFileSync(
  resolve(process.cwd(), "components/customer/activity-reviews.tsx"),
  "utf8",
);

describe("activity detail booking layout", () => {
  it("orders the page as trail, purchase panel, vendor, description, specifications, reviews, related products", () => {
    const order = ["<Breadcrumbs", "<ProductGallery", "<PurchasePanel", 'id="product-vendor"', 'id="product-description"', 'id="product-specifications"', "<ActivityReviews", 'id="more-from-outlet-heading"'].map((part) => source.indexOf(part));
    expect(order).not.toContain(-1);
    expect(order).toEqual([...order].sort((a, b) => a - b));
  });

  it("keeps the trail 24px above the purchase panel and every section 48px apart", () => {
    const stack = source.indexOf('<CustomerStack gap="section">');
    expect(source.indexOf("<Breadcrumbs")).toBeLessThan(stack);
    expect(stack).toBeLessThan(source.indexOf("<ProductGallery"));
    expect(source.slice(source.indexOf('id="more-from-outlet-heading"'))).toMatch(/<\/section>\s*\)}\s*<\/CustomerStack>\s*<\/CustomerPageShell>/);
    expect(source).not.toContain('className="pt-6"');
  });

  it("keeps everything in document flow: nothing sticky, nothing with its own scroll", () => {
    expect(source + panelSource).not.toMatch(/\bsticky\b|\bh-\[|lg:overflow-hidden/);
    expect(source).not.toContain("CustomerBackLink");
  });

  it("pins the one pair of buy buttons to the bottom on phones only", () => {
    expect(panelSource).toContain("max-md:fixed max-md:inset-x-0 max-md:bottom-0");
    expect(panelSource.match(/t\("ui\.actions\.addToCart"\)/g)).toHaveLength(1);
    expect(panelSource.match(/t\("ui\.actions\.buyNow"\)/g)).toHaveLength(1);
  });

  it("provides a safe in-app return path and clear next steps after adding", () => {
    expect(source).toContain("useSearchParams");
    expect(source).toContain("getCustomerReturnPath");
    expect(panelSource).toContain('role="status"');
    expect(panelSource).toContain('t("ui.actions.viewCart")');
    expect(panelSource).toContain('<Link href={returnTo}');
    expect(panelSource).toContain('t("ui.actions.continueExploring")');
  });

  it("gives booking controls explicit accessible state", () => {
    expect(panelSource).toContain('aria-pressed={variant.id === variantId}');
    expect(panelSource).toContain('aria-label={t("ui.activityDetail.decreaseQuantity")}');
    expect(panelSource).toContain('aria-label={t("ui.activityDetail.increaseQuantity")}');
  });

  it("pages reviews in place instead of opening a dialog", () => {
    expect(source).toContain("<ActivityReviews");
    expect(reviewsSource).toContain("<Pagination");
    expect(reviewsSource).not.toContain('aria-modal="true"');
  });

  it("leaves the slot picker to the booking panel and keeps the slot the cart needs", () => {
    expect(panelSource).toContain("<BookingPanel");
    expect(panelSource).not.toContain("groupBookingSlotsByDate");
    expect(panelSource).toContain("slotId: slotId || undefined");
  });

  it("shows a Hidden Gem badge driven by the currently selected outlet", () => {
    expect(source).toContain('outlet.badgeSlugs.includes("hidden_gem")');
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

  it("evaluates category chips before the empty-activity early return", () => {
    const chipsHookIndex = source.indexOf("const chips = useMemo");
    const emptyActivityGuardIndex = source.indexOf("if (activity === null)");

    expect(chipsHookIndex).toBeGreaterThanOrEqual(0);
    expect(emptyActivityGuardIndex).toBeGreaterThanOrEqual(0);
    expect(chipsHookIndex).toBeLessThan(emptyActivityGuardIndex);
  });
});
