import React, { act } from "react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { findElements, findOne, installTestDom, type TestDocument, type TestElement } from "@/components/shared/__tests__/render-test-dom";

const mocks = vi.hoisted(() => ({
  fetch: vi.fn(),
}));

vi.stubGlobal("fetch", mocks.fetch);
vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key, i18n: { resolvedLanguage: "en" } }),
}));
vi.mock("next/image", () => ({
  default: ({ alt }: { alt?: string }) => <span role="img" aria-label={alt ?? ""} />,
}));
vi.mock("@/components/providers/action-feedback", () => ({
  useActionFeedback: () => ({ showFeedback: vi.fn() }),
}));
vi.mock("@/components/providers/app-dialog", () => ({
  useAppDialog: () => ({ confirm: vi.fn().mockResolvedValue(true), prompt: vi.fn().mockResolvedValue(null) }),
}));
vi.mock("@/components/admin/user-management-drawer", () => ({
  UserManagementDrawer: ({ userId }: { userId: string | null }) =>
    userId ? <div data-testid="user-detail-drawer">{userId}</div> : null,
}));

import AdminUsersPage from "@/app/admin/users/page";

function makeUsersResponse(items: Array<Record<string, unknown>>) {
  return {
    ok: true,
    status: 200,
    json: async () => ({
      data: { items, total: items.length, page: 1, pageSize: 15, totalPages: 1 },
    }),
  } as Response;
}

describe("AdminUsersPage directory privacy", () => {
  let document: TestDocument;
  let container: TestElement;
  let createRoot: typeof import("react-dom/client").createRoot;
  let root: ReturnType<typeof import("react-dom/client").createRoot>;

  beforeAll(async () => {
    document = installTestDom();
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

  it("shows the user's name in the directory list and keeps the full email inside the detail drawer", async () => {
    const qaEmail = "portal-qa-super_admin-0182fca2-7a38-48f5-8459-9812d0ddea86-0@demo.local";
    mocks.fetch.mockResolvedValue(
      makeUsersResponse([
        {
          id: "user-1",
          email: qaEmail,
          fullName: "Portal QA super_admin",
          displayName: null,
          avatarUrl: null,
          role: "customer",
          roles: ["customer"],
          status: "deleted",
          emailVerified: true,
          phoneVerified: false,
          profileComplete: false,
          kycStatus: "unverified",
          bioViolationCount: 0,
          bioCooldownUntil: null,
          createdAt: "2026-11-15T03:20:45.000Z",
        },
      ]),
    );

    await act(async () => {
      root.render(<AdminUsersPage />);
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    expect(container.textContent).toContain("Portal QA super_admin");
    expect(container.textContent).not.toContain(qaEmail);
    expect(container.textContent).not.toContain("@demo.local");

    const viewButton = findOne(
      container,
      (el) => el.tagName === "BUTTON" && el.textContent.includes("ui.actions.view"),
    );
    await act(async () => {
      viewButton.click();
    });

    const drawer = findElements(container, (el) => el.getAttribute("data-testid") === "user-detail-drawer");
    expect(drawer).toHaveLength(1);
    expect(drawer[0]?.textContent).toBe("user-1");
  });

  it("property: across random named users, no email address is rendered in the directory table or mobile cards", async () => {
    let seed = 314159;
    const rand = () => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 4294967296;
    };

    const items = Array.from({ length: 20 }, (_, i) => {
      const domain = rand() > 0.5 ? "demo.local" : "example.my";
      return {
        id: `u-${i}`,
        email: `private-qa-${i}-${Math.floor(rand() * 9999)}@${domain}`,
        fullName: rand() > 0.5 ? `Traveller ${i}` : null,
        displayName: `Display ${i}`,
        avatarUrl: null,
        role: "customer",
        roles: ["customer"],
        status: "active",
        emailVerified: true,
        phoneVerified: false,
        profileComplete: true,
        kycStatus: "unverified",
        bioViolationCount: 0,
        bioCooldownUntil: null,
        createdAt: "2026-11-15T03:20:45.000Z",
      };
    });
    mocks.fetch.mockResolvedValue(makeUsersResponse(items));

    await act(async () => {
      root.render(<AdminUsersPage />);
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    for (const item of items) {
      expect(container.textContent).not.toContain(item.email);
      expect(container.textContent).toContain(item.fullName ?? item.displayName);
    }
    expect(container.textContent).not.toContain("@demo.local");
    expect(container.textContent).not.toContain("@example.my");
  });
});
