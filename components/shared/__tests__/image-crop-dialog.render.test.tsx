import { act, StrictMode, useEffect, type ReactNode } from "react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { findOne, installTestDom, TestElement, TestEvent, type TestDocument } from "@/components/shared/__tests__/render-test-dom";
import type { ImageShape } from "@/lib/media/image-aspect";

const size = vi.hoisted(() => ({ width: 1600, height: 1200 }));
const cropperProps = vi.hoisted(() => ({ latest: null as null | Record<string, unknown> }));

vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock("react-easy-crop", () => ({
  default: (props: Record<string, unknown>) => {
    cropperProps.latest = props;
    return null;
  },
}));
vi.mock("next/image", () => ({
  default: ({ unoptimized: _u, src, alt }: { unoptimized?: boolean; src?: string; alt?: string }) => (
    <span data-preview-src={src ?? ""} aria-label={alt ?? ""} />
  ),
}));
vi.mock("@/components/ui/dialog", () => {
  const Pass = ({ children, overlayClassName, ...props }: { children?: ReactNode; overlayClassName?: string } & Record<string, unknown>) => (
    <div data-overlay-class={overlayClassName} {...props}>{children}</div>
  );
  return { Dialog: Pass, DialogContent: Pass, DialogDescription: Pass, DialogFooter: Pass, DialogHeader: Pass, DialogTitle: Pass };
});

import { useImageCrop } from "../image-crop-dialog";

let document: TestDocument;
let createRoot: typeof import("react-dom/client").createRoot;
let container: TestElement;
let root: ReturnType<typeof createRoot>;
const captured: { hook?: ReturnType<typeof useImageCrop> } = {};

function Harness() {
  const imageCrop = useImageCrop();
  useEffect(() => { captured.hook = imageCrop; });
  return <>{imageCrop.cropDialog}</>;
}

beforeAll(async () => {
  document = installTestDom();
  ({ createRoot } = await import("react-dom/client"));
});

beforeEach(async () => {
  // Image loads asynchronously with the configured natural size.
  vi.stubGlobal("Image", class {
    naturalWidth = size.width;
    naturalHeight = size.height;
    onload: (() => void) | null = null;
    set src(_value: string) { queueMicrotask(() => this.onload?.()); }
  });
  vi.stubGlobal("URL", Object.assign(Object.create(URL), { createObjectURL: vi.fn(() => "blob:photo"), revokeObjectURL: vi.fn() }));
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container as unknown as Element);
  await act(async () => { root.render(<Harness />); });
});

afterEach(() => {
  act(() => root.unmount());
  document.body.removeChild(container);
  vi.unstubAllGlobals();
});

const photo = new File(["x"], "stall.jpg", { type: "image/jpeg" });

// Wrapped so awaiting pick() does not also wait for the crop itself to finish.
async function pick(shape: ImageShape): Promise<{ result: Promise<File | null> }> {
  let result: Promise<File | null> = Promise.resolve(null);
  await act(async () => {
    result = captured.hook!.cropToShape(photo, shape);
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  return { result };
}

async function pickBothSides(file: File = photo): Promise<{ result: Promise<{ front: File; back: File } | null> }> {
  let result: Promise<{ front: File; back: File } | null> = Promise.resolve(null);
  await act(async () => {
    result = captured.hook!.cropToTwoDocumentSides(file);
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  return { result };
}

describe("useImageCrop", () => {
  it("returns a photo that already fits the shape unchanged, without opening the dialog", async () => {
    size.width = 1600; size.height = 1200;
    await expect((await pick("photo")).result).resolves.toBe(photo);
    expect(container.textContent).not.toContain("imageCrop.title");
  });

  it("opens the crop dialog for a photo of another shape and returns nothing when cancelled", async () => {
    size.width = 3024; size.height = 4032;
    const { result } = await pick("photo");
    expect(container.textContent).toContain("imageCrop.title");
    const dialog = findOne(container, (element) => element.getAttribute("data-image-crop-dialog") === "photo");
    expect(dialog).toBeTruthy();
    expect(dialog.getAttribute("class")).toContain("z-[90]");
    expect(dialog.getAttribute("data-overlay-class")).toContain("z-[90]");

    const cancel = findOne(container, (element) => element.tagName === "BUTTON" && element.textContent === "actions.cancel");
    await act(async () => { cancel.dispatchEvent(new TestEvent("click", { bubbles: true })); });

    await expect(result).resolves.toBeNull();
    expect(container.textContent).not.toContain("imageCrop.title");
  });

  it("opens one combined-photo crop flow and releases its source when cancelled", async () => {
    size.width = 1800; size.height = 2400;
    const { result } = await pickBothSides();
    expect(findOne(container, (element) => element.getAttribute("data-image-crop-dialog") === "document-sides")).toBeTruthy();
    expect(cropperProps.latest).toMatchObject({ maxZoom: 8 });
    const frontPreset = cropperProps.latest?.initialCroppedAreaPercentages as { y: number; height: number } | undefined;
    expect(frontPreset && frontPreset.y + frontPreset.height).toBeLessThan(50);

    const next = findOne(container, (element) => element.tagName === "BUTTON" && element.textContent === "imageCrop.nextToBack");
    await act(async () => { next.dispatchEvent(new TestEvent("click", { bubbles: true })); });
    const backPreset = cropperProps.latest?.initialCroppedAreaPercentages as { y: number } | undefined;
    expect(backPreset?.y).toBeGreaterThanOrEqual(50);

    const cancel = findOne(container, (element) => element.tagName === "BUTTON" && element.textContent === "actions.cancel");
    await act(async () => { cancel.dispatchEvent(new TestEvent("click", { bubbles: true })); });
    await expect(result).resolves.toBeNull();
    expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:photo");
  });

  it("advances to review and confirms both cropped sides under React StrictMode", async () => {
    size.width = 1200; size.height = 1500;
    const drawImage = vi.fn();
    const createElement = document.createElement.bind(document);
    vi.spyOn(document, "createElement").mockImplementation((tagName: string) => {
      if (tagName === "canvas") {
        return {
          width: 0,
          height: 0,
          getContext: () => ({ imageSmoothingQuality: "high", drawImage }),
          toBlob: (cb: (blob: Blob | null) => void, type?: string) => cb(new Blob(["cropped"], { type: type ?? "image/png" })),
        } as unknown as TestElement;
      }
      return createElement(tagName);
    });

    await act(async () => { root.render(<StrictMode><Harness /></StrictMode>); });
    const { result } = await pickBothSides();

    const next = findOne(container, (element) => element.tagName === "BUTTON" && element.textContent === "imageCrop.nextToBack");
    await act(async () => { next.dispatchEvent(new TestEvent("click", { bubbles: true })); });

    const previewBoth = findOne(container, (element) => element.tagName === "BUTTON" && element.textContent === "imageCrop.previewBoth");
    await act(async () => {
      previewBoth.dispatchEvent(new TestEvent("click", { bubbles: true }));
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    expect(container.textContent).toContain("imageCrop.reviewSides");
    const confirmBoth = findOne(container, (element) => element.tagName === "BUTTON" && element.textContent === "imageCrop.confirmBoth");
    await act(async () => { confirmBoth.dispatchEvent(new TestEvent("click", { bubbles: true })); });

    const resolved = await result;
    expect(resolved?.front).toBeInstanceOf(File);
    expect(resolved?.back).toBeInstanceOf(File);
    expect(drawImage).toHaveBeenCalledTimes(2);
  });

  it("rejects oversized combined photos before opening a crop dialog", async () => {
    size.width = 6000; size.height = 4000;
    await expect((await pickBothSides()).result).resolves.toBeNull();
    expect(container.textContent).not.toContain("imageCrop.reviewSides");
    expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:photo");
  });

  it("checks file size and MIME type before creating a source object URL", async () => {
    size.width = 1800; size.height = 2400;
    const oversized = new File([new Uint8Array(5 * 1024 * 1024 + 1)], "large.jpg", { type: "image/jpeg" });
    await expect((await pickBothSides(oversized)).result).resolves.toBeNull();
    expect(URL.createObjectURL).not.toHaveBeenCalled();
  });
});
