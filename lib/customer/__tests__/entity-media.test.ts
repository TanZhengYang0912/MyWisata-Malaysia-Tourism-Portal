import { describe, expect, it } from "vitest";
import {
  hasUniqueGalleryContent,
  selectEntityGallery,
  selectOutletCover,
  selectOutletPhotos,
  type EntityMediaRow,
} from "@/lib/customer/entity-media";
import { AUTO_COVER_ASSET_ID } from "@/lib/vendor/outlet-cover";

const rows: EntityMediaRow[] = [
  { url: "https://cdn.example/vendor-1.svg", altText: "Front", mediaType: "gallery", sortOrder: 2, contentHash: "hash-2" },
  { url: "https://cdn.example/vendor-0.svg", altText: "Exterior", mediaType: "gallery", sortOrder: 1, contentHash: "hash-1" },
  { url: "https://cdn.example/logo.svg", altText: "Logo", mediaType: "logo", sortOrder: 0, contentHash: "logo-hash" },
  { url: "https://cdn.example/vendor-0.svg", altText: "Duplicate URL", mediaType: "gallery", sortOrder: 3, contentHash: "hash-1" },
];

describe("entity media", () => {
  it("selects ordered, unique gallery items without treating logos as slides", () => {
    expect(selectEntityGallery(rows)).toEqual([
      { url: "https://cdn.example/vendor-0.svg", alt: "Exterior" },
      { url: "https://cdn.example/vendor-1.svg", alt: "Front" },
    ]);
  });

  it("rejects duplicate content hashes across gallery assets", () => {
    expect(hasUniqueGalleryContent(rows)).toBe(false);
    expect(hasUniqueGalleryContent(rows.slice(0, 3))).toBe(true);
  });

  it("requires the requested minimum gallery size", () => {
    expect(selectEntityGallery(rows, 3)).toHaveLength(0);
    expect(selectEntityGallery([
      ...rows,
      { url: "https://cdn.example/vendor-2.svg", altText: "Detail", mediaType: "gallery", sortOrder: 4, contentHash: "hash-3" },
    ], 3)).toHaveLength(3);
  });
});

describe("selectOutletPhotos", () => {
  const managerPhotos = [{ url: "/manager.jpg" }];
  const samplePhotos = [{ url: "/sample-1.jpg" }, { url: "/sample-2.jpg" }];

  it("lets a shop's published photos replace the sample photos as a whole", () => {
    expect(selectOutletPhotos({ isHotel: false, isPublished: true, managerPhotos, samplePhotos })).toEqual(managerPhotos);
  });

  it("keeps the sample photos for an unpublished page and for one published without photos", () => {
    expect(selectOutletPhotos({ isHotel: false, isPublished: false, managerPhotos, samplePhotos })).toEqual(samplePhotos);
    expect(selectOutletPhotos({ isHotel: false, isPublished: true, managerPhotos: [], samplePhotos })).toEqual(samplePhotos);
  });

  it("always keeps a hotel's approved photos", () => {
    expect(selectOutletPhotos({ isHotel: true, isPublished: true, managerPhotos, samplePhotos })).toEqual(samplePhotos);
  });
});

describe("selectOutletCover", () => {
  const document = { hero: { imageUrl: "/cover.jpg" }, gallery: [{ url: "/manager.jpg" }] };
  const bare = { hero: { imageUrl: "" }, gallery: document.gallery };
  const samplePhotos = [{ url: "/sample-1.jpg" }, { url: "/sample-2.jpg" }];

  it("takes a shop's published cover before its sample photos", () => {
    expect(selectOutletCover({ isHotel: false, isPublished: true, document, samplePhotos })).toBe("/cover.jpg");
  });

  it("falls back to the first sample photo, then the published gallery", () => {
    expect(selectOutletCover({ isHotel: false, isPublished: true, document: bare, samplePhotos })).toBe("/sample-1.jpg");
    expect(selectOutletCover({ isHotel: false, isPublished: true, document: bare, samplePhotos: [] })).toBe("/manager.jpg");
  });

  it("lets a cover the studio filled in follow the shop photos", () => {
    const automatic = { hero: { imageUrl: "/old.jpg", assetId: AUTO_COVER_ASSET_ID }, gallery: document.gallery };
    const removed = { hero: { imageUrl: "/old.jpg", assetId: "shop:0:/old.jpg" }, gallery: document.gallery };
    expect(selectOutletCover({ isHotel: false, isPublished: true, document: automatic, samplePhotos })).toBe("/sample-1.jpg");
    expect(selectOutletCover({ isHotel: false, isPublished: true, document: removed, samplePhotos })).toBe("/sample-1.jpg");
    expect(selectOutletCover({ isHotel: false, isPublished: true, document: automatic, samplePhotos: [] })).toBe("/old.jpg");
  });

  it("never takes a shop's cover from an unpublished page", () => {
    expect(selectOutletCover({ isHotel: false, isPublished: false, document, samplePhotos })).toBe("/sample-1.jpg");
    expect(selectOutletCover({ isHotel: false, isPublished: false, document, samplePhotos: [] })).toBeUndefined();
  });

  it("keeps a hotel's approved photo first", () => {
    expect(selectOutletCover({ isHotel: true, isPublished: true, document, samplePhotos })).toBe("/sample-1.jpg");
    expect(selectOutletCover({ isHotel: true, isPublished: true, document, samplePhotos: [] })).toBe("/cover.jpg");
  });
});
