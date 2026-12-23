import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import {
  CustomerCardGrid,
  CustomerField,
  CustomerPageHeader,
  CustomerPageShell,
  CustomerPageTitle,
  CustomerSectionHeader,
  CustomerStack,
} from "@/components/customer/customer-page-shell";

describe("customer page header", () => {
  it("orders label, title, line, details and buttons", () => {
    const html = renderToStaticMarkup(<CustomerPageHeader eyebrow="Label" title="Title" description="Details" actions={<button>Go</button>} />);
    const at = ["Label", "<h1", "data-title-line", "Details", "<button"].map((part) => html.indexOf(part));
    expect(at.every((index) => index >= 0)).toBe(true);
    expect(at).toEqual([...at].sort((a, b) => a - b));
    expect(html.match(/<button/g)).toHaveLength(1);
  });

  it("adds nothing under the line when there are no details or buttons", () => {
    expect(renderToStaticMarkup(<CustomerPageHeader title="Title" />)).toMatch(/data-title-line[^>]*><\/div><\/header>$/);
  });
});

describe("customer section header", () => {
  it("never lets a wide action push the page wider than the screen", () => {
    expect(renderToStaticMarkup(<CustomerSectionHeader title="x" action={<i />} />)).toMatch(/<div class="[^"]*max-w-full[^"]*"><i>/);
  });
});

describe("customer spacing pieces", () => {
  const classOf = (html: string) => (/class="([^"]*)"/.exec(html)?.[1] ?? "").split(" ");

  it("gives blocks 24px, sections 48px, cards 16px and fields 8px", () => {
    expect(classOf(renderToStaticMarkup(<CustomerPageShell>x</CustomerPageShell>))).toEqual(expect.arrayContaining(["flex-col", "gap-6", "pt-6", "pb-12"]));
    expect(classOf(renderToStaticMarkup(<CustomerPageTitle title="x" />))).toEqual(expect.arrayContaining(["pt-6", "pb-6"]));
    expect(classOf(renderToStaticMarkup(<CustomerStack>x</CustomerStack>))).toContain("gap-6");
    expect(classOf(renderToStaticMarkup(<CustomerStack gap="section">x</CustomerStack>))).toContain("gap-12");
    expect(classOf(renderToStaticMarkup(<CustomerCardGrid className="grid-cols-2">x</CustomerCardGrid>))).toEqual(expect.arrayContaining(["grid", "gap-4", "grid-cols-2"]));
    expect(classOf(renderToStaticMarkup(<CustomerField>x</CustomerField>))).toEqual(expect.arrayContaining(["flex-col", "gap-2"]));
  });

  it("cancels its children's own margins, so a leftover margin cannot add to the gap", () => {
    expect(classOf(renderToStaticMarkup(<CustomerPageShell>x</CustomerPageShell>))).toContain("*:my-0!");
    expect(classOf(renderToStaticMarkup(<CustomerStack>x</CustomerStack>))).toContain("*:my-0!");
  });

  it("uses one page width and joins a title above it", () => {
    const shell = classOf(renderToStaticMarkup(<CustomerPageShell>x</CustomerPageShell>).replaceAll("&amp;", "&"));
    expect(shell).toEqual(expect.arrayContaining(["max-w-7xl", "[[data-customer-title]+&]:pt-0"]));
    expect(renderToStaticMarkup(<CustomerPageTitle title="x" />)).toContain("data-customer-title");
  });

  it("keeps attributes when a div is replaced", () => {
    expect(renderToStaticMarkup(<CustomerCardGrid aria-busy>x</CustomerCardGrid>)).toContain('aria-busy="true"');
    expect(renderToStaticMarkup(<CustomerStack aria-busy>x</CustomerStack>)).toContain('aria-busy="true"');
  });

  it("lets a page under a title drop the shell's top padding", () => {
    const classes = classOf(renderToStaticMarkup(<CustomerPageShell wide className="pt-0 sm:pt-0">x</CustomerPageShell>));
    expect(classes).toContain("pt-0");
    expect(classes).not.toContain("pt-6");
    expect(classes).toContain("pb-12");
  });
});
