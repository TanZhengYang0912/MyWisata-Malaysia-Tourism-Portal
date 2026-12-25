import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const read = (file: string) => readFileSync(resolve(process.cwd(), file), "utf8");

describe("chat button above the product page's phone buy bar", () => {
  it("lifts the chat button only while a buy bar is on the page, and only on phones", () => {
    expect(read("components/shared/chatbot-widget.tsx")).toContain('data-chat-widget={expanded ? undefined : ""}');
    expect(read("app/customer/activity/[id]/purchase-panel.tsx")).toContain('data-buy-bar=""');
    expect(read("app/globals.css")).toMatch(/@media \(max-width: 767px\) \{\s*body:has\(\[data-buy-bar\]\) \[data-chat-widget\]/);
  });

  it("lifts the chat button above the cart's bottom bar while the two could touch", () => {
    expect(read("app/customer/cart/cart-bar.tsx")).toContain('data-cart-bar=""');
    expect(read("app/globals.css")).toMatch(/@media \(max-width: 1375px\) \{\s*body:has\(\[data-cart-bar\]\) \[data-chat-widget\]/);
    expect(read("app/globals.css")).toMatch(/body:has\(\[data-cart-bar\]\) \{\s*padding-bottom: calc\(144px/);
  });
});
