import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const source = readFileSync(
  resolve(process.cwd(), "components/customer/activity-reviews.tsx"),
  "utf8",
);

// What it shows and requests is covered by vendor-reviews-list.test.tsx.
describe("product reviews", () => {
  it("only reads reviews: nothing on the product page posts one", () => {
    expect(source).toContain("/reviews?");
    expect(source).not.toMatch(/method: "POST"|<form|writeReview|canWrite/);
  });
});
