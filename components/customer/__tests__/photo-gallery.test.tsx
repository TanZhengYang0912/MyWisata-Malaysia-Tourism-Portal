import React, { act } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { findElements, findOne, installTestDom, TestElement, TestEvent, type TestDocument } from "@/components/shared/__tests__/render-test-dom";

vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key: string, options?: Record<string, unknown>) => (options?.number ? `${key} ${options.number}` : key) }) }));
vi.mock("next/image", () => ({ default: ({ src, alt }: { src: string; alt: string }) => React.createElement("img", { src, alt }) }));
// Radix needs a real browser; Escape and the focus trap are checked there.
const dialog = vi.hoisted(() => ({ close: null as null | (() => void) }));
vi.mock("@/components/ui/dialog", () => ({
  Dialog: ({ open, onOpenChange, children }: { open: boolean; onOpenChange: (open: boolean) => void; children: React.ReactNode }) => {
    dialog.close = () => onOpenChange(false);
    return open ? children : null;
  },
  DialogContent: ({ children, onKeyDown, onCloseAutoFocus }: { children: React.ReactNode; onKeyDown: React.KeyboardEventHandler; onCloseAutoFocus: (event: { preventDefault: () => void }) => void }) => {
    React.useEffect(() => () => onCloseAutoFocus({ preventDefault: () => {} }), []); // eslint-disable-line react-hooks/exhaustive-deps
    return <div data-zoom="" onKeyDown={onKeyDown}>{children}</div>;
  },
  DialogClose: ({ children }: { children: React.ReactNode }) => children,
  DialogTitle: ({ children }: { children: React.ReactNode }) => <h2>{children}</h2>,
}));

import { PhotoGallery } from "@/components/customer/photo-gallery";

const photos = (count: number) => Array.from({ length: count }, (_, index) => ({ url: `/p${index + 1}.jpg`, alt: `Photo ${index + 1}` }));

let document: TestDocument;
let createRoot: typeof import("react-dom/client").createRoot;
let container: TestElement;
let root: ReturnType<typeof createRoot>;
beforeAll(async () => {
  document = installTestDom();
  ({ createRoot } = await import("react-dom/client"));
});
beforeEach(() => {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container as unknown as Element);
});
afterEach(async () => { await act(async () => root.unmount()); });

const render = (count: number) => act(async () => root.render(<PhotoGallery photos={photos(count)} alt="Shop" titleId="gallery-title" />));
const button = (label: string) => findOne(container, (element) => element.tagName === "BUTTON" && element.getAttribute("aria-label") === label);
const thumbs = () => findElements(container, (element) => element.tagName === "BUTTON" && Boolean(element.getAttribute("aria-label")?.startsWith("ui.shop.enlargePhoto")));
const zoom = () => findElements(container, (element) => element.hasAttribute("data-zoom"))[0];
const zoomedPhoto = () => findOne(zoom(), (element) => element.tagName === "IMG").getAttribute("alt");
const press = (key: string) => act(async () => { zoom().dispatchEvent(Object.assign(new TestEvent("keydown", { bubbles: true }), { key })); });

describe("PhotoGallery", () => {
  it("shows six photos a page and pages through the rest", async () => {
    await render(8);
    expect(thumbs()).toHaveLength(6);
    expect(container.textContent).toContain("1 / 2");
    expect(button("ui.shop.previousPhotos").disabled).toBe(true);
    await act(async () => button("ui.shop.nextPhotos").click());
    expect(thumbs()).toHaveLength(2);
    expect(container.textContent).toContain("2 / 2");
    expect(button("ui.shop.nextPhotos").disabled).toBe(true);
  });

  it("has no pager for one page, and nothing at all without photos", async () => {
    await render(6);
    expect(thumbs()).toHaveLength(6);
    expect(container.textContent).not.toContain("1 / 1");
    expect(renderToStaticMarkup(<PhotoGallery photos={[]} alt="Shop" titleId="x" />)).toBe("");
  });

  it("opens the pressed photo, moves with the buttons and arrow keys, and gives focus back", async () => {
    await render(8);
    await act(async () => button("ui.shop.nextPhotos").click());
    const opener = button("ui.shop.enlargePhoto 7");
    const focus = vi.spyOn(opener, "focus");
    await act(async () => opener.click());
    expect(zoomedPhoto()).toBe("Photo 7");
    expect(zoom().textContent).toContain("7 / 8");
    await press("ArrowRight");
    expect(zoomedPhoto()).toBe("Photo 8");
    await press("ArrowRight");
    expect(zoomedPhoto()).toBe("Photo 1");
    await press("ArrowLeft");
    await act(async () => button("ui.outlet.previousPhoto").click());
    expect(zoomedPhoto()).toBe("Photo 7");
    await act(async () => dialog.close?.());
    expect(zoom()).toBeUndefined();
    expect(focus).toHaveBeenCalledTimes(1);
  });

  it("is a plain picture grid in a preview", () => {
    const markup = renderToStaticMarkup(<PhotoGallery photos={photos(8)} alt="Shop" titleId="gallery-title" readOnly />);
    expect(markup.match(/<img/g)).toHaveLength(6);
    expect(markup).not.toContain("<button");
    expect(markup).not.toContain("1 / 2");
  });
});
