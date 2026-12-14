import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import enCommon from "@/app/i18n/locales/en/common.json";

const routerRefresh = vi.fn();
const showFeedback = vi.fn();
const setTheme = vi.fn();
const setFontSize = vi.fn();
let mockResolvedLanguage = "en";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: routerRefresh }),
}));

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, params?: Record<string, string>) => {
      const resolved = key.split(".").reduce<unknown>((acc, segment) => {
        if (!acc || typeof acc !== "object") return undefined;
        return (acc as Record<string, unknown>)[segment];
      }, enCommon);
      if (typeof resolved !== "string") return key;
      if (!params) return resolved;
      return resolved.replace(/\{\{(\w+)\}\}/g, (_, token: string) => params[token] ?? "");
    },
    i18n: {
      resolvedLanguage: mockResolvedLanguage,
      addResourceBundle: vi.fn(),
      changeLanguage: vi.fn(),
    },
  }),
}));

vi.mock("@/components/providers/action-feedback", () => ({
  useActionFeedback: () => ({ showFeedback }),
}));

vi.mock("@/components/providers/theme", () => ({
  useTheme: () => ({ theme: "light", setTheme }),
}));

vi.mock("@/components/providers/font-size", () => ({
  useFontSize: () => ({ fontSize: "normal", setFontSize }),
}));

import { VendorPreferencesMenu } from "@/components/layout/vendor-preferences-menu";

describe("VendorPreferencesMenu", () => {
  beforeEach(() => {
    mockResolvedLanguage = "en";
    routerRefresh.mockClear();
    showFeedback.mockClear();
    setTheme.mockClear();
    setFontSize.mockClear();
  });

  it("renders one unified pill trigger combining language, appearance icon, and a single chevron", () => {
    const markup = renderToStaticMarkup(<VendorPreferencesMenu />);

    expect(markup.match(/<button\b/g) ?? []).toHaveLength(1);
    expect(markup).toContain('data-vp-preferences="true"');
    expect(markup).toContain('aria-haspopup="dialog"');
    expect(markup).toContain('aria-expanded="false"');
    expect(markup).toContain('aria-label="Preferences: English"');
    expect(markup).toContain(">EN<");
    expect(markup).toContain(">English<");
    expect(markup.match(/h-3\.5 w-px/g) ?? []).toHaveLength(1);
    expect(markup).toContain("lucide-palette");
    expect(markup).toContain("lucide-chevron-down");
    expect(markup).not.toContain('role="dialog"');
  });

  it("reflects the active locale label in the unified pill trigger", () => {
    mockResolvedLanguage = "zh-CN";
    const markup = renderToStaticMarkup(<VendorPreferencesMenu />);

    expect(markup).toContain('aria-label="Preferences: 简体中文"');
    expect(markup).toContain(">中文<");
    expect(markup).toContain(">简体中文<");
  });

  it("portals the popover outside the blurred topbar, reuses shared language helpers, and preserves the transparency switch", () => {
    const source = readFileSync(
      resolve(process.cwd(), "components/layout/vendor-preferences-menu.tsx"),
      "utf8",
    );

    expect(source).toContain('import { createPortal } from "react-dom";');
    expect(source).toContain("createPortal(panel, document.body)");
    expect(source).toContain("!containerRef.current.contains(target) &&");
    expect(source).toContain("!panelRef.current?.contains(target)");
    expect(source).toContain('from "@/components/shared/language-switcher"');
    expect(source).toContain("useViewportClampedPopoverPosition");
    expect(source).toContain("aria-controls={open ? panelId : undefined}");
    expect(source).toContain('document.addEventListener("focusin", closeOnOutsideFocus)');
    expect(source).toContain('i18n.t("language.saved", { ns: "common", lng: value })');
    expect(source).toContain('role="switch"');
    expect(source).toContain("aria-checked={transparency.reduced}");
  });
});
