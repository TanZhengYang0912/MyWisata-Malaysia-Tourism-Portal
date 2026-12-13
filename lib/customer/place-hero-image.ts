import type { Place } from "@/backend/core/types";
import { MALAYSIA_DESTINATIONS } from "@/lib/customer/malaysia-destinations";

function findStateDestination(place: Pick<Place, "level" | "state">) {
  if (place.level !== "state") return undefined;
  return MALAYSIA_DESTINATIONS.find((destination) => destination.state === place.state);
}

/**
 * Resolve a place hero without allowing a broad state image to leak into a
 * region or POI page. State pages prefer the curated landscape hero, then the
 * portrait image shown in Explore, then database imagery.
 */
export function getPlaceHeroImage(
  place: Pick<Place, "level" | "state" | "imageUrl">,
): string | null {
  if (place.level === "state") {
    const destination = findStateDestination(place);
    return destination?.heroImage ?? destination?.image ?? place.imageUrl ?? null;
  }

  return place.imageUrl;
}

/** Mobile horizontal focus for the hero photo, as a CSS percentage. */
export function getPlaceHeroFocusX(place: Pick<Place, "level" | "state">): string {
  return findStateDestination(place)?.heroFocusX ?? "50%";
}
