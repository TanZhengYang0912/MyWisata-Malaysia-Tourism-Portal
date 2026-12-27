import { sendStaffInvitationEmail } from "@/lib/email/sender";
import { recipientEmailLocale } from "@/lib/email/locale";
import {
  buildStaffInvitationUrl,
  staffInvitationOrigin,
} from "@/lib/staff-invitations/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { isStaffPermissionKey } from "@/lib/staff-permissions/types";
import { apiFail } from "@/lib/validation/schemas";

export type PreparedStaffInvitation = {
  id: string;
  invited_email: string;
  role_name: string;
  permission_keys: string[];
  status: "pending";
  delivery_status: "sending";
  expires_at: string;
};

export function invitationFailure(message: string) {
  if (message.includes("staff_invitation_identity_has_role") || message.includes("staff_invitation_identity_exists")) {
    return apiFail("IDENTITY_ALREADY_IN_USE", "This email is already registered to an existing customer or account. Please use a separate unused email for staff.", 409);
  }
  if (message.includes("staff_invitation_pending_exists")) {
    return apiFail("INVITATION_ALREADY_PENDING", "A pending invitation already exists for this email", 409);
  }
  if (message.includes("staff_invitation_resend_cooldown")) {
    return apiFail("RESEND_COOLDOWN", "Please wait before resending this invitation", 429);
  }
  if (message.includes("staff_invitation_not_found")) {
    return apiFail("NOT_FOUND", "The staff invitation was not found", 404);
  }
  if (message.includes("staff_invitation_terminal") || message.includes("staff_role_inactive")) {
    return apiFail("INVITATION_UNAVAILABLE", "This invitation can no longer be changed", 409);
  }
  if (message.includes("super_admin_required")) {
    return apiFail("FORBIDDEN", "Active global Super Admin access required", 403);
  }
  return apiFail("STAFF_INVITATION_FAILED", "Unable to complete the staff invitation operation", 500);
}

export function preparedInvitation(value: unknown): PreparedStaffInvitation | null {
  if (!value || typeof value !== "object") return null;
  const row = value as Record<string, unknown>;
  if (typeof row.id !== "string" || typeof row.invited_email !== "string"
      || typeof row.role_name !== "string" || !Array.isArray(row.permission_keys)
      || !row.permission_keys.every((key) => typeof key === "string" && isStaffPermissionKey(key))
      || typeof row.expires_at !== "string") return null;
  return row as PreparedStaffInvitation;
}

export function preparedInvitationWithReceipt(
  value: unknown,
): { prepared: PreparedStaffInvitation; auditEventId: string | null } | null {
  if (!value || typeof value !== "object") return null;
  const payload = value as Record<string, unknown>;
  const prepared = preparedInvitation(payload.data);
  if (!prepared) return null;
  const auditEventId = typeof payload.auditEventId === "string" && payload.auditEventId.length > 0
    ? payload.auditEventId
    : null;
  return { prepared, auditEventId };
}

export async function deliverPreparedInvitation(
  db: SupabaseClient,
  prepared: PreparedStaffInvitation,
  token: string,
  tokenHash: string,
) {
  let sent = false;
  try {
    // This runs only after the governed prepare RPC accepts the invitee, so
    // rejected existing identities are never probed for account preferences.
    const locale = await recipientEmailLocale(db, prepared.invited_email);

    await sendStaffInvitationEmail({
      to: prepared.invited_email,
      locale,
      roleName: prepared.role_name,
      permissionKeys: prepared.permission_keys.filter(isStaffPermissionKey),
      invitationUrl: buildStaffInvitationUrl(staffInvitationOrigin(), token),
      expiresAt: prepared.expires_at,
    });
    sent = true;
  } catch (error) {
    console.error("[staff-invitations] email failed:", error instanceof Error ? error.message : "unknown");
    sent = false;
  }

  const { error } = await db.rpc("finalize_staff_invitation_delivery", {
    p_invitation_id: prepared.id,
    p_token_hash: tokenHash,
    p_succeeded: sent,
  });
  return { sent, finalized: !error };
}
