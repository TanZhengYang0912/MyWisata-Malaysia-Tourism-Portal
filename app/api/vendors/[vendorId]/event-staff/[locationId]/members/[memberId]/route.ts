import { z } from "zod";
import { apiFail, apiOk, databaseUuidSchema, parseBody } from "@/lib/validation/schemas";
import { authorizeVendor } from "@/lib/vendor-authorization";
import { approvedStall } from "@/lib/events/event-staff";

interface Props { params: Promise<{ vendorId: string; locationId: string; memberId: string }> }

const patchSchema = z.object({ action: z.enum(["approve", "restore"]) }).strict();

/**
 * PATCH { action }: the owner grants scan access atomically with its audit log.
 * - approve: a pending member (joined through the link) becomes active.
 * - restore: a removed member becomes active again; the link alone never does this.
 * Conditional updates make retries no-ops; a member in another state gets 409.
 * Granting access needs an approved stall at this location.
 */
export async function PATCH(request: Request, { params }: Props) {
  const { vendorId, locationId, memberId } = await params;
  if (!databaseUuidSchema.safeParse(locationId).success || !databaseUuidSchema.safeParse(memberId).success) {
    return apiFail("MEMBER_NOT_FOUND", "Staff member not found", 404);
  }
  const access = await authorizeVendor(vendorId, ["vendor_owner"], { allowEventVendor: true, requireApproved: true });
  if (!access.ok) return access.response;
  const parsed = await parseBody(request, patchSchema);
  if (!parsed.ok) return parsed.response;
  const { action } = parsed.data;
  const db = access.access.serviceDb;

  const { stall, error: stallError } = await approvedStall(db, vendorId, locationId);
  if (stallError) return apiFail("DB_ERROR", "Unable to update this staff member", 500);
  if (!stall) return apiFail("NOT_PARTICIPATING", "You have no approved stall at this location", 404);

  const { data, error } = await db.rpc("event_staff_set_member_status", {
    p_vendor_id: vendorId,
    p_location_id: locationId,
    p_member_id: memberId,
    p_actor_id: access.access.userId,
    p_action: action,
  });
  if (error) return apiFail("DB_ERROR", "Unable to update this staff member", 500);

  const outcome = (data as { outcome?: string } | null)?.outcome;
  if (outcome === "not_found") return apiFail("MEMBER_NOT_FOUND", "Staff member not found", 404);
  if (outcome === "invalid_state") return apiFail("INVALID_STATE", "This staff member has changed. Refresh and try again.", 409);
  if (outcome !== "updated" && outcome !== "already_active") {
    return apiFail("DB_ERROR", "Unable to update this staff member", 500);
  }
  return apiOk({ status: "active" });
}

/**
 * DELETE: remove one staff member (or decline a pending one) from this
 * vendor's stall atomically with its audit log.
 */
export async function DELETE(_request: Request, { params }: Props) {
  const { vendorId, locationId, memberId } = await params;
  if (!databaseUuidSchema.safeParse(locationId).success || !databaseUuidSchema.safeParse(memberId).success) {
    return apiFail("MEMBER_NOT_FOUND", "Staff member not found", 404);
  }
  const access = await authorizeVendor(vendorId, ["vendor_owner"], { allowEventVendor: true, requireApproved: true });
  if (!access.ok) return access.response;
  const db = access.access.serviceDb;

  const { data, error } = await db.rpc("event_staff_remove_member", {
    p_vendor_id: vendorId,
    p_location_id: locationId,
    p_member_id: memberId,
    p_actor_id: access.access.userId,
  });
  if (error) return apiFail("DB_ERROR", "Unable to remove this staff member", 500);

  const outcome = (data as { outcome?: string } | null)?.outcome;
  if (outcome === "not_found") return apiFail("MEMBER_NOT_FOUND", "Staff member not found", 404);
  if (outcome !== "removed" && outcome !== "already_removed") {
    return apiFail("DB_ERROR", "Unable to remove this staff member", 500);
  }
  return apiOk({ removed: true });
}
