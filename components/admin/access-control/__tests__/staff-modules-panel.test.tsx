import React, { act } from "react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { TestEvent, findElements, findOne, installTestDom, type TestDocument, type TestElement } from "@/components/shared/__tests__/render-test-dom";

const mocks = vi.hoisted(() => ({
  fetch: vi.fn(),
  onSaved: vi.fn(),
}));

vi.mock("react-i18next", () => ({
  useTranslation: (ns?: string) => ({ t: (key: string) => `${ns ? `${ns}:` : ""}${key}` }),
}));
vi.mock("lucide-react", () => ({
  Lock: (props: Record<string, unknown>) => <svg {...props} />,
  AlertTriangle: (props: Record<string, unknown>) => <svg {...props} />,
  X: (props: Record<string, unknown>) => <svg {...props} />,
}));
vi.mock("@/components/ui/button", () => ({
  Button: (props: React.ComponentProps<"button">) => <button {...props} />,
}));

import { StaffModulesPanel } from "../staff-modules-panel";
import type { StaffModuleRecord, StaffPermissionRecord } from "../types";

const systemModule: StaffModuleRecord = {
  id: "11111111-1111-4111-8111-111111111111",
  key: "kyc_review",
  label: "KYC Review",
  labelKey: "navigation.KYC Review",
  description: "Review identity documents",
  sectionKey: "governance",
  sectionLabel: "Governance",
  sectionLabelKey: "navigationSections.governance",
  sectionSortOrder: 20,
  href: "/admin/kyc",
  iconKey: "shield-check",
  sortOrder: 10,
  isActive: true,
  isSystem: true,
  groupKey: null,
  groupName: null,
  permissionKeys: ["admin.kyc.review"],
};

const customModule: StaffModuleRecord = {
  ...systemModule,
  id: "22222222-2222-4222-8222-222222222222",
  key: "custom_ops",
  label: "Custom Ops",
  labelKey: null,
  href: "/admin/orders",
  isSystem: false,
  permissionKeys: ["admin.orders.read"],
};

const permissions: StaffPermissionRecord[] = [
  { id: "p1", key: "admin.kyc.review", module: "kyc", action: "review", description: "Review KYC", isSystem: true },
  { id: "p2", key: "admin.orders.read", module: "orders", action: "read", description: "Read orders", isSystem: true },
];

let document: TestDocument;
let container: TestElement;
let createRoot: typeof import("react-dom/client").createRoot;
let root: ReturnType<typeof import("react-dom/client").createRoot>;

function setControlValue(el: TestElement, value: string) {
  Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), "value")?.set?.call(el, value);
  el.dispatchEvent(new TestEvent("input", { bubbles: true }));
}

function byName(name: string) {
  return (el: TestElement) => (el as unknown as { name?: string }).name === name || el.getAttribute("name") === name;
}

describe("StaffModulesPanel is_system lock and centered confirmation", () => {
  beforeAll(async () => {
    document = installTestDom();
    ({ createRoot } = await import("react-dom/client"));
  });

  beforeEach(() => {
    vi.clearAllMocks();
    mocks.onSaved.mockResolvedValue(undefined);
    mocks.fetch.mockResolvedValue({
      ok: true,
      json: async () => ({ data: { auditEventId: "audit-1", generation: 2 } }),
    } as Response);
    vi.stubGlobal("fetch", mocks.fetch);
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container as unknown as Element);
  });

  afterEach(() => {
    act(() => root.unmount());
    document.body.removeChild(container);
    vi.unstubAllGlobals();
  });

  it("locks href, permissions, group, and active toggle when editing an isSystem module, and requires centered CONFIRM before PATCH", async () => {
    await act(async () => {
      root.render(<StaffModulesPanel modules={[systemModule, customModule]} permissions={permissions} groups={[]} onSaved={mocks.onSaved} />);
    });
    const expandButton1 = findOne(container, (el) => el.tagName === "BUTTON" && (el.textContent?.includes("staffModules.title") ?? false));
    await act(async () => {
      expandButton1.dispatchEvent(new TestEvent("click", { bubbles: true }));
    });

    const editButtons = findElements(container, (el) => el.tagName === "BUTTON" && el.textContent === "admin:accessControl.staffModules.edit");
    await act(async () => {
      editButtons[0].dispatchEvent(new TestEvent("click", { bubbles: true }));
    });

    const hrefInput = findOne(container, byName("module-href"));
    const labelInput = findOne(container, byName("module-label"));
    const activeCheckbox = findOne(container, byName("module-active"));
    const permCheckboxes = findElements(container, (el) => el.getAttribute("data-module-permission") !== null);

    expect(hrefInput.hasAttribute("disabled") || hrefInput.disabled).toBe(true);
    expect(activeCheckbox.hasAttribute("disabled") || activeCheckbox.disabled).toBe(true);
    expect(labelInput.hasAttribute("disabled") || labelInput.disabled).toBe(false);
    expect(permCheckboxes.every((checkbox) => checkbox.hasAttribute("disabled") || checkbox.disabled)).toBe(true);

    const reasonInput = findOne(container, byName("module-reason"));
    await act(async () => {
      setControlValue(labelInput, "Identity Verification");
      setControlValue(reasonInput, "Rename KYC menu label for clarity");
    });

    const submitButton = findOne(container, (el) => el.tagName === "BUTTON" && el.textContent === "admin:accessControl.staffModules.update");
    await act(async () => {
      submitButton.dispatchEvent(new TestEvent("click", { bubbles: true }));
    });

    expect(mocks.fetch).not.toHaveBeenCalled();

    const dialog = findOne(container, (el) => el.getAttribute("role") === "alertdialog");
    expect(dialog.getAttribute("data-align")).toBe("center");
    const actionBar = findOne(dialog, (el) => el.getAttribute("data-confirm-actions") === "true");
    expect(actionBar.className).toContain("sm:justify-center");

    const phraseInput = findOne(dialog, (el) => el.tagName === "INPUT");
    const confirmButton = findOne(dialog, (el) => el.tagName === "BUTTON" && el.textContent === "admin:accessControl.staffModules.confirmAction");
    expect(confirmButton.hasAttribute("disabled")).toBe(true);

    await act(async () => {
      setControlValue(phraseInput, "CONFIRM");
    });
    expect(confirmButton.hasAttribute("disabled")).toBe(false);

    await act(async () => {
      confirmButton.dispatchEvent(new TestEvent("click", { bubbles: true }));
    });

    expect(mocks.fetch).toHaveBeenCalledWith(
      `/api/admin/access-control/staff-modules/${systemModule.id}`,
      expect.objectContaining({
        method: "PATCH",
        body: JSON.stringify({
          label: "Identity Verification",
          description: "Review identity documents",
          sectionKey: "governance",
          sectionLabel: "Governance",
          sectionSortOrder: 20,
          href: "/admin/kyc",
          iconKey: "shield-check",
          sortOrder: 10,
          permissionKeys: ["admin.kyc.review"],
          groupKey: null,
          active: true,
          reason: "Rename KYC menu label for clarity",
        }),
      }),
    );
  });

  it("keeps href, permissions, and active toggle editable for custom modules", async () => {
    await act(async () => {
      root.render(<StaffModulesPanel modules={[systemModule, customModule]} permissions={permissions} groups={[]} onSaved={mocks.onSaved} />);
    });
    const expandButton2 = findOne(container, (el) => el.tagName === "BUTTON" && (el.textContent?.includes("staffModules.title") ?? false));
    await act(async () => {
      expandButton2.dispatchEvent(new TestEvent("click", { bubbles: true }));
    });

    const editButtons = findElements(container, (el) => el.tagName === "BUTTON" && el.textContent === "admin:accessControl.staffModules.edit");
    await act(async () => {
      editButtons[1].dispatchEvent(new TestEvent("click", { bubbles: true }));
    });

    const hrefInput = findOne(container, byName("module-href"));
    const activeCheckbox = findOne(container, byName("module-active"));
    const permCheckboxes = findElements(container, (el) => el.getAttribute("data-module-permission") !== null);

    expect(hrefInput.hasAttribute("disabled") || hrefInput.disabled).toBe(false);
    expect(activeCheckbox.hasAttribute("disabled") || activeCheckbox.disabled).toBe(false);
    expect(permCheckboxes.every((checkbox) => !(checkbox.hasAttribute("disabled") || checkbox.disabled))).toBe(true);
  });

  it("requires step-up verification before saving a staff module", async () => {
    const denyStepUp = vi.fn().mockResolvedValue(false);
    await act(async () => {
      root.render(<StaffModulesPanel modules={[systemModule, customModule]} permissions={permissions} groups={[]} onSaved={mocks.onSaved} onRequestStepUp={denyStepUp} />);
    });
    const expandButton3 = findOne(container, (el) => el.tagName === "BUTTON" && (el.textContent?.includes("staffModules.title") ?? false));
    await act(async () => {
      expandButton3.dispatchEvent(new TestEvent("click", { bubbles: true }));
    });
    const editButtons = findElements(container, (el) => el.tagName === "BUTTON" && el.textContent === "admin:accessControl.staffModules.edit");
    await act(async () => {
      editButtons[1].dispatchEvent(new TestEvent("click", { bubbles: true }));
    });
    const reason = findOne(container, byName("module-reason"));
    await act(async () => {
      setControlValue(reason, "Update custom ops module metadata");
    });
    const saveButton = findOne(container, (el) => el.tagName === "BUTTON" && el.textContent === "admin:accessControl.staffModules.update");
    await act(async () => {
      saveButton.dispatchEvent(new TestEvent("click", { bubbles: true }));
      await Promise.resolve();
    });
    expect(denyStepUp).toHaveBeenCalledTimes(1);
    expect(mocks.fetch).not.toHaveBeenCalled();
  });
});
