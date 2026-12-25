import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { vendorProductDetailHref } from "@/lib/customer/vendor-page";

const pageSource = readFileSync(resolve(process.cwd(), "app/customer/vendor/[vendorId]/page.tsx"), "utf8");
const listingSource = readFileSync(resolve(process.cwd(), "components/customer/shop-products.tsx"), "utf8");
const rowsSource = readFileSync(resolve(process.cwd(), "lib/customer/vendor-page.ts"), "utf8");
const locationSource = readFileSync(resolve(process.cwd(), "components/customer/vendor-location-list.tsx"), "utf8");
// The vendor page's rows are read in the shared public cache.
const cacheSource = readFileSync(resolve(process.cwd(), "lib/cache/catalogue-cache.ts"), "utf8");

describe("customer vendor profile image contract", () => {
  it("passes the vendor id to the events so each product can open the vendor's stall page", () => {
    expect(pageSource).toContain("<VendorEvents events={events} vendorId={vendor.id} locale={locale} />");
    expect(pageSource).toContain("getCachedPublicPromotionCampaignsResult()");
    expect(pageSource).not.toMatch(/\bgetPublicPromotionCampaigns\b/);
  });

  it("uses only the vendor cover for the vendor hero", () => {
    expect(pageSource).toContain("const vendorVisual = getVendorVisual({ name: vendor.name, coverUrl: vendor.cover_url, logoUrl: vendor.logo_url });");
    expect(pageSource).toContain("coverUrl={vendorVisual.coverUrl}");
    expect(pageSource).not.toContain("featuredProducts.find((product) => product.coverUrl)");
  });

  it("keeps outlet identity cards scoped to the outlet page image", () => {
    expect(pageSource).toContain("getVendorVisual");
    expect(pageSource).not.toContain("const outletImages = new Map");
    expect(cacheSource).toContain("outlet_pages(hero_url)");
  });

  it("shows each location as an OutletCard: vendor, outlet, location and open state, no hours or directions", () => {
    const rowSource = locationSource.slice(locationSource.indexOf("export function VendorLocationList"));
    expect(rowSource).toContain("<OutletCard");
    expect(rowSource).toContain("isOperatingHoursOpenNow(location.operatingHours, now)");
    expect(rowSource).not.toContain("formatPeriods");
    expect(rowSource).not.toContain("ui.vendor.directions");
    expect(pageSource).toContain("getCachedOutletRatings(outlets.map((outlet) => outlet.id).sort())");
    expect(cacheSource).toContain("getScopeRatingSummaries('outlet', outletIds, createServiceClient())");
    expect(pageSource).not.toContain("ui.vendor.chooseLocationDescription");
    expect(pageSource).not.toContain("ui.vendor.activeOutletCount");
  });
});
describe("customer vendor commerce boundary", () => {
  it("keeps listing cards focused on product names, prices, and key facts", () => {
    expect(pageSource).not.toContain("id,name,description,product_type");
    expect(cacheSource).not.toContain("id,name,description,product_type");
    expect(pageSource).toContain("imageUrl: product.coverUrl, description: null");
    expect(listingSource).toContain("<ProductCard key={listing.id}");
  });

  it("preserves a single product outlet in the vendor detail link", () => {
    expect(vendorProductDetailHref("p1", "v1", "o1")).toContain("outletId=o1");
    expect(vendorProductDetailHref("p1", "v1")).not.toContain("outletId=");
    expect(pageSource).toContain("listing.map((product) => toVendorCatalogueCard({");
    expect(pageSource).toContain("<ShopProducts listings={listingCards}");
  });

  it("shows every outlet through the shared location list with a link to the outlet", () => {
    expect(pageSource).toContain("<VendorLocationList locations={locations} />");
    expect(pageSource).not.toContain("function LocationCard");
    expect(pageSource).not.toContain("function SingleLocationSummary");
    expect(rowsSource).toContain("href: `/customer/outlets/${outlet.id}`");
  });

  it("keeps the vendor gallery distinct from the cover hero", () => {
    expect(pageSource).toContain("const visibleVendorGallery = vendorGallery.filter((item) => item.url !== vendorVisual.coverUrl);");
    expect(pageSource).toContain("visibleVendorGallery.length > 0");
  });
});

describe("customer vendor page reads", () => {
  it("shares one cached read between the metadata and the page", () => {
    expect(pageSource).toContain("const getVendor = cache(async (vendorId: string) => {");
    expect(pageSource).toContain("await getCachedPublicVendorPage(vendorId)");
    expect(pageSource).not.toContain("createClient");
  });
});

describe("customer vendor server module boundaries", () => {
  it("does not import the outlet block renderer client module", () => {
    expect(pageSource).not.toContain("from '@/components/outlet/outlet-block-renderer'");
  });

  it("passes serializable title props to the localized heading client component", () => {
    expect(pageSource).not.toContain("{({ text, control }) =>");
  });
});

// Order, tabs, facts and what each kind of vendor shows are covered by page.render.test.tsx.
describe("customer vendor page layout", () => {
  it("leaves the only h1 to the shop header, which sits outside the section stack so its tabs can stick", () => {
    expect(pageSource).not.toContain("<h1");
    expect(pageSource.indexOf("<ShopHeader")).toBeLessThan(pageSource.indexOf('<CustomerStack gap="section">'));
  });

  it("offers share and chat only", () => {
    expect(pageSource).toContain('<ShareButton layout="menu" shareType="vendor"');
    expect(pageSource).toContain("<OutletChatButton");
    expect(pageSource).not.toContain("ProductSaveButton");
  });
});
