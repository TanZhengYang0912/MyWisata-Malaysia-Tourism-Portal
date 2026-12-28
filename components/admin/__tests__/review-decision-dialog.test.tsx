import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string, options?: Record<string, unknown>) => (options ? `${key} ${JSON.stringify(options)}` : key) }),
}));

import { ReviewDecisionDialog } from "../review-decision-dialog";

const render = (props: Partial<React.ComponentProps<typeof ReviewDecisionDialog>> = {}) =>
  renderToStaticMarkup(<ReviewDecisionDialog action="reject" names={["Tea Walk"]} onCancel={() => undefined} onConfirm={() => undefined} {...props} />);
const confirmButton = (markup: string) => markup.match(/<button[^>]*>batchActions\.[a-z_]+<\/button>/)?.[0] ?? "";

describe("ReviewDecisionDialog", () => {
  it("names the record and says what the decision does", () => {
    const markup = render();
    expect(markup).toContain("Tea Walk");
    expect(markup).toContain("catalogue.decision.reject.impact");
    expect(render({ action: "change_requested" })).toContain("catalogue.decision.change_requested.impact");
    expect(render({ isLiveVoucher: true })).toContain("catalogue.decision.liveVoucherImpact");
  });

  it("lists every record of a batch", () => {
    const markup = render({ names: ["Tea Walk", "Kite Class"] });
    expect(markup).toContain("<li class=\"break-words\">Tea Walk</li>");
    expect(markup).toContain("<li class=\"break-words\">Kite Class</li>");
  });

  it("allows confirming only with a category and a reason of ten real characters", () => {
    const draft = { note: "Wrong address", category: "inaccurate_information" as const };
    expect(confirmButton(render({ initialDraft: { ...draft, note: "too short " } }))).toContain('disabled=""');
    expect(confirmButton(render({ initialDraft: { ...draft, category: "" } }))).toContain('disabled=""');
    expect(confirmButton(render({ initialDraft: draft, names: [] }))).toContain('disabled=""');
    expect(confirmButton(render({ initialDraft: draft }))).not.toContain('disabled=""');
  });

  it("offers the six fixed categories", () => {
    expect(render().match(/<option value="[a-z_]+"/g)).toHaveLength(6);
  });
});
