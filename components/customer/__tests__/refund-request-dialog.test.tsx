import React, { act } from "react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import {
  findElements,
  findOne,
  installTestDom,
  TestEvent,
  type TestDocument,
  type TestElement,
} from "@/components/shared/__tests__/render-test-dom";

const stableT = (key: string) => key;

vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: stableT }),
}));

describe("RefundRequestDialog", () => {
  let document: TestDocument;
  let container: TestElement;
  let root: ReturnType<typeof import("react-dom/client").createRoot>;
  let createRoot: typeof import("react-dom/client").createRoot;

  beforeAll(async () => {
    document = installTestDom();
    const queryRadios = () =>
      findElements(document.body, (el) => el.tagName === "INPUT" && el.type === "radio");
    Object.assign(document, { querySelectorAll: queryRadios });
    Object.assign(document.documentElement, { querySelectorAll: queryRadios });
    ({ createRoot } = await import("react-dom/client"));
  });

  beforeEach(() => {
    vi.clearAllMocks();
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container as unknown as Element);
  });

  afterEach(() => {
    act(() => root.unmount());
    document.body.removeChild(container);
  });

  it("renders inline API errors inside the modal and switches placeholder between preset and other reasons", async () => {
    const { RefundRequestDialog } = await import("@/components/customer/refund-request-dialog");
    const onCancel = vi.fn();
    const onConfirm = vi.fn();

    await act(async () => {
      root.render(
        <RefundRequestDialog
          open={true}
          summary="ORD-56855 · RM72.50"
          items={[{ qty: 1, label: "Heong Pneah (Box of 12)" }]}
          error="This order already has a pending refund request."
          onCancel={onCancel}
          onConfirm={onConfirm}
        />,
      );
    });

    const alert = findOne(document.body, (el) => el.getAttribute("role") === "alert");
    expect(alert.textContent).toContain("This order already has a pending refund request.");

    const textarea = findOne(document.body, (el) => el.tagName === "TEXTAREA");
    expect(textarea.getAttribute("placeholder")).toBe("ui.orders.refundDetailsOptionalPlaceholder");

    const otherRadio = findOne(
      document.body,
      (el) => el.tagName === "INPUT" && el.value === "other",
    );
    await act(async () => {
      (otherRadio as unknown as { checked: boolean }).checked = true;
      otherRadio.dispatchEvent(new TestEvent("click", { bubbles: true }));
    });

    expect(textarea.getAttribute("placeholder")).toBe("ui.orders.refundDetailsPlaceholder");
  });

  it("closes on Escape and backdrop click unless submitting", async () => {
    const { RefundRequestDialog } = await import("@/components/customer/refund-request-dialog");
    const onCancel = vi.fn();
    const onConfirm = vi.fn();

    await act(async () => {
      root.render(
        <RefundRequestDialog
          open={true}
          submitting={false}
          onCancel={onCancel}
          onConfirm={onConfirm}
        />,
      );
    });

    await act(async () => {
      const escapeEvent = new TestEvent("keydown", { bubbles: true });
      (escapeEvent as unknown as { key: string }).key = "Escape";
      document.dispatchEvent(escapeEvent);
    });
    expect(onCancel).toHaveBeenCalledTimes(1);

    const backdrop = findOne(document.body, (el) => el.getAttribute("role") === "dialog");
    await act(async () => {
      backdrop.dispatchEvent(new TestEvent("mousedown", { bubbles: true }));
    });
    expect(onCancel).toHaveBeenCalledTimes(2);

    await act(async () => {
      root.render(
        <RefundRequestDialog
          open={true}
          submitting={true}
          onCancel={onCancel}
          onConfirm={onConfirm}
        />,
      );
    });

    await act(async () => {
      const escapeEvent = new TestEvent("keydown", { bubbles: true });
      (escapeEvent as unknown as { key: string }).key = "Escape";
      document.dispatchEvent(escapeEvent);
    });
    expect(onCancel).toHaveBeenCalledTimes(2);

    const submittingButtons = findElements(document.body, (el) => el.tagName === "BUTTON");
    expect(submittingButtons.length).toBeGreaterThan(0);
  });
});
