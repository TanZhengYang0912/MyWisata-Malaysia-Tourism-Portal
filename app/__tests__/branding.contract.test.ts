import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { CHAT_STRINGS } from "@/lib/chatbot/strings";

const read = (path: string) => {
  const absolutePath = resolve(process.cwd(), path);
  return existsSync(absolutePath) ? readFileSync(absolutePath, "utf8") : "";
};

function stringValues(value: unknown): string[] {
  if (typeof value === "string") return [value];
  if (Array.isArray(value)) return value.flatMap(stringValues);
  if (value && typeof value === "object") return Object.values(value).flatMap(stringValues);
  return [];
}

const layoutSource = read("app/layout.tsx");
const nextConfigSource = read("next.config.ts");
const previousBrand = ["My", "Wisata"].join("");
const previousCasing = ["My", "Lawatan"].join("");
const iconPath = resolve(process.cwd(), "app/icon.png");
const legacyFaviconPath = resolve(process.cwd(), "app/favicon.ico");
const localePaths = [
  "app/i18n/locales/en/common.json",
  "app/i18n/locales/en/customer.json",
  "app/i18n/locales/en/vendor.json",
  "app/i18n/locales/en/admin.json",
  "app/i18n/locales/ms/common.json",
  "app/i18n/locales/ms/customer.json",
  "app/i18n/locales/ms/vendor.json",
  "app/i18n/locales/ms/admin.json",
  "app/i18n/locales/zh-CN/common.json",
  "app/i18n/locales/zh-CN/customer.json",
  "app/i18n/locales/zh-CN/vendor.json",
  "app/i18n/locales/zh-CN/admin.json",
];

describe("platform branding contract", () => {
  it("uses the shared logo in each visible platform brand entry", () => {
    for (const path of ["app/guest/layout.tsx", "app/login/page.tsx", "components/layout/portal-sidebar.tsx"]) {
      expect(read(path), path).toContain("@/components/shared/mylawatan-logo");
    }
    expect(read("app/customer/layout.tsx")).toContain("/branding/mylawatan-logo-transparent.png?v=7");
  });

  it("loads the Fraunces optical-size axis so large display titles use the display cut", () => {
    // User, 2026-12-17: without opsz, 72 px titles use the 14 px cut and run about 10% wider than the approved sample.
    expect(layoutSource).toMatch(/Fraunces\(\{[^}]*axes: \["opsz"\]/);
  });

  it("exposes the MYLawatan browser title and App Router icon", () => {
    expect(layoutSource).toContain('title: "MYLawatan — Malaysia Tourism Portal"');
    expect(layoutSource).toContain("metadataBase");
    expect(layoutSource).toContain('applicationName: "MYLawatan"');
    expect(layoutSource).toContain('url: "/icon.png?v=2"');
    expect(existsSync(iconPath)).toBe(true);
    expect(existsSync(legacyFaviconPath)).toBe(false);
  });

  it("keeps the visible logo wordmark name separate from product copy", () => {
    expect(read("components/shared/mylawatan-logo.tsx")).toContain("LOGO_BRAND_NAME");
    expect(read("app/customer/layout.tsx")).toContain("LOGO_BRAND_NAME");
  });

  it("allows the versioned logo asset through next/image", () => {
    expect(nextConfigSource).toContain("pathname: '/branding/mylawatan-logo-transparent.png'");
    expect(nextConfigSource).toContain("search: '?v=7'");
  });

  it("uses the renamed brand in the browser tab metadata", () => {
    expect(layoutSource).toContain("MYLawatan — Malaysia Tourism Portal");
    expect(layoutSource).not.toContain(`title: "${previousBrand} — Malaysia Tourism Portal"`);
    expect(layoutSource).not.toContain(`siteName: "${previousBrand}"`);
    expect(layoutSource).toContain('siteName: "MYLawatan"');
  });

  it("keeps public locale copy on the current brand", () => {
    for (const path of localePaths) {
      const values = stringValues(JSON.parse(read(path)));
      expect(values.join("\n"), path).not.toContain(previousBrand);
      expect(values.join("\n"), path).not.toContain(previousCasing);
    }
    for (const copy of Object.values(CHAT_STRINGS)) {
      expect(copy.greeting).toContain("MYLawatan");
      expect(copy.greeting).not.toContain(previousCasing);
    }
  });

  it("uses one canonical public brand token", () => {
    const tokenSource = read("lib/i18n/invariant-tokens.ts");
    expect(tokenSource).toContain('BRAND_NAME = "MYLawatan"');
    expect(tokenSource).toContain('BRAND_DOMAIN = "mylawatan.my"');
    expect(tokenSource).toContain("LOGO_BRAND_NAME = BRAND_NAME");
    expect(tokenSource).toContain('ATLAS_BRAND_NAME = "MYLawatan / Atlas"');
  });
});
