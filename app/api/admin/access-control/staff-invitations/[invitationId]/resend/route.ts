import { z } from "zod";

import {
  deliverPreparedInvitation,
  invitationFailure,
  preparedInvitationWithReceipt,
} from "@/lib/staff-invitations/route-helpers";
import {
  createStaffInvitationToken,
  hashStaffInvitationToken,
} from "@/lib/staff-invitations/server";
import { mutationReceipt } from "@/app/api/admin/access-control/_shared";
import { requireStaffRoleManagementSuperAdmin } from "@/lib/staff-permissions/server";
import { apiFail, parseBody, databaseUuidSchema } from "@/lib/validation/schemas";

export const dynamic = "force-dynamic";

const bodySchema = z.object({}).strict();
const idSchema = databaseUuidSchema;

export async function POST(request: Request, context: { params: Promise<{ invitationId: string }> }) {
  const { db, user, response } = await requireStaffRoleManagementSuperAdmin();
  if (response) return response;
  if (!user) return apiFail("UNAUTHORIZED", "Sign in required", 401);

  const { invitationId } = await context.params;
  if (!idSchema.safeParse(invitationId).success) return apiFail("VALIDATION_FAILED", "Invalid invitation id", 422);
  const parsed = await parseBody(request, bodySchema);
  if (!parsed.ok) return parsed.response;

  const token = createStaffInvitationToken();
  const tokenHash = hashStaffInvitationToken(token);
  const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();
  const { data, error } = await db.rpc("prepare_staff_invitation_resend_with_receipt", {
    p_invitation_id: invitationId,
    p_token_hash: tokenHash,
    p_expires_at: expiresAt,
  });
  if (error) return invitationFailure(error.message);

  const receipt = preparedInvitationWithReceipt(data);
  if (!receipt) return apiFail("STAFF_INVITATION_FAILED", "Unable to prepare the staff invitation", 500);
  const { prepared, auditEventId } = receipt;
  const delivery = await deliverPreparedInvitation(db, prepared, token, tokenHash);
  const deliveryStatus = !delivery.finalized ? "sending" : delivery.sent ? "sent" : "failed";
  return mutationReceipt(db, user.id, "staff.invitation.resent", prepared.id, {
    id: prepared.id, status: prepared.status, deliveryStatus, expiresAt: prepared.expires_at,
  }, delivery.sent && delivery.finalized ? 200 : 202, auditEventId);
}
