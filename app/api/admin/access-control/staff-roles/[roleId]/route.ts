import { z } from "zod";

import { mutationReceipt, parseRpcAuditEventId } from "@/app/api/admin/access-control/_shared";
import { requireStaffRoleManagementSuperAdmin } from "@/lib/staff-permissions/server";
import { apiFail, parseBody, databaseUuidSchema } from "@/lib/validation/schemas";

type Context = { params: Promise<{ roleId: string }> };

const roleIdSchema = databaseUuidSchema;
const updateStaffRoleSchema = z.object({
  name: z.string().trim().min(1).max(20),
  description: z.string().trim().max(100).nullable().optional().default(null),
  moduleKeys: z.array(z.string().regex(/^[a-z][a-z0-9_]*$/)).max(100)
    .refine((keys) => new Set(keys).size === keys.length, "Module keys must be unique"),
  jitPermissionKeys: z.array(z.enum(["admin.kyc.review"])).max(1).default([])
    .refine((keys) => new Set(keys).size === keys.length, "JIT permission keys must be unique"),
  active: z.boolean(),
  updatedAt: z.string().datetime({ offset: true }),
  reason: z.string().trim().min(10).max(500),
}).strict();

function staffRoleFailure(message: string) {
  if (message.includes("system_role_protected")) {
    return apiFail("SYSTEM_ROLE_PROTECTED", "System staff roles cannot be changed", 409);
  }
  if (message.includes("23505") || message.includes("duplicate key")) {
    return apiFail("CONFLICT", "The staff role change conflicts with an existing record", 409);
  }
  if (message.includes("staff_role_not_found")) {
    return apiFail("NOT_FOUND", "The requested staff role was not found", 404);
  }
  if (message.includes("staff_role_version_conflict")) {
    return apiFail("CONFLICT", "This staff role changed after you opened it. Reload it before saving again.", 409);
  }
  if (message.includes("super_admin_required")) {
    return apiFail("FORBIDDEN", "Super Admin access required", 403);
  }
  if (message.includes("staff_jit_admin_assurance_required")) {
    return apiFail("FORBIDDEN", "Recent passkey verification required to update staff roles", 403);
  }
  if (message.includes("staff_module_not_delegable")) return apiFail("MODULE_NOT_DELEGABLE", "This module is reserved for its existing system role", 422);
  if (message.includes("staff_reason_required") || message.includes("staff_role_name_required")
      || message.includes("staff_role_description_too_long")
      || message.includes("staff_role_active_required")
      || message.includes("invalid_jit_permission")
      || message.includes("jit_permission_not_allowed")
      || message.includes("invalid_module_key") || message.includes("duplicate_module_key")) {
    return apiFail("VALIDATION_FAILED", "Request body failed validation", 422);
  }
  return apiFail("STAFF_ROLE_OPERATION_FAILED", "Unable to complete the staff role operation", 500);
}

export async function PATCH(request: Request, context: Context) {
  const { db, user, response } = await requireStaffRoleManagementSuperAdmin();
  if (response) return response;
  if (!user) return apiFail("UNAUTHORIZED", "Sign in required", 401);

  const { roleId } = await context.params;
  if (!roleIdSchema.safeParse(roleId).success) {
    return apiFail("VALIDATION_FAILED", "Request failed validation", 422);
  }
  const parsed = await parseBody(request, updateStaffRoleSchema);
  if (!parsed.ok) return parsed.response;

  const { data, error } = await db.rpc("update_staff_role_with_modules_and_jit_with_receipt", {
    p_role_id: roleId,
    p_name: parsed.data.name,
    p_description: parsed.data.description,
    p_module_keys: parsed.data.moduleKeys,
    p_active: parsed.data.active,
    p_jit_permission_keys: parsed.data.jitPermissionKeys,
    p_expected_updated_at: parsed.data.updatedAt,
    p_reason: parsed.data.reason,
  });

  if (error) return staffRoleFailure(error.message);

  return mutationReceipt(db, user.id, "staff.role.updated", roleId, { roleId }, 200, parseRpcAuditEventId(data));
}
