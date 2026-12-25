import React, { act } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { findElements, findOne, installTestDom, TestElement, TestEvent, type TestDocument } from "@/components/shared/__tests__/render-test-dom";

const state = vi.hoisted(() => ({ allowed: true, gate: vi.fn(), selectChat: vi.fn(), showFeedback: vi.fn() }));

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, options?: { text?: string }) => (key === "common:format.label" ? `${options?.text}:` : key),
    i18n: { resolvedLanguage: "en" },
  }),
}));
vi.mock("next/image", () => ({ default: ({ src, alt }: { src: string; alt: string }) => <span data-photo={src} aria-label={alt} /> }));
vi.mock("@/components/customer/use-customer-capability-gate", () => ({ useCustomerCapabilityGate: () => (capability: string) => { state.gate(capability); return state.allowed; } }));
vi.mock("@/components/providers/support-chat", () => ({ useSupportChat: () => ({ selectChat: state.selectChat }) }));
vi.mock("@/components/providers/action-feedback", () => ({ useActionFeedback: () => ({ showFeedback: state.showFeedback }) }));
vi.mock("@/components/customer/localized-content", () => ({ LocalizedContent: ({ sourceText }: { sourceText: string }) => <>{sourceText}</> }));
vi.mock("@/components/ui/dialog", () => ({
  Dialog: ({ open, children }: { open: boolean; children: React.ReactNode }) => (open ? <>{children}</> : null),
  DialogContent: ({ children }: { children: React.ReactNode }) => <section role="dialog">{children}</section>,
  DialogHeader: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  DialogTitle: ({ children }: { children: React.ReactNode }) => <h2>{children}</h2>,
}));

import { OutletChatButton } from "@/components/customer/outlet-chat-button";
import { ShopCover, ShopHeader } from "@/components/customer/shop-header";

let createRoot: typeof import("react-dom/client").createRoot;
let document: TestDocument;
let container: TestElement;
let root: ReturnType<typeof import("react-dom/client").createRoot>;
const render = (element: React.ReactElement) => act(async () => { root.render(element); });
const buttons = () => findElements(container, (element) => element.tagName === "BUTTON");
const click = (element: TestElement) => act(async () => { element.dispatchEvent(new TestEvent("click", { bubbles: true })); });
const setHeights = (scroll: number, client: number) => {
  Object.defineProperty(TestElement.prototype, "scrollHeight", { configurable: true, value: scroll });
  Object.defineProperty(TestElement.prototype, "clientHeight", { configurable: true, value: client });
};

const fact = (label: string) => ({ icon: <svg />, label, value: `${label} value` });
const tabs = [{ id: "products", label: "Products" }, { id: "reviews", label: "Reviews" }];
const base = { coverUrl: null, logoUrl: null, name: <span>Kopi Co</span>, plainName: "Kopi Co", meta: <span>Verified</span>, facts: [fact("Products"), fact("Rating")], tabs };

beforeAll(async () => {
  document = installTestDom();
  ({ createRoot } = await import("react-dom/client"));
});
beforeEach(() => {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container as unknown as Element);
  state.allowed = true;
  state.gate.mockClear();
  state.selectChat.mockClear();
  state.showFeedback.mockClear();
  setHeights(40, 40);
});
afterEach(() => { act(() => root.unmount()); document.body.removeChild(container); vi.unstubAllGlobals(); });

describe("ShopHeader", () => {
  it("has the name as its only h1, with the full name as tooltip, and the tab row beside the panel, not inside it", async () => {
    await render(<ShopHeader {...base} />);
    const headings = findElements(container, (element) => element.tagName === "H1");
    expect(headings.map((heading) => [heading.textContent, heading.getAttribute("title")])).toEqual([["Kopi Co", "Kopi Co"]]);
    expect(container.children.map((child) => child.tagName)).toEqual(["DIV", "NAV"]);
    expect(container.textContent).toContain("Products: Products value");
  });

  it("closes the panel itself when there are no tabs", () => {
    expect(renderToStaticMarkup(<ShopHeader {...base} />)).toContain("rounded-t-2xl border-b-0");
    const alone = renderToStaticMarkup(<ShopHeader {...base} tabs={[tabs[0]]} />);
    expect(alone).not.toContain("<nav");
    expect(alone).not.toContain("rounded-t-2xl border-b-0");
  });

  it("leaves 48px to the first section, under the tab row or under the panel without tabs", () => {
    expect(renderToStaticMarkup(<ShopHeader {...base} />)).toMatch(/<nav [^>]*class="[^"]*\bmb-12\b/);
    expect(renderToStaticMarkup(<ShopHeader {...base} tabs={[]} />)).toMatch(/^<div class="[^"]*\bmb-12\b/);
  });

  it("lets the first of an odd number of facts span both columns", async () => {
    const spans = () => findElements(container, (element) => element.hasAttribute("data-shop-fact")).map((element) => (element.className || element.getAttribute("class") || "").includes("col-span-2"));
    await render(<ShopHeader {...base} facts={[fact("A"), fact("B"), fact("C")]} />);
    expect(spans()).toEqual([true, false, false]);
    await render(<ShopHeader {...base} facts={[fact("A"), fact("B")]} />);
    expect(spans()).toEqual([false, false]);
  });

  it("offers Read more only for an About that does not fit, and toggles it", async () => {
    await render(<ShopHeader {...base} />);
    expect(buttons()).toHaveLength(0);
    await render(<ShopHeader {...base} about="Short" />);
    expect(buttons()).toHaveLength(0);

    setHeights(120, 40);
    await render(<ShopHeader {...base} about="A long text" />);
    const [toggle] = buttons();
    expect([toggle.textContent, toggle.getAttribute("aria-expanded")]).toEqual(["ui.shop.readMore", "false"]);
    await click(toggle);
    expect([buttons()[0].textContent, buttons()[0].getAttribute("aria-expanded")]).toEqual(["ui.shop.readLess", "true"]);
    await click(buttons()[0]);
    expect(buttons()[0].getAttribute("aria-expanded")).toBe("false");
  });
});

describe("ShopCover", () => {
  it("shows an outlet with its vendor's initials", () => {
    const markup = renderToStaticMarkup(<ShopHeader {...base} plainName="Alibaba — Muar" vendorName="Alibaba" />);
    expect(markup).toContain('<span aria-hidden="true">A</span>');
    expect(markup).toContain('title="Alibaba — Muar"');
  });

  it("takes its heading, line and actions as given, with the initials when there is no logo", () => {
    const markup = renderToStaticMarkup(<ShopCover coverUrl="/cover.jpg" logoUrl={null} plainName="Kopi Co" title={<h2>Kopi Co</h2>} meta="Ipoh" actions={<a href="/shop">View</a>} />);
    expect(markup).toContain('data-photo="/cover.jpg"');
    expect(markup).toContain(">KC<");
    expect(markup).toContain("<h2>Kopi Co</h2>");
    expect(markup).toContain("Ipoh");
    expect(markup).toContain('<a href="/shop">View</a>');
    expect(markup).not.toContain("<h1");
  });
});

describe("OutletChatButton", () => {
  const outlets = [{ id: "o1", name: "Outlet One", city: "Ipoh" }, { id: "o2", name: "Outlet Two" }];
  const post = (ok = true) => {
    const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) => ({ ok, json: async () => ({ data: ok ? { id: "t1" } : null }) }));
    vi.stubGlobal("fetch", fetchMock);
    return fetchMock;
  };
  const posted = (fetchMock: ReturnType<typeof post>) => fetchMock.mock.calls.map(([url, init]) => [url, init?.body]);
  const dialogs = () => findElements(container, (element) => element.getAttribute("role") === "dialog");

  it("renders nothing without outlets", async () => {
    await render(<OutletChatButton outlets={[]} />);
    expect(container.childNodes).toHaveLength(0);
  });

  it("starts the chat straight away for one outlet", async () => {
    const fetchMock = post();
    await render(<OutletChatButton outlets={[outlets[0]]} />);
    await click(buttons()[0]);
    expect(dialogs()).toHaveLength(0);
    expect(posted(fetchMock)).toEqual([["/api/customer/chat", JSON.stringify({ outletId: "o1" })]]);
    expect(state.selectChat).toHaveBeenCalledWith({ kind: "vendor", threadId: "t1" });
  });

  it("asks which outlet when there are several, and posts the chosen one", async () => {
    const fetchMock = post();
    await render(<OutletChatButton outlets={outlets} />);
    await click(buttons()[0]);
    expect(fetchMock).not.toHaveBeenCalled();
    const [dialog] = dialogs();
    expect(dialog.textContent).toContain("ui.shop.chooseOutlet");
    expect(dialog.textContent).toContain("Outlet One");
    await click(findOne(dialog, (element) => element.tagName === "BUTTON" && (element.textContent ?? "").includes("Outlet Two")));
    expect(posted(fetchMock)).toEqual([["/api/customer/chat", JSON.stringify({ outletId: "o2" })]]);
    expect(dialogs()).toHaveLength(0);
  });

  it("keeps the chooser open and says so when the chat cannot start", async () => {
    post(false);
    await render(<OutletChatButton outlets={outlets} />);
    await click(buttons()[0]);
    await click(findOne(dialogs()[0], (element) => element.tagName === "BUTTON"));
    expect(dialogs()).toHaveLength(1);
    expect(state.selectChat).not.toHaveBeenCalled();
    expect(state.showFeedback).toHaveBeenCalledWith("error", "errors.generic");
  });

  it("stops a signed-out visitor at the gate, before the chooser and without a request", async () => {
    state.allowed = false;
    const fetchMock = post();
    for (const list of [outlets, [outlets[0]]]) {
      await render(<OutletChatButton outlets={list} />);
      await click(buttons()[0]);
    }
    expect(state.gate).toHaveBeenCalledTimes(2);
    expect(dialogs()).toHaveLength(0);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
