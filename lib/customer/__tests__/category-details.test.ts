import { describe, expect, it } from "vitest";
import { CATEGORY_DETAILS, PLACE_BOUND_TYPES, getActivityCommerceMode, getActivityDiscoveryMode, getCategoryChips, getOutletTaxonomyLabels, getPriceUnit, isPlaceBound } from "@/lib/customer/category-details";
import type { ComputedActivity } from "@/backend/core/types";

// Phase 1 taxonomy: 4 top-level categories.slug values — see
// supabase migration 20260720000000_taxonomy_v2 / categories table.
const REAL_CATEGORY_SLUGS = ["food", "activity", "accommodation", "retail"];

function makeActivity(overrides: Partial<ComputedActivity> = {}): ComputedActivity {
  return {
    id: "a1", outletId: "o1", name: "Test", category: "Activity", description: "",
    image: "", price: 10, rating: 4.5, reviews: 3, duration: "", requiresBooking: false,
    variants: [], categorySlug: "activity", typeSlugs: ["nature"], attributes: {},
    outlet: {
      id: "o1", vendorId: "v1", vendorName: "Explore Outdoors Malaysia", name: "Outlet", category: "Activity", state: "Penang", city: "Georgetown",
      address: "", lat: 5.4, lng: 100.3, hours: "09:00 - 18:00", phone: "+60123456789",
      verified: true, open: true, rating: 4.5, reviews: 3,
    },
    ...overrides,
  };
}

describe("CATEGORY_DETAILS", () => {
  it("every key maps to a real categories.slug", () => {
    for (const slug of Object.keys(CATEGORY_DETAILS)) {
      expect(REAL_CATEGORY_SLUGS).toContain(slug);
    }
  });

  it("every category has unique field keys", () => {
    for (const [slug, detail] of Object.entries(CATEGORY_DETAILS)) {
      const keys = detail.fields.map((f) => f.key);
      expect(new Set(keys).size, `duplicate field key in "${slug}"`).toBe(keys.length);
    }
  });

  it("every category is configured with its own types and fields (all 4)", () => {
    for (const slug of REAL_CATEGORY_SLUGS) {
      expect(CATEGORY_DETAILS[slug], `missing config for "${slug}"`).toBeDefined();
      expect(CATEGORY_DETAILS[slug].fields.length).toBeGreaterThan(0);
      expect(CATEGORY_DETAILS[slug].types.length).toBeGreaterThan(0);
    }
  });

  it("every type slug has a unique slug within its category", () => {
    for (const [slug, detail] of Object.entries(CATEGORY_DETAILS)) {
      const typeSlugs = detail.types.map((t) => t.slug);
      expect(new Set(typeSlugs).size, `duplicate type slug in "${slug}"`).toBe(typeSlugs.length);
    }
  });
});

describe("getCategoryChips", () => {
  it("skips fields with no value instead of rendering empty chips", () => {
    const chips = getCategoryChips(makeActivity({ attributes: {} }));
    expect(chips.some((c) => c.label === "Difficulty")).toBe(false);
  });

  it("renders configured attribute fields with units and list join", () => {
    const chips = getCategoryChips(makeActivity({
      attributes: { difficulty: "Moderate", distanceKm: 8.5, whatToBring: ["Water", "Shoes"] },
    }));
    expect(chips.find((c) => c.label === "Difficulty")?.value).toBe("Moderate");
    expect(chips.find((c) => c.label === "Trail Distance")?.value).toBe("8.5 km");
    expect(chips.find((c) => c.label === "What to Bring")?.value).toBe("Water · Shoes");
  });

  it("gives every chip its own key, so a page can leave out rows it already shows", () => {
    const chips = getCategoryChips(makeActivity({ tags: ["a"], typeSlugs: ["nature"], attributes: { difficulty: "Easy" }, outlet: { ...makeActivity().outlet, address: "1 Jalan Satu", phone: "+60 1" } }));
    expect(chips.map((chip) => chip.key)).toEqual(expect.arrayContaining(["_address", "_type", "_contact", "difficulty"]));
    expect(new Set(chips.map((chip) => chip.key)).size).toBe(chips.length);
  });

  it("falls back to the generic set for an unconfigured category", () => {
    const chips = getCategoryChips(makeActivity({ categorySlug: "some-future-category", typeSlugs: undefined, attributes: {} }));
    expect(chips.map((c) => c.label)).toEqual(expect.arrayContaining(["Hours", "Contact"]));
  });

  it("renders a Type chip resolving type_slugs to their category label", () => {
    const chips = getCategoryChips(makeActivity({ categorySlug: "food", typeSlugs: ["chinese"], attributes: {} }));
    expect(chips.find((c) => c.label === "Type")?.value).toBe("Chinese");
  });

  it("renders a Good For chip from the selected outlet, but not legacy product badge fields", () => {
    const activity = makeActivity({ isFamilyFriendly: true, isCoupleFriendly: true, isHiddenGem: true, typeSlugs: undefined });
    const chips = getCategoryChips(activity, undefined, {
      badgeSlugs: ["family_friendly", "couple_friendly", "hidden_gem"],
      accommodationTypeSlugs: [],
    });
    expect(chips.find((c) => c.label === "Good For")?.value).toBe("Family Friendly · Couple Friendly");
  });

  it("omits the Good For chip when no badge is set", () => {
    const chips = getCategoryChips(makeActivity({ isFamilyFriendly: true, isCoupleFriendly: true, typeSlugs: undefined }), undefined, {
      badgeSlugs: [],
      accommodationTypeSlugs: [],
    });
    expect(chips.some((c) => c.label === "Good For")).toBe(false);
  });

  it("renders accommodation property types from the selected outlet", () => {
    const chips = getCategoryChips(makeActivity({ categorySlug: "accommodation", typeSlugs: ["nature"], attributes: {} }), undefined, {
      badgeSlugs: [],
      accommodationTypeSlugs: ["boutique", "resort"],
    });
    expect(chips.find((chip) => chip.label === "Property type")?.value).toBe("Boutique · Resort");
  });

  it("leaves structured hours to the header summary except on public places", () => {
    const operatingHours = { sun: { closed: false, periods: [{ open: "09:00", close: "18:00" }] } } as unknown as ComputedActivity["outlet"]["operatingHours"];
    const withHours = makeActivity({ categorySlug: "food", outlet: { ...makeActivity().outlet, operatingHours } });
    expect(getCategoryChips(withHours).find((c) => c.label === "Hours")).toBeUndefined();
    const publicPlace = makeActivity({ typeSlugs: [PLACE_BOUND_TYPES[0]], price: 0, outlet: { ...makeActivity().outlet, operatingHours } });
    expect(getCategoryChips(publicPlace).find((c) => c.label === "Hours")?.value).toBe("09:00 - 18:00");
  });

  it("still renders Food's baseline chips (hours/tags/contact)", () => {
    const chips = getCategoryChips(makeActivity({
      categorySlug: "food",
      typeSlugs: undefined,
      tags: ["halal", "spicy"],
      outlet: { ...makeActivity().outlet, hours: "10:00 - 22:00", phone: "+60111222333" },
    }));
    expect(chips.find((c) => c.label === "Hours")?.value).toBe("10:00 - 22:00");
    expect(chips.find((c) => c.label === "Tags")?.value).toBe("halal · spicy");
    expect(chips.find((c) => c.label === "Contact")).toMatchObject({ value: "+60111222333", href: "tel:+60111222333" });
  });

  it("localizes fixed labels while preserving unknown database type values", () => {
    const translate = (key: string) => ({
      "strictMigration.activityDetail.fields.type": "类型",
      "strictMigration.activityDetail.types.chinese": "中式",
    })[key] ?? key;
    const chips = getCategoryChips(makeActivity({ categorySlug: "food", typeSlugs: ["chinese", "vendor-special"], attributes: {} }), translate);
    expect(chips.find((chip) => chip.label === "类型")?.value).toBe("中式 · vendor-special");
  });
});

describe("getOutletTaxonomyLabels", () => {
  it("localizes only approved outlet badges and accommodation property types", () => {
    const labels = getOutletTaxonomyLabels({
      badgeSlugs: ["hidden_gem", "family_friendly", "unknown"],
      accommodationTypeSlugs: ["boutique", "invalid"],
    }, (key) => ({
      "ui.labels.hiddenGem": "Hidden Gem",
      "strictMigration.activityDetail.familyFriendly": "Family Friendly",
      "strictMigration.activityDetail.types.boutique": "Boutique",
    })[key] ?? key);

    expect(labels).toEqual([
      { slug: "hidden_gem", kind: "badge", label: "Hidden Gem" },
      { slug: "family_friendly", kind: "badge", label: "Family Friendly" },
      { slug: "property:boutique", kind: "propertyType", label: "Boutique" },
    ]);
  });

  it("uses the managed names, including badges added later", () => {
    const badgeLabels = { late_night: "Late Night", family_friendly: "Good for Families" };
    expect(getOutletTaxonomyLabels({ badgeSlugs: ["late_night", "family_friendly"], badgeLabels }).map((item) => item.label)).toEqual(["Late Night", "Good for Families"]);
    const chips = getCategoryChips(makeActivity(), undefined, { badgeSlugs: ["late_night", "family_friendly"], accommodationTypeSlugs: [], badgeLabels });
    expect(chips.find((chip) => chip.key === "_goodFor")?.value).toBe("Good for Families");
  });
});

describe("isPlaceBound", () => {
  it.each(PLACE_BOUND_TYPES)("is true for the place-bound type %s", (slug) => {
    expect(isPlaceBound({ typeSlugs: [slug] })).toBe(true);
  });

  it("is false for types where the branch is the product", () => {
    expect(isPlaceBound({ typeSlugs: ["nightlife"] })).toBe(false);
    expect(isPlaceBound({ typeSlugs: ["wellness"] })).toBe(false);
  });

  it("is false when the product has no type_slugs at all", () => {
    expect(isPlaceBound({ typeSlugs: undefined })).toBe(false);
    expect(isPlaceBound({ typeSlugs: [] })).toBe(false);
  });

  it("is true when any one of several types is place-bound", () => {
    expect(isPlaceBound({ typeSlugs: ["wellness", "nature"] })).toBe(true);
  });
});

describe("getActivityDiscoveryMode", () => {
  it.each(["nature", "cultural", "adventure"])("uses the place path for %s activities", (slug) => {
    expect(getActivityDiscoveryMode({ typeSlugs: [slug] })).toBe("place");
  });

  it("keeps vendor path for a branch-based activity", () => {
    expect(getActivityDiscoveryMode({ typeSlugs: ["nightlife"] })).toBe("vendor");
  });
});

describe("getActivityCommerceMode", () => {
  it("keeps price and booking available for a named vendor", () => {
    expect(getActivityCommerceMode(makeActivity())).toBe("vendor");
  });

  it("uses public-place mode when no vendor is available", () => {
    expect(getActivityCommerceMode(makeActivity({ outlet: { ...makeActivity().outlet, vendorName: undefined } }))).toBe("public");
  });

  it("uses public-place mode for a free self-guided route even when a vendor owns the catalogue row", () => {
    expect(getActivityCommerceMode(makeActivity({ price: 0, requiresBooking: false }))).toBe("public");
  });

  it("keeps a paid guided route commercial", () => {
    expect(getActivityCommerceMode(makeActivity({ price: 65, requiresBooking: true }))).toBe("vendor");
  });
});

describe("getPriceUnit", () => {
  it("names the unit each category actually sells", () => {
    expect(getPriceUnit("activity")).toBe("per person");
    expect(getPriceUnit("accommodation")).toBe("per night");
    expect(getPriceUnit("retail")).toBe("each");
    expect(getPriceUnit("food")).toBe("each");
  });

  it("never calls an unknown category's unit 'per person'", () => {
    expect(getPriceUnit("some-future-category")).toBe("each");
    expect(getPriceUnit(undefined)).toBe("each");
  });

  it("uses the active locale for the displayed unit", () => {
    expect(getPriceUnit("activity", (key) => key === "strictMigration.activityDetail.priceUnits.perPerson" ? "每人" : key)).toBe("每人");
  });
});
