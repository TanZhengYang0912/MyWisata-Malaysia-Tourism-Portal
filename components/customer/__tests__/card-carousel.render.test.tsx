import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key: string) => key }) }));

import { CardCarousel } from "@/components/customer/card-carousel";

describe("CardCarousel", () => {
  it("names a focusable track, wraps every card and shows no arrows for a single page", () => {
    // Without a DOM the pager reports one page.
    const markup = renderToStaticMarkup(<CardCarousel label="Featured highlights">{[<article key="a">A</article>, <article key="b">B</article>]}</CardCarousel>);
    expect(markup).toContain('class="mw-card-carousel" tabindex="0" aria-label="Featured highlights"');
    expect(markup.match(/<div><article>/g)).toHaveLength(2);
    expect(markup).not.toContain("<button");
  });

  it("windows large renderItem carousels so offscreen slides stay lightweight", () => {
    const markup = renderToStaticMarkup(
      <CardCarousel
        label="Saved Items"
        itemCount={24}
        renderItem={(index) => <article>Card {index + 1}</article>}
      />,
    );
    expect(markup.match(/<article>/g)).toHaveLength(8);
    expect(markup).toContain("Card 1");
    expect(markup).toContain("Card 8");
    expect(markup).not.toContain("Card 9");
    expect(markup.match(/aria-hidden="true"/g)).toHaveLength(16);
  });

  it("centres the side arrows on the photo: 1.3:1 by default, or the photo shape a caller passes", () => {
    const plain = renderToStaticMarkup(<CardCarousel label="Rows">{[<article key="a">A</article>]}</CardCarousel>);
    expect(plain).not.toContain("--cc-photo-aspect");
    const portrait = renderToStaticMarkup(<CardCarousel label="States" photoAspect={0.75}>{[<article key="a">A</article>]}</CardCarousel>);
    expect(portrait).toContain("--cc-photo-aspect:0.75");
    const source = readFileSync(resolve(process.cwd(), "components/customer/card-carousel.tsx"), "utf8");
    expect(source).toContain("top-[calc((100cqw-5rem)/4/var(--cc-photo-aspect,1.3)/2)]");
  });

  it("keeps arrows navy at rest, yellow on hover, beside the photos from 1360px, uses dots for short rails and centered Pagination for long rails", () => {
    const source = readFileSync(resolve(process.cwd(), "components/customer/card-carousel.tsx"), "utf8");
    expect(source).toContain("hover:text-accent");
    expect(source).toContain("disabled:text-primary/20");
    expect(source).toContain("min-[1360px]:absolute");
    expect(source).toContain('appearance="dots"');
    expect(source).toContain("<Pagination");
    expect(source).toContain("centered");
    expect(source).toContain("{ verticalWheel: false }");
  });
});
