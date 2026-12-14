import React, { act } from "react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { findElements, findOne, installTestDom, TestEvent, type TestDocument, type TestElement } from "@/components/shared/__tests__/render-test-dom";
import type { PlaceProduct } from "@/backend/core/types";

vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key: string) => key, i18n: { resolvedLanguage: "en" } }) }));
vi.mock("@/components/customer/place-activity-card", () => ({ PlaceActivityCard: ({ title }: { title: string }) => <article data-product={title} /> }));
vi.mock("@/components/customer/product-save-button", () => ({ ProductSaveButton: () => null }));
vi.mock("@/components/shared/share-button", () => ({ ShareButton: () => null }));
vi.mock("@/components/customer/photo-rating-badge", () => ({ PhotoRatingBadge: () => null }));
vi.mock("@/components/customer/product-card", () => ({ CardPrice: () => null }));
vi.mock("@/components/shared/pagination", async (original) => ({
  ...(await original<typeof import("@/components/shared/pagination")>()),
  Pagination: ({ totalItems, pageSize, onPageChange }: { totalItems: number; pageSize: number; onPageChange: (page: number) => void }) => (
    <nav data-pagination={`${totalItems}/${pageSize}`}><button type="button" onClick={() => onPageChange(2)}>next-page</button></nav>
  ),
}));

import { PlaceActivitySection } from "@/components/customer/place-activity-section";

let document: TestDocument, container: TestElement, root: ReturnType<typeof import("react-dom/client").createRoot>;
let createRoot: typeof import("react-dom/client").createRoot;
beforeAll(async () => { document = installTestDom(); ({ createRoot } = await import("react-dom/client")); });
beforeEach(() => { container = document.createElement("div"); document.body.appendChild(container); root = createRoot(container as unknown as Element); });
afterEach(() => { act(() => root.unmount()); document.body.removeChild(container); });

const product = (index: number, relation: PlaceProduct["relation"]): PlaceProduct => ({
  product: { id: `p${index}`, name: `Product ${index}`, image: null, description: "", price: 10, rating: 0, reviews: 0, categorySlug: "activity" },
  vendor: { id: `v${index}`, name: "Vendor" },
  relation,
} as unknown as PlaceProduct);
const render = async (products: PlaceProduct[]) => { await act(async () => { root.render(<PlaceActivitySection products={products} returnTo="/customer/place/jalan-alor" />); }); };
const shown = () => findElements(container, (element) => element.tagName === "ARTICLE").map((element) => element.getAttribute("data-product"));
const pager = () => findElements(container, (element) => element.tagName === "NAV" && element.getAttribute("data-pagination") !== null);
const click = async (label: string) => { await act(async () => { findOne(container, (element) => element.tagName === "BUTTON" && element.textContent.includes(label)).dispatchEvent(new TestEvent("click", { bubbles: true })); }); };

describe("PlaceActivitySection paging", () => {
  it("shows six long cards without paging", async () => {
    await render(Array.from({ length: 6 }, (_, index) => product(index, "guide_service")));
    expect(shown()).toHaveLength(6);
    expect(pager()).toHaveLength(0);
  });

  it("pages six at a time above six, and a filter change returns to page one", async () => {
    await render([...Array.from({ length: 7 }, (_, index) => product(index, "guide_service")), product(7, "admission")]);
    expect(shown()).toHaveLength(6);
    expect(pager()[0].getAttribute("data-pagination")).toBe("8/6");
    await click("next-page");
    expect(shown()).toEqual(["Product 6", "Product 7"]);
    await click("ui.placeActivity.filters.guideService");
    expect(shown()).toHaveLength(6);
    expect(shown()[0]).toBe("Product 0");
  });
});
