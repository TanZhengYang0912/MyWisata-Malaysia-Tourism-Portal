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

  it("puts the title and action inside the illustration's card, words first in reading order", () => {
    const markup = renderToStaticMarkup(<HomeVendorBand sectionClassName="" wrapClassName="" />);
    // User, 2026-12-17: words inside the picture's card; desktop side by side and centred, phones picture on top.
    expect(markup).toContain("bg-[#edeffc]");
    expect(markup).toContain("flex-col-reverse");
    expect(markup).toContain("min-[861px]:flex-row");
    expect(markup).toContain("min-[861px]:justify-center");
    expect(markup).toContain("min-[861px]:h-[clamp(360px,36vw,520px)]");
    expect(markup.indexOf('id="home-vendor-heading"')).toBeLessThan(markup.indexOf("vendor-setup-stall"));
    // The illustration stays decorative, and the old two-column photo with its phone bleed is gone.
    expect(markup).toMatch(/<img[^>]*alt=""/);
    expect(markup).not.toContain("grid-cols-[6fr_5fr]");
    expect(markup).not.toContain("max-[860px]:-mx-4");
  });
});
