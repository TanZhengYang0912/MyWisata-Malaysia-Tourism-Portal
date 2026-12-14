/** Night blue (rgb 14 22 48), shown until a photo's edge colour is known or when it cannot be read. */
export const HERO_EDGE_FALLBACK = "14 22 48";

const SAMPLE_WIDTH = 60;
const SAMPLE_HEIGHT = 75;
// Keeps the yellow hero title readable on the edge colour.
const MAX_CHANNEL = 46;

/**
 * The colour a photo's edges fade into, as an "r g b" triplet for `rgb(var(--x))`: the average of the darkest 40%
 * of the outer band (5 px left and right, 6 px top and bottom), scaled down so no channel exceeds 46.
 */
export function edgeColorFromPixels(data: Uint8ClampedArray, width: number, height: number): string {
  const band: [number, number, number][] = [];
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (x >= 5 && x < width - 5 && y >= 6 && y < height - 6) continue;
      const index = (y * width + x) * 4;
      band.push([data[index], data[index + 1], data[index + 2]]);
    }
  }
  band.sort((a, b) => a[0] + a[1] + a[2] - (b[0] + b[1] + b[2]));
  const dark = band.slice(0, Math.max(1, Math.ceil(band.length * 0.4)));
  const average = [0, 1, 2].map((channel) => dark.reduce((sum, pixel) => sum + pixel[channel], 0) / dark.length);
  const scale = Math.min(1, MAX_CHANNEL / (Math.max(...average) || 1));
  return average.map((value) => Math.round(value * scale)).join(" ");
}

/**
 * Reads the edge colour of an image in the browser. Null on the server, without a 2D canvas, when the image fails,
 * or when the canvas is tainted (a cross-origin image without CORS), so callers keep their fallback.
 */
export async function readImageEdgeColor(src: string): Promise<string | null> {
  if (typeof document === "undefined" || typeof Image === "undefined") return null;
  try {
    const image = new Image();
    image.crossOrigin = "anonymous";
    await new Promise<void>((resolve, reject) => {
      image.onload = () => resolve();
      image.onerror = () => reject(new Error("image failed to load"));
      image.src = src;
    });
    const canvas = document.createElement("canvas");
    canvas.width = SAMPLE_WIDTH;
    canvas.height = SAMPLE_HEIGHT;
    const context = canvas.getContext("2d");
    if (!context) return null;
    context.drawImage(image, 0, 0, SAMPLE_WIDTH, SAMPLE_HEIGHT);
    return edgeColorFromPixels(context.getImageData(0, 0, SAMPLE_WIDTH, SAMPLE_HEIGHT).data, SAMPLE_WIDTH, SAMPLE_HEIGHT);
  } catch {
    // A missing or blocked image only costs the tint; the hero keeps its fallback colour.
    return null;
  }
}
