import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key: string) => key }) }));

import { HomeVendorBand } from "@/app/customer/home-vendor-band";

describe("HomeVendorBand", () => {
  it("invites vendors with one action to vendor registration and no vendor login", () => {
    const markup = renderToStaticMarkup(<HomeVendorBand sectionClassName="" wrapClassName="" />);
    expect(markup).toMatch(/<h2 id="home-vendor-heading"[^>]*>ui\.home\.vendor\.title<\/h2>/);
    expect(markup.match(/<a\b/g)).toHaveLength(1);
    expect(markup).toContain('href="/customer/profile/register-vendor"');
    expect(markup).toContain("ui.home.vendor.cta");
    expect(markup).not.toMatch(/vendor login|vendorLogin/i);
  });

  it("puts the photo in the wider column, aligned with the content's left edge on desktop", () => {
    const markup = renderToStaticMarkup(<HomeVendorBand sectionClassName="" wrapClassName="" />);
    // User, 2026-12-17: photo aligned left (no bleed past the content edge), columns 6:5 (photo : title).
    expect(markup).toContain("min-[861px]:grid-cols-[6fr_5fr]");
    expect(markup).toContain("min-[861px]:h-[clamp(320px,32vw,480px)]");
    expect(markup).toContain("min-[861px]:rounded-[28px]");
    expect(markup).not.toContain("ml-[calc(-1");
    // Phones keep the full-width photo; that bleed stops at 861 px.
    expect(markup).toContain("max-[860px]:-mx-4");
    expect(markup).not.toMatch(/(?<![\w-])sm:-mx-6/);
  });
});
