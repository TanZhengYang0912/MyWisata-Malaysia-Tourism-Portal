import React, { act } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { findElements, findOne, installTestDom, TestElement, TestEvent, type TestDocument } from "@/components/shared/__tests__/render-test-dom";
import type { ProductCatalogueCardData } from "@/lib/customer/product-catalogue";

const nav = vi.hoisted(() => ({ search: "" }));
vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams(nav.search) }));
vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key: string, options?: { rank?: number }) => (options?.rank ? `${key} ${options.rank}` : key), i18n: { resolvedLanguage: "en" } }) }));
vi.mock("next/link", () => ({ default: ({ href, children, ...props }: React.AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }) => <a href={href} {...props}>{children}</a> }));
vi.mock("@/components/customer/localized-content", () => ({ LocalizedContent: ({ sourceText, children }: { sourceText: string; children: (value: { text: string; control: null }) => React.ReactNode }) => children({ text: sourceText, control: null }) }));
// The Radix menu needs a real browser; plain buttons stand in for its options.
vi.mock("@/components/customer/sort-select", () => ({
  SortSelect: ({ options, onChange }: { options: { value: string; label: string }[]; onChange: (value: string) => void }) =>
    <div data-sort>{options.map((option) => <button key={option.value} type="button" onClick={() => onChange(option.value)}>{option.label}</button>)}</div>,
}));

import { ShopProducts, ShopSearch, topProductIds } from "@/components/customer/shop-products";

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
    expect(names()).toEqual(["apam", "Bihun", "Cendol"]);
    await click(button("ui.shop.sort.recommended"));
    expect(names()).toEqual(["Cendol", "apam", "Bihun"]);
  });

  it("starts Recommended with Top 1 to 3 and keeps the tags on the same products in every other order", async () => {
    const listings = [
      listing("Apam", { rating: 0 }),
      listing("Bihun", { rating: 5, reviews: 1 }),
      listing("Cendol", { rating: 4, reviews: 2 }),
      listing("Dodol", { rating: 5, reviews: 3 }),
      listing("Emping", { rating: 3, reviews: 1 }),
    ];
    const tags = () => findElements(container, (element) => element.hasAttribute("data-card-frame")).map((card) => {
      const link = findOne(card, (element) => element.hasAttribute("data-card-link"));
      return `${link.textContent}${/ui\.shop\.top \d/.exec(card.textContent)?.[0].slice("ui.shop.top".length) ?? ""}`;
    });
    await render(<ShopProducts listings={listings} returnTo="/r" />);
    expect(tags()).toEqual(["Dodol 1", "Cendol 2", "Bihun 3", "Apam", "Emping"]);
    await click(button("ui.shop.sort.rating"));
    expect(tags()).toEqual(["Dodol 1", "Bihun 3", "Cendol 2", "Emping", "Apam"]);
    await click(button("ui.shop.sort.name"));
    expect(tags()).toEqual(["Apam", "Bihun 3", "Cendol 2", "Dodol 1", "Emping"]);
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

describe("topProductIds", () => {
  it("takes the three most reviewed, then the better rated, never one without reviews", () => {
    const shop = [
      listing("a", { reviews: 2, rating: 4 }), listing("b", { reviews: 2, rating: 5 }), listing("c"),
      listing("d", { reviews: 9, rating: 3 }), listing("e", { reviews: 1, rating: 5 }),
    ];
    expect(topProductIds(shop)).toEqual(["d", "b", "a"]);
    expect(topProductIds([shop[0], shop[2], listing("f"), listing("g")])).toEqual(["a"]);
  });

  it("marks nothing in a shop of three", () => {
    expect(topProductIds(["a", "b", "c"].map((id) => listing(id, { reviews: 3, rating: 5 })))).toEqual([]);
  });
});

describe("ShopSearch", () => {
  const listings = [...many(9), listing("Brass Lamp"), listing("Nasi Goreng"), listing("Nasi Lemak")];
  const page = () => <><ShopSearch placeholder="Search products" /><ShopProducts listings={listings} returnTo="/r" /></>;
  const input = () => findOne(container, (element) => element.tagName === "INPUT");
  const type = (value: string) => act(async () => {
    // Past React's own value tracker, as typing does.
    Object.getOwnPropertyDescriptor(TestElement.prototype, "value")?.set?.call(input(), value);
    input().dispatchEvent(new TestEvent("input", { bubbles: true }));
  });
  const enter = () => act(async () => {
    findOne(container, (element) => element.tagName === "FORM").dispatchEvent(new TestEvent("submit", { bubbles: true }));
    await new Promise((resolve) => setTimeout(resolve, 30));
  });
  /** What Next.js does after replaceState. */
  const followAddress = async () => {
    nav.search = new URL(lastUrl()).search.slice(1);
    await render(page());
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 30)); });
  };

  beforeEach(() => { Object.assign(TestElement.prototype, { scrollIntoView }); });

  it("has no button and filters while typing, without touching the address or moving the page", async () => {
    await render(page());
    expect(findElements(findOne(container, (element) => element.tagName === "FORM"), (element) => element.tagName === "BUTTON")).toHaveLength(0);
    expect(input().getAttribute("aria-label")).toBe("Search products");
    await type("bra");
    expect(names()).toEqual(["Brass Lamp"]);
    await type("nasi ");
    expect(input().value).toBe("nasi ");
    expect(names()).toEqual(["Nasi Goreng", "Nasi Lemak"]);
    await type("nasi goreng");
    expect(names()).toEqual(["Nasi Goreng"]);
    expect(replaceState).not.toHaveBeenCalled();
    expect(scrollIntoView).not.toHaveBeenCalled();
  });

  it("goes back to page 1 when the text changes", async () => {
    await render(page());
    await click(button("accessibility.nextPage"));
    await type("i");
    expect(names()[0]).toBe("Item 1");
  });

  it("writes the trimmed text beside the other parameters on Enter, once, and moves to the products", async () => {
    await render(page());
    await type("  brass lamp ");
    await enter();
    expect(lastUrl()).toBe("https://shop.test/customer/vendors/v1?tab=a&q=brass+lamp");
    await followAddress();
    expect(input().value).toBe("brass lamp");
    expect(names()).toEqual(["Brass Lamp"]);
    expect(scrollIntoView).toHaveBeenCalledOnce();
    await enter();
    expect(replaceState).toHaveBeenCalledOnce();
    expect(scrollIntoView).toHaveBeenCalledTimes(2);
  });

  it("keeps what is typed between Enter and the new address", async () => {
    await render(page());
    await type("nasi");
    await enter();
    await type("nasi l");
    await followAddress();
    expect(input().value).toBe("nasi l");
    expect(names()).toEqual(["Nasi Lemak"]);
  });

  it("starts filled and filtered from ?q=, restores every product when cleared, and drops q on Enter", async () => {
    nav.search = "q=lamp";
    const markup = renderToStaticMarkup(page());
    expect(markup).toContain('value="lamp"');
    expect(markup.match(/data-card-link=""/g)).toHaveLength(1);
    await render(page());
    expect(names()).toEqual(["Brass Lamp"]);
    await type("");
    expect(names()).toHaveLength(8);
    await enter();
    expect(lastUrl()).toBe("https://shop.test/customer/vendors/v1?tab=a");
  });

  it("follows the address when it changes elsewhere, as Back does", async () => {
    nav.search = "q=lamp";
    await render(page());
    await type("nasi");
    nav.search = "q=goreng";
    await render(page());
    expect(input().value).toBe("goreng");
    expect(names()).toEqual(["Nasi Goreng"]);
  });

  it("clears typed text with Show All Products, even when it never reached the address", async () => {
    await render(page());
    await type("zzz");
    await click(button("ui.shop.showAll"));
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 30)); });
    expect(input().value).toBe("");
    expect(names()).toHaveLength(8);
    expect(replaceState).not.toHaveBeenCalled();
    expect(scrollIntoView).toHaveBeenCalledOnce();
  });

  it("forgets the text when the shop page closes", async () => {
    await render(page());
    await type("lamp");
    await render(<p />);
    await render(page());
    expect(input().value).toBe("");
    expect(names()).toHaveLength(8);
  });
});
