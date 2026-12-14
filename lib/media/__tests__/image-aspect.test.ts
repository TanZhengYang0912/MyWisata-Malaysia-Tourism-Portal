import { describe, expect, it } from "vitest";
import { clampCropAreaToBounds, computeTwoSideInitialCropPercentages, croppedFileName, croppedOutputSize, croppedOutputType, isValidNonOverlappingCropPair, needsCrop } from "@/lib/media/image-aspect";

describe("needsCrop", () => {
  it("passes photos that already match the shape, within 2%", () => {
    expect(needsCrop(1600, 1200, "photo")).toBe(false);
    expect(needsCrop(4032, 3024, "photo")).toBe(false);
    expect(needsCrop(1000, 1015, "square")).toBe(false);
    expect(needsCrop(1920, 1080, "banner")).toBe(false);
  });

  it("asks for a crop when the shape differs", () => {
    expect(needsCrop(3024, 4032, "photo")).toBe(true);
    expect(needsCrop(1920, 1080, "photo")).toBe(true);
    expect(needsCrop(1600, 1200, "square")).toBe(true);
    expect(needsCrop(1600, 1200, "cover")).toBe(true);
  });

  it("does not ask for a crop when the size is unknown", () => {
    expect(needsCrop(0, 0, "photo")).toBe(false);
    expect(needsCrop(Number.NaN, 100, "photo")).toBe(false);
  });
});

describe("cropped output", () => {
  it("scales the long side down to 2000 px and keeps the shape", () => {
    expect(croppedOutputSize({ width: 4000, height: 3000 })).toEqual({ width: 2000, height: 1500 });
    expect(croppedOutputSize({ width: 1200, height: 1200 })).toEqual({ width: 1200, height: 1200 });
  });

  it("keeps PNG and WebP, turns anything else into JPEG, and fixes the extension", () => {
    expect(croppedOutputType("image/png")).toBe("image/png");
    expect(croppedOutputType("image/webp")).toBe("image/webp");
    expect(croppedOutputType("image/jpeg")).toBe("image/jpeg");
    expect(croppedOutputType("image/heic")).toBe("image/jpeg");
    expect(croppedFileName("IMG_1234.HEIC", "image/jpeg")).toBe("IMG_1234.jpg");
    expect(croppedFileName("logo.png", "image/png")).toBe("logo.png");
    expect(croppedFileName(".jpg", "image/jpeg")).toBe("photo.jpg");
  });
});

describe("two-sided document crop regions", () => {
  it("accepts separate crop areas fully inside the source image", () => {
    expect(isValidNonOverlappingCropPair(
      { x: 20, y: 10, width: 300, height: 190 },
      { x: 20, y: 220, width: 300, height: 190 },
      400,
      500,
    )).toBe(true);
  });

  it("rejects overlap, out-of-bounds, empty and invalid crop areas", () => {
    const front = { x: 20, y: 10, width: 300, height: 190 };
    expect(isValidNonOverlappingCropPair(front, { x: 20, y: 180, width: 300, height: 190 }, 400, 500)).toBe(false);
    expect(isValidNonOverlappingCropPair(front, { x: 350, y: 220, width: 100, height: 190 }, 400, 500)).toBe(false);
    expect(isValidNonOverlappingCropPair(front, { x: 20, y: 220, width: 0, height: 190 }, 400, 500)).toBe(false);
    expect(isValidNonOverlappingCropPair(front, { x: Number.NaN, y: 220, width: 300, height: 190 }, 400, 500)).toBe(false);
  });

  it("clamps 1-2px react-easy-crop rounding overshoots without masking real out-of-bounds crops", () => {
    const roundedEdge = clampCropAreaToBounds({ x: -1, y: 0, width: 401, height: 190 }, 400, 500);
    expect(roundedEdge).toEqual({ x: 0, y: 0, width: 400, height: 190 });
    const roundedBottom = clampCropAreaToBounds({ x: 0, y: 220, width: 400, height: 281 }, 400, 500);
    expect(isValidNonOverlappingCropPair(roundedEdge, roundedBottom, 400, 500)).toBe(true);

    const trulyOut = clampCropAreaToBounds({ x: 350, y: 220, width: 100, height: 190 }, 400, 500);
    expect(isValidNonOverlappingCropPair(roundedEdge, trulyOut, 400, 500)).toBe(false);
  });

  it("produces non-overlapping initial presets for portrait, square, and side-by-side photos", () => {
    for (const [w, h] of [[800, 1000], [1000, 1000], [1600, 1200], [2000, 800]] as const) {
      const { front, back } = computeTwoSideInitialCropPercentages(w, h, 85.6 / 53.98);
      const frontPx = { x: (front.x / 100) * w, y: (front.y / 100) * h, width: (front.width / 100) * w, height: (front.height / 100) * h };
      const backPx = { x: (back.x / 100) * w, y: (back.y / 100) * h, width: (back.width / 100) * w, height: (back.height / 100) * h };
      expect(isValidNonOverlappingCropPair(frontPx, backPx, w, h)).toBe(true);
    }
  });
});
