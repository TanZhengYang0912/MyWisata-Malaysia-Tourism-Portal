import { describe, expect, it } from "vitest";
import {
  destinationHref,
  getVisibleDestinationQueue,
  MALAYSIA_DESTINATIONS,
  rotateDestinationQueue,
  selectListedDestinations,
} from "@/lib/customer/malaysia-destinations";

describe("MALAYSIA_DESTINATIONS", () => {
  it("keeps one unique destination per Malaysian state in the 16-item source of truth", () => {
    expect(MALAYSIA_DESTINATIONS).toHaveLength(16);
    expect(new Set(MALAYSIA_DESTINATIONS.map((destination) => destination.state)).size).toBe(16);
    expect(MALAYSIA_DESTINATIONS.slice(0, 8).map((destination) => destination.state)).toEqual([
      "Kuala Lumpur",
      "Penang",
      "Kedah",
      "Sabah",
      "Melaka",
      "Pahang",
      "Terengganu",
      "Sarawak",
    ]);
    expect(
      MALAYSIA_DESTINATIONS.every((destination) =>
        destination.image.includes("/storage/v1/object/public/place-images/malaysia/"),
      ),
    ).toBe(true);
  });

  it("gives every destination a concise introduction and three highlights", () => {
    for (const destination of MALAYSIA_DESTINATIONS) {
      expect(destination.intro.trim()).not.toBe("");
      expect(destination.highlights).toHaveLength(3);
      expect(destination.highlights.every((item) => item.trim().length > 0)).toBe(true);
    }
  });

  it("builds the destination detail path from each destination state", () => {
    expect(destinationHref("Kuala Lumpur")).toBe("/customer/destination/kuala-lumpur");
    expect(
      MALAYSIA_DESTINATIONS.every((destination) =>
        destinationHref(destination.state) === `/customer/destination/${destination.state.toLowerCase().replace(/\s+/g, "-")}`,
      ),
    ).toBe(true);
  });

  it("gives every state except Putrajaya and Labuan a landscape hero from storage", () => {
    for (const destination of MALAYSIA_DESTINATIONS) {
      if (destination.state === "Putrajaya" || destination.state === "Labuan") {
        expect(destination.heroImage).toBeUndefined();
        continue;
      }
      const slug = destination.state.toLowerCase().replace(/\s+/g, "-");
      expect(destination.heroImage).toContain(`/storage/v1/object/public/place-images/malaysia/${slug}-wide.webp`);
      expect(destination.heroFocusX).toMatch(/^\d{1,3}%$/);
    }
  });
});

describe("getVisibleDestinationQueue", () => {
  it("keeps a fixed set of destination card slots after removing the spotlight card", () => {
    const destinations = [
      { state: "Kuala Lumpur" },
      { state: "Sabah" },
      { state: "Penang" },
      { state: "Johor" },
      { state: "Sarawak" },
      { state: "Kedah" },
    ];

    expect(getVisibleDestinationQueue(destinations, "Kuala Lumpur", 5).map((item) => item.state)).toEqual([
      "Sabah",
      "Penang",
      "Johor",
      "Sarawak",
      "Kedah",
    ]);
  });
});

describe("rotateDestinationQueue", () => {
  it("moves the selected destination to the end", () => {
    expect(rotateDestinationQueue(["Kuala Lumpur", "Sabah", "Penang", "Johor"], 1)).toEqual([
      "Kuala Lumpur",
      "Penang",
      "Johor",
      "Sabah",
    ]);
  });

  it("keeps invalid selections unchanged", () => {
    const items = ["Kuala Lumpur", "Sabah"];
    expect(rotateDestinationQueue(items, -1)).toBe(items);
    expect(rotateDestinationQueue(items, 2)).toBe(items);
  });
});

describe("selectListedDestinations", () => {
  it("keeps listed states in curated order and falls back to every state when nothing matches", () => {
    expect(selectListedDestinations(MALAYSIA_DESTINATIONS)).toHaveLength(16);
    expect(selectListedDestinations(MALAYSIA_DESTINATIONS, ["Sabah", "Penang"]).map((d) => d.state)).toEqual(["Penang", "Sabah"]);
    expect(selectListedDestinations(MALAYSIA_DESTINATIONS, ["Atlantis"])).toHaveLength(16);
    expect(selectListedDestinations(MALAYSIA_DESTINATIONS, [])).toHaveLength(16);
  });
});
