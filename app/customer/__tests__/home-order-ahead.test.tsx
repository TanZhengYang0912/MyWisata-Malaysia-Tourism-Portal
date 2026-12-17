import React, { act } from "react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { findElements, installTestDom, TestEvent, type TestDocument, type TestElement } from "@/components/shared/__tests__/render-test-dom";

vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key: string) => key }) }));

// One observer per mount; the test decides when the phone is on screen.
let observed: ((entries: { isIntersecting: boolean }[]) => void) | null = null;
vi.stubGlobal("IntersectionObserver", class {
  constructor(callback: (entries: { isIntersecting: boolean }[]) => void) { observed = callback; }
  observe() {}
  disconnect() {}
});

describe("HomeOrderAhead", () => {
  let document: TestDocument;
  let container: TestElement;
  let root: ReturnType<typeof import("react-dom/client").createRoot>;
  let createRoot: typeof import("react-dom/client").createRoot;

  beforeAll(async () => {
    document = installTestDom();
    ({ createRoot } = await import("react-dom/client"));
  });
  beforeEach(() => {
    vi.useFakeTimers();
    observed = null;
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container as unknown as Element);
  });
  afterEach(() => {
    act(() => root.unmount());
    document.body.removeChild(container);
    delete (window as unknown as { matchMedia?: unknown }).matchMedia;
    vi.useRealTimers();
    vi.unstubAllEnvs();
  });

  const render = async () => {
    const { HomeOrderAhead } = await import("@/app/customer/home-order-ahead");
    await act(async () => { root.render(<HomeOrderAhead />); });
  };
  const steps = () => findElements(container, (element) => element.tagName === "BUTTON" && !element.getAttribute("aria-label"));
  const pauseButton = () => findElements(container, (element) => element.tagName === "BUTTON" && !!element.getAttribute("aria-label"))[0];
  const click = async (element: TestElement) => { await act(async () => { element.dispatchEvent(new TestEvent("click", { bubbles: true })); }); };
  const current = () => steps().findIndex((step) => step.getAttribute("aria-current") === "step");
  const screenText = () => container.textContent ?? "";
  const show = async (isIntersecting: boolean) => { await act(async () => { observed?.([{ isIntersecting }]); }); };
  const wait = async (ms: number) => { await act(async () => { vi.advanceTimersByTime(ms); }); };

  it("waits until the phone is on screen, then loops the three steps", async () => {
    await render();
    expect(steps()).toHaveLength(3);
    expect(current()).toBe(0);
    await wait(10_000);
    expect(current()).toBe(0);

    await show(true);
    expect(screenText()).toContain("ui.home.orderAhead.phone.buyNow");
    await wait(3679);
    expect(current()).toBe(0);
    await wait(1);
    expect(current()).toBe(1);
    expect(screenText()).toContain("ui.home.orderAhead.phone.paid");
    await wait(3680);
    expect(current()).toBe(2);
    expect(screenText()).toContain("MLS-0831");
    await wait(3520);
    expect(current()).toBe(0);
  });

  it("draws a QR that a phone can scan to open the site's Home", async () => {
    vi.stubEnv("NEXT_PUBLIC_SITE_URL", "https://mylawatan.my");
    const QRCode = (await import("qrcode")).default;
    const { modules } = QRCode.create("https://mylawatan.my/customer", { errorCorrectionLevel: "M" });
    const expected: string[] = [];
    for (let y = 0; y < modules.size; y += 1) for (let x = 0; x < modules.size; x += 1) if (modules.get(y, x)) expected.push(`${x},${y}`);

    await render();
    await click(steps()[2]);
    await act(async () => { await vi.dynamicImportSettled(); });
    const cells = findElements(container, (element) => element.tagName === "RECT" && element.getAttribute("width") === "1").map((rect) => `${rect.getAttribute("x")},${rect.getAttribute("y")}`);
    expect(cells).toEqual(expected);
  });

  it("holds the current step while paused and resumes with the time left", async () => {
    await render();
    await show(true);
    await wait(2000);
    expect(pauseButton().getAttribute("aria-label")).toBe("ui.home.orderAhead.pause");
    await click(pauseButton());
    expect(pauseButton().getAttribute("aria-label")).toBe("ui.home.orderAhead.play");
    await wait(60_000);
    expect(current()).toBe(0);
    await click(pauseButton());
    await wait(1679);
    expect(current()).toBe(0);
    await wait(1);
    expect(current()).toBe(1);
  });

  it("pauses off screen and resumes the current step", async () => {
    await render();
    await show(true);
    await wait(2000);
    await show(false);
    await wait(10_000);
    expect(current()).toBe(0);
    await show(true);
    await wait(3680);
    expect(current()).toBe(1);
  });

  it("shows a picked step at once", async () => {
    await render();
    await click(steps()[1]);
    expect(current()).toBe(1);
    expect(screenText()).toContain("ui.home.orderAhead.phone.ready");
  });

  it("runs no timer and offers no pause under reduced motion", async () => {
    Object.assign(window, { matchMedia: () => ({ matches: true, addEventListener() {}, removeEventListener() {} }) });
    await render();
    await show(true);
    await wait(60_000);
    expect(current()).toBe(0);
    expect(findElements(container, (element) => (element.getAttribute("class") ?? "").includes("home-step-fill"))).toHaveLength(0);
    expect(pauseButton()).toBeUndefined();
  });
});
