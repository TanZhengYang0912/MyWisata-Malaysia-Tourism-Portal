import { describe, expect, it } from "vitest";
import enCustomer from "@/app/i18n/locales/en/customer.json";
import msCustomer from "@/app/i18n/locales/ms/customer.json";
import zhCustomer from "@/app/i18n/locales/zh-CN/customer.json";
import { MALAYSIA_DESTINATIONS } from "@/lib/customer/malaysia-destinations";
import {
  getMalaysiaCityTranslationKey,
  getMalaysiaDestinationKey,
  getMalaysiaStateTranslationKey,
  localizeMalaysiaCity,
  localizeMalaysiaDestination,
  localizeMalaysiaLocation,
  localizeMalaysiaState,
} from "../malaysia-states";

function resolveKey(root: Record<string, unknown>, key: string): string {
  let current: unknown = root;
  for (const segment of key.split(".")) {
    if (!current || typeof current !== "object" || !(segment in current)) {
      return key;
    }
    current = (current as Record<string, unknown>)[segment];
  }
  return typeof current === "string" ? current : key;
}

describe("getMalaysiaStateTranslationKey", () => {
  it("maps a known state to its customer translation key", () => {
    expect(getMalaysiaStateTranslationKey("Perak")).toBe("ui.malaysiaStates.perak");
  });

  it("leaves an unknown or absent state as user-authored content", () => {
    expect(getMalaysiaStateTranslationKey("Custom district")).toBeNull();
    expect(getMalaysiaStateTranslationKey(null)).toBeNull();
  });
});

describe("localizeMalaysiaState", () => {
  it("resolves localized state names across zh-CN, ms, and en", () => {
    expect(localizeMalaysiaState("Kuala Lumpur", (key) => resolveKey(zhCustomer, key))).toBe("吉隆坡");
    expect(localizeMalaysiaState("Penang", (key) => resolveKey(zhCustomer, key))).toBe("槟城");
    expect(localizeMalaysiaState("Sabah", (key) => resolveKey(zhCustomer, key))).toBe("沙巴");
    expect(localizeMalaysiaState("Penang", (key) => resolveKey(msCustomer, key))).toBe("Pulau Pinang");
    expect(localizeMalaysiaState("Penang", (key) => resolveKey(enCustomer, key))).toBe("Penang");
  });

  it("falls back to the original state name when t returns the key unchanged or state is unknown", () => {
    expect(localizeMalaysiaState("Penang", (key) => key)).toBe("Penang");
    expect(localizeMalaysiaState("Custom district", (key) => resolveKey(zhCustomer, key))).toBe("Custom district");
    expect(localizeMalaysiaState(null, (key) => resolveKey(zhCustomer, key))).toBe("");
  });
});

describe("localizeMalaysiaDestination", () => {
  it("provides full destination translations across all 16 states in en, ms, and zh-CN", () => {
    for (const destination of MALAYSIA_DESTINATIONS) {
      expect(getMalaysiaDestinationKey(destination.state)).not.toBeNull();

      for (const localeData of [enCustomer, msCustomer, zhCustomer]) {
        const localized = localizeMalaysiaDestination(destination, (key) => resolveKey(localeData, key));
        expect(localized.state.trim().length).toBeGreaterThan(0);
        expect(localized.zone.trim().length).toBeGreaterThan(0);
        expect(localized.attraction.trim().length).toBeGreaterThan(0);
        expect(localized.tagline.trim().length).toBeGreaterThan(0);
        expect(localized.intro.trim().length).toBeGreaterThan(0);
        expect(localized.highlights).toHaveLength(destination.highlights.length);
      }
    }

    const klZh = localizeMalaysiaDestination(MALAYSIA_DESTINATIONS[0], (key) => resolveKey(zhCustomer, key));
    expect(klZh.state).toBe("吉隆坡");
    expect(klZh.attraction).not.toBe(MALAYSIA_DESTINATIONS[0].attraction);
  });
});

describe("localizeMalaysiaCity and localizeMalaysiaLocation", () => {
  it("resolves canonical Malaysian city names across locales and avoids duplicating matching city/state names", () => {
    expect(getMalaysiaCityTranslationKey("George Town")).toBe("ui.malaysiaCities.georgeTown");
    expect(localizeMalaysiaCity("George Town", (key) => resolveKey(zhCustomer, key))).toBe("乔治市");
    expect(localizeMalaysiaCity("Air Itam", (key) => resolveKey(msCustomer, key))).toBe("Air Itam");
    expect(localizeMalaysiaCity("George Town", (key) => resolveKey(enCustomer, key))).toBe("George Town");
    expect(localizeMalaysiaCity("Custom Town", (key) => resolveKey(zhCustomer, key))).toBe("Custom Town");
    expect(localizeMalaysiaLocation("George Town", "Penang", (key) => resolveKey(zhCustomer, key))).toBe("乔治市, 槟城");
    expect(localizeMalaysiaLocation("Melaka", "Melaka", (key) => resolveKey(zhCustomer, key))).toBe("马六甲");
  });
});
