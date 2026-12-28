import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string, values?: Record<string, unknown>) => (values ? `${key}:${JSON.stringify(values)}` : key), i18n: { language: "zh-CN" } }),
}));
vi.mock("@/components/providers/action-feedback", () => ({ useActionFeedback: () => ({ showFeedback: vi.fn() }) }));

import OutletForm from "../outlet-form";

const option = (slug: string) => ({ slug, label_en: `${slug} en`, label_ms: `${slug} ms`, label_zh: `${slug} zh` });
const options = ["a", "b", "c", "d"].map(option);
const render = (chosen: string[], choice: Partial<React.ComponentProps<typeof OutletForm>["badges"]> = {}) => renderToStaticMarkup(
  <OutletForm vendorId="v1" initialData={{ id: "o1", name: "Kopi Lane", foodServiceModes: ["dine_in"], badgeSlugs: chosen, accommodationTypeSlugs: [] }} badges={{ options, shown: [], ...choice }} />,
);
const pill = (markup: string, slug: string) => markup.match(new RegExp(`<button[^>]*id="outlet-badge-${slug}".*?</button>`))![0];

describe("outlet badges in the outlet form", () => {
  it("lists the managed badges in the reader's language and stops at three", () => {
    const markup = render(["a", "b", "c"]);
    expect(pill(markup, "a")).toContain("a zh");
    expect(pill(markup, "a")).toContain('aria-checked="true"');
    expect(pill(markup, "a")).not.toContain("disabled=");
    expect(pill(markup, "d")).toContain("disabled=");
    expect(pill(render(["a", "b"]), "d")).not.toContain("disabled=");
  });

  it("marks what is in review and gives the reason of a rejected choice", () => {
    const markup = render(["a", "b"], {
      choice: { chosen: ["a", "b"], pending: ["b"], rejected: { badges: [option("c")], reasonCategory: "image_problem", note: "The photos are too dark" } },
    });
    expect(pill(markup, "a")).not.toContain("inReview");
    expect(pill(markup, "b")).toContain("taxonomy.outletBadges.inReview");
    expect(markup).toContain("c zh");
    expect(markup).toContain("reviewReasons.image_problem: The photos are too dark");
  });
});
