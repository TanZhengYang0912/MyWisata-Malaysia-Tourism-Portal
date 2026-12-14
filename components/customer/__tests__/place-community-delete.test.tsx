import React, { act } from "react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { findElements, installTestDom, TestEvent, type TestDocument, type TestElement } from "@/components/shared/__tests__/render-test-dom";

vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key: string) => key, i18n: { language: "en" } }) }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock("@/components/providers/auth", () => ({ useAuth: () => ({ currentUser: null }) }));

import { DeleteNoteAction } from "@/components/customer/place-community-section";

let createRoot: typeof import("react-dom/client").createRoot;
let document: TestDocument;
let container: TestElement;
let root: ReturnType<typeof import("react-dom/client").createRoot> | undefined;

const button = (text: string) => findElements(container, (element) => element.tagName === "BUTTON" && (element.textContent ?? "").includes(text))[0];
async function click(element: TestElement) {
  await act(async () => { element.dispatchEvent(new TestEvent("click", { bubbles: true })); await Promise.resolve(); });
}

describe("DeleteNoteAction", () => {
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
    act(() => root?.unmount());
    root = undefined;
    document.body.removeChild(container);
  });

  it("asks for confirmation before deleting, and can be cancelled", async () => {
    const onDelete = vi.fn();
    await act(async () => { root?.render(<DeleteNoteAction onDelete={onDelete} />); });

    await click(button("ui.place.localNotes.delete")!);
    expect(onDelete).not.toHaveBeenCalled();
    expect(container.textContent).toContain("ui.place.localNotes.deleteConfirm");

    await click(button("ui.actions.cancel")!);
    expect(container.textContent).not.toContain("ui.place.localNotes.deleteConfirm");

    await click(button("ui.place.localNotes.delete")!);
    await click(button("ui.place.localNotes.deleteNote")!);
    expect(onDelete).toHaveBeenCalledTimes(1);
  });
});
