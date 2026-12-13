import { describe, expect, it, vi } from "vitest";
import { APP_LOCALES, type AppLocale } from "@/lib/i18n/locale";
import {
  applyMapLocaleToStyle,
  mapTextFieldForLocale,
  resolveMapLocale,
  shouldLocalizeSymbolLayer,
  type LocalizableMapLike,
} from "@/lib/map-locale";

/** Deterministic seeded PRNG (Mulberry32) for reproducible property-based tests. */
function makeRng(seed: number) {
  let state = seed >>> 0;
  return () => {
    state |= 0;
    state = (state + 0x6d2b79f5) | 0;
    let value = Math.imul(state ^ (state >>> 15), 1 | state);
    value = (value + Math.imul(value ^ (value >>> 7), 61 | value)) ^ value;
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

function pick<T>(items: readonly T[], rng: () => number): T {
  return items[Math.floor(rng() * items.length)];
}

describe("map-locale", () => {
  it("normalizes i18n language tags to AppLocale", () => {
    expect(resolveMapLocale("zh-CN")).toBe("zh-CN");
    expect(resolveMapLocale("zh")).toBe("zh-CN");
    expect(resolveMapLocale("ms")).toBe("ms");
    expect(resolveMapLocale("en-MY")).toBe("en");
    expect(resolveMapLocale(undefined)).toBe("en");
  });

  it("builds coalesce expressions favoring the selected language", () => {
    expect(mapTextFieldForLocale("zh-CN")).toEqual([
      "coalesce",
      ["get", "name:zh"],
      ["get", "name:zh-Hans"],
      ["get", "name_en"],
      ["get", "name"],
    ]);
    expect(mapTextFieldForLocale("ms")).toEqual([
      "coalesce",
      ["get", "name:ms"],
      ["get", "name"],
      ["get", "name_en"],
    ]);
    expect(mapTextFieldForLocale("en")).toEqual([
      "coalesce",
      ["get", "name:en"],
      ["get", "name_en"],
      ["get", "name:latin"],
      ["get", "name"],
    ]);
  });

  it("identifies name-bearing symbol layers while excluding road shields, cluster counts, and literal strings", () => {
    const libertyNameExpr = [
      "case",
      ["has", "name:nonlatin"],
      ["concat", ["get", "name:latin"], "\n", ["get", "name:nonlatin"]],
      ["coalesce", ["get", "name_en"], ["get", "name"]],
    ];
    expect(shouldLocalizeSymbolLayer("label_city", libertyNameExpr)).toBe(true);
    expect(shouldLocalizeSymbolLayer("label_city", mapTextFieldForLocale("zh-CN"))).toBe(true);
    expect(shouldLocalizeSymbolLayer("legacy_label", "{name:latin}")).toBe(true);
    expect(shouldLocalizeSymbolLayer("highway-shield-non-us", ["to-string", ["get", "ref"]])).toBe(false);
    expect(shouldLocalizeSymbolLayer("custom-ref-label", ["concat", "name: ", ["get", "ref"]])).toBe(false);
    expect(shouldLocalizeSymbolLayer("cluster-count", ["get", "point_count_abbreviated"])).toBe(false);
    expect(shouldLocalizeSymbolLayer("background", undefined)).toBe(false);
  });

  it("updates only differing name-bearing symbol layers and is a zero-write no-op when already localized", () => {
    const setLayoutProperty = vi.fn();
    const layers = [
      { id: "land", type: "fill" },
      { id: "highway-shield-non-us", type: "symbol" },
      { id: "cluster-count", type: "symbol" },
      { id: "label_city", type: "symbol" },
      { id: "poi_r20", type: "symbol" },
    ];
    const layoutByLayer: Record<string, unknown> = {
      "highway-shield-non-us": ["to-string", ["get", "ref"]],
      "cluster-count": ["get", "point_count_abbreviated"],
      label_city: ["coalesce", ["get", "name_en"], ["get", "name"]],
      poi_r20: mapTextFieldForLocale("zh-CN"),
    };
    const map: LocalizableMapLike = {
      getStyle: () => ({ layers }),
      getLayoutProperty: (layerId, name) =>
        name === "text-field" ? layoutByLayer[layerId] : undefined,
      setLayoutProperty: (layerId, _name, value) => {
        layoutByLayer[layerId] = value;
        setLayoutProperty(layerId, value);
      },
    };

    // poi_r20 already matches zh-CN, so only label_city is updated.
    expect(applyMapLocaleToStyle(map, "zh-CN")).toBe(1);
    expect(setLayoutProperty).toHaveBeenCalledTimes(1);
    expect(setLayoutProperty).toHaveBeenCalledWith("label_city", mapTextFieldForLocale("zh-CN"));

    // Immediate re-invocation (such as from onStyleData) must issue zero writes to avoid infinite loops.
    expect(applyMapLocaleToStyle(map, "zh-CN")).toBe(0);
    expect(setLayoutProperty).toHaveBeenCalledTimes(1);
  });

  it("property: across 300 random language tags, resolveMapLocale always returns a supported AppLocale", () => {
    const rng = makeRng(0x51a70001);
    const prefixes = ["zh", "ZH", "zh-CN", "zh-Hans", "zh-SG", "ms", "MS", "ms-MY", "en", "EN", "en-MY", "en-US", "fr", "ja", "ta", ""];
    const whitespace = ["", " ", "\t"];

    for (let trial = 0; trial < 300; trial += 1) {
      const raw = rng() < 0.1
        ? undefined
        : rng() < 0.1
          ? null
          : `${pick(whitespace, rng)}${pick(prefixes, rng)}${pick(whitespace, rng)}`;
      const resolved = resolveMapLocale(raw);
      expect(APP_LOCALES).toContain(resolved);
      if (raw && raw.trim().toLowerCase().startsWith("zh")) {
        expect(resolved).toBe("zh-CN");
      }
      if (raw && raw.trim().toLowerCase().startsWith("ms")) {
        expect(resolved).toBe("ms");
      }
    }
  });

  it("property: across 300 random layer graphs and locale transitions, localization is idempotent, reversible, and preserves non-name layers", () => {
    const rng = makeRng(0x51a70002);
    const initialNameExpressions = [
      ["case", ["has", "name:nonlatin"], ["concat", ["get", "name:latin"], "\n", ["get", "name:nonlatin"]], ["coalesce", ["get", "name_en"], ["get", "name"]]],
      ["coalesce", ["get", "name_en"], ["get", "name"]],
      ["get", "name"],
      ["get", "name:zh"],
      "{name:latin}",
    ];
    const preservedExpressions = [
      ["to-string", ["get", "ref"]],
      ["get", "point_count_abbreviated"],
      ["concat", "name: ", ["get", "ref"]],
      ["concat", "Route ", ["get", "network"]],
      undefined,
    ];
    const layerTypes = ["symbol", "fill", "line", "circle"] as const;

    for (let trial = 0; trial < 300; trial += 1) {
      const layerCount = 1 + Math.floor(rng() * 14);
      const layers: Array<{ id: string; type: string }> = [];
      const initialLayout = new Map<string, unknown>();
      const liveLayout = new Map<string, unknown>();
      const expectedLocalizableIds = new Set<string>();
      const preservedIds = new Set<string>();

      for (let index = 0; index < layerCount; index += 1) {
        const isClusterCount = index === 0 && rng() < 0.4;
        const id = isClusterCount ? "cluster-count" : `layer-${index}`;
        const type = isClusterCount ? "symbol" : pick(layerTypes, rng);
        const isNameSymbol = type === "symbol" && !isClusterCount && rng() < 0.55;
        const expr = isClusterCount
          ? ["get", "point_count_abbreviated"]
          : isNameSymbol
            ? structuredClone(pick(initialNameExpressions, rng))
            : structuredClone(pick(preservedExpressions, rng));

        layers.push({ id, type });
        initialLayout.set(id, expr);
        liveLayout.set(id, structuredClone(expr));
        if (type === "symbol" && isNameSymbol) expectedLocalizableIds.add(id);
        else preservedIds.add(id);
      }

      let writeCount = 0;
      const map: LocalizableMapLike = {
        getStyle: () => ({ layers }),
        getLayoutProperty: (layerId, name) => (name === "text-field" ? liveLayout.get(layerId) : undefined),
        setLayoutProperty: (layerId, _name, value) => {
          writeCount += 1;
          liveLayout.set(layerId, value);
        },
      };

      const switchCount = 1 + Math.floor(rng() * 6);
      let lastLocale: AppLocale = "en";
      for (let step = 0; step < switchCount; step += 1) {
        const locale = pick(APP_LOCALES, rng);
        lastLocale = locale;
        const updated = applyMapLocaleToStyle(map, locale);
        expect(updated).toBeLessThanOrEqual(expectedLocalizableIds.size);

        // Second call with the same locale must be a strict 0-write no-op (prevents styledata loops).
        const writesBeforeRepeat = writeCount;
        const repeatUpdated = applyMapLocaleToStyle(map, locale);
        expect(repeatUpdated).toBe(0);
        expect(writeCount).toBe(writesBeforeRepeat);
      }

      for (const id of expectedLocalizableIds) {
        expect(liveLayout.get(id)).toEqual(mapTextFieldForLocale(lastLocale));
        expect(shouldLocalizeSymbolLayer(id, liveLayout.get(id))).toBe(true);
      }
      for (const id of preservedIds) {
        expect(liveLayout.get(id)).toEqual(initialLayout.get(id));
      }
    }
  });
});
