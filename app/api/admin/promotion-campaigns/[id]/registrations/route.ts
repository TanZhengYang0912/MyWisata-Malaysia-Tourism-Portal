import { requireStaffPermission } from '@/lib/staff-permissions/server';
import { apiFail, apiOk } from '@/lib/validation/schemas';
import { createServiceClient } from '@/lib/supabase/service';
import { databaseUuidSchema } from '@/lib/validation/uuid';

// Booth registrations of one event for the Events page booth pane. Read after the staff
// permission check with the service client, like the stalls review queue (vendor names).
const PAGE_LIMIT = 500;

type Row = {
  id: string; event_location_id: string; status: string; stall_number: string | null;
  requested_stall_number: string | null; created_at: string;
  vendors: { name: string } | { name: string }[] | null;
};

interface Props { params: Promise<{ id: string }> }

export async function GET(_request: Request, { params }: Props) {
  const { id } = await params;
  const { user, response } = await requireStaffPermission('admin.promotion_campaign.manage');
  if (response) return response;
  if (!user) return apiFail('UNAUTHORIZED', 'Sign in required', 401);
  if (!databaseUuidSchema.safeParse(id).success) return apiFail('VALIDATION_FAILED', 'Invalid event id', 422);

  const { data, error } = await createServiceClient()
    .from('promotion_campaign_vendors')
    .select('id,event_location_id,status,stall_number,requested_stall_number,created_at,vendors(name)')
    .eq('campaign_id', id)
    .order('event_location_id')
    .order('created_at')
    .limit(PAGE_LIMIT + 1);
  if (error) return apiFail('DB_ERROR', 'Unable to load booth registrations', 500);

  const rows = (data ?? []) as Row[];
  return apiOk({
    registrations: rows.slice(0, PAGE_LIMIT).map((row) => ({
      id: row.id,
      locationId: row.event_location_id,
      vendorName: (Array.isArray(row.vendors) ? row.vendors[0] : row.vendors)?.name ?? 'Unknown vendor',
      status: row.status,
      stallNumber: row.stall_number ?? '',
      requestedStallNumber: row.requested_stall_number,
      createdAt: row.created_at,
    })),
    truncated: rows.length > PAGE_LIMIT,
  });
}
