import { describe, expect, it } from "vitest";
import { bioErrorKey } from "@/lib/profile/bio-error-key";

describe("bioErrorKey", () => {
  it.each([
    ["BIO_CONTENT_REJECTED", "ui.profileWizard.bioRejected"],
    ["BIO_COOLDOWN", "ui.profileWizard.bioCooldown"],
    ["PERMANENTLY_FLAGGED", "ui.profileWizard.bioLocked"],
    ["BIO_RATE_LIMITED", "ui.profileWizard.bioRateLimited"],
    ["MODERATION_UNAVAILABLE", "ui.profileWizard.bioReviewUnavailable"],
  ])("tells the person why %s stopped the save", (code, key) => {
    expect(bioErrorKey(code)).toBe(key);
  });

  it("leaves other failures to the general message", () => {
    expect(bioErrorKey("BIO_SAVE_FAILED")).toBeNull();
    expect(bioErrorKey(undefined)).toBeNull();
  });
});
