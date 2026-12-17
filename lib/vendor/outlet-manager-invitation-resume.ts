export function buildOutletManagerInvitationResumePath(token: string): string {
  return `/outlet-manager-invitations/${encodeURIComponent(token)}?resume=accept`;
}

export function shouldAutoAcceptOutletManagerInvitation(
  search: string,
  invitationEmail: string,
  sessionEmail: string,
): boolean {
  const requested = new URLSearchParams(search).get("resume") === "accept";
  const normalizedInvitationEmail = invitationEmail.trim().toLowerCase();
  const normalizedSessionEmail = sessionEmail.trim().toLowerCase();
  return requested && Boolean(normalizedInvitationEmail) && normalizedInvitationEmail === normalizedSessionEmail;
}
