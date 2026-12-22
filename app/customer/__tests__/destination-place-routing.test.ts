import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const pageSource = readFileSync(
  resolve(process.cwd(), "app/customer/destination/[destinationId]/page.tsx"),
  "utf8",
);

describe("federal territory destination routing", () => {
  it.each(["kuala-lumpur", "putrajaya", "labuan"])(
    "uses the shared place page for %s",
    (slug) => {
      expect(pageSource).toContain("PLACE_FIRST_DESTINATION_SLUGS");
      expect(pageSource).toContain(`"${slug}"`);
    },
  );

  it("redirects place-first destinations before rendering the legacy layout", () => {
    const pageEntryIndex = pageSource.indexOf("export default async function DestinationPage");
    const guardIndex = pageSource.indexOf("if (PLACE_FIRST_DESTINATION_SLUGS.has(destinationId))", pageEntryIndex);
    const dataLoadIndex = pageSource.indexOf("const result = await getDestinationData(destinationId)", pageEntryIndex);

    expect(pageEntryIndex).toBeGreaterThanOrEqual(0);
    expect(guardIndex).toBeGreaterThanOrEqual(0);
    expect(pageSource).toContain("redirect(`/customer/place/${destinationId}`)");
    expect(guardIndex).toBeLessThan(dataLoadIndex);
  });

  it("builds place-first metadata without loading legacy destination products", () => {
    const metadataEntryIndex = pageSource.indexOf("export async function generateMetadata");
    const guardIndex = pageSource.indexOf("if (PLACE_FIRST_DESTINATION_SLUGS.has(destinationId))", metadataEntryIndex);
    const dataLoadIndex = pageSource.indexOf("const result = await getDestinationData(destinationId)", metadataEntryIndex);

    expect(guardIndex).toBeGreaterThanOrEqual(0);
    expect(guardIndex).toBeLessThan(dataLoadIndex);
  });
});
