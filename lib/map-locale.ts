import type { Map as MapLibreMap } from "maplibre-gl";
import { DEFAULT_LOCALE, isAppLocale, type AppLocale } from "@/lib/i18n/locale";

export type MapNameExpression = ["coalesce", ["get", string], ...Array<["get", string]>];

export type LocalizableMapLike = {
  getStyle: () => { layers?: Array<{ id: string; type: string }> } | undefined;
  getLayoutProperty: (layerId: string, name: "text-field") => unknown;
  setLayoutProperty: (layerId: string, name: "text-field", value: MapNameExpression) => unknown;
};

// Keep MapLibre type compatibility verified at compile time.
export type _MapLibreCompatibilityCheck = MapLibreMap extends LocalizableMapLike ? true : never;

const NON_PLACE_SYMBOL_LAYERS = new Set(["cluster-count"]);

export function resolveMapLocale(language: string | null | undefined): AppLocale {
  if (!language) return DEFAULT_LOCALE;
  if (isAppLocale(language)) return language;
  const normalized = language.trim().toLowerCase();
  if (normalized === "zh" || normalized.startsWith("zh-")) return "zh-CN";
  if (normalized === "ms" || normalized.startsWith("ms-")) return "ms";
  return DEFAULT_LOCALE;
}

export function mapTextFieldForLocale(locale: AppLocale): MapNameExpression {
  if (locale === "zh-CN") {
    return ["coalesce", ["get", "name:zh"], ["get", "name:zh-Hans"], ["get", "name_en"], ["get", "name"]];
  }
  if (locale === "ms") {
    return ["coalesce", ["get", "name:ms"], ["get", "name"], ["get", "name_en"]];
  }
  return ["coalesce", ["get", "name:en"], ["get", "name_en"], ["get", "name:latin"], ["get", "name"]];
}

function isNameProperty(field: unknown): boolean {
  return typeof field === "string"
    && (field === "name" || field.startsWith("name:") || field.startsWith("name_"));
}

function expressionUsesNameField(value: unknown): boolean {
  if (typeof value === "string") {
    return /\{name(?:[:_][^}]*)?\}/.test(value);
  }
  if (!Array.isArray(value) || value.length === 0) {
    return false;
  }
  if (value[0] === "get" && value.length === 2) {
    return isNameProperty(value[1]);
  }
  return value.some(expressionUsesNameField);
}

function areExpressionsEqual(left: unknown, right: unknown): boolean {
  if (Object.is(left, right)) return true;
  if (!Array.isArray(left) || !Array.isArray(right) || left.length !== right.length) return false;
  return left.every((item, index) => areExpressionsEqual(item, right[index]));
}

export function shouldLocalizeSymbolLayer(layerId: string, textField: unknown): boolean {
  if (NON_PLACE_SYMBOL_LAYERS.has(layerId) || textField === undefined || textField === null) {
    return false;
  }
  return expressionUsesNameField(textField);
}

export function applyMapLocaleToStyle(map: LocalizableMapLike, locale: AppLocale): number {
  const layers = map.getStyle()?.layers ?? [];
  const nextTextField = mapTextFieldForLocale(locale);
  let updated = 0;

  for (const layer of layers) {
    if (layer.type !== "symbol") continue;
    const currentTextField = map.getLayoutProperty(layer.id, "text-field");
    if (!shouldLocalizeSymbolLayer(layer.id, currentTextField)) continue;
    if (areExpressionsEqual(currentTextField, nextTextField)) continue;
    map.setLayoutProperty(layer.id, "text-field", nextTextField);
    updated += 1;
  }

  return updated;
}
