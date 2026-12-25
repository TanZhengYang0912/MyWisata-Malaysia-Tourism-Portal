import { CartMutationError } from "@/lib/customer/guest-cart";
import React, { act } from "react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import customer from "@/app/i18n/locales/en/customer.json";
import { findElements, findOne, installTestDom, TestEvent, type TestDocument, type TestElement } from "@/components/shared/__tests__/render-test-dom";
import type { BookingSlot, ComputedActivity } from "@/backend/core/types";
import type { OutletChoice } from "@/backend/domains/catalogue";

const mocks = vi.hoisted(() => ({
  query: "",
  push: vi.fn(),
  replace: vi.fn(),
  addItem: vi.fn(),
  buyNow: vi.fn(),
  itemsLoading: false,
  announceSessionEnded: vi.fn(),
  cartItems: [] as Array<Record<string, unknown>>,
  allowed: true,
  focusFirstMissing: vi.fn(),
  user: null as { id: string } | null,
}));

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    i18n: { resolvedLanguage: "en" },
    t: (key: string, options: Record<string, unknown> = {}) => {
      const lookup = (path: string) => path.split(".").reduce<unknown>((node, part) => (node as Record<string, unknown> | undefined)?.[part], customer);
      const text = lookup(key) ?? lookup(`${key}_other`) ?? key;
      return String(text).replace(/\{\{(\w+)\}\}/g, (_match, name: string) => String(options[name]));
    },
  }),
}));
vi.mock("next/link", () => ({ default: ({ children, ...props }: React.ComponentProps<"a">) => <a {...props}>{children}</a> }));
vi.mock("next/image", () => ({ default: ({ src, alt }: { src: string; alt: string }) => <span role="img" data-src={src} aria-label={alt} /> }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: mocks.push, replace: mocks.replace }),
  useSearchParams: () => new URLSearchParams(mocks.query),
}));
vi.mock("@/components/providers/auth", () => ({ useAuth: () => ({ currentUser: mocks.user }) }));
vi.mock("@/lib/auth/session-ended", () => ({ announceSessionEnded: mocks.announceSessionEnded }));
vi.mock("@/components/providers/cart", () => ({ useCart: () => ({ addItem: mocks.addItem, buyNow: mocks.buyNow, items: mocks.cartItems, itemsLoading: mocks.itemsLoading }) }));
vi.mock("@/components/customer/use-customer-capability-gate", () => ({ useCustomerCapabilityGate: () => () => mocks.allowed }));
vi.mock("@/components/shared/share-button", () => ({ ShareButton: ({ trailing, earnHint }: { trailing?: React.ReactNode; earnHint?: boolean }) => <div data-share={String(earnHint)}>{trailing}</div> }));
vi.mock("@/components/customer/product-save-button", () => ({ ProductSaveButton: () => <button type="button" data-save="" /> }));
vi.mock("@/components/customer/product-chat-button", () => ({ ProductChatButton: ({ outletId, children }: { outletId: string; children: React.ReactNode }) => <button type="button" data-chat={outletId}>{children}</button> }));
vi.mock("@/components/shared/reference-price", () => ({ ReferencePrice: ({ amountMYR }: { amountMYR: number }) => <span>RM{amountMYR.toFixed(2)}</span> }));
vi.mock("@/components/customer/activity-reviews", () => ({ ActivityReviews: ({ outletId }: { outletId: string }) => <div data-reviews={outletId} /> }));
vi.mock("@/components/customer/product-card", () => ({ ProductCard: ({ listing, showSeller }: { listing: { id: string }; showSeller?: boolean }) => <div data-card={listing.id} data-seller={String(showSeller)} /> }));
vi.mock("@/components/customer/localized-content", () => ({
  LocalizedContent: ({ sourceText, children }: { sourceText: string; children?: (value: { text: string }) => React.ReactNode }) => (children ? children({ text: sourceText }) : <span>{sourceText}</span>),
}));
vi.mock("@/lib/content-translations/client-batcher", () => ({ requestContentTranslation: vi.fn(async () => ({ translatedText: null })) }));
vi.mock("@/components/ui/select", async () => {
  const ReactModule = await import("react");
  const Change = ReactModule.createContext<(value: string) => void>(() => {});
  return {
    Select: ({ onValueChange, children }: { onValueChange: (value: string) => void; children: React.ReactNode }) => <Change.Provider value={onValueChange}>{children}</Change.Provider>,
    SelectTrigger: ({ children, ...props }: React.ComponentProps<"button">) => <button type="button" {...props} role="combobox" aria-expanded={false} aria-controls="list">{children}</button>,
    SelectValue: ({ children }: { children?: React.ReactNode }) => <>{children}</>,
    SelectContent: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
    SelectItem: ({ value, children }: { value: string; children: React.ReactNode }) => {
      const change = ReactModule.useContext(Change);
      return <button type="button" data-option={value} onClick={() => change(value)}>{children}</button>;
    },
  };
});
vi.mock("../bodies/booking-panel", () => ({
  BookingPanel: ({ ref, slots, error, onDateChange, onSlotChange }: { ref: React.Ref<{ focusFirstMissing: () => void }>; slots: BookingSlot[]; error: string | null; onDateChange: () => void; onSlotChange: (id: string) => void }) => {
    React.useImperativeHandle(ref, () => ({ focusFirstMissing: mocks.focusFirstMissing }));
    return <div data-booking={slots.map((slot) => slot.id).join(",")} data-error={error ?? "none"}><button type="button" data-pick-date="" onClick={() => { onDateChange(); onSlotChange(""); }} /><button type="button" data-pick-time="" onClick={() => onSlotChange(slots[0].id)} /></div>;
  },
}));

import { ActivityDetailClient } from "../activity-detail-client";
import { ProductGallery } from "../product-gallery";

let createRoot: typeof import("react-dom/client").createRoot;
let document: TestDocument;
let container: TestElement;
let root: ReturnType<typeof import("react-dom/client").createRoot>;

const outlet = (id: string, overrides: Partial<OutletChoice> = {}): OutletChoice => ({
  outletId: id, outletName: `Vendor One — ${id}`, city: "Melaka", state: "Melaka", price: 10, open: true, currentlyOpen: true, hours: "09:00-18:00",
  verified: true, vendorId: "v1", vendorName: "Vendor One", rating: 4.6, reviews: 10, badgeSlugs: [], accommodationTypeSlugs: [], ...overrides,
});
const product = (overrides: Partial<ComputedActivity> = {}): ComputedActivity => ({
  id: "p1", name: "Brass Lamp", description: "Line one\nLine two", categorySlug: "retail", image: "/cover.jpg", price: 10, rating: 4.6, reviews: 10, requiresBooking: false,
  variants: [{ id: "std", label: "Standard", priceDelta: 0 }], tags: ["Handmade", "Gift"], typeSlugs: ["home-decor"], outletId: "Bangsar", availableStock: 12, attributes: {},
  outlet: { id: "Bangsar", name: "Vendor One — Bangsar", city: "Melaka", state: "Melaka", address: "wrong", phone: "wrong", vendorId: "v1", vendorName: "Vendor One", verified: true, badgeSlugs: [], hours: "09:00-18:00", open: true, currentlyOpen: true },
  ...overrides,
} as unknown as ComputedActivity);
const slot = (id: string, outletId = "Bangsar"): BookingSlot => ({ id, activityId: "p1", outletId, startsAt: "2099-01-01T10:00:00+08:00", capacity: 5, booked: 3 });
const CONTACTS = { Bangsar: { address: "18 Jalan Telawi", phone: "+60 3-0000" }, Ipoh: { address: "2 Jalan Ipoh", phone: null } };

async function render(activity = product(), props: Partial<React.ComponentProps<typeof ActivityDetailClient>> = {}) {
  await act(async () => root.render(
    <ActivityDetailClient key={activity.variants.length} initialActivity={activity} initialSlots={[]} initialReviews={[]} photos={activity.image ? [activity.image] : []} vendorLogoUrl={null} outletContacts={CONTACTS} {...props} />,
  ));
}
const text = () => container.textContent;
const all = (test: (element: TestElement) => boolean) => findElements(container, test);
const button = (label: string) => findOne(container, (el) => el.tagName === "BUTTON" && (el.textContent === label || el.getAttribute("aria-label") === label));
const hasButton = (label: string) => all((el) => el.tagName === "BUTTON" && el.textContent.trim() === label).length > 0;
const click = (element: TestElement) => act(async () => element.click());
const hrefs = () => all((el) => el.tagName === "A").map((el) => el.getAttribute("href"));
const trail = () => findElements(findOne(container, (el) => el.tagName === "NAV"), (el) => el.tagName === "A" || el.getAttribute("aria-current") === "page").map((el) => [el.textContent, el.getAttribute("href")]);
const vendorPanel = () => findOne(container, (el) => el.getAttribute("aria-labelledby") === "product-vendor");
const visitOutlet = () => all((el) => el.tagName === "A" && el.textContent.includes("Visit outlet"))[0].getAttribute("href");
const row = (term: string) => { const dt = all((el) => el.tagName === "DT" && el.textContent === term)[0]; return dt && (dt.parentNode as TestElement).children[1].textContent; };

beforeAll(async () => {
  document = installTestDom();
  ({ createRoot } = await import("react-dom/client"));
});
beforeEach(() => {
  for (const mock of [mocks.push, mocks.replace, mocks.addItem, mocks.buyNow, mocks.focusFirstMissing]) mock.mockReset();
  mocks.addItem.mockResolvedValue("key");
  mocks.buyNow.mockResolvedValue(undefined);
  Object.assign(mocks, { query: "", itemsLoading: false, cartItems: [], allowed: true, user: null });
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container as unknown as Element);
});
afterEach(async () => {
  await act(async () => root.unmount());
  document.body.removeChild(container);
});

describe("ProductGallery", () => {
  const show = (images: string[]) => act(async () => root.render(<ProductGallery images={images} alt="Lamp" actions={<i data-actions="" />} />));
  const main = () => all((el) => el.getAttribute("role") === "img" && el.getAttribute("aria-label") === "Lamp")[0];
  const thumbs = () => all((el) => /^Photo \d/.test(el.getAttribute("aria-label") ?? ""));

  it("shows a placeholder without photos and no thumbnails for one", async () => {
    await show([]);
    expect(main()).toBeUndefined();
    expect(all((el) => el.hasAttribute("data-actions"))).toHaveLength(1);
    await show(["/1.jpg"]);
    expect(main().getAttribute("data-src")).toBe("/1.jpg");
    expect(thumbs()).toHaveLength(0);
  });

  it("swaps the photo and marks the pressed thumbnail; five need no arrows", async () => {
    await show(["/1.jpg", "/2.jpg", "/3.jpg", "/4.jpg", "/5.jpg"]);
    await click(thumbs()[1]);
    expect(main().getAttribute("data-src")).toBe("/2.jpg");
    expect(thumbs().map((el) => el.getAttribute("aria-pressed"))).toEqual(["false", "true", "false", "false", "false"]);
    expect(all((el) => el.getAttribute("aria-label") === "Next photos")).toHaveLength(0);
  });

  it("disables the arrow at each end of six photos", async () => {
    await show(["/1.jpg", "/2.jpg", "/3.jpg", "/4.jpg", "/5.jpg", "/6.jpg"]);
    expect([button("Previous photos").disabled, button("Next photos").disabled]).toEqual([true, false]);
    const list = findOne(container, (el) => el.tagName === "UL") as TestElement & { scrollLeft: number; clientWidth: number; scrollWidth: number };
    Object.assign(list, { scrollLeft: 0, clientWidth: 440, scrollWidth: 530 });
    await click(button("Next photos"));
    expect(list.scrollLeft).toBe(440);
    list.scrollLeft = 90;
    await act(async () => { list.dispatchEvent(new TestEvent("scroll")); });
    expect([button("Previous photos").disabled, button("Next photos").disabled]).toEqual([false, true]);
  });
});

describe("product page", () => {
  it("has the trail Home, Explore, vendor, outlet, name, also when it was opened with returnTo", async () => {
    for (const query of ["", "source=vendor&returnTo=%2Fcustomer%2Fvendors%2Fv1"]) {
      mocks.query = query;
      await render();
      expect(trail()).toEqual([["Home", "/customer"], ["Explore", "/customer/explore?tab=experiences"], ["Vendor One", "/customer/vendors/v1"], ["Bangsar", "/customer/outlets/Bangsar"], ["Brass Lamp", null]]);
    }
  });

  it("names an outlet called like its vendor once, in the trail and in the vendor panel", async () => {
    await render(product({ outlet: { ...product().outlet, name: "Vendor One" } }));
    expect(trail().slice(2)).toEqual([["Vendor One", "/customer/outlets/Bangsar"], ["Brass Lamp", null]]);
    expect(vendorPanel().textContent.match(/Vendor One/g)).toHaveLength(1);
  });

  it("changes the trail, Visit outlet, the panel's outlet and the specifications together", async () => {
    mocks.query = "outletId=Ipoh";
    await render(product(), { outletChoices: [outlet("Bangsar"), outlet("Ipoh")] });
    expect(trail()[3]).toEqual(["Ipoh", "/customer/outlets/Ipoh"]);
    expect(visitOutlet()).toBe("/customer/outlets/Ipoh");
    expect(vendorPanel().textContent).toContain("Ipoh");
    expect(row("Outlet")).toBe("Ipoh");
    expect(hrefs()).not.toContain("/customer/outlets/Bangsar");
  });

  it("shows the only outlet as text with its own address and hours", async () => {
    await render();
    expect(text()).toContain("Pickup");
    expect(text()).not.toContain("Pickup from");
    expect(text()).toContain("Bangsar");
    expect(text()).toContain("18 Jalan Telawi");
    expect(text()).toContain("Open now");
    expect(text()).toContain("09:00-18:00");
    expect(text()).not.toContain("wrong");
    expect(all((el) => el.getAttribute("role") === "combobox")).toHaveLength(0);
  });

  it("offers several outlets in one dropdown and reloads on the same path as before", async () => {
    mocks.query = "source=vendor&returnTo=%2Fcustomer%2Fvendors%2Fv1";
    await render(product(), { outletChoices: [outlet("Bangsar"), outlet("Ipoh", { price: 12, open: false })] });
    expect(text()).toContain("Pickup from");
    const options = all((el) => el.hasAttribute("data-option"));
    expect(options.map((el) => el.getAttribute("data-option"))).toEqual(["Bangsar", "Ipoh"]);
    expect(options[1].textContent).toContain("Ipoh");
    expect(options[1].textContent).toContain("RM12.00");
    expect(options[1].textContent).toContain("Closed");
    await click(options[1]);
    expect(mocks.replace).toHaveBeenCalledExactlyOnceWith("/customer/products/p1?source=vendor&outletId=Ipoh&returnTo=%2Fcustomer%2Fvendors%2Fv1");
  });

  it("uses the chosen outlet for the price, address, phone, chat, reviews and Hidden Gem badge", async () => {
    mocks.query = "outletId=Ipoh";
    await render(product(), { outletChoices: [outlet("Bangsar"), outlet("Ipoh", { price: 12, badgeSlugs: ["hidden_gem"] })] });
    expect(text()).toContain("2 Jalan Ipoh");
    expect(text()).not.toContain("18 Jalan Telawi");
    expect(row("Phone")).toBeUndefined();
    expect(row("Outlet")).toBe("Ipoh");
    expect(text().indexOf("Hidden Gem")).toBeLessThan(text().lastIndexOf("Brass Lamp"));
    expect(text()).toContain("Hidden Gem");
    expect(all((el) => el.hasAttribute("data-chat"))[0].getAttribute("data-chat")).toBe("Ipoh");
    expect(all((el) => el.hasAttribute("data-reviews"))[0].getAttribute("data-reviews")).toBe("Ipoh");
  });

  it("puts save after the share buttons and never shows the earn hint", async () => {
    await render();
    const share = findOne(container, (el) => el.hasAttribute("data-share"));
    expect(share.getAttribute("data-share")).toBe("false");
    expect(findElements(share, (el) => el.hasAttribute("data-save"))).toHaveLength(1);
  });

  it("lists specifications once each and leaves out rows without data", async () => {
    await render(product({ attributes: { brand: "Kedai", material: "" } }));
    expect(all((el) => el.tagName === "DT").map((el) => el.textContent).slice(0, 6)).toEqual(["Category", "Type", "Tags", "Sold by", "Outlet", "Phone"]);
    expect(row("Tags")).toBe("Handmade, Gift");
    expect(row("Phone")).toBe("+60 3-0000");
    const terms = all((el) => el.tagName === "DT").map((el) => el.textContent);
    expect(new Set(terms).size).toBe(terms.length);
    expect(terms).not.toContain("Address");
    expect(terms).not.toContain("Contact");
    expect(all((el) => el.tagName === "DD").every((el) => el.textContent !== "")).toBe(true);
  });

  it("shows a free public place without anything to buy, even with a vendor attached", async () => {
    await render(product({ categorySlug: "activity", typeSlugs: ["nature"], price: 0 }), { relatedProducts: [product({ id: "p2" })] });
    expect(text()).toContain("Free entry");
    expect(text()).toContain("Location");
    expect(text()).toContain("18 Jalan Telawi");
    for (const absent of ["Quantity", "Add to Cart", "Buy Now", "Visit outlet", "Vendor One", "Pickup"]) expect(text(), absent).not.toContain(absent);
    expect(trail()).toEqual([["Home", "/customer"], ["Explore", "/customer/explore?tab=experiences"], ["Melaka", "/customer/explore?tab=experiences&state=Melaka"], ["Brass Lamp", null]]);
    for (const term of ["Sold by", "Outlet", "Phone"]) expect(row(term), term).toBeUndefined();
    expect(all((el) => el.hasAttribute("data-buy-bar") || el.hasAttribute("data-card") || el.hasAttribute("data-chat"))).toHaveLength(0);
  });

  it("disables both buttons when out of stock", async () => {
    await render(product({ availableStock: 0 }));
    expect(text()).toContain("Out of stock");
    expect(text()).not.toContain("Quantity");
    expect([button("Add to Cart").disabled, button("Buy Now").disabled]).toEqual([true, true]);
  });

  it("limits the quantity to the stock and adds the chosen line", async () => {
    await render(product({ availableStock: 2 }));
    await click(button("Increase quantity"));
    expect(button("Increase quantity").disabled).toBe(true);
    await click(button("Add to Cart"));
    expect(mocks.addItem).toHaveBeenCalledExactlyOnceWith({ activityId: "p1", variantId: "std", slotId: undefined, outletId: "Bangsar", qty: 2 });
    expect(hrefs()).toContain("/customer/cart");
    expect(text()).toContain("Continue exploring");
  });

  it("counts what is already in the cart before adding more", async () => {
    mocks.cartItems = [{ activityId: "p1", variantId: "std", outletId: "Bangsar", qty: 1 }];
    await render(product({ availableStock: 1 }));
    await click(button("Add to Cart"));
    expect(mocks.addItem).not.toHaveBeenCalled();
    expect(all((el) => el.getAttribute("role") === "alert")[0].textContent).toContain("You already have 1 in your cart");
    await click(button("Buy Now"));
    expect(mocks.buyNow).toHaveBeenCalledTimes(1);
  });

  it("asks to sign in again when the session ended", async () => {
    mocks.addItem.mockRejectedValue(new CartMutationError("UNAUTHORIZED", "Sign in required", 401));
    await render();
    await click(button("Add to Cart"));
    expect(mocks.announceSessionEnded).toHaveBeenCalledTimes(1);
    expect(all((el) => el.getAttribute("role") === "alert")).toHaveLength(0);
  });

  it("offers up to six options as buttons and more in a dropdown", async () => {
    const variants = (count: number) => Array.from({ length: count }, (_, index) => ({ id: `v${index}`, label: `Size ${index}`, priceDelta: index }));
    await render(product({ variants: variants(6) }));
    await click(all((el) => el.tagName === "BUTTON" && el.textContent.startsWith("Size 2"))[0]);
    expect(text()).toContain("RM12.00");
    expect(all((el) => el.getAttribute("role") === "combobox")).toHaveLength(0);
    await render(product({ variants: variants(7) }));
    expect(all((el) => el.getAttribute("role") === "combobox")).toHaveLength(1);
  });

  it.each(["activity", "food"])("asks a %s booking for its date, then its time, before buying", async (categorySlug) => {
    await render(product({ categorySlug, typeSlugs: [], requiresBooking: true }), { initialSlots: [slot("s1"), slot("other", "Ipoh")] });
    const booking = () => findOne(container, (el) => el.hasAttribute("data-booking"));
    expect(booking().getAttribute("data-booking")).toBe("s1");
    expect(text()).toContain("Location");
    await click(button("Buy Now"));
    expect(booking().getAttribute("data-error")).toBe("date");
    await click(findOne(container, (el) => el.hasAttribute("data-pick-date")));
    expect(booking().getAttribute("data-error")).toBe("none");
    await click(button("Add to Cart"));
    expect(booking().getAttribute("data-error")).toBe("time");
    expect(mocks.focusFirstMissing).toHaveBeenCalledTimes(2);
    expect(mocks.addItem).not.toHaveBeenCalled();
    expect(mocks.buyNow).not.toHaveBeenCalled();
    await click(findOne(container, (el) => el.hasAttribute("data-pick-time")));
    expect(text()).toContain("2 left");
    await click(button("Add to Cart"));
    expect(mocks.addItem).toHaveBeenCalledWith(expect.objectContaining({ slotId: "s1", qty: 1 }));
  });

  it("shows the own price of the chosen time", async () => {
    await render(product({ requiresBooking: true }), { initialSlots: [{ ...slot("s1"), priceOverride: 60 }] });
    await click(findOne(container, (el) => el.hasAttribute("data-pick-date")));
    expect(text()).not.toContain("RM60.00");
    await click(findOne(container, (el) => el.hasAttribute("data-pick-time")));
    expect(text()).toContain("RM60.00");
  });

  it("disables both buttons for a booking without dates", async () => {
    await render(product({ requiresBooking: true }), { initialSlots: [] });
    expect([button("Add to Cart").disabled, button("Buy Now").disabled]).toEqual([true, true]);
    expect(text()).not.toContain("Quantity");
  });

  it("buys now once on a double press, then opens checkout once", async () => {
    let finish!: () => void;
    mocks.buyNow.mockImplementation(() => new Promise<void>((resolve) => { finish = resolve; }));
    await render();
    const buy = button("Buy Now");
    await act(async () => { buy.click(); buy.click(); button("Add to Cart").click(); });
    expect(mocks.buyNow).toHaveBeenCalledExactlyOnceWith({ activityId: "p1", variantId: "std", slotId: undefined, outletId: "Bangsar", qty: 1 });
    expect(mocks.addItem).not.toHaveBeenCalled();
    expect(mocks.push).not.toHaveBeenCalled();
    await act(async () => finish());
    expect(mocks.push).toHaveBeenCalledExactlyOnceWith("/customer/checkout");
  });

  it("keeps Buy now closed while the cart loads", async () => {
    mocks.itemsLoading = true;
    await render();
    expect([button("Add to Cart").disabled, button("Buy Now").disabled]).toEqual([false, true]);
  });

  it.each(["Buy Now", "Add to Cart"])("shows the cart error and stays when %s fails", async (label) => {
    mocks.buyNow.mockRejectedValue(new Error("offline"));
    mocks.addItem.mockRejectedValue(new Error("offline"));
    await render();
    await click(button(label));
    expect(all((el) => el.getAttribute("role") === "alert")[0].textContent).toBe(customer.ui.activity.cartError);
    expect(mocks.push).not.toHaveBeenCalled();
    expect(button(label).disabled).toBe(false);
  });

  it("changes nothing for someone who may not use the cart", async () => {
    mocks.allowed = false;
    await render();
    await click(button("Buy Now"));
    await click(button("Add to Cart"));
    expect(mocks.buyNow).not.toHaveBeenCalled();
    expect(mocks.addItem).not.toHaveBeenCalled();
  });

  it("shows at most four cards of the same vendor, without naming the seller again", async () => {
    await render(product(), { relatedScope: "vendor", relatedProducts: ["a", "b", "c", "d", "e"].map((id) => product({ id })) });
    expect(all((el) => el.hasAttribute("data-card")).map((el) => [el.getAttribute("data-card"), el.getAttribute("data-seller")])).toEqual([["a", "false"], ["b", "false"], ["c", "false"], ["d", "false"]]);
    expect(text()).toContain("From the Same Vendor");
  });

  it("shows the vendor's initials without a logo, the outlet with its open status, Chat, and Visit outlet to the outlet", async () => {
    const everyDay = Object.fromEntries(["mon", "tue", "wed", "thu", "fri", "sat", "sun"].map((day) => [day, [{ open: "00:00", close: "23:59" }]]));
    await render(product({ outlet: { ...product().outlet, operatingHours: everyDay } as unknown as ComputedActivity["outlet"] }));
    expect(vendorPanel().textContent).toContain("VO");
    expect(findOne(vendorPanel(), (el) => el.tagName === "H2").textContent).toBe("Vendor One");
    expect(vendorPanel().textContent).toContain("Bangsar");
    expect(vendorPanel().textContent).toMatch(/Open now|Closed now/);
    expect(hasButton("Chat")).toBe(true);
    expect(visitOutlet()).toBe("/customer/outlets/Bangsar");
    expect(row("Sold by")).toBe("Vendor One");
    expect(hrefs()).toContain("/customer/vendors/v1");
  });

  it("puts the vendor's cover behind the panel and heads the text with About", async () => {
    await render(product(), { vendorCoverUrl: "vendor-images/cover.jpg" });
    expect(findElements(vendorPanel(), (el) => (el.getAttribute("data-src") ?? "").includes("vendor-images/cover.jpg"))).toHaveLength(1);
    expect(findOne(container, (el) => el.getAttribute("id") === "product-description").textContent).toBe("About");
  });
});
