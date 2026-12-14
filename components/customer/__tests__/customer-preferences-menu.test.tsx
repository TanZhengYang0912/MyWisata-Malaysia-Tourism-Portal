import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { createElement, type ImgHTMLAttributes } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import enCommon from "@/app/i18n/locales/en/common.json";
import type { ReferenceRateSnapshot } from "@/lib/currency/rates";
import type { ReferenceCurrency } from "@/lib/currency/reference";

const routerRefresh = vi.fn();
const showFeedback = vi.fn();
const setTheme = vi.fn();
const setFontSize = vi.fn();
let mockCurrency: ReferenceCurrency = "MYR";
let mockSnapshot: ReferenceRateSnapshot | null = null;
let mockResolvedLanguage = "en";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: routerRefresh }),
}));

vi.mock("next/image", () => ({
  default: (props: ImgHTMLAttributes<HTMLImageElement>) => createElement("img", props),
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

vi.mock("@/components/providers/reference-currency", () => ({
  useReferenceCurrency: () => ({ currency: mockCurrency, snapshot: mockSnapshot }),
}));

vi.mock("@/components/providers/theme", () => ({
  useTheme: () => ({ theme: "light", setTheme }),
}));

vi.mock("@/components/providers/font-size", () => ({
  useFontSize: () => ({ fontSize: "normal", setFontSize }),
}));

import { CustomerPreferencesMenu } from "@/components/customer/customer-preferences-menu";

describe("CustomerPreferencesMenu", () => {
  beforeEach(() => {
    mockCurrency = "MYR";
    mockSnapshot = null;
    mockResolvedLanguage = "en";
    routerRefresh.mockClear();
    showFeedback.mockClear();
    setTheme.mockClear();
    setFontSize.mockClear();
  });

  it("renders one unified pill trigger combining language, currency flag+code, appearance icon, and a single chevron", () => {
    const markup = renderToStaticMarkup(<CustomerPreferencesMenu />);

    expect(markup.match(/<button\b/g) ?? []).toHaveLength(1);
    expect(markup).toContain('aria-haspopup="dialog"');
    expect(markup).toContain('aria-expanded="false"');
    expect(markup).toContain('aria-label="Preferences: English, MYR"');
    expect(markup).toContain(">EN<");
    expect(markup).toContain(">English<");
    expect(markup).toContain('src="/flags/my.svg"');
    expect(markup).toContain(">MYR<");
    expect(markup.match(/h-3\.5 w-px/g) ?? []).toHaveLength(2);
    expect(markup).toContain("lucide-palette");
    expect(markup).toContain("lucide-chevron-down");
    expect(markup).not.toContain('role="dialog"');
  });

  it("exposes an accessible rate-unavailable status when a foreign currency has no live rate", () => {
    mockCurrency = "SGD";
    mockSnapshot = null;

    const markup = renderToStaticMarkup(<CustomerPreferencesMenu />);

    expect(markup).toContain('src="/flags/sg.svg"');
    expect(markup).toContain(">SGD<");
    expect(markup).toContain('role="status"');
    expect(markup).toContain("aria-describedby=");
    expect(markup).toContain("The SGD reference rate is temporarily unavailable. Prices are shown in MYR.");
  });

  it("portals the popover outside the blurred header and reuses shared preference helpers", () => {
    const source = readFileSync(
      resolve(process.cwd(), "components/customer/customer-preferences-menu.tsx"),
      "utf8",
    );

    expect(source).toContain('import { createPortal } from "react-dom";');
    expect(source).toContain("createPortal(panel, document.body)");
    expect(source).toContain("!containerRef.current.contains(target) &&");
    expect(source).toContain("!panelRef.current?.contains(target)");
    expect(source).toContain('from "@/components/shared/language-switcher"');
    expect(source).toContain('from "@/components/shared/currency-switcher"');
    expect(source).toContain("useViewportClampedPopoverPosition");
    expect(source).toContain("aria-controls={open ? panelId : undefined}");
    expect(source).toContain('document.addEventListener("focusin", closeOnOutsideFocus)');
    expect(source).toContain('i18n.t("language.saved", { ns: "common", lng: value })');
  });
});
