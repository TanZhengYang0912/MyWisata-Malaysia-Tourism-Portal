import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  BLOCK_DEFAULT_SIZE,
  BLOCK_MIN_SIZE,
  canResizeBlockTo,
  createOutletPageBlock,
} from "@/lib/vendor/outlet-page-schema";
import { GRID_SIZE_PRESETS } from "@/lib/vendor/outlet-grid";

const rendererSource = readFileSync(
  "components/outlet/outlet-block-renderer.tsx",
  "utf8",
);

describe("outlet media block sizing", () => {
  it("starts image-bearing blocks at 12-col elastic Bento dimensions with minColSpan guardrails", () => {
    expect(BLOCK_DEFAULT_SIZE.image).toEqual([6, 3]);
    expect(BLOCK_DEFAULT_SIZE.image_text).toEqual([6, 3]);
    expect(BLOCK_DEFAULT_SIZE.gallery).toEqual([6, 3]);
    expect(BLOCK_DEFAULT_SIZE.product_grid).toEqual([12, 3]);

    expect(BLOCK_MIN_SIZE.image).toEqual([3, 2]);
    expect(BLOCK_MIN_SIZE.image_text).toEqual([6, 2]);
    expect(BLOCK_MIN_SIZE.gallery).toEqual([6, 2]);
    expect(BLOCK_MIN_SIZE.product_grid).toEqual([4, 2]);

    expect(GRID_SIZE_PRESETS).toContainEqual([4, 3]);
    expect(GRID_SIZE_PRESETS).toContainEqual([6, 3]);
    expect(GRID_SIZE_PRESETS).toContainEqual([12, 3]);

    const legacyImageBlock = { ...createOutletPageBlock("image"), x: 0, y: 0, w: 4, h: 2 };
    expect(canResizeBlockTo([legacyImageBlock], legacyImageBlock, 2, 2)).toBe(false);
    expect(canResizeBlockTo([legacyImageBlock], legacyImageBlock, 6, 3)).toBe(true);
  });

  it("creates new image blocks with media-safe 12-col dimensions and elastic height", () => {
    expect(createOutletPageBlock("image")).toMatchObject({ w: 6, colSpan: 6, minHeightPx: 240, aspectRatio: "4:3" });
    expect(createOutletPageBlock("image_text")).toMatchObject({ w: 6, colSpan: 6, minHeightPx: 240 });
    expect(createOutletPageBlock("gallery")).toMatchObject({ w: 6, colSpan: 6, minHeightPx: 240 });
    expect(createOutletPageBlock("product_grid")).toMatchObject({ w: 12, colSpan: 12 });
  });

  it("uses the unified elastic block renderer without fixed-height clipping", () => {
    expect(rendererSource).toContain("data-surface={contrast}");
    expect(rendererSource).toContain("minHeight: fullBlock.minHeightPx ? `${fullBlock.minHeightPx}px` : undefined");
  });
});
