import React, { act } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { findElements, findOne, installTestDom, TestElement, TestEvent, type TestDocument } from "@/components/shared/__tests__/render-test-dom";
import type { ProductCatalogueCardData } from "@/lib/customer/product-catalogue";

const nav = vi.hoisted(() => ({ search: "" }));
vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams(nav.search) }));
vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key: string) => key, i18n: { resolvedLanguage: "en" } }) }));
vi.mock("next/link", () => ({ default: ({ href, children, ...props }: React.AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }) => <a href={href} {...props}>{children}</a> }));
vi.mock("@/components/customer/localized-content", () => ({ LocalizedContent: ({ sourceText, children }: { sourceText: string; children: (value: { text: string; control: null }) => React.ReactNode }) => children({ text: sourceText, control: null }) }));
// The Radix menu needs a real browser; plain buttons stand in for its options.
vi.mock("@/components/customer/sort-select", () => ({
  SortSelect: ({ options, onChange }: { options: { value: string; label: string }[]; onChange: (value: string) => void }) =>
    <div data-sort>{options.map((option) => <button key={option.value} type="button" onClick={() => onChange(option.value)}>{option.label}</button>)}</div>,
}));

import { popularProductIds, ShopProducts, ShopSearch } from "@/components/customer/shop-products";

const listing = (id: string, patch: Partial<ProductCatalogueCardData> & { price?: number } = {}): ProductCatalogueCardData => {
  const { price = 10, ...rest } = patch;
  return { id, vendorId: "v1", name: id, description: null, productType: "food", imageUrl: null, requiresBooking: false, rating: 0, reviews: 0, sales: { outletCount: 1, fromPrice: price }, ...rest };
};
const many = (count: number) => Array.from({ length: count }, (_, index) => listing(`Item ${index + 1}`));

let createRoot: typeof import("react-dom/client").createRoot;
let document: TestDocument;
let container: TestElement;
let root: ReturnType<typeof import("react-dom/client").createRoot>;
const replaceState = vi.fn();
const scrollIntoView = vi.fn();

async function render(element: React.ReactElement) { await act(async () => { root.render(element); }); }
async function click(element: TestElement) { await act(async () => { element.dispatchEvent(new TestEvent("click", { bubbles: true })); }); }
const names = () => findElements(container, (element) => element.hasAttribute("data-card-link")).map((link) => link.textContent);
const button = (name: string) => findOne(container, (element) => element.tagName === "BUTTON" && (element.getAttribute("aria-label") === name || element.textContent === name));
const has = (predicate: (element: TestElement) => boolean) => findElements(container, predicate).length > 0;
const lastUrl = () => String(replaceState.mock.lastCall?.[2]);

beforeAll(async () => {
  document = installTestDom();
  ({ createRoot } = await import("react-dom/client"));
  Object.assign(document.defaultView, { history: { replaceState }, location: { href: "https://shop.test/customer/vendors/v1?tab=a&q=old" } });
  Object.assign(document, { getElementById: (id: string) => (id === "products" ? { scrollIntoView } : null) });
});
afterAll(() => vi.restoreAllMocks());
beforeEach(() => {
  nav.search = "";
  replaceState.mockClear();
  scrollIntoView.mockClear();
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container as unknown as Element);
});
afterEach(() => { act(() => root.unmount()); document.body.removeChild(container); });

describe("ShopProducts", () => {
  it("shows eight products a page, without wishlist or cart providers", async () => {
    await render(<ShopProducts listings={many(13)} returnTo="/r" />);
    expect(names()).toHaveLength(8);
    await click(button("accessibility.nextPage"));
    expect(names()).toEqual(["Item 9", "Item 10", "Item 11", "Item 12", "Item 13"]);
  });

  it("has no pager for eight products", async () => {
    await render(<ShopProducts listings={many(8)} returnTo="/r" />);
    expect(names()).toHaveLength(8);
    expect(has((element) => element.getAttribute("data-slot") === "pagination")).toBe(false);
  });

  it("filters by name from ?q=, ignoring case, and a changed query goes back to page 1", async () => {
    const listings = [...many(13), listing("Brass Lamp"), listing("lampshade")];
    await render(<ShopProducts listings={listings} returnTo="/r" />);
    await click(button("accessibility.nextPage"));
    nav.search = "q=item";
    await render(<ShopProducts listings={listings} returnTo="/r" />);
    expect(names()[0]).toBe("Item 1");
    nav.search = "q=LAMP";
    await render(<ShopProducts listings={listings} returnTo="/r" />);
    expect(names()).toEqual(["Brass Lamp", "lampshade"]);
  });

  it("returns to the products after the query changes, but not on arrival", async () => {
    const scrollSection = vi.fn();
    Object.assign(TestElement.prototype, { scrollIntoView: scrollSection });
    const settle = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 30)); });
    nav.search = "q=item";
    await render(<ShopProducts listings={many(3)} returnTo="/r" />);
    await settle();
    expect(scrollSection).not.toHaveBeenCalled();
    nav.search = "";
    await render(<ShopProducts listings={many(3)} returnTo="/r" />);
    await settle();
    expect(scrollSection).toHaveBeenCalledOnce();
  });

  it("offers to clear a query without a match", async () => {
    nav.search = "q=zzz";
    await render(<ShopProducts listings={many(3)} returnTo="/r" />);
    expect(names()).toEqual([]);
    expect(container.textContent).toContain("ui.shop.noProducts");
    await click(button("ui.shop.showAll"));
    expect(lastUrl()).toBe("https://shop.test/customer/vendors/v1?tab=a");
  });

  it("sorts by name, price and rating, keeping the given order for ties and for Recommended", async () => {
    const listings = [
      listing("Cendol", { price: 5, rating: 4, reviews: 1 }),
      listing("apam", { price: 9, rating: 5, reviews: 2 }),
      listing("Bihun", { price: 5, rating: 4, reviews: 9 }),
    ];
    await render(<ShopProducts listings={listings} returnTo="/r" />);
    await click(button("ui.shop.sort.name"));
    expect(names()).toEqual(["apam", "Bihun", "Cendol"]);
    await click(button("ui.shop.sort.priceLow"));
    expect(names()).toEqual(["Cendol", "Bihun", "apam"]);
    await click(button("ui.shop.sort.rating"));
    expect(names()).toEqual(["apam", "Cendol", "Bihun"]);
    await click(button("ui.shop.sort.recommended"));
    expect(names()).toEqual(["Cendol", "apam", "Bihun"]);
  });

  it("has no sort button for one product, and only the empty line for none", async () => {
    await render(<ShopProducts listings={many(1)} returnTo="/r" />);
    expect(has((element) => element.hasAttribute("data-sort"))).toBe(false);
    nav.search = "q=lamp";
    await render(<ShopProducts listings={[]} returnTo="/r" />);
    expect(container.textContent).toContain("ui.shop.empty");
    expect(container.textContent).not.toContain("ui.shop.noProducts");
  });

  it("readOnly shows the first eight with no button at all, whatever the address says", () => {
    nav.search = "q=zzz";
    const markup = renderToStaticMarkup(<ShopProducts readOnly listings={many(13)} returnTo="/r" />);
    expect(markup.match(/data-card-link=""/g)).toHaveLength(8);
    expect(markup).not.toContain("<button");
    expect(markup).not.toContain("pagination");
  });
});

describe("popularProductIds", () => {
  it("takes the three most reviewed, then the better rated, never one without reviews", () => {
    const shop = [
      listing("a", { reviews: 2, rating: 4 }), listing("b", { reviews: 2, rating: 5 }), listing("c"),
      listing("d", { reviews: 9, rating: 3 }), listing("e", { reviews: 1, rating: 5 }),
    ];
    expect([...popularProductIds(shop)]).toEqual(["d", "b", "a"]);
    expect([...popularProductIds([shop[0], shop[2], listing("f"), listing("g")])]).toEqual(["a"]);
  });

  it("marks nothing in a shop of three", () => {
    expect(popularProductIds(["a", "b", "c"].map((id) => listing(id, { reviews: 3, rating: 5 }))).size).toBe(0);
  });
});

describe("ShopSearch", () => {
  const input = () => findOne(container, (element) => element.tagName === "INPUT");
  async function search(value: string) {
    await act(async () => {
      // Past React's own value tracker, as typing does.
      Object.getOwnPropertyDescriptor(TestElement.prototype, "value")?.set?.call(input(), value);
      input().dispatchEvent(new TestEvent("input", { bubbles: true }));
    });
    await act(async () => { findOne(container, (element) => element.tagName === "FORM").dispatchEvent(new TestEvent("submit", { bubbles: true })); });
  }

  it("writes the trimmed query beside the other parameters and moves to the products", async () => {
    await render(<ShopSearch placeholder="Search products" />);
    expect(input().getAttribute("aria-label")).toBe("Search products");
    await search("  brass lamp ");
    expect(lastUrl()).toBe("https://shop.test/customer/vendors/v1?tab=a&q=brass+lamp");
    expect(scrollIntoView).toHaveBeenCalledOnce();
  });

  it("removes q for an empty search, and follows the address when it is cleared elsewhere", async () => {
    nav.search = "q=lamp";
    await render(<ShopSearch placeholder="Search products" />);
    expect(input().value).toBe("lamp");
    await search("   ");
    expect(lastUrl()).toBe("https://shop.test/customer/vendors/v1?tab=a");
    nav.search = "";
    await render(<ShopSearch placeholder="Search products" />);
    expect(input().value).toBe("");
  });

  it("only moves to the products when the query is unchanged", async () => {
    nav.search = "q=lamp";
    await render(<ShopSearch placeholder="Search products" />);
    await search("lamp ");
    expect(replaceState).not.toHaveBeenCalled();
    expect(scrollIntoView).toHaveBeenCalledOnce();
  });
});
