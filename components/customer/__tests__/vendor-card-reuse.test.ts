import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const sharedCardSource = readFileSync(
  resolve(process.cwd(), "components/customer/vendor-card.tsx"),
  "utf8",
);
// Home dropped its vendor sections (D11); Explore's vendor search uses the shared card instead.
const homeSource = readFileSync(
  resolve(process.cwd(), "app/customer/customer-home-client.tsx"),
  "utf8",
);
const exploreSource = readFileSync(
  resolve(process.cwd(), "app/customer/explore/explore-client.tsx"),
  "utf8",
);
const partnersSource = readFileSync(
  resolve(process.cwd(), "app/customer/search/search-client.tsx"),
  "utf8",
);


describe("customer vendor card reuse", () => {
  it("uses one shared vendor card in Explore and Partners", () => {
    expect(exploreSource).toContain('from "@/components/customer/vendor-card"');
    expect(partnersSource).toContain('from "@/components/customer/vendor-card"');
    expect(exploreSource).toContain("<VendorCard");
    expect(partnersSource).toContain("<VendorCard");
    expect(partnersSource).not.toContain("function VendorDirectoryCard");
  });

  it("keeps featured ranking on Partners but shows no Featured label on the card", () => {
    expect(sharedCardSource).not.toContain("isFeatured");
    expect(sharedCardSource).not.toContain("PhotoCardLabels");
    expect(partnersSource).toContain("featuredVendorIds");
    expect(partnersSource).toContain("rankPartnerDirectory");
  });

  it("uses the shared CardFrame with locations and open state, and no description, distance or drawer", () => {
    expect(sharedCardSource).toContain("<CardFrame");
    expect(sharedCardSource).toContain("<CardLocationStatus");
    expect(sharedCardSource).not.toContain("ExpandCard");
    expect(sharedCardSource).not.toContain("distanceLabel");
    expect(sharedCardSource).not.toContain("description={");
    expect(homeSource).not.toContain("distanceLabel=");
    expect(homeSource).not.toContain("detailsRevealStyle");
    expect(partnersSource).not.toContain("detailsRevealStyle");
  });
});
