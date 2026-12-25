import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const read = (file: string) => readFileSync(resolve(process.cwd(), file), "utf8");

// Product, vendor and event-partner cards sit two per row on phones (owner decision 2026-10-26).
const CARD_GRIDS: Array<[file: string, grids: string[]]> = [
  // Home's rows are card carousels, which page two cards at a time on phones (approved B2 Home, 2026-12-17).
  ["app/customer/customer-home-client.tsx", ["<CardCarousel "]],
  ["app/customer/explore/explore-client.tsx", ['<CustomerCardGrid className="grid-cols-2 gap-x-3.5 gap-y-6 lg:grid-cols-3 lg:gap-x-6 lg:gap-y-7 xl:grid-cols-4">']],
  ["app/customer/activity/[id]/activity-detail-client.tsx", ['<CustomerCardGrid className="grid-cols-2 gap-x-3.5 gap-y-6 lg:grid-cols-4 lg:gap-x-6 lg:gap-y-7">']],
  ["app/customer/search/search-client.tsx", ["grid items-stretch grid-cols-2 gap-x-3.5 gap-y-6 lg:grid-cols-4 lg:gap-x-6 lg:gap-y-7"]],
  // The Home event-partner row is a card carousel, which pages two cards at a time on phones (.mw-card-carousel).
  ["components/customer/event-partners-section.tsx", ["<CardCarousel "]],
];

describe("mobile card grids", () => {
  it.each(CARD_GRIDS)("lays out cards two per row on phones in %s", (file, grids) => {
    const source = read(file);
    for (const grid of grids) expect(source).toContain(grid);
    // No card grid may fall back to a single column on phones.
    expect(source).not.toMatch(/grid grid-cols-1[^"]*sm:grid-cols-2/);
    expect(source).not.toMatch(/className="(?:mt-5 )?grid (?:items-stretch )?gap-\d+ sm:grid-cols-2/);
  });
});
