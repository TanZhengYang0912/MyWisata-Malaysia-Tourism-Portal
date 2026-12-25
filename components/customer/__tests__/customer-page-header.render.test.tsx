import React from "react";
import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import {
  CUSTOMER_ROW_CLASS,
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

  it("trims each text and then uses a plain 24px between them", () => {
    const html = renderToStaticMarkup(<CustomerPageHeader eyebrow="Label" icon={<i />} title="Title" description="Details" actions={<b />} />);
    const classOf = (pattern: RegExp) => (pattern.exec(html)?.[1] ?? "").split(" ");
    expect(readFileSync("app/globals.css", "utf8")).toMatch(/@utility trim-text \{\s*text-box: trim-both cap alphabetic;\s*\}/);
    expect(CUSTOMER_ROW_CLASS.split(" ")).toEqual(expect.arrayContaining(["pt-6", "*:trim-text"]));
    expect(html).toContain('<span class="trim-text">Label</span>');
    expect(classOf(/<h1 class="([^"]*)"/)).toEqual(expect.arrayContaining(["trim-text", "mt-6"]));
    expect(classOf(/<div class="(min-w-0[^"]*)"/)).toEqual(["min-w-0", "pb-6"]);
    expect(classOf(/<p class="([^"]*)">Details/)).toEqual(expect.arrayContaining(["trim-text", "mt-6"]));
    expect(classOf(/<div class="([^"]*)"><b>/)).toEqual(expect.arrayContaining(["mt-6", "lg:-mt-6", "lg:pb-6"]));
    expect(`${CUSTOMER_ROW_CLASS} ${html}`).not.toMatch(/[\s"](sm:)?-m[tb]-/);
    expect(renderToStaticMarkup(<CustomerPageHeader title="Title" />)).not.toMatch(/<h1 class="[^"]*mt-/);
  });
});

describe("customer section header", () => {
  it("never lets a wide action push the page wider than the screen", () => {
    expect(renderToStaticMarkup(<CustomerSectionHeader title="x" action={<i />} />)).toMatch(/<div class="[^"]*max-w-full[^"]*"><i>/);
  });

  it("keeps 24px on both sides of a line in the page title's colour", () => {
    const plain = renderToStaticMarkup(<CustomerSectionHeader title="x" />);
    const summary = renderToStaticMarkup(<CustomerSectionHeader eyebrow="Label" title="x"><p>Summary</p></CustomerSectionHeader>);
    const root = /^<div data-section-title="" class="([^"]*)"/.exec(plain)?.[1].split(" ") ?? [];
    expect(root).toEqual(expect.arrayContaining(["mb-6", "items-end", "border-b", "border-border", "pb-6"]));
    expect(plain).toMatch(/<div class="min-w-0"><h2 class="(?!mt-)[^"]*"><span class="trim-text min-w-0">x<\/span><\/h2><\/div>/);
    expect(summary.replaceAll("&amp;", "&")).toMatch(/<div class="min-w-0"><p class="trim-text [^"]*">Label<\/p><h2 class="mt-6 [^"]*"><span class="trim-text min-w-0">x<\/span><\/h2><div class="mt-6 \*:trim-text"><p>Summary/);
    expect(plain + summary).not.toMatch(/[\s"]-m[tb]-/);
  });

  it("does not count the touch area of a plain link as visible space", () => {
    const html = renderToStaticMarkup(<CustomerSectionHeader title="x" action={<a href="#top">More</a>} />).replaceAll("&gt;", ">").replaceAll("&amp;", "&");
    expect(html).toContain("[&>a]:-my-[calc((2.5rem-1cap)/2)]");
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
