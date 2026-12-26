import { apiFail, apiOk } from '@/lib/validation/schemas';
import { authorizeVendor } from '@/lib/vendor-authorization';

interface Props {
  params: Promise<{ vendorId: string }>;
}

export interface RedemptionRecord {
  id: string;
  kind: 'voucher' | 'ticket' | 'event_pickup' | 'retail_pickup' | 'food_order';
  redeemedAt: string;
  outlet: {
    id: string | null;
    name: string;
    fullName: string;
    location: string;
  };
  item: {
    code?: string;
    name: string;
    details: string;
    discountValue?: number;
  };
  customer: {
    name: string;
    email: string;
    avatarUrl?: string | null;
  };
  staff?: {
    name: string;
    email: string;
  } | null;
}

const allowedKinds = new Set(['all', 'voucher', 'ticket', 'event_pickup', 'retail_pickup', 'food_order']);

function positiveInteger(value: string | null, fallback: number, maximum: number) {
  if (!value || !/^\d+$/.test(value)) return fallback;
  return Math.min(maximum, Math.max(1, Number(value)));
}

export async function GET(request: Request, { params }: Props) {
  const { vendorId } = await params;
  const access = await authorizeVendor(vendorId, undefined, { allowEventVendor: true, requireApproved: true, allowSuspended: true });
  if (!access.ok) return access.response;

  const { searchParams } = new URL(request.url);
  const page = positiveInteger(searchParams.get('page'), 1, 2_147_483_647);
  const pageSize = positiveInteger(searchParams.get('pageSize'), 15, 50);
  const outletId = searchParams.get('outletId') || null;
  const requestedKind = searchParams.get('kind') || 'all';
  const kind = allowedKinds.has(requestedKind) ? requestedKind : 'all';
  const query = (searchParams.get('q') || '').trim().slice(0, 100);
  const outletIds = access.access.outletIds;
  const isManager = access.access.role === 'outlet_manager';

  if (outletId && !outletIds.includes(outletId)) {
    return apiFail('FORBIDDEN', 'This outlet is outside your assigned scope', 403);
  }

  const { data, error } = await access.access.serviceDb.rpc('list_vendor_redemption_history', {
    p_vendor_id: vendorId,
    p_scope_outlet_ids: outletIds,
    // Event collections have no outlet, so naming the outlet leaves them out of a manager's history.
    p_outlet_id: outletId ?? (isManager && outletIds.length === 1 ? outletIds[0] : null),
    p_kind: kind,
    p_query: query,
    p_page: page,
    p_page_size: pageSize,
  });
  if (error) return apiFail('DB_ERROR', 'Unable to load redemption history', 500);
  if (!data || typeof data !== 'object' || !('items' in data) || !('pagination' in data) || !('stats' in data)) {
    return apiFail('DB_ERROR', 'Redemption history response is unavailable', 500);
  }

  const payload = data as { items?: RedemptionRecord[]; stats?: Record<string, unknown>; [key: string]: unknown };
  if (isManager && Array.isArray(payload.items)) {
    // ponytail: a manager of several outlets viewing them together is filtered after paging, so a
    // page can come up short; excluding them in list_vendor_redemption_history needs a migration.
    payload.items = payload.items.filter((item) => item.kind !== 'event_pickup');
    payload.stats = { ...payload.stats, eventPickupCount: 0 };
  }
  if (Array.isArray(payload.items) && payload.items.length > 0 && typeof access.access.serviceDb.from === 'function') {
    const emails = [...new Set(
      payload.items
        .map((item) => item.customer?.email?.trim())
        .filter((email): email is string => Boolean(email)),
    )];
    if (emails.length > 0) {
      try {
        const { data: userRows } = await access.access.serviceDb
          .from('users')
          .select('email, avatar_url')
          .in('email', emails);
        if (Array.isArray(userRows) && userRows.length > 0) {
          const avatarByEmail = new Map<string, string | null>();
          for (const row of userRows as Array<{ email?: string | null; avatar_url?: string | null }>) {
            const normalizedEmail = row.email?.trim().toLowerCase();
            if (normalizedEmail) avatarByEmail.set(normalizedEmail, row.avatar_url?.trim() || null);
          }
          return apiOk({
            ...payload,
            items: payload.items.map((item) => {
              const normalizedEmail = item.customer?.email?.trim().toLowerCase();
              const avatarUrl = normalizedEmail ? (avatarByEmail.get(normalizedEmail) ?? null) : null;
              return {
                ...item,
                customer: {
                  ...item.customer,
                  avatarUrl,
                },
              };
            }),
          });
        }
      } catch {
        // Keep redemption history available even if avatar hydration is unavailable.
      }
    }
  }

  return apiOk(data);
}
