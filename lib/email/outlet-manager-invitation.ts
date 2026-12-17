import { escapeHtml, type RenderedEmail } from "@/lib/email/templates";

export interface OutletManagerInvitationEmailInput {
  outletName: string;
  inviteUrl: string;
  expiresAt: string;
}

export function renderOutletManagerInvitationEmail(input: OutletManagerInvitationEmailInput): RenderedEmail {
  const subject = "MYLawatan outlet manager invitation";
  const introduction = `You have been invited to manage ${input.outletName} on MYLawatan.`;
  const expiry = new Intl.DateTimeFormat("en-MY", {
    dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Kuala_Lumpur",
  }).format(new Date(input.expiresAt));
  const instructions = "Sign in or register with this email address, then accept the invitation.";
  const deadline = `This invitation expires on ${expiry} (Malaysia time).`;
  const ignore = "If you were not expecting this invitation, you can ignore this email.";
  const action = "Review invitation";
  return {
    subject,
    text: [introduction, instructions, deadline, `${action}: ${input.inviteUrl}`, ignore].join("\n\n"),
    html: `<!doctype html><html lang="en"><body><h1>${subject}</h1><p>${escapeHtml(introduction)}</p><p>${instructions}</p><p>${escapeHtml(deadline)}</p><p><a href="${escapeHtml(input.inviteUrl)}" rel="noreferrer">${action}</a></p><p>${ignore}</p></body></html>`,
  };
}
