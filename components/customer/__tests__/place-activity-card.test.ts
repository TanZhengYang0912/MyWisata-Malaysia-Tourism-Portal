import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const source = readFileSync(resolve(process.cwd(), "components/customer/place-activity-card.tsx"), "utf8");
const frameSource = readFileSync(resolve(process.cwd(), "components/customer/card-frame.tsx"), "utf8");
const placeActivitySource = readFileSync(resolve(process.cwd(), "components/customer/place-activity-section.tsx"), "utf8");

describe("place activity card", () => {
  it("uses the shared CardFrame place layout: photo 45% and 4:3 from md up, stacked on phones", () => {
    expect(source).toContain('layout="place"');
    expect(frameSource).toContain("md:grid md:grid-cols-[45%_minmax(0,1fr)]");
    expect(frameSource).toContain("aspect-[4/3]");
  });

  it("supports a non-link free or official item without an external destination", () => {
    expect(source).toContain("href?: string");
    expect(frameSource).toContain("{href ? (");
  });

  it("does not render a customer-facing third-party source link", () => {
    expect(source).not.toContain("sourceUrl");
    expect(source).not.toContain('target="_blank"');
  });

  it("shows each item's description on every place card", () => {
    expect(placeActivitySource).toContain("description={product.description}");
  });

  it("drops the Venue Details entry, the relation row and the per-card action buttons", () => {
    expect(placeActivitySource).not.toContain("ui.place.relations");
    expect(placeActivitySource).not.toContain("ui.actions.bookNow");
    expect(source).not.toContain("action?: ReactNode");
  });

  it("translates the description from the field the caller names, defaulting to description", () => {
    expect(source).toContain('descriptionField?: "description" | "tagline" | "intro"');
    expect(source).toContain('field={translation.descriptionField ?? "description"}');
    expect(source).toContain("description?: string");
  });
});
