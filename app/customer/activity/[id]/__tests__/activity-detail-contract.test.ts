import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const clientSource = readFileSync(resolve(process.cwd(), "app/customer/activity/[id]/activity-detail-client.tsx"), "utf8");
const panelSource = readFileSync(resolve(process.cwd(), "app/customer/activity/[id]/purchase-panel.tsx"), "utf8");
const source = clientSource + panelSource;
const gallerySource = readFileSync(resolve(process.cwd(), "app/customer/activity/[id]/product-gallery.tsx"), "utf8");
const pageSource = readFileSync(resolve(process.cwd(), "app/customer/activity/[id]/page.tsx"), "utf8");

describe("activity add-to-cart error handling", () => {
  it("awaits the cart write and handles persistence failures in the UI", () => {
    expect(source).toContain("await addItem(item)");
    expect(source).toContain("await buyNow(item)");
    expect(source).toContain("catch (reason)");
    expect(source).toContain('t("ui.activity.cartError"');
  });
});

describe("place-bound activity presentation", () => {
  it("never offers to buy a place without a provider", () => {
    expect(source).toContain("const publicPlace = placeBound && !vendorBacked;");
    expect(source).toContain("isPlaceBound");
    expect(source).toContain("getActivityCommerceMode");
    expect(source).toContain('t("ui.activity.noVendorBooking")');
    expect(source).toContain('t("ui.product.freeEntry")');
  });
});

describe("vendor-to-outlet commerce boundary", () => {
  it("never blocks purchase behind a separate outlet-selection step", () => {
    expect(source).toContain("getEffectiveOutletCount");
    expect(source).not.toContain("shouldRequireOutletSelection");
    expect(source).not.toContain("outletSelectionRequired");
    expect(source).not.toContain('t("ui.activity.chooseOutletContinue")');
    expect(source).not.toContain('t("ui.labels.priceAvailability")');
    expect(source).toContain("outletChoices.map");
    // The panel returns early for a public place, before quantity, buttons and the phone bar.
    expect(panelSource.indexOf("if (publicPlace) return <>")).toBeLessThan(panelSource.indexOf("data-buy-bar"));
  });

  it("shows each outlet choice's live open status, falling back to the server's closed flag", () => {
    expect(source).toContain("const outletStatus = useOutletOpenStatus();");
    expect(source.match(/<OutletChoiceStatus choice=\{choice\} status=\{outletStatus\} \/>/g)).toHaveLength(1);
    expect(source).not.toContain('{!choice.open && ` · ${t("ui.labels.currentlyClosed")}`}');
  });

  it("preserves an outlet selected by an outlet-originated detail link", () => {
    expect(source).toContain('const requestedOutletId = searchParams.get("outletId");');
    expect(source).toContain("outletChoices.some((choice) => choice.outletId === requestedOutletId)");
  });

  it("reloads server-backed detail data when the customer changes outlet", () => {
    expect(source).toContain("router.replace(buildActivityPath(");
    expect(source).toContain("value={choice.outletId}");
    expect(pageSource).toContain("requestedOutletId");
    expect(pageSource).toContain('key={`${activity?.id ?? id}:${selectedOutletId ?? ""}`}');
  });

  it("keeps slots and stock tied to the exact selected outlet", () => {
    expect(source).toContain("slot.outletId === outletId");
    expect(source).toContain("getSelectedOutletStock(activity, outletId, variantId)");
    expect(source).not.toContain("slot.outletId || slot.outletId === outletId");
  });

  it("keeps related products scoped to the selected outlet, each card pinned to its own outlet offer", () => {
    expect(source).toContain('ui.activity.moreFromOutlet');
    expect(source).toContain("selectedOutlet");
    expect(source).toContain("<ProductCard");
    expect(source).toContain("listing={toOutletCatalogueCard(product)}");
    expect(source).not.toContain("outletId={selectedOutlet.outletId}");
  });

  it("shows operating hours for the selected outlet", () => {
    expect(source).toContain("formatPeriods(getOperatingHoursOnDate(outlet.operatingHours, getMalaysiaDateKey()), getMalaysiaTodayKey()");
    expect(source).toContain(": outlet.hours;");
  });
});

describe("product hero image", () => {
  it("resizes the hero instead of downloading the original, through Supabase's resizer for Storage photos", () => {
    expect(source + gallerySource).not.toContain("<img");
    expect(source).toContain("const heroImage = placeBound ? getPlaceActivityImage(activity) : activity.image;");
    expect(gallerySource).toContain('<Image src={src} alt={alt} fill sizes="(min-width: 640px) 440px, 100vw" loading="eager" fetchPriority="high" unoptimized={!isOptimizableImageUrl(src)} loader={storageImageLoader(src)}');
  });
});

describe("related vendor section", () => {
  it("uses one vendor heading and keeps the vendor link and related product cards", () => {
    expect(source).not.toContain('t("ui.activity.moreFromVendorSubtitle"');
    expect(source).not.toContain('<p className="text-xs font-bold uppercase tracking-[0.18em] text-primary">{t("ui.activity.moreFromVendor")}</p>');
    expect(source).toContain('id="more-from-outlet-heading"');
    expect(source).toContain('title={t(isVendorScope ? "ui.product.sameVendor" : "ui.activity.moreFromOutlet")}');
    expect(source).toContain('t("ui.actions.visitVendor")');
    expect(source).toContain("related.map((product) => (");
    expect(source).toContain("<ProductCard");
  });
});
