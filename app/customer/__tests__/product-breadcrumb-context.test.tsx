import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ComputedActivity } from "@/backend/core/types";
import type { OutletChoice } from "@/backend/domains/catalogue";

let query = "";
const fetchMock = vi.fn();

vi.mock("next/link", () => ({ default: ({ href, children, ...props }: React.AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }) => <a href={href} {...props}>{children}</a> }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn() }),
  useSearchParams: () => new URLSearchParams(query),
}));
vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock("@/components/providers/auth", () => ({ useAuth: () => ({ currentUser: null }) }));
vi.mock("@/components/providers/cart", () => ({ useCart: () => ({ addItem: vi.fn(), buyNow: vi.fn(), itemsLoading: false }) }));
vi.mock("@/components/customer/use-customer-capability-gate", () => ({ useCustomerCapabilityGate: () => vi.fn() }));
vi.mock("@/components/shared/share-button", () => ({ ShareButton: ({ title, trailing }: { title: string; trailing?: React.ReactNode }) => <span data-share-title={title}>{trailing}</span> }));
vi.mock("@/components/shared/reference-price", () => ({ ReferencePrice: () => null }));
vi.mock("@/app/customer/activity/[id]/bodies/booking-panel", () => ({ BookingPanel: () => null }));
vi.mock("@/components/customer/ai-tag", () => ({ AiTag: () => null }));
vi.mock("@/components/customer/activity-reviews", () => ({ ActivityReviews: () => null }));
vi.mock("@/components/customer/activity-card", () => ({ ActivityCard: () => null }));
vi.mock("@/components/customer/product-chat-button", () => ({ ProductChatButton: ({ outletId, product, children }: { outletId: string; product: { id: string; name: string }; children: React.ReactNode }) => <span data-chat-outlet={outletId} data-chat-product={product.id} data-chat-name={product.name}>{children}</span> }));
vi.mock("@/components/customer/product-save-button", () => ({ ProductSaveButton: ({ productId, productName }: { productId: string; productName: string }) => <span data-save-id={productId} data-save-name={productName} /> }));
vi.mock("@/components/customer/localized-content", () => ({ LocalizedContent: ({ sourceText, initialResult, children }: { sourceText: string; initialResult?: { translatedText: string | null }; children?: (value: { text: string }) => React.ReactNode }) => { const text = initialResult?.translatedText ?? sourceText; return children ? children({ text }) : <span>{text}</span>; } }));
import { ActivityDetailClient } from "@/app/customer/activity/[id]/activity-detail-client";

function outlet(id: string, price: number): OutletChoice {
  return {
    outletId: id, outletName: `Outlet ${id}`, city: "Melaka", state: "Melaka", price, open: true, hours: "",
    verified: true, vendorId: "v1", vendorName: "Vendor One", rating: 0, reviews: 0, badgeSlugs: [], accommodationTypeSlugs: [],
  };
}

function activity(outletId = "cheap", categorySlug = "activity"): ComputedActivity {
  return {
    id: "p1", name: "Boat ride", description: "", categorySlug, image: "/boat-ride.jpg", price: 5, rating: 0, reviews: 0,
    variants: [], tags: [], highlights: [], includes: [], outletId, typeSlugs: [],
    outlet: { id: outletId, name: `Outlet ${outletId}`, city: "Melaka", state: "Melaka", vendorId: "v1", vendorName: "Vendor One", verified: true, badgeSlugs: [], accommodationTypeSlugs: [], hours: "", open: true },
  } as unknown as ComputedActivity;
}

function render(search: string, choices: OutletChoice[], base = activity(), locale: "en" | "zh-CN" | "ms" = "en") {
  query = search;
  const translatedName = locale === "zh-CN" ? "槟城海上之旅" : locale === "ms" ? "Lawatan Bot" : null;
  const initialProductTranslations = translatedName ? [{ entityType: "product" as const, entityId: base.id, field: "name" as const, translatedText: translatedName, sourceHash: null, pending: false, status: "translated" as const }] : [];
  return renderToStaticMarkup(<ActivityDetailClient initialActivity={base} initialSlots={[]} initialReviews={[]} outletChoices={choices} initialContentLocale={locale} initialProductTranslations={initialProductTranslations} />);
}

const crumbs = (markup: string) => [...markup.matchAll(/<nav[^>]*aria-label="ui\.place\.breadcrumb"[\s\S]*?<\/nav>/g)];
const chosenOutlet = (markup: string) => /data-chat-outlet="([^"]+)"/.exec(markup)?.[1];

describe("product outlet context", () => {
  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal("fetch", fetchMock);
  });

  it("shows one trail that ends with the product, with the default outlet chosen, for a direct Home entry", () => {
    const markup = render("", [outlet("cheap", 5), outlet("dear", 9)]);
    expect(crumbs(markup)).toHaveLength(1);
    expect(crumbs(markup)[0][0]).toContain('href="/customer/explore?tab=experiences"');
    expect(crumbs(markup)[0][0]).toContain('href="/customer/vendors/v1"');
    expect(crumbs(markup)[0][0]).toContain('href="/customer/outlets/cheap"');
    expect(crumbs(markup)[0][0]).toMatch(/aria-current="page"[^>]*>Boat ride</);
    expect(chosenOutlet(markup)).toBe("cheap");
    expect(markup).toContain('href="/customer/outlets/cheap"');
    expect(markup).toContain("Boat ride");
  });

  it("uses the outlet named in the link when it sells the product", () => {
    expect(chosenOutlet(render("outletId=dear", [outlet("cheap", 5), outlet("dear", 9)]))).toBe("dear");
  });

  it("falls back to the default outlet for an outlet that does not sell the product", () => {
    const markup = render("outletId=nope", [outlet("cheap", 5), outlet("dear", 9)]);
    expect(chosenOutlet(markup)).toBe("cheap");
    expect(markup).not.toContain("nope");
  });

  it("selects the default outlet for a multi-outlet product reached from a vendor page, ready to buy", () => {
    const markup = render("source=vendor", [outlet("cheap", 5), outlet("dear", 9)], activity("cheap", "food"));
    expect(chosenOutlet(markup)).toBe("cheap");
    expect(markup).toContain("ui.product.pickupFrom");
    expect(markup).toContain("ui.actions.addToCart");
    expect(markup).not.toContain("ui.activity.chooseOutletContinue");
    expect(markup).not.toContain("ui.labels.chooseOutlet");
  });

  it("includes the single actual outlet for a one-outlet product", () => {
    expect(chosenOutlet(render("source=vendor", []))).toBe("cheap");
  });

  it("renders without any client fetch", () => {
    render("", [outlet("cheap", 5), outlet("dear", 9)]);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each([["zh-CN", "槟城海上之旅"], ["ms", "Lawatan Bot"]] as const)("uses the same %s product name in all detail entry points", (locale, translatedName) => {
    const markup = render("", [outlet("cheap", 5)], activity(), locale);
    expect(markup.match(new RegExp(translatedName, "g"))).toHaveLength(6);
    expect(markup).toContain(`alt="${translatedName}"`);
    expect(markup).toContain(`data-share-title="${translatedName}"`);
    expect(markup).toContain(`data-chat-name="${translatedName}"`);
    expect(markup).toContain(`data-save-name="${translatedName}"`);
    expect(markup).toContain('data-save-id="p1"');
    expect(markup).toContain('data-chat-product="p1"');
    expect(markup).toContain('data-chat-outlet="cheap"');
    expect(markup).toContain('href="/customer/outlets/cheap"');
  });
});
