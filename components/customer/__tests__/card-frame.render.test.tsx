import { translateCommon } from "@/tests/stubs/common-translation";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { VendorProductCardData } from "@/lib/customer/vendor-page";

vi.mock("next/link", () => ({ default: ({ href, children, ...props }: React.AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }) => <a href={href} {...props}>{children}</a> }));
vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, options?: Record<string, unknown>) => {
      if (key.startsWith("common:")) return translateCommon(key, options);
      return options?.count === undefined ? key : `${key}:${options.count}`;
    },
  }),
}));
vi.mock("@/components/providers/wishlist", () => ({
  useOptionalWishlist: () => ({}),
  useWishlist: () => ({ savedIds: new Set<string>(), savedOutletIds: new Set<string>(), toggleSaved: vi.fn(), toggleSavedOutlet: vi.fn() }),
}));
vi.mock("@/components/customer/use-customer-capability-gate", () => ({ useCustomerCapabilityGate: () => () => true }));
vi.mock("@/components/customer/product-save-button", () => ({ ProductSaveButton: () => <button type="button" data-save>Save</button> }));
vi.mock("@/components/shared/share-button", () => ({ ShareButton: ({ shareType }: { shareType: string }) => <button type="button" data-share={shareType}>Share</button> }));
vi.mock("@/components/customer/localized-content", () => ({ LocalizedContent: ({ sourceText, children }: { sourceText: string; children?: (value: { text: string; control: null }) => React.ReactNode }) => children ? children({ text: sourceText, control: null }) : <span>{sourceText}</span> }));
vi.mock("@/components/shared/reference-price", () => ({ ReferencePrice: ({ amountMYR }: { amountMYR: number }) => <span>RM{amountMYR}</span> }));

import { CardFrame } from "@/components/customer/card-frame";
import { ProductCard } from "@/components/customer/product-card";
import { VendorCard } from "@/components/customer/vendor-card";
import { OutletCard } from "@/components/customer/outlet-card";
import { PlaceActivityCard } from "@/components/customer/place-activity-card";
import { toVendorCatalogueCard } from "@/lib/customer/product-catalogue";
import { SeeMoreLink } from "@/components/customer/see-more-link";

const product: VendorProductCardData = {
  id: "p1", vendorId: "v1", name: "Mossy Forest Guided Walk", description: null, productType: "activity",
  imageUrl: null, fromPrice: 80, requiresBooking: true, rating: 4.8, reviews: 12,
  soldAt: [{ id: "o1", name: "Outlet 1", price: 80, city: "Brinchang", state: "Pahang", operatingHours: null }],
};

/** The stretched link holds only the title; save and share sit outside it, so they never navigate. */
function linkOf(markup: string) {
  const links = markup.match(/<a [^>]*>[\s\S]*?<\/a>/g) ?? [];
  expect(links).toHaveLength(1);
  return links[0];
}

/** Matches lucide's Map icon class but not MapPin's. */
const MAP_ICON = /lucide-map(?!-)/;

describe("ProductCard on the shared CardFrame", () => {
  it("has no box, zooms only the photo on hover, and puts the price under a hairline", () => {
    const markup = renderToStaticMarkup(<ProductCard vendorListing={{ ...product, imageUrl: "https://example.test/p1.jpg" }} returnTo="/customer/vendor/v1" />);
    const article = markup.match(/<article [^>]*>/)?.[0] ?? "";
    expect(article).not.toContain("border-border");
    expect(article).not.toContain("bg-card");
    expect(article).not.toContain("scale-[1.04]");
    expect(markup).toContain("rounded-[6px] bg-secondary aspect-[1.3]");
    expect(markup.match(/<img [^>]*>/)?.[0]).toContain("group-hover/card:scale-[1.04]");
    expect(markup.indexOf("border-t border-border pt-3")).toBeLessThan(markup.indexOf("RM80"));
    expect(markup.indexOf("border-t border-border pt-3")).toBeGreaterThan(markup.indexOf("Brinchang, Pahang"));
  });

  it("serves Supabase photos through /_next/image and other hosts as-is", () => {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://abcdefghijklmnop.supabase.co");
    const supabasePhoto = "https://abcdefghijklmnop.supabase.co/storage/v1/object/public/product-images/x.jpg";
    const resized = renderToStaticMarkup(<ProductCard vendorListing={{ ...product, imageUrl: supabasePhoto }} returnTo="/customer/vendor/v1" />).match(/<img [^>]*>/)?.[0] ?? "";
    expect(resized).toContain("/_next/image?url=");
    expect(resized).not.toContain("/render/image/");
    expect(resized).toContain("srcSet=");
    const otherProject = renderToStaticMarkup(<ProductCard vendorListing={{ ...product, imageUrl: "https://otherprojectabcdef.supabase.co/storage/v1/object/public/product-images/x.jpg" }} returnTo="/customer/vendor/v1" />).match(/<img [^>]*>/)?.[0] ?? "";
    expect(otherProject).toContain("/_next/image?url=");
    vi.unstubAllEnvs();
    const external = renderToStaticMarkup(<ProductCard vendorListing={{ ...product, imageUrl: "https://example.test/x.jpg" }} returnTo="/customer/vendor/v1" />).match(/<img [^>]*>/)?.[0] ?? "";
    expect(external).toContain('src="https://example.test/x.jpg"');
    expect(external).not.toContain("/_next/image");
  });

  it("marks a count of locations with the Map icon, not the pin", () => {
    const twoOutlets = { ...product, soldAt: [...product.soldAt, { id: "o2", name: "Outlet 2", price: 90, city: "Ipoh", state: "Perak", operatingHours: null }] };
    const markup = renderToStaticMarkup(<ProductCard vendorListing={twoOutlets} returnTo="/customer/vendor/v1" />);
    expect(markup).toContain("ui.vendor.locationCount:2");
    expect(markup).toMatch(MAP_ICON);
    expect(markup).not.toContain("lucide-map-pin");
  });

  it("links the whole card through the title, with save and share above the link", () => {
    const markup = renderToStaticMarkup(<ProductCard vendorListing={product} vendorName="Highlands Guides" returnTo="/customer/vendor/v1" />);
    const link = linkOf(markup);
    expect(link).toContain('data-card-link=""');
    expect(link).toContain("after:absolute after:inset-0");
    expect(link).not.toContain("data-save");
    expect(link).not.toContain("data-share");
    expect(markup).toContain("data-save");
    expect(markup).toContain('data-share="product"');
    expect(markup).toContain("z-20");
  });

  it("shows Type · Vendor, a two-line title, the rating on the photo and the single outlet's place", () => {
    const markup = renderToStaticMarkup(<ProductCard vendorListing={product} vendorName="Highlands Guides" returnTo="/customer/vendor/v1" />);
    expect(markup).toContain("categories.activity · Highlands Guides");
    expect(markup).toContain("line-clamp-2 h-[2.36em]");
    expect(markup).toContain("font-[family-name:var(--font-display)]");
    expect(markup).toContain("text-primary max-sm:text-base");
    expect(markup).toContain('data-slot="photo-rating-badge"');
    expect(markup).toContain("Brinchang, Pahang");
    expect(markup).toContain("lucide-map-pin");
    expect(markup).toContain("outletId=o1");
  });

  it("says From only when several outlets sell it, and never per person", () => {
    const single = renderToStaticMarkup(<ProductCard vendorListing={product} returnTo="/customer" />);
    const multi = renderToStaticMarkup(<ProductCard vendorListing={{ ...product, soldAt: [...product.soldAt, { ...product.soldAt[0], id: "o2", price: 60 }] }} returnTo="/customer" />);
    expect(single).not.toContain("ui.vendor.from");
    expect(multi).toContain("ui.vendor.from");
    expect(multi).toContain("RM60");
    expect(multi).toContain("ui.vendor.locationCount:2");
    expect(multi).not.toContain("outletId=");
    for (const markup of [single, multi]) expect(markup).not.toContain("ui.labels.person");
  });

  it("offers no Book or Buy action and no Sponsored or Featured label", () => {
    const listing = { ...toVendorCatalogueCard(product), sponsored: true, featured: true };
    const markup = renderToStaticMarkup(<ProductCard listing={listing} returnTo="/customer/explore" />);
    for (const key of ["ui.actions.bookNow", "ui.actions.buyNow", "ui.actions.viewDetails", "ui.labels.sponsored", "ui.labels.featured"]) {
      expect(markup).not.toContain(key);
    }
  });

  it("adds / night for hotels", () => {
    const hotel = {
      id: "h1", name: "Room", image: null, category: "Stay", categorySlug: "accommodation", price: 200, rating: 0, reviews: 0,
      outlet: { id: "out-h", name: "Hill Hotel", vendorName: "Hill Group", city: "Ipoh", state: "Perak" },
      property: { roomTypeCount: 3, fromPrice: 180 },
    } as never;
    const markup = renderToStaticMarkup(<ProductCard activity={hotel} />);
    expect(markup).toContain("Hill Hotel");
    expect(markup).toContain("RM180");
    expect(markup).toContain("/ ui.activityDetail.priceUnits.perNight");
    expect(markup).toContain("ui.property.roomTypes:3");
  });

  it("hides unavailable ratings without claiming that the product has no reviews", () => {
    const listing = { ...toVendorCatalogueCard(product), rating: 0, reviews: 0, ratingKnown: false };
    const markup = renderToStaticMarkup(<ProductCard listing={listing} returnTo="/customer" />);
    expect(markup).not.toContain("photo-rating-badge");
    expect(markup).not.toContain("ui.activity.noReviewsYet");
  });
});


describe("VendorCard and OutletCard", () => {
  const vendor = { id: "v1", name: "Kopi Kedai Lama", coverUrl: null, logoUrl: null, outlets: [{ id: "o1", name: "Main", city: "George Town", state: "Penang" }, { id: "o2", name: "Second", city: "Ipoh", state: "Perak" }] };

  it("shows the brand initials, the number of locations and Open now on one row, with share and no save", () => {
    const markup = renderToStaticMarkup(<VendorCard vendor={{ ...vendor, openNow: true }} />);
    expect(markup).toContain('data-vendor-card="v1"');
    expect(markup).toContain("ui.vendor.locationCount:2");
    expect(markup).toContain("ui.operatingHours.openNow");
    expect(markup).toContain('data-share="vendor"');
    expect(markup).not.toContain("data-save");
    expect(markup).toContain("/customer/vendors/v1");
    expect(markup).toMatch(MAP_ICON);
    expect(markup).not.toContain("lucide-map-pin");
    expect(markup.indexOf("border-t border-border pt-3")).toBeLessThan(markup.indexOf("ui.vendor.locationCount:2"));
    expect(markup).toContain("border-[3px] border-background");
  });

  it("serves a Supabase logo through Next's /_next/image optimizer", () => {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://abcdefghijklmnop.supabase.co");
    const logoUrl = "https://abcdefghijklmnop.supabase.co/storage/v1/object/public/vendor-images/entities/vendor/v1/logo.png";
    const markup = renderToStaticMarkup(<VendorCard vendor={{ ...vendor, logoUrl }} />);
    vi.unstubAllEnvs();
    expect(markup).toContain("/_next/image?url=");
    expect(markup).not.toContain("/storage/v1/render/image/public/");
  });

  it("leaves out the rating and open state when they are unknown", () => {
    const markup = renderToStaticMarkup(<VendorCard vendor={vendor} />);
    expect(markup).not.toContain("photo-rating-badge");
    expect(markup).not.toContain("ui.operatingHours");
  });

  it("names one outlet with its vendor, location and Closed now", () => {
    const markup = renderToStaticMarkup(<OutletCard outlet={{ id: "o1", name: "Kopi Kedai Lama · Campbell", vendorName: "Kopi Kedai Lama", city: "George Town", state: "Penang", openNow: false }} href="/customer/shop/o1" />);
    expect(markup).toContain('data-outlet-card="o1"');
    expect(markup).toContain("Kopi Kedai Lama</p>");
    expect(markup).toContain("George Town, Penang");
    expect(markup).toContain("lucide-map-pin");
    expect(markup).toContain("ui.operatingHours.closedNow");
    expect(markup).toContain('data-share="outlet"');
  });
});

describe("tile cards", () => {
  const listing = toVendorCatalogueCard(product);

  it("shows a square photo and a one-line title in the body font, with no hairline, and stays one link", () => {
    const markup = renderToStaticMarkup(<CardFrame layout="tile" href="/customer/x" imageUrl={null} imageAlt="A" title="A long name" footer="RM5" />);
    expect(markup).toContain('data-card-frame="tile"');
    expect(markup).toMatch(/<div class="[^"]*rounded-\[8px\][^"]*aspect-square/);
    const heading = markup.match(/<h3 [^>]*>/)?.[0] ?? "";
    for (const name of ["truncate", "text-base", "font-semibold"]) expect(heading).toContain(name);
    expect(heading).not.toContain("font-[family-name:var(--font-display)]");
    expect(heading).toContain('title="A long name"');
    expect(markup).not.toContain("border-t");
    expect(linkOf(markup)).toContain('data-card-link=""');
    expect(linkOf(markup)).toContain("after:absolute after:inset-0");
  });

  it("ProductCard: one save button and no share, price before rating, no meta line", () => {
    const markup = renderToStaticMarkup(<ProductCard tile listing={listing} returnTo="/customer/vendor/v1" />);
    expect(markup.match(/data-save/g)).toHaveLength(1);
    expect(markup).not.toContain("data-share");
    expect(markup).not.toContain("photo-rating-badge");
    expect(markup).not.toContain("categories.activity");
    expect(markup.indexOf("RM80")).toBeGreaterThan(-1);
    expect(markup.indexOf("RM80")).toBeLessThan(markup.indexOf("4.8 (12)"));
    expect(markup).toContain("outletId=o1");
  });

  it("ProductCard: no rating without reviews or when the lookup failed", () => {
    for (const patch of [{ rating: 0, reviews: 0 }, { ratingKnown: false }]) {
      const markup = renderToStaticMarkup(<ProductCard tile listing={{ ...listing, ...patch }} returnTo="/customer" />);
      expect(markup).not.toContain("lucide-star");
      expect(markup).not.toContain("ui.activity.noReviewsYet");
    }
  });

  it("ProductCard: Popular only when asked, Free for a zero price, From for several outlets", () => {
    const tile = (patch: Partial<typeof listing>, popular?: boolean) => renderToStaticMarkup(<ProductCard tile popular={popular} listing={{ ...listing, ...patch }} returnTo="/customer" />);
    expect(tile({})).not.toContain("ui.shop.popular");
    expect(tile({}, true)).toContain("ui.shop.popular");
    expect(tile({})).not.toContain("ui.vendor.from");
    expect(tile({ sales: { outletCount: 1, fromPrice: 0 } })).toContain("ui.placeActivity.free");
    const several = tile({ sales: { outletCount: 2, fromPrice: 60 } });
    expect(several.indexOf("ui.vendor.from")).toBeGreaterThan(-1);
    expect(several.indexOf("ui.vendor.from")).toBeLessThan(several.indexOf("RM60"));
  });

  it("OutletCard: short name with the full name as tooltip, city, rating and open state, and no share", () => {
    const outlet = { id: "o1", name: "Hameediyah — Lebuh Campbell", vendorName: "Hameediyah", city: "George Town", state: "Penang", rating: { value: 4.4, count: 5 }, openNow: true };
    const markup = renderToStaticMarkup(<OutletCard tile outlet={outlet} href="/customer/shop/o1" />);
    expect(linkOf(markup)).toMatch(/>Lebuh Campbell<\/a>/);
    expect(markup).toContain('title="Hameediyah — Lebuh Campbell"');
    expect(markup).toContain("George Town");
    expect(markup).not.toContain("Penang");
    expect(markup).toContain("4.4 (5)");
    expect(markup).toContain("ui.operatingHours.openNow");
    expect(markup).toContain("text-emerald-700");
    expect(markup).not.toContain("data-share");
    const closed = renderToStaticMarkup(<OutletCard tile outlet={{ ...outlet, openNow: false, rating: null }} href="/customer/shop/o1" />);
    expect(closed).toContain("text-red-700");
    expect(closed).not.toContain("lucide-star");
    expect(renderToStaticMarkup(<OutletCard tile outlet={{ ...outlet, openNow: undefined }} href="/customer/shop/o1" />)).not.toContain("ui.operatingHours");
  });
});

describe("PlaceActivityCard", () => {
  it("keeps the approved readable phone typography instead of compact product-card sizing", () => {
    const markup = renderToStaticMarkup(<PlaceActivityCard imageUrl={null} imageAlt="Trail" imageFallback={null} title="Trail" description="Full description" footer="Free Entry" />);
    expect(markup).toContain("max-sm:pt-3.5");
    expect(markup).toContain("max-sm:text-base");
    expect(markup).toContain("max-sm:text-sm");
    expect(markup).not.toContain("max-sm:text-[11px]");
    expect(markup).not.toContain("max-sm:text-[13px]");
  });
  it("uses the place layout with the full description, and is not a link without an href", () => {
    const markup = renderToStaticMarkup(<PlaceActivityCard imageUrl={null} imageAlt="Trail" imageFallback={null} tag="Free entry" meta="Official visitor information" title="Public Forest Walking Trail" description="A self-guided forest walk." footer="Free entry" />);
    expect(markup).toContain('data-card-frame="place"');
    expect(markup).toContain("A self-guided forest walk.");
    expect(markup).not.toContain("<a ");
    expect(markup).not.toContain("hover:scale-[1.04]");
  });
  it("leaves the description out entirely when there is none, even with translation", () => {
    for (const description of [undefined, "", "   "]) {
      const markup = renderToStaticMarkup(<PlaceActivityCard href="/customer/place/a" imageUrl={null} imageAlt="A" imageFallback={null} title="A Famosa" description={description} translation={{ entityType: "place", entityId: "p", titleField: "name", descriptionField: "intro" }} footer="Free Entry" />);
      expect(markup).not.toContain("leading-[1.65]");
    }
  });
});

it("gives See More the same yellow hover and press feedback as the paging arrows", () => {
  const markup = renderToStaticMarkup(<SeeMoreLink href="/customer/explore" />);
  expect(markup).toContain("hover:text-accent");
  expect(markup).toContain("active:text-accent");
});

it("drops the See more arrow", () => {
  expect(renderToStaticMarkup(<SeeMoreLink href="/customer/explore" />)).not.toContain("lucide-arrow-right");
});

it("places titleControl on its own row beneath the heading so translation controls never squeeze the title", () => {
  const markup = renderToStaticMarkup(
    <CardFrame
      href="/customer/activity/a1"
      imageUrl={null}
      imageAlt="Alor Setar Tower"
      title="Alor Setar Tower"
      titleControl={<><span>Machine translated</span><button type="button">Show original</button></>}
    />,
  );
  const headingEnd = markup.indexOf("</h3>");
  const controlIndex = markup.indexOf("Machine translated");
  expect(headingEnd).toBeGreaterThan(-1);
  expect(controlIndex).toBeGreaterThan(headingEnd);
  expect(markup).toContain("relative z-20 mt-1 flex w-fit max-w-full flex-wrap");
});

it("grows a title underline on hover only for cards that link, with no motion when reduced", () => {
  const linked = linkOf(renderToStaticMarkup(<ProductCard vendorListing={product} returnTo="/customer/vendor/v1" />));
  expect(linked).toContain("hover:bg-[length:100%_2px]");
  expect(linked).toContain("motion-reduce:transition-none");
  const unlinked = renderToStaticMarkup(<PlaceActivityCard imageUrl={null} imageAlt="Trail" imageFallback={null} title="Trail" footer="Free entry" />);
  expect(unlinked).not.toContain("hover:bg-[length:100%_2px]");
});
