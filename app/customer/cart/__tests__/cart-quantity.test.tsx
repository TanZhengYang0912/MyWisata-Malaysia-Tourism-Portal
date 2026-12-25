import React, { act } from "react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { TestEvent, findElements, findOne, installTestDom, type TestDocument, type TestElement } from "@/components/shared/__tests__/render-test-dom";

vi.mock("react-i18next", () => {
  const t = (key: string, values?: Record<string, unknown>) => (values ? `${key}(${Object.values(values).join("|")})` : key);
  return { useTranslation: () => ({ t }) };
});

import { CartQuantity } from "../cart-quantity";

let createRoot: typeof import("react-dom/client").createRoot;
let document: TestDocument;
let container: TestElement;
let root: ReturnType<typeof import("react-dom/client").createRoot>;
const onChange = vi.fn();
const onRemove = vi.fn();
const render = (props: Partial<React.ComponentProps<typeof CartQuantity>> = {}) => act(async () => {
  root.render(<CartQuantity name="Oil" quantity={2} removeOnly={false} busy={false} onChange={onChange} onRemove={onRemove} {...props} />);
});
const buttons = () => findElements(container, (element) => element.tagName === "BUTTON");
const input = () => findOne(container, (element) => element.tagName === "INPUT");
const press = (element: TestElement) => act(async () => { element.dispatchEvent(new TestEvent("click", { bubbles: true })); });
const type = async (value: string) => {
  Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input()), "value")?.set?.call(input(), value);
  await act(async () => { input().dispatchEvent(new TestEvent("input", { bubbles: true })); });
  await act(async () => { input().dispatchEvent(Object.assign(new TestEvent("keydown", { bubbles: true }), { key: "Enter" })); });
};
const shown = () => (input() as unknown as { value: string }).value;

beforeAll(async () => { document = installTestDom(); ({ createRoot } = await import("react-dom/client")); });
beforeEach(() => { vi.clearAllMocks(); container = document.createElement("div"); root = createRoot(container as unknown as Element); });
afterEach(async () => { await act(async () => root.unmount()); });

describe("CartQuantity", () => {
  it("asks for removal at 0, by button and by typing", async () => {
    await render({ quantity: 1 });
    expect(buttons()[0].getAttribute("aria-label")).toBe("ui.cart.removeItem(Oil)");
    await press(buttons()[0]);
    await type("0");
    expect(onRemove).toHaveBeenCalledTimes(2);
    expect(onChange).not.toHaveBeenCalled();
    expect(shown()).toBe("1");
  });

  it("does not let the same Enter press answer the question it opens", async () => {
    await render();
    const enter = Object.assign(new TestEvent("keydown", { bubbles: true }), { key: "Enter" });
    await act(async () => { input().dispatchEvent(enter); });
    expect(enter.defaultPrevented).toBe(true);
  });

  it("goes down and up by one", async () => {
    await render({ quantity: 3 });
    expect(buttons()[0].getAttribute("aria-label")).toBe("ui.activityDetail.decreaseQuantity");
    await press(buttons()[0]);
    await press(buttons()[1]);
    expect(onChange.mock.calls).toEqual([[2], [4]]);
    expect(onRemove).not.toHaveBeenCalled();
  });

  it.each(["", "abc", "-1", "1.5", " "])("puts the old number back after %j", async (value) => {
    await render({ quantity: 2 });
    await type(value);
    expect(shown()).toBe("2");
    expect(onChange).not.toHaveBeenCalled();
    expect(onRemove).not.toHaveBeenCalled();
  });

  it("stops at what is left, and at 99", async () => {
    await render({ quantity: 2, max: 50 });
    await type("999");
    await render({ quantity: 2 });
    await type("999");
    expect(onChange.mock.calls).toEqual([[50], [99]]);
  });

  it("sends nothing when the number did not change", async () => {
    await render({ quantity: 2 });
    await type("2");
    expect(onChange).not.toHaveBeenCalled();
  });

  it("goes straight to what is left when there is less than the quantity", async () => {
    await render({ quantity: 5, max: 3 });
    await press(buttons()[0]);
    expect(onChange).toHaveBeenCalledWith(3);
  });

  it("only offers removal for an item that cannot be bought", async () => {
    await render({ quantity: 4, removeOnly: true });
    expect(input().getAttribute("disabled")).not.toBeNull();
    expect(buttons()[1].getAttribute("disabled")).not.toBeNull();
    await press(buttons()[0]);
    expect(onRemove).toHaveBeenCalledTimes(1);
  });

  it("cannot be used while a change is being saved", async () => {
    await render({ busy: true });
    expect([...buttons(), input()].every((element) => element.getAttribute("disabled") !== null)).toBe(true);
  });

  it("cannot go above what is left", async () => {
    await render({ quantity: 3, max: 3 });
    expect(buttons()[1].getAttribute("disabled")).not.toBeNull();
  });
});
