import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const read = (file: string) => {
  const path = resolve(process.cwd(), file);
  return existsSync(path) ? readFileSync(path, "utf8") : "";
};

const mapSource = read("components/demo-map/mylawatan-explore-map.tsx");
const storySource = read("components/demo-map/story-map.tsx");

describe("production Explore MapLibre map", () => {
  it("uses the real external vector map with GeoJSON regions and 3D buildings", () => {
    expect(mapSource).toContain('from "react-map-gl/maplibre"');
    expect(mapSource).toContain("Map as MapLibre,");
    expect(mapSource).toContain("openfreemap");
    expect(mapSource).toContain("malaysia-states.json");
    expect(mapSource).toContain('map.getLayer("building-3d")');
    expect(mapSource).toContain('"fill-extrusion-color"');
    expect(mapSource).toContain("Source");
    expect(mapSource).toContain("Layer");
  });

  it("keeps the selected region transparent enough for 3D buildings to remain visible", () => {
    expect(mapSource).toContain('"fill-opacity": ["case", ["==", ["get", "id"], selectedStateId ?? ""], 0.16, 0.42]');
    expect(mapSource).toContain('"line-color": ["case", ["==", ["get", "id"], selectedStateId ?? ""], "#ffcc00", "#010066"]');
    expect(mapSource).toContain('"fill-extrusion-opacity", 0.86');
  });

  it("removes the Events 2D label and places attribution below the map", () => {
    expect(mapSource).toContain("Explore the map");
    expect(mapSource).not.toContain('t("ui.map.buildings3D"');
    expect(mapSource).not.toContain('t("ui.map.view3D"');
    expect(mapSource).not.toContain("Move3d");
    expect(mapSource).toContain('t("ui.map.attribution")');
    expect(mapSource).toContain('href="https://www.openstreetmap.org/copyright"');
    expect(mapSource.match(/href="https:\/\/www\.openstreetmap\.org\/copyright"/g)).toHaveLength(1);
    expect(mapSource).not.toContain("{!isEventsMap && (");
    expect(mapSource).toContain('className={isEventsMap ? "mt-3 inline-block text-sm leading-5 text-foreground hover:text-primary" : "mt-2 inline-block text-[10px] leading-4 text-muted-foreground hover:text-foreground"}');
    expect(mapSource.indexOf('href="https://www.openstreetmap.org/copyright"')).toBeGreaterThan(mapSource.lastIndexOf("    </div>"));
    expect(mapSource).not.toContain('t("ui.promotionCampaigns.map.flatView")');
    expect(mapSource).not.toContain('className="pointer-events-none absolute right-5 top-5 z-10');
    expect(mapSource).not.toContain('className="absolute bottom-3 right-3 z-10');
    expect(mapSource).toContain('{isEventsMap && <NavigationControl position="bottom-right" showCompass showZoom={false} />}');
    expect(mapSource).not.toContain("Malaysia 3D Atlas");
    expect(mapSource).not.toContain("All states and federal territories");
    expect(mapSource).not.toContain("selected</div>");
  });

  it("keeps the selected map region and detail photo on the same destination record", () => {
    expect(storySource).toContain("MALAYSIA_DESTINATIONS.find");
    expect(storySource).toContain("selectedDestination.image");
    expect(storySource).toContain("localizedDestination.attraction");
    expect(storySource).toContain("<Image");
    expect(storySource).toContain("<MyLawatanExploreMap");
  });

  it("adds restrained depth to the selected destination photo while respecting reduced motion", () => {
    expect(storySource).toContain('data-destination-photo-card');
    expect(storySource).toContain('[perspective:1000px]');
    expect(storySource).toContain('motion-safe:group-hover:-translate-y-1');
    expect(storySource).toContain('motion-safe:group-hover:scale-[1.04]');
    expect(storySource).toContain('motion-reduce:transform-none');
  });

  it("localizes explore basemap labels using the active i18n language", () => {
    expect(mapSource).toContain('from "@/lib/map-locale"');
    expect(mapSource).toContain("resolveMapLocale(i18n?.resolvedLanguage ?? i18n?.language)");
    expect(mapSource).toContain("applyMapLocaleToStyle(");
  });
});
