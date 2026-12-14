import { z } from 'zod';

import { requireStaffPermission } from '@/lib/staff-permissions/server';
import { createServiceClient } from '@/lib/supabase/service';
import { apiFail, apiOk } from '@/lib/validation/schemas';

export const dynamic = 'force-dynamic';

const PAGE_SIZE = 10;
const FILTER_STATUSES = ['all', 'pending', 'approved', 'welcomed', 'rejected', 'suspended'] as const;

const querySchema = z.object({
  refresh: z.enum(['1']).optional(),
  page: z.coerce.number().int().min(1).default(1),
  filter: z.enum(FILTER_STATUSES).default('all'),
  search: z.string().trim().max(200).default(''),
  state: z.string().trim().max(100).default('all'),
  kyc: z.enum(['all', 'unverified', 'pending', 'approved', 'rejected']).default('all'),
});

type AdminVendorListPayload = {
  vendors?: unknown[];
  total?: number;
  page?: number;
  pageSize?: number;
  counts?: Record<string, number>;
};

export async function GET(request: Request) {
  const { response } = await requireStaffPermission('admin.vendor.manage');
  if (response) return response;

  const parsed = querySchema.safeParse(Object.fromEntries(new URL(request.url).searchParams));
  if (!parsed.success) return apiFail('VALIDATION_FAILED', 'Invalid vendor query parameters', 422, parsed.error.flatten());

  try {
    const service = createServiceClient();
    const { page, filter, state, kyc, search } = parsed.data;
    const [vendorResult, recommendationResult] = await Promise.all([
      service.rpc('list_admin_vendors', {
        p_page: page,
        p_page_size: PAGE_SIZE,
        p_filter: filter,
        p_state: state,
        p_kyc: kyc,
        p_search: search,
      }),
      parsed.data.refresh === '1'
        ? Promise.resolve({ data: null, error: null })
        : service.from('vendor_recommendations').select('id,vendor_name').eq('status', 'approved').order('vendor_name').limit(100),
    ]);

    if (vendorResult.error || !vendorResult.data || recommendationResult.error) {
      return apiFail('VENDORS_UNAVAILABLE', 'Unable to load vendors', 503);
    }

    const listData = vendorResult.data as AdminVendorListPayload;
    return apiOk({
      vendors: listData.vendors ?? [],
      total: Number(listData.total ?? 0),
      page: Number(listData.page ?? page),
      pageSize: Number(listData.pageSize ?? PAGE_SIZE),
      counts: listData.counts ?? {},
      ...(parsed.data.refresh === '1' ? {} : { approvedRecommendations: recommendationResult.data ?? [] }),
    });
  } catch {
    return apiFail('VENDORS_UNAVAILABLE', 'Unable to load vendors', 503);
  }
}
