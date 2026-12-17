import { expect, it } from "vitest";
import { renderOutletManagerInvitationEmail } from "../outlet-manager-invitation";

it("renders a dedicated outlet invitation with an escaped HTML link and plain-text fallback", () => {
  const inviteUrl = "https://example.test/outlet-manager-invitations/token?a=1&b=2";
  const email = renderOutletManagerInvitationEmail({
    outletName: "Shop <Central>",
    inviteUrl,
    expiresAt: "2026-12-23T00:00:00Z",
  });
  expect(email.subject).toBe("MYLawatan outlet manager invitation");
  expect(email.html).toContain("Shop &lt;Central&gt;");
  expect(email.html).toContain("a=1&amp;b=2");
  expect(email.text).toContain(inviteUrl);
  expect(email.text).toContain("then accept the invitation");
});
