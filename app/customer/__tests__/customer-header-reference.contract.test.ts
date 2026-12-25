import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const customerLayoutSource = readFileSync(
  resolve(process.cwd(), "app/customer/layout.tsx"),
  "utf8",
);
const logoSource = readFileSync(
  resolve(process.cwd(), "components/shared/mylawatan-logo.tsx"),
  "utf8",
);

describe("customer header reference contract", () => {
  it("keeps the shared navigation and a slightly taller primary header row", () => {
    expect(customerLayoutSource).not.toContain('data-customer-header="true"');
    expect(customerLayoutSource).toContain("h-17");
    expect(customerLayoutSource).toContain("max-w-7xl mx-auto");
    expect(customerLayoutSource).toContain("ml-auto flex shrink-0");
    expect(customerLayoutSource).not.toContain("h-[104px]");
    expect(customerLayoutSource).not.toContain("markSize={56}");
    expect(customerLayoutSource.match(/<CustomerPrimaryNavigation /g) ?? []).toHaveLength(2);
  });

  it("keeps the shared Customer header fixed at the top while routes scroll", () => {
    expect(customerLayoutSource).toMatch(/<nav ref={headerRef} className="group\/header sticky top-0 z-40\b/);
  });

  it("uses the supplied logo asset without changing the header row geometry", () => {
    expect(customerLayoutSource).toContain('src="/branding/mylawatan-logo-transparent.png?v=7"');
    expect(customerLayoutSource).toContain("width={1880}");
    expect(customerLayoutSource).toContain("height={271}");
    expect(customerLayoutSource).toContain("h-17");
  });

  it("swaps to the white logos and a clear header only while Home's hero photo is behind it", () => {
    // Approved B2 Home (docs/plans/2026-12-16-2317-b2-home-landing.md, D7 and Q4).
    expect(customerLayoutSource).toMatch(/<nav ref={headerRef} className="[^"]*" data-customer-header="" /);
    for (const src of ["/branding/mylawatan-logo-stacked-white.png", "/branding/mylawatan-logo-transparent-white.png"]) {
      expect(customerLayoutSource).toContain(`src="${src}"`);
    }
    expect(customerLayoutSource.match(/data-logo-tone="white"/g)).toHaveLength(2);
    expect(customerLayoutSource.match(/data-logo-tone="navy"/g)).toHaveLength(2);
    const css = readFileSync(resolve(process.cwd(), "app/globals.css"), "utf8");
    expect(css).toContain('.customer-portal:has([data-header-over="true"]) > [data-customer-header]');
    // A hovered icon must not turn into a white icon on the button's own light hover circle.
    const hover = css.split("\n").find((line) => line.includes('[data-header-over="true"]') && line.includes(":is(a, button)") && line.includes(":hover"));
    expect(hover).toContain("background-color: transparent");
    expect(hover).toContain("color: var(--accent)");
    const avatarHover = css.split("\n").find((line) => line.includes('[data-header-over="true"]') && line.includes("[data-account-trigger]:is(:hover, :active)"));
    expect(avatarHover).toContain("border-color: var(--accent)");
    // Only the ring turns yellow, never the initials.
    expect(css).not.toMatch(/\[data-account-trigger\]:is\(:hover, :active\) \[data-slot="avatar-fallback"\]/);
    expect(customerLayoutSource).toContain("border border-primary/45 p-1 transition-colors hover:border-accent active:border-accent");
  });

  it("keeps the logo as one shared, non-shifting lockup", () => {
    expect(logoSource).toContain('data-brand-logo="mylawatan"');
    expect(logoSource).toContain('aria-label={LOGO_BRAND_NAME}');
    expect(logoSource).toContain("gap-4");
  });

  it("closes the header content wrapper before the mobile navigation row", () => {
    expect(customerLayoutSource).toContain(
      "        </div>\n\n        {/* Responsive secondary row",
    );
  });

  it("keeps the latest commit utility visibility rules", () => {
    expect(customerLayoutSource).toContain("<CustomerPreferencesMenu />");
    expect(customerLayoutSource).not.toContain('className="hidden md:block"');
    expect(customerLayoutSource).not.toContain("max-md:hidden");
  });

  it("uses one header row only when it fits, decided by measuring rather than a breakpoint", () => {
    const hookSource = readFileSync(resolve(process.cwd(), "components/customer/use-customer-header-layout.ts"), "utf8");
    expect(customerLayoutSource).toContain("useCustomerHeaderLayout(");
    expect(customerLayoutSource).toContain("group/header");
    // data-layout comes from the hook only, never from React props (no hydration mismatch).
    expect(customerLayoutSource).not.toContain("data-layout=");
    expect(customerLayoutSource).toContain(
      'className="hidden min-w-0 flex-1 items-center gap-5 overflow-hidden xl:flex xl:gap-6 group-data-[layout=single]/header:flex group-data-[layout=stacked]/header:hidden"',
    );
    expect(customerLayoutSource).toContain(
      'className={`flex items-center gap-4 overflow-x-auto px-4 hide-scrollbar xl:hidden group-data-[layout=single]/header:hidden group-data-[layout=stacked]/header:flex ${isTripRoute ? "py-1" : "py-2"}`}',
    );
    expect(customerLayoutSource).not.toMatch(/\bmd:(hidden|flex)\b/);
    expect(hookSource).toContain("--customer-header-h");
    expect(hookSource).not.toContain("innerWidth");
  });

  it("keeps Saved in the account menu and removes mobile-only Saved and Trip shortcuts", () => {
    expect(customerLayoutSource.match(/href="\/customer\/saved"/g) ?? []).toHaveLength(0);
    expect(customerLayoutSource).not.toContain("tripCount");
    expect(customerLayoutSource).not.toContain("/api/trips/count");
    expect(customerLayoutSource).toContain('item.href === "/customer/saved" && savedCount > 0');
    expect(customerLayoutSource).not.toContain("<Bookmark size={13}");
  });

  it("compresses the customer utility row at phone widths to keep account controls visible", () => {
    expect(customerLayoutSource).toContain("px-2 sm:px-6 flex items-center gap-1 sm:gap-8");
    // Phones get the stacked two-line logo at these widths; from sm up the horizontal one takes over.
    expect(customerLayoutSource).toContain('src="/branding/mylawatan-logo-stacked.png?v=1"');
    expect(customerLayoutSource).toContain("block h-auto sm:hidden");
    // The row is all fixed widths (logo, preferences, three icons, avatar): about 398 px with the 84 px logo and the
    // preferences chevron, so phones under 400 px keep the 62 px logo, under 420 px drop the chevron, and the 94 px logo waits for 430 px (the flag returns at 420 px).
    expect(customerLayoutSource).toContain("w-[62px] min-[400px]:w-[84px] min-[430px]:w-[94px]");
    expect(customerLayoutSource).toContain("w-[62px] min-[400px]:w-[76px] min-[420px]:w-[84px]");
    expect(customerLayoutSource).toContain("hidden h-auto sm:block sm:w-[240px] lg:w-[140px] xl:w-[320px]");
    expect(customerLayoutSource).toContain("<CustomerPreferencesMenu />");
    const preferencesMenuSource = readFileSync(
      resolve(process.cwd(), "components/customer/customer-preferences-menu.tsx"),
      "utf8",
    );
    expect(preferencesMenuSource).toContain("selectedLanguage.shortLabel");
    expect(preferencesMenuSource).toContain("max-[419px]:hidden");
    expect(preferencesMenuSource).toMatch(/<ChevronDown[\s\S]*?"shrink-0 text-muted-foreground transition-transform duration-150 max-\[419px\]:hidden"/);
  });

});
