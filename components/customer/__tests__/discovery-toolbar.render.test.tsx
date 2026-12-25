import React, { act } from "react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { findElements, findOne, installTestDom, TestEvent, type TestDocument, type TestElement } from "@/components/shared/__tests__/render-test-dom";

vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock("@/components/ui/dialog", () => ({ DialogTrigger: ({ children }: { children: React.ReactNode }) => children }));
vi.mock("@/components/customer/sort-select", () => ({
  SortSelect: ({ value, options, onChange, label, className, "data-testid": testId }: { value: string; options: { value: string; label: string }[]; onChange: (value: string) => void; label: string; className?: string; "data-testid"?: string }) =>
    <div data-sort={value} data-testid={testId} aria-label={label} className={className}>{options.map((option) => <button key={option.value} type="button" onClick={() => onChange(option.value)}>{option.label}</button>)}</div>,
}));

import { DiscoverySearchField, DiscoveryToolbar } from "@/components/customer/discovery-filters";

let document: TestDocument, container: TestElement, root: ReturnType<typeof import("react-dom/client").createRoot>;
let createRoot: typeof import("react-dom/client").createRoot;
beforeAll(async () => { document = installTestDom(); ({ createRoot } = await import("react-dom/client")); });
beforeEach(() => { container = document.createElement("div"); document.body.appendChild(container); root = createRoot(container as unknown as Element); });
afterEach(() => { act(() => root.unmount()); document.body.removeChild(container); });
const render = async (node: React.ReactNode) => { await act(async () => { root.render(node); }); };
const byTestId = (id: string) => findOne(container, (element) => element.getAttribute("data-testid") === id);
const classOf = (element: TestElement) => element.getAttribute("class") ?? "";

describe("DiscoverySearchField", () => {
  it("is a boxed 44px input inside a label, named for screen readers", async () => {
    await render(<DiscoverySearchField value="nasi" onChange={() => {}} placeholder="Search orders" ariaLabel="Search orders" maxLength={200} />);
    const label = findOne(container, (element) => element.tagName === "LABEL");
    const input = findOne(label, (element) => element.tagName === "INPUT");
    for (const name of ["h-11", "rounded-[8px]", "border-border", "bg-card"]) expect(classOf(input).split(" ")).toContain(name);
    expect(input.getAttribute("aria-label")).toBe("Search orders");
    expect(input.getAttribute("maxlength") ?? input.getAttribute("maxLength")).toBe("200");
    expect(classOf(label)).not.toContain("border-b-2");
  });
});

describe("DiscoveryToolbar", () => {
  const sortOptions = [{ value: "recommended", label: "Recommended" }, { value: "name", label: "Name" }];

  it("shows Filters with its count and the page's sort options, both 44px high, and no Search button", async () => {
    const onSortChange = vi.fn();
    await render(<DiscoveryToolbar query="" onQueryChange={() => {}} filterCount={3} sort="recommended" defaultSort="recommended" sortOptions={sortOptions} onSortChange={onSortChange} testIds={{ bar: "bar", filters: "filters", sort: "sort" }} />);
    const filters = byTestId("filters");
    expect(filters.tagName).toBe("BUTTON");
    expect(filters.textContent).toBe("ui.explore.filters3");
    expect(classOf(filters)).toContain("border-primary");
    expect(classOf(filters).split(" ")).toContain("h-11");
    const sort = byTestId("sort");
    expect(classOf(sort)).toContain("h-11");
    expect(sort.getAttribute("aria-label")).toBe("ui.explore.sortBy");
    expect(findElements(sort, (element) => element.tagName === "BUTTON").map((element) => element.textContent)).toEqual(["Recommended", "Name"]);
    await act(async () => { findOne(sort, (element) => element.tagName === "BUTTON" && element.textContent === "Name").dispatchEvent(new TestEvent("click", { bubbles: true })); });
    expect(onSortChange).toHaveBeenCalledExactlyOnceWith("name");
    expect(findElements(byTestId("bar"), (element) => element.tagName === "BUTTON" && element.getAttribute("type") === "submit")).toHaveLength(0);
  });

  it("has no sort without sort options, and no count without filters", async () => {
    await render(<DiscoveryToolbar query="" onQueryChange={() => {}} labels={{ filters: "Filter orders" }} testIds={{ filters: "filters" }} />);
    expect(byTestId("filters").textContent).toBe("Filter orders");
    expect(findElements(container, (element) => element.hasAttribute("data-sort"))).toHaveLength(0);
  });
});
