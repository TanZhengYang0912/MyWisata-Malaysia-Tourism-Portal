import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const source = readFileSync(resolve(process.cwd(), "app/vendor/vouchers/page.tsx"), "utf8");
const metricSource = readFileSync(
  resolve(process.cwd(), "components/vendor/voucher-metric-card.tsx"),
  "utf8",
);

describe("vendor voucher management workspace", () => {
  it("keeps the voucher list ahead of the owner performance detail", () => {
    expect(source).toContain('data-voucher-workspace="filters"');
    expect(source).toContain('data-voucher-workspace="list"');
    expect(source).toContain('data-voucher-workspace="performance"');
    expect(source.indexOf('data-voucher-workspace="list"')).toBeLessThan(
      source.indexOf('data-voucher-workspace="performance"'),
    );
  });

  it("uses a flat unified metric strip rather than fragmented oversized cards", () => {
    expect(source).toContain("<VendorMetricStrip");
    expect(metricSource).toContain('density?: "comfortable" | "compact"');
    // The voucher card delegates its compact treatment to the shared Vendor metric card.
    expect(metricSource).toContain("VendorMetricCard");
    expect(readFileSync(resolve(process.cwd(), "components/vendor/vendor-metric-card.tsx"), "utf8")).toContain('density === "compact"');
  });

  it("constrains long voucher codes inside their grid column so they cannot overlap the campaign title", () => {
    expect(source).toContain('className="flex min-w-0 items-center gap-1.5"');
    expect(source).toContain("title={voucher.code}");
    expect(source).toContain("vp-ticket-stub block min-w-0 max-w-full truncate");
    expect(source).not.toContain("vp-ticket-stub whitespace-nowrap");
  });
});
