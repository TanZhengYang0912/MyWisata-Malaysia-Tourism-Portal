import { isDatabaseUuid } from "@/lib/validation/uuid";
import { requireAccessControlSuperAdmin } from "@/lib/entitlements/admin-guard";
import { createServiceClient } from "@/lib/supabase/service";
import { apiFail, apiOk, parseBody } from "@/lib/validation/schemas";
import { platformTransitions, platformVoucherRequest } from "@/lib/vouchers/platform";

const conflict = () => apiFail("VERSION_CONFLICT", "Refresh before making another change.", 409);
const unavailable = () => apiFail("DB_ERROR", "Could not load platform vouchers.", 503);

export async function GET(request: Request) {
  const auth = await requireAccessControlSuperAdmin();
  if (auth.response) return auth.response;
  const params = new URL(request.url).searchParams;
  const page = Number(params.get("page") ?? 1);
  if (!Number.isInteger(page) || page < 1 || page > 100000) return apiFail("INVALID_PAGE", "Invalid page", 400);
  const db = createServiceClient();
  const history = params.get("history");
  if (history) {
    if (!isDatabaseUuid(history)) return apiFail("INVALID_ID", "Invalid voucher", 400);
    const { data, error } = await db.from("platform_voucher_history").select("actor_id,state,recorded_at,terms")
      .eq("voucher_id", history).order("id", { ascending: false }).range((page - 1) * 20, page * 20);
    return error ? unavailable() : apiOk({ rows: data.slice(0, 20), more: data.length > 20 });
  }
  const { data, error } = await db.from("vouchers")
    .select("id,code,name,voucher_type,discount_value,platform_cap,min_spend,max_uses,per_customer_limit,valid_from,valid_until,platform_state,updated_at,uses_count,reserved_uses")
    .is("vendor_id", null).order("created_at", { ascending: false }).order("id").range((page - 1) * 10, page * 10);
  if (error) return unavailable();
  if (!data.length) return apiOk({ rows: [], more: false });
  const rows = data.slice(0, 10);
  const stats = await db.rpc("platform_voucher_stats", { ids: rows.map((row) => row.id) });
  if (stats.error || !Array.isArray(stats.data) || stats.data.length !== rows.length) return unavailable();
  const byId = new Map(stats.data.map((item) => [item.voucher_id, item]));
  return apiOk({ rows: rows.map((row) => ({ ...row, ...byId.get(row.id) })), more: data.length > 10 });
}

export async function POST(request: Request) {
  const auth = await requireAccessControlSuperAdmin();
  if (auth.response) return auth.response;
  const parsed = await parseBody(request, platformVoucherRequest);
  if (!parsed.ok) return parsed.response;
  const input = parsed.data;
  const db = createServiceClient();
  const actor = auth.user.id;
  const terms = "terms" in input ? {
    ...input.terms, claim_from: input.terms.valid_from, claim_until: input.terms.valid_until,
    platform_editor: actor,
  } : null;
  const transition = "terms" in input ? null : platformTransitions[input.action];
  const query = input.action === "create"
    ? db.from("vouchers").insert({ ...terms, platform_state: "draft", vendor_id: null, created_by: actor, is_active: false, is_claimable: false })
    : db.from("vouchers").update(terms ?? {
        platform_editor: actor, platform_state: transition?.to,
        is_active: input.action === "publish", is_claimable: input.action === "publish",
      }).is("vendor_id", null).eq("id", input.id).eq("updated_at", input.version)
      .in("platform_state", [...(transition?.from ?? ["draft"])]);
  const { data, error } = await query.select("id").maybeSingle();
  if (error?.code === "23505") return apiFail("DUPLICATE_CODE", "Choose a different voucher code.", 409);
  if (error?.message.includes("voucher_expired")) return apiFail("EXPIRED", "Voucher has expired.", 409);
  if (error) return apiFail("SAVE_FAILED", "Could not confirm the change. Refresh before retrying.", 503);
  return data ? apiOk(data) : conflict();
}
