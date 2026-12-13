import { act, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { findOne, installTestDom, TestEvent, type TestDocument, type TestElement } from "@/components/shared/__tests__/render-test-dom";
import { ProfileSections } from "@/components/profile/profile-sections";

const mocks = vi.hoisted(() => ({
  replace: vi.fn(),
  push: vi.fn(),
  refreshUser: vi.fn(async () => undefined),
  selectChat: vi.fn(),
  signInWithPassword: vi.fn(),
  updateUser: vi.fn(),
  signOut: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: mocks.replace, push: mocks.push }),
}));

vi.mock("next/link", () => ({
  default: ({ href, children, ...props }: { href: string; children: ReactNode }) => (
    <a href={href} {...props}>{children}</a>
  ),
}));

const translators = vi.hoisted(() => {
  const map = new Map<string, (key: string, params?: Record<string, unknown>) => string>();
  const i18n = { resolvedLanguage: "en" };
  return {
    get(namespace = "common") {
      let fn = map.get(namespace);
      if (!fn) {
        fn = (key: string, params?: Record<string, unknown>) =>
          params ? `${namespace}:${key}:${JSON.stringify(params)}` : `${namespace}:${key}`;
        map.set(namespace, fn);
      }
      return { t: fn, i18n };
    },
  };
});

vi.mock("react-i18next", () => ({
  useTranslation: (namespace = "common") => translators.get(namespace),
}));

vi.mock("@/lib/supabase/client", () => ({
  createClient: () => ({
    auth: {
      signInWithPassword: mocks.signInWithPassword,
      updateUser: mocks.updateUser,
      signOut: mocks.signOut,
    },
  }),
}));

vi.mock("@/components/providers/auth", () => ({
  useAuth: () => ({
    currentUser: {
      id: "user-1",
      email: "user@example.com",
      name: "Amina Tan",
      role: "customer",
      city: "Kuala Lumpur",
      country: "Malaysia",
    },
    refreshUser: mocks.refreshUser,
  }),
}));

vi.mock("@/components/providers/support-chat", () => ({
  useSupportChat: () => ({ selectChat: mocks.selectChat }),
}));

vi.mock("@/components/shared/human-verification", () => ({
  HumanVerification: () => null,
  useHumanVerification: () => ({ token: null, reset: vi.fn() }),
}));

vi.mock("@/components/profile/personal-travel-details", () => ({
  PersonalTravelDetailsPanel: () => <div data-testid="personal-travel-details" />,
}));

vi.mock("@/components/profile/saved-travellers", () => ({
  SavedTravellers: () => <div data-testid="saved-travellers" />,
}));

vi.mock("@/components/profile/profile-location-fields", () => ({
  ProfileLocationFields: ({ value }: { value: { city: string } }) => (
    <input aria-label="mock-city" value={value.city} readOnly />
  ),
}));

vi.mock("@/components/profile/profile-photo-picker", () => ({
  ProfilePhotoPicker: () => <div data-testid="profile-photo-picker" />,
}));

function setInputValue(input: TestElement, value: string) {
  const valueSetter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), "value")?.set;
  valueSetter?.call(input, value);
  input.dispatchEvent(new TestEvent("input", { bubbles: true }));
}

function makeSummaryPayload() {
  return {
    data: {
      id: "user-1",
      userId: "user-1",
      email: "user@example.com",
      fullName: "Amina Tan",
      city: "Kuala Lumpur",
      country: "Malaysia",
      cityId: "kl-1",
      countryCode: "MY",
      bio: "Traveler",
      avatarUrl: null,
      phone: "+60143882368",
      maskedPhone: "+60***2368",
      emailVerified: true,
      phoneVerified: true,
      kycStatus: "unverified",
      latestKycReview: null,
      survey: null,
      verification: {
        eligible: true,
        complete: true,
        completedSteps: ["identity", "avatar", "bio"],
        missingFields: [],
      },
    },
  };
}

describe("ProfileSections validation & security", () => {
  let document: TestDocument;
  let root: { render: (element: ReactNode) => void; unmount: () => void };
  let container: TestElement;
  let originalFetch: typeof fetch;

  beforeEach(async () => {
    mocks.replace.mockReset();
    mocks.push.mockReset();
    mocks.refreshUser.mockReset();
    mocks.signInWithPassword.mockReset();
    mocks.updateUser.mockReset();
    mocks.signOut.mockReset();
    mocks.signInWithPassword.mockResolvedValue({ error: null });
    mocks.updateUser.mockResolvedValue({ error: null });
    mocks.signOut.mockResolvedValue({ error: null });

    originalFetch = globalThis.fetch;
    globalThis.fetch = vi.fn(async () => ({
      ok: true,
      json: async () => makeSummaryPayload(),
    })) as unknown as typeof fetch;

    document = installTestDom();
    container = document.createElement("div");
    const { createRoot } = await import("react-dom/client");
    root = createRoot(container as unknown as Element);

    await act(async () => {
      root.render(<ProfileSections showHeader={false} />);
    });
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it("reports fullNameValidation instead of bioValidation when personal identity fails", async () => {
    const editButton = findOne(
      container,
      (el) => el.tagName === "BUTTON" && el.textContent.includes("customer:ui.profileWizard.saveDetails"),
    );

    await act(async () => {
      editButton.dispatchEvent(new TestEvent("click", { bubbles: true }));
    });

    const fullNameInput = findOne(
      container,
      (el) => el.tagName === "INPUT" && el.attributes.get("placeholder") === "customer:ui.profileWizard.fullNamePlaceholder",
    );

    await act(async () => {
      setInputValue(fullNameInput, "");
    });

    const saveButton = findOne(
      container,
      (el) => el.tagName === "BUTTON" && el.textContent.includes("customer:ui.profileWizard.saveDetails"),
    );

    await act(async () => {
      saveButton.dispatchEvent(new TestEvent("click", { bubbles: true }));
    });

    expect(container.textContent).toContain("customer:ui.profileWizard.fullNameValidation");
    expect(container.textContent).not.toContain("customer:ui.profileWizard.bioValidation");
  });

  it("allows changing password inside the security card and exposes reset-password link", async () => {
    const changePasswordButton = findOne(
      container,
      (el) => el.tagName === "BUTTON" && el.textContent.includes("customer:ui.profileSecurity.changePassword"),
    );

    await act(async () => {
      changePasswordButton.dispatchEvent(new TestEvent("click", { bubbles: true }));
    });

    const resetLink = findOne(container, (el) => el.tagName === "A" && el.attributes.get("href") === "/reset-password");
    expect(resetLink.textContent).toContain("customer:ui.profileSecurity.openResetPassword");

    const currentInput = findOne(
      container,
      (el) => el.tagName === "INPUT" && el.attributes.get("aria-label") === "customer:ui.profileSecurity.currentPassword",
    );
    const newInput = findOne(
      container,
      (el) => el.tagName === "INPUT" && el.attributes.get("aria-label") === "customer:ui.profileSecurity.newPassword",
    );
    const confirmInput = findOne(
      container,
      (el) => el.tagName === "INPUT" && el.attributes.get("aria-label") === "customer:ui.profileSecurity.confirmPassword",
    );

    await act(async () => {
      setInputValue(currentInput, "OldPass123!");
      setInputValue(newInput, "NewStrongPass99!");
      setInputValue(confirmInput, "NewStrongPass99!");
    });

    const form = findOne(container, (el) => el.tagName === "FORM");
    await act(async () => {
      form.dispatchEvent(new TestEvent("submit", { bubbles: true }));
    });

    expect(mocks.signInWithPassword).toHaveBeenCalledWith({ email: "user@example.com", password: "OldPass123!" });
    expect(mocks.updateUser).toHaveBeenCalledWith({ password: "NewStrongPass99!" });
    expect(container.textContent).toContain("customer:ui.profileSecurity.passwordUpdated");
  });

  it("signs out from the security card and redirects to /login", async () => {
    const signOutButton = findOne(
      container,
      (el) => el.tagName === "BUTTON" && el.textContent.includes("common:actions.signOut"),
    );

    await act(async () => {
      signOutButton.dispatchEvent(new TestEvent("click", { bubbles: true }));
    });

    expect(mocks.signOut).toHaveBeenCalledTimes(1);
    expect(mocks.replace).toHaveBeenCalledWith("/login");
  });
});
