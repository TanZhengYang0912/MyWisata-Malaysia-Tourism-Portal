import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { getCustomerBreadcrumbModel } from "@/lib/customer/breadcrumbs";

const source = readFileSync(resolve(process.cwd(), "app/customer/for-you/for-you-client.tsx"), "utf8");

describe("For You discovery layout contract", () => {
  it("uses the shared Home product card and four-column discovery grid", () => {
    expect(source).toContain("from '@/components/customer/activity-card'");
    expect(source).toContain('<CustomerCardGrid className="items-stretch grid-cols-2 gap-x-3.5 gap-y-6 lg:grid-cols-4 lg:gap-x-6 lg:gap-y-7">');
    expect(source).not.toContain("md:grid-cols-3");
    expect(source).toContain("<ActivityCard");
    expect(source).toContain("<ProductCard");
    expect(source).toContain("listing={toDiscoveryCatalogueCard(activity, { labels: false })}");
  });

  it("keeps grouped recommendations without adding rationale copy to listing cards", () => {
    expect(source).toContain("groupRankedByProperty(result.activities)");
    expect(source).not.toContain("recommendationReason");
    expect(source).not.toContain("composeReasonText");
    expect(source).toContain("whyItFits");
  });

  it("leaves the way back to the customer home to the breadcrumb row", () => {
    expect(getCustomerBreadcrumbModel("/customer/for-you").items[0]).toEqual({ labelKey: "navigation.home", href: "/customer" });
    expect(source).not.toContain("backHome");
    expect(source).not.toContain("ArrowLeft");
  });
});
