import { describe, expect, it } from "vitest";
import {
  buildOutletManagerInvitationResumePath,
  shouldAutoAcceptOutletManagerInvitation,
} from "@/lib/vendor/outlet-manager-invitation-resume";

describe("outlet manager invitation verification return", () => {
  it("returns to the invitation with a one-time acceptance marker", () => {
    expect(buildOutletManagerInvitationResumePath("token-value"))
      .toBe("/outlet-manager-invitations/token-value?resume=accept");
  });

  it("resumes acceptance only for the matching authenticated email", () => {
    expect(shouldAutoAcceptOutletManagerInvitation("?resume=accept", "Ali@example.com", "ali@example.com"))
      .toBe(true);
    expect(shouldAutoAcceptOutletManagerInvitation("", "ali@example.com", "ali@example.com"))
      .toBe(false);
    expect(shouldAutoAcceptOutletManagerInvitation("?resume=accept", "ali@example.com", "other@example.com"))
      .toBe(false);
    expect(shouldAutoAcceptOutletManagerInvitation("?resume=other", "ali@example.com", "ali@example.com"))
      .toBe(false);
  });
});
