import { afterEach, describe, expect, it, vi } from "vitest";
import { edgeColorFromPixels, readImageEdgeColor } from "@/lib/customer/image-edge-color";

const W = 60;
const H = 75;

/** A W×H RGBA buffer: the outer band in one colour, the centre in another. */
function pixels(band: [number, number, number], centre: [number, number, number]) {
  const data = new Uint8ClampedArray(W * H * 4);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const inBand = x < 5 || x >= W - 5 || y < 6 || y >= H - 6;
      const [r, g, b] = inBand ? band : centre;
      data.set([r, g, b, 255], (y * W + x) * 4);
    }
  }
  return data;
}

describe("edgeColorFromPixels", () => {
  it("caps a bright edge so the brightest channel is 46", () => {
    expect(edgeColorFromPixels(pixels([200, 100, 50], [0, 0, 0]), W, H)).toBe("46 23 12");
  });

  it("keeps an already dark edge as it is", () => {
    expect(edgeColorFromPixels(pixels([10, 20, 30], [255, 255, 255]), W, H)).toBe("10 20 30");
  });

  it("ignores the centre of the photo", () => {
    expect(edgeColorFromPixels(pixels([10, 20, 30], [0, 0, 0]), W, H)).toBe("10 20 30");
  });
});

describe("readImageEdgeColor", () => {
  afterEach(() => { vi.unstubAllGlobals(); });

  /** An Image stand-in that fires onload or onerror when its src is set. */
  const stubImage = (outcome: "load" | "error") => {
    vi.stubGlobal("Image", class {
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      crossOrigin = "";
      set src(_value: string) { queueMicrotask(() => (outcome === "load" ? this.onload?.() : this.onerror?.())); }
    });
  };
  const stubCanvas = (getImageData: () => { data: Uint8ClampedArray }) => {
    vi.stubGlobal("document", { createElement: () => ({ width: 0, height: 0, getContext: () => ({ drawImage: () => {}, getImageData }) }) });
  };

  it("returns null without a document (server render)", async () => {
    vi.stubGlobal("document", undefined);
    await expect(readImageEdgeColor("/poster.jpg")).resolves.toBeNull();
  });

  it("returns null when the image fails to load", async () => {
    stubImage("error");
    stubCanvas(() => ({ data: pixels([10, 20, 30], [0, 0, 0]) }));
    await expect(readImageEdgeColor("/poster.jpg")).resolves.toBeNull();
  });

  it("returns null when the canvas is tainted", async () => {
    stubImage("load");
    stubCanvas(() => { throw new Error("SecurityError"); });
    await expect(readImageEdgeColor("/poster.jpg")).resolves.toBeNull();
  });

  it("returns the edge colour of a loaded image", async () => {
    stubImage("load");
    stubCanvas(() => ({ data: pixels([10, 20, 30], [0, 0, 0]) }));
    await expect(readImageEdgeColor("/poster.jpg")).resolves.toBe("10 20 30");
  });
});
