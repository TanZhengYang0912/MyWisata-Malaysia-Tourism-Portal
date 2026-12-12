import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const source = readFileSync(resolve(process.cwd(), "components/vendor/compact-filter-bar.tsx"), "utf8");

describe("compact vendor filter bar accessibility", () => {
  it("labels the search field and select controls", () => {
    expect(source).toContain('aria-label={searchLabel} placeholder={searchLabel}');
    expect(source).toContain("aria-label={t(select.placeholder");
  });

  it("marks filter icons as decorative", () => {
    expect(source).toContain('<MagnifierIcon size={16} aria-hidden="true"');
    expect(source).toContain('<Tuning2Icon size={16} aria-hidden="true"');
  });
});
