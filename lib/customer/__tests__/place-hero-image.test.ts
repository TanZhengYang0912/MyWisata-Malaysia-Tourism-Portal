import { describe, expect, it } from "vitest";
import { MALAYSIA_DESTINATIONS } from "@/lib/customer/malaysia-destinations";
import { getPlaceHeroFocusX, getPlaceHeroImage } from "@/lib/customer/place-hero-image";

describe("getPlaceHeroImage", () => {
  it("resolves the curated image for every state destination", () => {
    expect(
      MALAYSIA_DESTINATIONS.every((destination) =>
        Boolean(getPlaceHeroImage({ level: "state", state: destination.state, imageUrl: null })),
      ),
    ).toBe(true);
  });

  it("prefers the landscape hero ahead of a legacy state database image", () => {
    expect(
      getPlaceHeroImage({
        level: "state",
        state: "Kelantan",
        imageUrl: "https://example.com/legacy-kelantan.jpg",
      }),
    ).toContain("/storage/v1/object/public/place-images/malaysia/kelantan-wide.webp");
  });

  it("falls back to the Explore image for a state without a landscape hero", () => {
    expect(getPlaceHeroImage({ level: "state", state: "Putrajaya", imageUrl: null })).toContain(
      "/place-images/malaysia/putrajaya-putra-mosque.webp",
    );
  });

  it("does not apply a broad state image to region or POI pages", () => {
    expect(getPlaceHeroImage({ level: "region", state: "Kedah", imageUrl: null })).toBeNull();
    expect(getPlaceHeroImage({ level: "poi", state: "Kedah", imageUrl: null })).toBeNull();
  });
});

describe("getPlaceHeroFocusX", () => {
  it("uses the curated mobile focus for a state and centres everything else", () => {
    expect(getPlaceHeroFocusX({ level: "state", state: "Kuala Lumpur" })).toBe("70%");
    expect(getPlaceHeroFocusX({ level: "state", state: "Putrajaya" })).toBe("50%");
    expect(getPlaceHeroFocusX({ level: "region", state: "Kuala Lumpur" })).toBe("50%");
  });
});
