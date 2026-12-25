import React, { act } from "react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { findElements, findOne, installTestDom, TestEvent, type TestDocument, type TestElement } from "@/components/shared/__tests__/render-test-dom";
import type { ProductCatalogueCardData } from "@/lib/customer/product-catalogue";

const wishlist = vi.hoisted(() => ({
  savedIds: new Set<string>(), savedOutletIds: new Set<string>(),
  toggleSaved: vi.fn(async () => undefined), toggleSavedOutlet: vi.fn(async () => undefined),
}));
vi.mock("next/link", () => ({ default: ({ href, children }: { href: string; children: React.ReactNode }) => <a href={href}>{children}</a> }));
vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key: string) => key, i18n: { resolvedLanguage: "en" } }) }));
vi.mock("@/components/providers/wishlist", () => ({ useOptionalWishlist: () => wishlist, useWishlist: () => wishlist }));
vi.mock("@/components/customer/use-customer-capability-gate", () => ({ useCustomerCapabilityGate: () => () => true }));
vi.mock("@/components/shared/share-button", () => ({ ShareButton: () => null }));
vi.mock("@/components/shared/reference-price", () => ({ ReferencePrice: () => null }));
vi.mock("@/components/customer/localized-content", () => ({ LocalizedContent: ({ sourceText, children }: { sourceText: string; children: (value: { text: string; control: null }) => React.ReactNode }) => children({ text: sourceText, control: null }) }));

import { ProductCard } from "@/components/customer/product-card";

let document: TestDocument, container: TestElement, root: ReturnType<typeof import("react-dom/client").createRoot>;
let createRoot: typeof import("react-dom/client").createRoot;
beforeAll(async () => { document = installTestDom(); ({ createRoot } = await import("react-dom/client")); });
beforeEach(() => { vi.clearAllMocks(); container = document.createElement("div"); document.body.appendChild(container); root = createRoot(container as unknown as Element); });
afterEach(() => { act(() => root.unmount()); document.body.removeChild(container); });

const listing: ProductCatalogueCardData = {
  id: "p1", vendorId: "v1", vendorName: "Vendor", name: "Kayak", description: null, productType: "activity", imageUrl: null,
  requiresBooking: false, rating: 0, reviews: 0, sales: { outletCount: 1, fromPrice: 10 },
};
const clickSave = async (card: React.ReactNode) => {
  await act(async () => { root.render(card); });
  expect(findElements(container, (element) => element.tagName === "BUTTON")).toHaveLength(1);
  await act(async () => { findOne(container, (element) => element.tagName === "BUTTON").dispatchEvent(new TestEvent("click", { bubbles: true })); });
};

describe("ProductCard save button", () => {
  it.each([true, false])("toggles the product (showSeller %s)", async (showSeller) => {
    await clickSave(<ProductCard showSeller={showSeller} listing={listing} returnTo="/customer" />);
    expect(wishlist.toggleSaved).toHaveBeenCalledExactlyOnceWith("p1");
  });

  it("saves the whole hotel, not its room", async () => {
    const hotel = {
      id: "room-1", name: "Room", image: null, category: "Stay", categorySlug: "accommodation", price: 200, rating: 0, reviews: 0,
      outlet: { id: "hotel-1", name: "Hill Hotel", city: "Ipoh", state: "Perak" }, property: { roomTypeCount: 3, fromPrice: 180 },
    } as never;
    await clickSave(<ProductCard activity={hotel} />);
    expect(wishlist.toggleSavedOutlet).toHaveBeenCalledExactlyOnceWith("hotel-1");
    expect(wishlist.toggleSaved).not.toHaveBeenCalled();
  });
});
