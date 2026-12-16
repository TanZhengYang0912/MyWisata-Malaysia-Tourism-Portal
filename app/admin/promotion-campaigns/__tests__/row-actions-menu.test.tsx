import React, { act } from "react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { findElements, findOne, installTestDom, TestEvent, type TestDocument, type TestElement } from "@/components/shared/__tests__/render-test-dom";

import { RowActionsMenu, type RowAction } from "@/app/admin/promotion-campaigns/row-actions-menu";

let createRoot: typeof import("react-dom/client").createRoot;
let document: TestDocument;
let container: TestElement;
let root: ReturnType<typeof import("react-dom/client").createRoot>;

function render(element: React.ReactElement) {
  act(() => root.render(element));
}

function trigger() {
  return findOne(container, (element) => element.tagName === "BUTTON" && element.getAttribute("aria-label") === "More actions");
}

function button(text: string) {
  return findElements(container, (element) => element.tagName === "BUTTON" && element.textContent === text)[0] ?? null;
}

function click(element: TestElement) {
  act(() => { element.dispatchEvent(Object.assign(new TestEvent("click", { bubbles: true }), { button: 0 })); });
}

function actions(overrides: Partial<Record<"pause" | "archive", Partial<RowAction>>> = {}): RowAction[] {
  return [
    { key: "pause", label: "Pause", onSelect: vi.fn(), ...overrides.pause },
    { key: "archive", label: "Archive", destructive: true, onSelect: vi.fn(), ...overrides.archive },
  ];
}

describe("RowActionsMenu", () => {
  beforeAll(async () => {
    document = installTestDom();
    ({ createRoot } = await import("react-dom/client"));
  });

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container as unknown as Element);
  });

  afterEach(() => {
    act(() => root.unmount());
    document.body.removeChild(container);
  });

  it("opens, runs one action and closes", () => {
    const items = actions();
    render(<RowActionsMenu label="More actions" actions={items} />);
    expect(trigger().getAttribute("aria-expanded")).toBe("false");
    expect(button("Pause")).toBeNull();
    click(trigger());
    expect(trigger().getAttribute("aria-expanded")).toBe("true");
    expect(button("Archive")).not.toBeNull();
    click(button("Pause")!);
    expect(items[0].onSelect).toHaveBeenCalledTimes(1);
    expect(button("Pause")).toBeNull();
  });

  it("does not run a disabled action", () => {
    const items = actions({ pause: { disabled: true } });
    render(<RowActionsMenu label="More actions" actions={items} />);
    click(trigger());
    expect(button("Pause")!.disabled).toBe(true);
    click(button("Pause")!);
    expect(items[0].onSelect).not.toHaveBeenCalled();
  });

  it("closes on Escape and on a pointerdown outside, and reports open changes", () => {
    const onOpenChange = vi.fn();
    render(<RowActionsMenu label="More actions" actions={actions()} onOpenChange={onOpenChange} />);
    click(trigger());
    expect(onOpenChange).toHaveBeenLastCalledWith(true);
    act(() => { document.dispatchEvent(Object.assign(new TestEvent("keydown"), { key: "Escape" })); });
    expect(button("Pause")).toBeNull();
    expect(onOpenChange).toHaveBeenLastCalledWith(false);

    click(trigger());
    click(trigger());
    click(trigger());
    onOpenChange.mockClear();
    act(() => { document.dispatchEvent(new TestEvent("pointerdown")); });
    expect(button("Pause")).toBeNull();
    expect(onOpenChange).toHaveBeenCalledTimes(1);
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("returns focus to the trigger on Escape", () => {
    render(<RowActionsMenu label="More actions" actions={actions()} />);
    const focus = vi.spyOn(trigger(), "focus");
    click(trigger());
    act(() => { document.dispatchEvent(Object.assign(new TestEvent("keydown"), { key: "Escape" })); });
    expect(focus).toHaveBeenCalled();
  });

  it("renders nothing without actions", () => {
    render(<RowActionsMenu label="More actions" actions={[]} />);
    expect(findElements(container, (element) => element.tagName === "BUTTON")).toHaveLength(0);
  });
});
