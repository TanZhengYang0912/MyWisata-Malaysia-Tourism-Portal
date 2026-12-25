import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const listSource = readFileSync(
  resolve(process.cwd(), "components/customer/vendor-reviews-list.tsx"),
  "utf8",
);
// The panel, rating filters and sort shared by both review lists.
const panelSource = readFileSync(
  resolve(process.cwd(), "components/customer/feedback/feedback-collection.tsx"),
  "utf8",
);
const pageSource = readFileSync(
  resolve(process.cwd(), "app/customer/vendor/[vendorId]/page.tsx"),
  "utf8",
);
// The vendor page's review reads live in the shared public cache.
const cacheSource = readFileSync(resolve(process.cwd(), "lib/cache/catalogue-cache.ts"), "utf8");

describe("vendor reviews list and contract", () => {
  it("renders review cards with star rating, verified badge, and product links", () => {
    expect(listSource).toContain("FeedbackCollection mode=\"reviews\"");
    expect(panelSource).toContain("t(\"ui.reviews.allRatings\")");
    expect(listSource).toContain("t(\"ui.reviews.verifiedPurchase\")");
    expect(listSource).toContain("productHref");
    expect(listSource).toContain("source=vendor");
  });

  it("reads from the given reviews address and returns to the given page", () => {
    expect(listSource).toContain("fetch(`${reviewsUrl}?${params}`");
    expect(listSource).toContain("returnTo=${encodeURIComponent(returnTo)}");
    expect(pageSource).toContain("reviewsUrl={`/api/vendors/${vendor.id}/reviews`}");
  });

  it("integrates VendorReviewsList into the vendor page", () => {
    expect(pageSource).toContain("import { VendorReviewsList");
    expect(pageSource).toContain("<VendorReviewsList");
    expect(pageSource).toContain("initialTranslations={initialReviewTranslations}");
    expect(cacheSource).toContain("getScopedReviewPage('vendor', vendorId");
    expect(pageSource).not.toContain("users(full_name)");
    expect(cacheSource).not.toContain("users(full_name)");
  });
});
