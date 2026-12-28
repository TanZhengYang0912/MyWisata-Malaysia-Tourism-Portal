export function buildOutletManagerInvitationResumePath(token: string): string {
  return `/outlet-manager-invitations/${encodeURIComponent(token)}?resume=accept`;
}

export function shouldAutoAcceptOutletManagerInvitation(
  search: string,
  invitationEmail: string,
  sessionEmail: string,
  /** Shops and outlets this person already has. With any, they must read the invitation and accept it themselves. */
  currentWorkspaces: readonly string[] = [],
): boolean {
  if (currentWorkspaces.length > 0) return false;
  const requested = new URLSearchParams(search).get("resume") === "accept";
  const normalizedInvitationEmail = invitationEmail.trim().toLowerCase();
  const normalizedSessionEmail = sessionEmail.trim().toLowerCase();
  return requested && Boolean(normalizedInvitationEmail) && normalizedInvitationEmail === normalizedSessionEmail;
}
