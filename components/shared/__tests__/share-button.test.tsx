import React, { act } from "react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { findElements, findOne, installTestDom, TestEvent, type TestDocument, type TestElement } from "@/components/shared/__tests__/render-test-dom";

const showFeedback = vi.hoisted(() => vi.fn());

vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock("@solar-icons/react/linear/share", () => ({ ShareIcon: () => <svg /> }));
vi.mock("@/components/providers/auth", () => ({ useAuth: () => ({ currentUser: null }) }));
vi.mock("@/components/providers/action-feedback", () => ({ useActionFeedback: () => ({ showFeedback }) }));
vi.mock("@/lib/supabase/client", () => ({ createClient: () => ({}) }));
vi.mock("@/lib/affiliate/verification", () => ({ isAffiliateEligible: () => false }));
vi.mock("@/components/ui/dialog", () => ({
  Dialog: ({ open, children }: { open: boolean; children: React.ReactNode }) => (open ? <>{children}</> : null),
  DialogContent: ({ children, onCloseAutoFocus }: { children: React.ReactNode; onCloseAutoFocus?: (event: { preventDefault: () => void }) => void }) => (
    <section role="dialog"><button type="button" data-close="" onClick={() => onCloseAutoFocus?.({ preventDefault: () => {} })}>close</button>{children}</section>
  ),
  DialogHeader: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  DialogTitle: ({ children }: { children: React.ReactNode }) => <h2>{children}</h2>,
  DialogDescription: ({ children }: { children: React.ReactNode }) => <p>{children}</p>,
}));

import { ShareButton } from "@/components/shared/share-button";

let createRoot: typeof import("react-dom/client").createRoot;
let document: TestDocument;
let container: TestElement;
let root: ReturnType<typeof import("react-dom/client").createRoot>;
const share = { shareType: "vendor" as const, contentId: "v1", title: "Kopi Co", slug: "kopi" };
const render = (element: React.ReactElement) => act(async () => { root.render(element); });
const buttons = () => findElements(container, (element) => element.tagName === "BUTTON");
const byText = (text: string) => findOne(container, (element) => element.tagName === "BUTTON" && element.textContent === text);
const fire = (target: { dispatchEvent: (event: TestEvent) => unknown }, type: string, extra: object = {}) => act(async () => { target.dispatchEvent(Object.assign(new TestEvent(type, { bubbles: true }), extra)); });
const trigger = () => findOne(container, (element) => element.hasAttribute("aria-expanded"));
const isOpen = () => trigger().getAttribute("aria-expanded") === "true";

beforeAll(async () => {
  document = installTestDom();
  ({ createRoot } = await import("react-dom/client"));
});
beforeEach(() => {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container as unknown as Element);
  showFeedback.mockClear();
  Object.assign(document.defaultView, { location: { origin: "https://my.test" } });
  vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, json: async () => ({ data: null }) })));
});
afterEach(() => { act(() => root.unmount()); document.body.removeChild(container); vi.unstubAllGlobals(); });

describe("ShareButton row", () => {
  it("puts share, QR and poster in order, then the trailing action, with the leading one first", async () => {
    await render(<ShareButton {...share} leading={<button type="button" title="leading" />} trailing={<button type="button" title="trailing" />} />);
    expect(buttons().map((button) => button.getAttribute("title"))).toEqual(["leading", "share.actions.share", "affiliate.qr.show", "share.actions.shareAsImage", "trailing"]);
  });

  it("hides the earn text with earnHint={false}", async () => {
    await render(<ShareButton {...share} />);
    expect(container.textContent).toContain("share.actions.verifyToEarn");
    await render(<ShareButton {...share} earnHint={false} />);
    expect(container.textContent).not.toContain("share.actions.verifyToEarn");
  });
});

describe("ShareButton menu", () => {
  it("has one trigger that opens Copy link, QR code and Poster", async () => {
    await render(<ShareButton {...share} layout="menu" />);
    const panel = () => findOne(container, (element) => element.getAttribute("id") === trigger().getAttribute("aria-controls"));
    expect(isOpen()).toBe(false);
    expect(panel().hasAttribute("hidden")).toBe(true);
    await fire(trigger(), "click");
    expect(isOpen()).toBe(true);
    expect(panel().hasAttribute("hidden")).toBe(false);
    expect(findElements(panel(), (element) => element.tagName === "BUTTON").map((button) => button.textContent)).toEqual(["share.actions.copyLink", "share.actions.qrCode", "share.actions.poster"]);
  });

  it("closes on Escape with focus back on the trigger, and on an outside press", async () => {
    await render(<ShareButton {...share} layout="menu" />);
    const focus = vi.spyOn(trigger(), "focus");
    await fire(trigger(), "click");
    await fire(document, "keydown", { key: "Escape" });
    expect(isOpen()).toBe(false);
    expect(focus).toHaveBeenCalled();
    await fire(trigger(), "click");
    // The test DOM does not bubble to the document, so the press is sent there with its target.
    await fire(document, "pointerdown", { target: byText("share.actions.copyLink") });
    expect(isOpen()).toBe(true);
    await fire(document, "pointerdown", { target: document.body });
    expect(isOpen()).toBe(false);
  });

  it("copies the link, logs the share and closes", async () => {
    const writeText = vi.fn(async () => {});
    vi.stubGlobal("navigator", { clipboard: { writeText } });
    await render(<ShareButton {...share} layout="menu" />);
    await fire(trigger(), "click");
    await fire(byText("share.actions.copyLink"), "click");
    expect(isOpen()).toBe(false);
    expect(writeText).toHaveBeenCalledWith("https://my.test/customer/vendors/v1?src=copy_link");
    expect(fetch).toHaveBeenCalledWith("/api/shares", expect.objectContaining({ body: JSON.stringify({ shareType: "vendor", contentId: "v1", platform: "copy_link" }) }));
    expect(showFeedback).toHaveBeenCalledWith("success", "share.actions.linkCopied");
  });

  it("opens the QR dialog, keeps it after the menu closes, and returns focus to the trigger", async () => {
    await render(<ShareButton {...share} layout="menu" />);
    const focus = vi.spyOn(trigger(), "focus");
    await fire(trigger(), "click");
    await fire(byText("share.actions.qrCode"), "click");
    expect(isOpen()).toBe(false);
    expect(container.textContent).toContain("affiliate.qr.scanToOpen");
    focus.mockClear();
    await fire(findOne(container, (element) => element.hasAttribute("data-close")), "click");
    expect(focus).toHaveBeenCalledOnce();
  });
});
