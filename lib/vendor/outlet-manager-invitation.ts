import { createHash } from "node:crypto";

export function normalizeInvitationEmail(email: string): string {
  return email.trim().toLowerCase();
}

export function hashInvitationToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export function buildOutletManagerInvitationLink(origin: string, token: string): string {
  return `${origin.replace(/\/$/, "")}/outlet-manager-invitations/${encodeURIComponent(token)}`;
}

export function privateInvitationResponse(response: Response): Response {
  response.headers.set("Cache-Control", "private, no-store, max-age=0");
  response.headers.set("Referrer-Policy", "no-referrer");
  return response;
}

export function isOutletManagerInvitationToken(token: string): boolean {
  return /^[0-9a-f]{64}$/.test(token);
}
