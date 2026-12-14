import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key: string) => (key === "ui.actions.seeMore" ? "See More" : key) }) }));
vi.mock("next/link", () => ({ default: ({ href, children, ...props }: React.AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }) => <a href={href} {...props}>{children}</a> }));

import { SeeMoreLink } from "@/components/customer/see-more-link";

describe("SeeMoreLink", () => {
  it("shows See More with no underline, and names its destination after the visible text", () => {
    const markup = renderToStaticMarkup(<SeeMoreLink href="/customer/outlets/o1" ariaLabel="Visit outlet" />);
    expect(markup).toContain('href="/customer/outlets/o1"');
    expect(markup).toContain(">See More</a>");
    expect(markup).toContain('aria-label="See More: Visit outlet"');
    expect(markup).not.toContain("underline");
  });

  it("leaves the accessible name to the visible text when no destination is given", () => {
    expect(renderToStaticMarkup(<SeeMoreLink href="/customer/events" />)).not.toContain("aria-label");
  });

  it("keeps today's exact classes when no option is given", () => {
    expect(renderToStaticMarkup(<SeeMoreLink href="/customer/events" />)).toContain('class="inline-flex min-h-10 shrink-0 items-center text-sm font-bold text-primary transition-colors hover:text-accent active:text-accent focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-primary/20"');
  });

  it("can carry another label and an outline, keeping the See more type and hover colour", () => {
    const markup = renderToStaticMarkup(<SeeMoreLink href="/customer/events" label="Get directions" outlined />);
    expect(markup).toContain(">Get directions</a>");
    expect(markup).toMatch(/class="[^"]*rounded-full[^"]*"/);
    expect(markup).toMatch(/class="[^"]*\bborder\b[^"]*"/);
    expect(markup).toMatch(/class="[^"]*px-4[^"]*"/);
    expect(markup).toContain("hover:text-accent");
  });

  it("lets a page override the colour on a dark background", () => {
    const markup = renderToStaticMarkup(<SeeMoreLink href="/customer/events" outlined className="text-white" />);
    expect(markup).toContain("text-white");
    expect(markup).not.toMatch(/class="[^"]*\btext-primary\b[^"]*"/);
    expect(markup).toContain("hover:text-accent");
  });

  it("opens an outside address in a new tab", () => {
    const markup = renderToStaticMarkup(<SeeMoreLink href="https://www.google.com/maps/dir/?api=1&amp;destination=3.1,101.7" label="Get directions" ariaLabel="Jalan Alor" />);
    expect(markup).toContain('target="_blank"');
    expect(markup).toContain('rel="noopener noreferrer"');
    expect(markup).toContain('aria-label="Get directions: Jalan Alor"');
  });
});
