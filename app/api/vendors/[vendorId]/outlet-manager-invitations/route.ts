import { randomBytes } from "node:crypto";
import { z } from "zod";
import { resolvePublicSiteOrigin } from "@/lib/auth/site-address";
import { recipientEmailLocale } from "@/lib/email/locale";
import { sendOutletManagerInvitationEmail } from "@/lib/email/sender";
import { authorizeVendor } from "@/lib/vendor-authorization";
import { apiFail, apiOk, parseBody, databaseUuidSchema } from "@/lib/validation/schemas";
import {
  buildOutletManagerInvitationLink,
  hashInvitationToken,
  normalizeInvitationEmail,
  privateInvitationResponse,
} from "@/lib/vendor/outlet-manager-invitation";

interface Props { params: Promise<{ vendorId: string }> }

const invitationSchema = z.object({
  outletId: databaseUuidSchema,
  email: z.string().trim().email().max(255),
  replaceInvitationId: databaseUuidSchema.optional(),
}).strict();

export async function POST(request: Request, { params }: Props) {
  const { vendorId } = await params;
  const access = await authorizeVendor(vendorId, ["vendor_owner"], { requireApproved: true, includeOutlets: false });
  if (!access.ok) return access.response;

  const parsed = await parseBody(request, invitationSchema);
  if (!parsed.ok) return parsed.response;

  let origin: string;
  try {
    if (!process.env.NEXT_PUBLIC_SITE_URL?.trim()) throw new Error("Missing public site origin");
    origin = resolvePublicSiteOrigin(new URL(request.url));
  } catch {
    return apiFail("INVITATION_ORIGIN_UNAVAILABLE", "The invitation address is unavailable.", 503);
  }

  const email = normalizeInvitationEmail(parsed.data.email);
  const db = access.access.serviceDb;
  // Accepting it would show the owner the Outlet Manager view and hide the owner menus.
  const { data: owner, error: ownerError } = await db.from("users").select("email").eq("id", access.access.userId).maybeSingle();
  if (ownerError) return apiFail("DB_ERROR", "Unable to create invitation", 500);
  if (owner?.email && normalizeInvitationEmail(owner.email) === email) {
    return apiFail("OWNER_EMAIL", "Use another email. You already manage this outlet as the owner.", 409);
  }
  const rawToken = randomBytes(32).toString("hex");
  const tokenHash = hashInvitationToken(rawToken);
  const { data, error } = await db.rpc("issue_outlet_manager_invitation", {
    p_vendor_id: vendorId,
    p_outlet_id: parsed.data.outletId,
    p_actor_id: access.access.userId,
    p_email: email,
    p_token_hash: tokenHash,
    p_expected_invitation_id: parsed.data.replaceInvitationId ?? null,
  });
  if (error || !data) return apiFail("DB_ERROR", "Unable to create invitation", 500);

  switch (data.outcome) {
    case "INVALID_OUTLET":
      return apiFail("INVALID_OUTLET", "Outlet not found in this vendor", 400);
    case "FORBIDDEN":
      return apiFail("FORBIDDEN", "Vendor owner permission required", 403);
    case "OUTLET_ALREADY_ASSIGNED":
      return apiFail("OUTLET_ALREADY_ASSIGNED", "This outlet already has an Outlet Manager", 409);
    case "INVITATION_PENDING":
      return privateInvitationResponse(apiFail("INVITATION_PENDING", "This outlet already has a pending invitation", 409, {
        id: data.id, email: data.invitedEmail, expiresAt: data.expiresAt, emailDeliveryStatus: data.emailDeliveryStatus,
      }));
    case "INVITATION_CHANGED":
      return apiFail("INVITATION_CHANGED", "The previous invitation is no longer pending", 409);
    case "created":
      break;
    default:
      return apiFail("DB_ERROR", "Unable to create invitation", 500);
  }

  const inviteUrl = buildOutletManagerInvitationLink(origin, rawToken);
  let sent = false;
  try {
    const locale = await recipientEmailLocale(db, email);
    await sendOutletManagerInvitationEmail({ to: email, locale, outletName: data.outlet.name, inviteUrl, expiresAt: data.expiresAt });
    sent = true;
  } catch {
    // The SMTP server may have accepted the message. Preserve the link for manual sharing.
    console.warn("[outlet-manager-invitations] email delivery unconfirmed");
  }

  let finalized = false;
  try {
    const result = await db.rpc("finish_outlet_manager_invitation_email", {
      p_invitation_id: data.id, p_token_hash: tokenHash, p_sent: sent,
    });
    finalized = !result.error && result.data === true;
  } catch {
    // A failed acknowledgement must never trigger a second send.
  }
  if (!finalized) console.warn("[outlet-manager-invitations] email acknowledgement unavailable");

  return privateInvitationResponse(apiOk({
    id: data.id,
    status: "pending",
    invitedEmail: email,
    expiresAt: data.expiresAt,
    outlet: data.outlet,
    emailDeliveryStatus: sent && finalized ? "sent" : "unconfirmed",
    inviteUrl,
  }, { status: 201 }));
}
