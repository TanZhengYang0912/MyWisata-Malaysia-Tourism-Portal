import React, { act } from "react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { findElements, findOne, installTestDom, type TestDocument, type TestElement } from "@/components/shared/__tests__/render-test-dom";

const t = (key: string) => key;
vi.mock("react-i18next", () => ({ useTranslation: () => ({ t }) }));

import { VendorReasonModal, type VendorReasonAction } from "@/components/admin/vendor-reason-modal";

const SUSPEND = "ui.vendors.reasonModal.suspendEffect";
const REQUEST = "ui.vendors.reasonModal.requestEffect";
const shop = (id: string, status: "pending" | "approved") => ({ id, name: id, status });
const approved = shop("a", "approved");
const pending = shop("b", "pending");

describe("VendorReasonModal", () => {
  let document: TestDocument;
  let container: TestElement;
  let createRoot: typeof import("react-dom/client").createRoot;
  let root: ReturnType<typeof import("react-dom/client").createRoot>;

  beforeAll(async () => {
    installTestDom();
    ({ createRoot } = await import("react-dom/client"));
  });

  beforeEach(() => {
    document = installTestDom();
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container as unknown as HTMLElement);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
  });

  async function effect(action: VendorReasonAction, vendors: Array<ReturnType<typeof shop>>) {
    await act(async () => root.render(
      <VendorReasonModal open action={action} vendors={vendors} confirmLabel="ok" onClose={() => {}} onConfirm={() => {}} />,
    ));
    const describedBy = findOne(container, (element) => element.getAttribute("role") === "alertdialog").getAttribute("aria-describedby");
    const shown = findElements(container, (element) => element.tagName === "P" && [SUSPEND, REQUEST].includes(element.textContent));
    // A screen reader hears the same line that is on the screen, and never a missing id.
    expect(shown.map((element) => element.getAttribute("id") ?? element.id)).toEqual(describedBy ? [describedBy] : []);
    return shown[0]?.textContent ?? null;
  }

  it("says what a suspension leads to, for one shop and for a batch", async () => {
    expect(await effect("suspend", [approved])).toBe(SUSPEND);
    expect(await effect("suspend", [approved, pending])).toBe(SUSPEND);
  });

  it("says what a document request leads to only when an approved shop is chosen", async () => {
    expect(await effect("request_information", [approved])).toBe(REQUEST);
    expect(await effect("request_information", [pending, approved])).toBe(REQUEST);
    expect(await effect("request_information", [pending])).toBeNull();
  });

  it("adds nothing to a rejection", async () => {
    expect(await effect("reject", [approved])).toBeNull();
  });
});
