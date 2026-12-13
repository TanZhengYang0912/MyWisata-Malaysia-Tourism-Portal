import { describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({
  redirect: (href: string) => {
    throw Object.assign(new Error("NEXT_REDIRECT"), { href });
  },
}));

import EventsPage from "@/app/customer/events/page";
import PartnersPage from "@/app/customer/partners/page";
import VendorsPage from "@/app/customer/vendors/page";
import SearchPage from "@/app/customer/search/page";

async function redirectOf(run: () => Promise<unknown>) {
  try {
    await run();
  } catch (error) {
    return (error as { href?: string }).href;
  }
  throw new Error("expected a redirect");
}

describe("old Events and Vendors URLs redirect into Explore List", () => {
  it("keeps a valid shared Events date as a one-day range", async () => {
    expect(await redirectOf(() => EventsPage({ searchParams: Promise.resolve({ date: "2026-12-15" }) })))
      .toBe("/customer/explore?tab=experiences&from=2026-12-15&to=2026-12-15");
    expect(await redirectOf(() => EventsPage({ searchParams: Promise.resolve({ date: "bad" }) })))
      .toBe("/customer/explore?tab=experiences");
  });

  it("keeps only the Vendors search and state", async () => {
    const searchParams = Promise.resolve({ q: "ghee", state: "Penang", x: "1" });
    expect(await redirectOf(() => VendorsPage({ searchParams }))).toBe("/customer/explore?tab=experiences&q=ghee&state=Penang");
    expect(await redirectOf(() => PartnersPage({ searchParams: Promise.resolve({}) }))).toBe("/customer/explore?tab=experiences");
  });

  it("sends the old search route straight to Explore", async () => {
    expect(await redirectOf(() => SearchPage({ searchParams: Promise.resolve({ q: "x" }) }))).toBe("/customer/explore?tab=experiences&q=x");
  });
});
