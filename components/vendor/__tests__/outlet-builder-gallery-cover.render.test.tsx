import React, { act } from "react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { findElements, installTestDom, TestEvent, type TestDocument, type TestElement } from "@/components/shared/__tests__/render-test-dom";

vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key: string) => key, i18n: { language: "en", exists: () => false } }) }));
vi.mock("next/image", () => ({ default: ({ src }: { src: string }) => <i data-photo={src} /> }));
vi.mock("@/components/outlet-studio/color-picker-popover", () => ({ ColorPickerPopover: () => null }));
vi.mock("@/components/vendor/ai-writing-assistant", () => ({ default: () => null }));

import OutletBuilderInspector from "@/components/vendor/outlet-builder-inspector";
import { createHistory } from "@/components/vendor/outlet-builder-history";
import { createOutletPageBlock } from "@/lib/vendor/outlet-page-schema";

let createRoot: typeof import("react-dom/client").createRoot;
let root: ReturnType<typeof import("react-dom/client").createRoot>;
let document: TestDocument;
let container: TestElement;

const block = createOutletPageBlock("gallery");
const gallery = [{ url: "https://img.test/a.jpg", assetId: "asset-a" }, { url: "https://img.test/b.jpg" }, { url: "https://img.test/c.jpg" }];
const onUpdateHero = vi.fn();
const onUpdateGallery = vi.fn();
const onCommitEnd = vi.fn();

const byLabel = (label: string) => findElements(container, (element) => element.getAttribute("aria-label") === label);
const tiles = () => findElements(container, (element) => element.getAttribute("data-photo") !== null).map((photo) => photo.parentNode as TestElement);
const press = (element: TestElement) => act(async () => { element.dispatchEvent(new TestEvent("click", { bubbles: true })); });

async function show(props: Partial<React.ComponentProps<typeof OutletBuilderInspector>> = {}) {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container as unknown as Element);
  await act(async () => {
    root.render(
      <OutletBuilderInspector
        vendorId="vendor-1"
        outlet={{ id: "outlet-1", name: "Kedai" }}
        block={block}
        blocks={[block]}
        gallery={gallery}
        products={[]}
        mediaUrls={[]}
        onUpdateBlock={vi.fn()}
        onUpdateHero={onUpdateHero}
        onUpdateGallery={onUpdateGallery}
        onCommitEnd={onCommitEnd}
        {...props}
      />,
    );
  });
}

describe("choosing the cover from the gallery block", () => {
  beforeAll(async () => {
    document = installTestDom();
    ({ createRoot } = await import("react-dom/client"));
  });

  afterEach(async () => {
    await act(async () => { root.unmount(); });
    vi.resetAllMocks();
  });

  it("makes the pressed photo the cover", async () => {
    await show({ coverUrl: gallery[1].url });
    await press(byLabel("hotelProfile.setAsCover")[0]);
    expect(onUpdateHero).toHaveBeenCalledExactlyOnceWith({ imageUrl: gallery[0].url, assetId: "asset-a" });
    expect(onUpdateGallery).not.toHaveBeenCalled();
  });

  it("tags the cover photo and offers the button on the others only", async () => {
    await show({ coverUrl: gallery[1].url });
    expect(tiles().map((tile) => tile.textContent)).toEqual(["", "hotelProfile.coverPhoto", ""]);
    expect(byLabel("hotelProfile.setAsCover").map((button) => button.parentNode)).toEqual([tiles()[0], tiles()[2]]);
    expect(byLabel("hotelProfile.setAsCover")[0].getAttribute("title")).toBe("hotelProfile.setAsCover");
  });

  it("gives each press its own undo step, even two quick ones", async () => {
    const history = createHistory({ imageUrl: gallery[1].url });
    onUpdateHero.mockImplementation((updates) => history.commit({ ...history.state, ...updates }, "inspector:hero:imageUrl", 1000));
    onCommitEnd.mockImplementation(() => history.endCoalescedCommit());
    await show({ coverUrl: gallery[1].url });
    await press(byLabel("hotelProfile.setAsCover")[0]);
    await press(byLabel("hotelProfile.setAsCover")[1]);
    expect(history.undo().imageUrl).toBe(gallery[0].url);
    expect(history.undo().imageUrl).toBe(gallery[1].url);
  });

  it("removes a cover photo from the gallery without touching the cover", async () => {
    await show({ coverUrl: gallery[1].url });
    await press(byLabel("builder.inspector.removeImage")[1]);
    expect(onUpdateGallery).toHaveBeenCalledWith([gallery[0], gallery[2]]);
    expect(onUpdateHero).not.toHaveBeenCalled();
  });

  it("offers no cover choice for a hotel, whose photos come from the hotel profile", async () => {
    const stay = { checkIn: "", checkOut: "", nights: 1, rooms: 1, adults: 2, checkInTime: null, checkOutTime: null, policies: null, about: null, photos: [], amenities: [], rating: 0, reviews: 0 };
    await show({ coverUrl: gallery[1].url, outlet: { id: "outlet-1", name: "Hotel", stay } });
    expect(byLabel("hotelProfile.setAsCover")).toHaveLength(0);
    expect(container.textContent).not.toContain("hotelProfile.coverPhoto");
    expect(byLabel("builder.inspector.removeImage")).toHaveLength(3);
  });
});
