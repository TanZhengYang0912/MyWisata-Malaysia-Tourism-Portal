import type { SupabaseClient } from "@supabase/supabase-js";
import { scheduleEmailDelivery } from "@/lib/email/events";
import { notifyManagerAssigned } from "@/lib/vendor-notifications/manager-assignment";
import { createServiceClient } from "@/lib/supabase/service";
import { createClient } from "@/lib/supabase/server";
import { apiFail as fail, apiOk as ok } from "@/lib/validation/schemas";
import { listVendorWorkspaces } from "@/lib/vendor/workspace";
import { hashInvitationToken, isOutletManagerInvitationToken, privateInvitationResponse } from "@/lib/vendor/outlet-manager-invitation";

const apiFail = (...args: Parameters<typeof fail>) => privateInvitationResponse(fail(...args));
const apiOk = <T>(data: T) => privateInvitationResponse(ok(data));

interface Props { params: Promise<{ token: string }> }

export async function GET(_request: Request, { params }: Props) {
  const { token } = await params;
  if (!isOutletManagerInvitationToken(token)) return apiFail("NOT_FOUND", "Invitation not found", 404);
  const db = createServiceClient();
  const { data, error } = await db
    .from("outlet_manager_invitations")
    .select("id,invited_email,status,expires_at,vendors(name),outlets(name,city,state)")
    .eq("token_hash", hashInvitationToken(token))
    .maybeSingle();

  if (error) {
    console.error("[outlet-manager-invitations] lookup failed:", error.message);
    return apiFail("DB_ERROR", "Unable to load invitation.", 500);
  }
  if (!data) return apiFail("NOT_FOUND", "Invitation not found", 404);

  const expired = data.status === "pending" && new Date(data.expires_at).getTime() <= Date.now();
  const vendor = Array.isArray(data.vendors) ? data.vendors[0] : data.vendors;
  const outlet = Array.isArray(data.outlets) ? data.outlets[0] : data.outlets;
  // Only the invited person is told what they already manage; anyone else with the link learns nothing.
  let currentWorkspaces: string[] = [];
  if (data.status === "pending" && !expired) {
    const { data: { user } } = await (await createClient()).auth.getUser();
    if (user?.email && user.email.trim().toLowerCase() === data.invited_email.trim().toLowerCase()) {
      try {
        currentWorkspaces = (await listVendorWorkspaces(user.id)).map(({ vendorName, outletName }) => [vendorName, outletName].filter(Boolean).join(", "));
      } catch (workspaceError) {
        console.error("[outlet-manager-invitations] workspaces failed:", workspaceError);
        return apiFail("DB_ERROR", "Unable to load invitation.", 500);
      }
    }
  }
  return apiOk({
    currentWorkspaces,
    id: data.id,
    email: data.invited_email,
    status: expired ? "expired" : data.status,
    expiresAt: data.expires_at,
    vendorName: vendor?.name ?? "MYLawatan vendor",
    outletName: outlet?.name ?? "MYLawatan outlet",
    city: outlet?.city ?? null,
    state: outlet?.state ?? null,
  });
}

export async function POST(_request: Request, { params }: Props) {
  const { token } = await params;
  if (!isOutletManagerInvitationToken(token)) return apiFail("NOT_FOUND", "Invitation not found", 404);
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return apiFail("UNAUTHORIZED", "Sign in or register with the invited email first", 401);

  const { data, error } = await supabase.rpc("accept_outlet_manager_invitation", {
    p_token_hash: hashInvitationToken(token),
  });
  if (error) {
    const messages: Record<string, { code: string; message: string; status: number }> = {
      invalid_invitation: { code: "INVALID_INVITATION", message: "This invitation is invalid or no longer available", status: 404 },
      invitation_not_pending: { code: "INVITATION_USED", message: "This invitation has already been used or revoked", status: 409 },
      invitation_expired: { code: "INVITATION_EXPIRED", message: "This invitation has expired", status: 410 },
      email_mismatch: { code: "EMAIL_MISMATCH", message: "Sign in with the email address that received this invitation", status: 403 },
      outlet_already_assigned: { code: "OUTLET_ALREADY_ASSIGNED", message: "This outlet already has an Outlet Manager", status: 409 },
      vendor_or_outlet_unavailable: { code: "OUTLET_UNAVAILABLE", message: "This vendor or outlet is no longer available", status: 409 },
    };
    const match = Object.entries(messages).find(([key]) => error.message.includes(key))?.[1];
    if (!match) {
      console.error("[outlet-manager-invitations] accept failed:", error.message);
    }
    return apiFail(match?.code ?? "DB_ERROR", match?.message ?? "Unable to accept invitation.", match?.status ?? 500);
  }

  const accepted = data as { vendor_id?: string; outlet_id?: string; user_id?: string } | null;
  if (accepted?.vendor_id && accepted.outlet_id && accepted.user_id) {
    try {
      await notifyManagerAssigned(createServiceClient() as SupabaseClient, { vendorId: accepted.vendor_id, outletId: accepted.outlet_id, userId: accepted.user_id });
      scheduleEmailDelivery();
    } catch (notificationError) {
      console.error('[outlet-manager-invitations] owner notice failed', notificationError);
    }
  }

  return apiOk({ accepted: true, ...(data as Record<string, unknown>) });
}
