import React, { act } from "react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { findElements, findOne, installTestDom, TestElement, type TestDocument } from "@/components/shared/__tests__/render-test-dom";
import { useHomeReveal } from "@/app/customer/use-home-reveal";

function Page() {
  const ref = useHomeReveal();
  return <div ref={ref} data-home-reveal=""><section data-reveal-section=""><h2 data-reveal="">A</h2><p data-reveal="">B</p></section></div>;
}

describe("useHomeReveal", () => {
  let document: TestDocument;
  let container: TestElement;
  let root: ReturnType<typeof import("react-dom/client").createRoot>;

  beforeAll(() => {
    document = installTestDom();
    // The shared test DOM has no selector engine; the hook only asks for "[attribute]" selectors.
    Object.assign(TestElement.prototype, {
      querySelectorAll(this: TestElement, selector: string) { return findElements(this, (element) => element !== this && element.getAttribute(selector.slice(1, -1)) !== null); },
    });
  });
  afterEach(() => {
    act(() => root.unmount());
    document.body.removeChild(container);
    vi.unstubAllGlobals();
  });
  const render = async () => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = (await import("react-dom/client")).createRoot(container as unknown as Element);
    await act(async () => { root.render(<Page />); });
  };
  const page = () => findOne(container, (element) => element.getAttribute("data-home-reveal") !== null);
  const section = () => findOne(container, (element) => element.getAttribute("data-reveal-section") !== null);

  it("leaves everything visible without an observer", async () => {
    await render();
    // The hidden state applies only once the page is marked ready.
    expect(page().getAttribute("data-reveal-ready")).toBeNull();
  });

  it("marks the section in once it scrolls into view and numbers its items", async () => {
    let callback: ((entries: { isIntersecting: boolean; target: TestElement }[]) => void) | undefined;
    const unobserve = vi.fn();
    vi.stubGlobal("IntersectionObserver", class {
      constructor(next: typeof callback) { callback = next; }
      observe() {}
      unobserve = unobserve;
      disconnect() {}
    });
    await render();
    expect(page().getAttribute("data-reveal-ready")).toBe("");
    expect(section().getAttribute("data-in")).toBeNull();
    expect(findElements(container, (element) => element.getAttribute("data-reveal") !== null).map((element) => (element.style as unknown as Record<string, string>)["--k"])).toEqual(["0", "1"]);
    await act(async () => { callback?.([{ isIntersecting: true, target: section() }]); });
    expect(section().getAttribute("data-in")).toBe("");
    expect(unobserve).toHaveBeenCalledTimes(1);
  });
});
