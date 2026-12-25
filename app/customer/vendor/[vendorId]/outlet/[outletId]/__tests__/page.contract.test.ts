import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const pageSource = readFileSync(
  resolve(process.cwd(), "components/outlet/public-outlet-page.tsx"),
  "utf8",
);

describe("customer public outlet media hierarchy", () => {
  it("removes the hero image from the gallery before rendering the public document", () => {
    expect(pageSource).toContain("const availableGallery = gallery.length ? gallery : document.gallery;");
    expect(pageSource).toContain("samplePhotos: availableGallery }).filter((item) => item.url !== heroImageUrl)");
  });

  it("uses one cover rule for the page and its link preview", () => {
    expect(pageSource.match(/selectOutletCover\(/g)).toHaveLength(2);
    expect(pageSource).toContain("images: coverUrl ? [{ url: coverUrl }] : undefined");
  });

  it("recognizes hotel products regardless of the typed PostgREST relation shape", () => {
    expect(pageSource).toContain("relationOne(p.categories)?.slug === STAY_SLUG");
    expect(pageSource).toContain("category: relationOne(product.categories)?.name ?? null");
  });

  it("does not read rating metrics that are no longer shown on public product cards", () => {
    expect(pageSource).not.toContain('from("product_review_metrics")');
    expect(pageSource).not.toContain("metricByProduct");
  });
});
