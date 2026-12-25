import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { SortSelect } from "@/components/customer/sort-select";

const options = [{ value: "new", label: "Newest" }, { value: "low", label: "Lowest rated" }] as const;
const markup = (compactOnPhone?: boolean) =>
  renderToStaticMarkup(<SortSelect value="new" onChange={() => {}} options={options} label="Sort by" compactOnPhone={compactOnPhone} />);

describe("SortSelect", () => {
  it("is a bordered button named by its label, 40px high", () => {
    expect(markup()).toContain('aria-label="Sort by"');
    expect(markup()).toContain("border-primary");
    expect(markup()).toContain("data-[size=default]:h-10");
    expect(markup()).not.toContain("max-sm:size-11");
  });

  it("passes a test id and extra classes to the button", () => {
    const button = renderToStaticMarkup(<SortSelect value="new" onChange={() => {}} options={options} label="Sort by" data-testid="shop-sort" className="data-[size=default]:h-11" />).match(/<button [^>]*>/)?.[0] ?? "";
    expect(button).toContain('data-testid="shop-sort"');
    expect(button).toContain("data-[size=default]:h-11");
    expect(button).not.toContain("data-[size=default]:h-10");
  });

  it("already shows the current choice in the server HTML, so the button does not change width", () => {
    expect(markup()).toContain("Newest");
  });

  it("becomes a round icon button on phones only when asked", () => {
    expect(markup(true)).toContain("max-sm:size-11");
    expect(markup(true)).toContain("max-sm:sr-only");
    expect(markup(true)).not.toContain("data-[size=default]:h-10");
  });
});
