import { recordAudit } from "@/lib/audit";
import { apiFail, apiOk, databaseUuidSchema } from "@/lib/validation/schemas";
import { authorizeVendor } from "@/lib/vendor-authorization";

interface Props { params: Promise<{ vendorId: string; invitationId: string }> }

/** Cancels a pending invitation, so its link stops working. */
export async function DELETE(_request: Request, { params }: Props) {
  const { vendorId, invitationId } = await params;
  const access = await authorizeVendor(vendorId, ["vendor_owner"], { includeOutlets: false });
  if (!access.ok) return access.response;
  if (!databaseUuidSchema.safeParse(invitationId).success) return apiFail("NOT_FOUND", "Invitation not found", 404);

  // Acceptance locks the same row and also requires `pending`, so only one of the two can win.
  const { data, error } = await access.access.serviceDb
    .from("outlet_manager_invitations")
    .update({ status: "revoked" })
    .eq("id", invitationId)
    .eq("vendor_id", vendorId)
    .eq("status", "pending")
    .select("id,outlet_id")
    .maybeSingle();
  if (error) return apiFail("DB_ERROR", "Unable to cancel the invitation", 500);
  if (!data) return apiFail("INVITATION_CHANGED", "This invitation is no longer pending", 409);

  await recordAudit({
    action: "outlet_manager_invitation.revoked",
    entityType: "outlet_manager_invitation",
    entityId: data.id,
    beforeData: { status: "pending" },
    afterData: { status: "revoked", outlet_id: data.outlet_id },
  });
  return apiOk({ id: data.id, status: "revoked" });
}
