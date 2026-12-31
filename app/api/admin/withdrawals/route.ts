import { z } from 'zod';
import { requireStaffPermission } from '@/lib/staff-permissions/server';
import { createServiceClient } from '@/lib/supabase/service';
import { apiFail, apiOk } from '@/lib/validation/schemas';
import { countCurrentCycleApprovals, type WithdrawalListResponse } from '@/lib/wallet/withdrawal-review';
import { WITHDRAWAL_REVIEW_STATUSES } from '@/lib/wallet/withdrawal-display';
import { postgrestSearchTerm } from '@/lib/validation/postgrest-filter';

export const dynamic = 'force-dynamic';

const PAGE_SIZES = [15, 25, 50, 100] as const;
type PageSize = (typeof PAGE_SIZES)[number];

const listSchema = z.object({
  page:     z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().refine((v): v is PageSize => (PAGE_SIZES as readonly number[]).includes(v), {
    message: 'pageSize must be 15, 25, 50 or 100',
  }).default(15),
  status:   z.string().optional(),
  risk:     z.enum(['low', 'review', 'high']).optional(),
  search:   z.string().max(200).optional(),
});

export async function GET(request: Request) {
  const { response } = await requireStaffPermission('admin.withdrawal.approve');
  if (response) return response;
  const service = createServiceClient();

  const url = new URL(request.url);
  const parsed = listSchema.safeParse(Object.fromEntries(url.searchParams));
  if (!parsed.success) {
    return apiFail('VALIDATION_FAILED', 'Invalid query parameters', 422, parsed.error.flatten());
  }

  const { page, pageSize, status, risk, search } = parsed.data;
  const safeSearch = search ? postgrestSearchTerm(search) : '';

  type FilterableQuery<T> = {
    in: (column: string, values: string[]) => T;
    eq: (column: string, value: string) => T;
    or: (filters: string, opts?: { referencedTable?: string }) => T;
  };
  const applyFilters = <T extends FilterableQuery<T>>(q: T): T => {
    let next = q;
    if (status === 'review') {
      // Surface approved withdrawals whose provider payout failed and awaits retry/reconciliation.
      next = next.or(`status.in.(${WITHDRAWAL_REVIEW_STATUSES.join(',')}),and(status.eq.approved,payout_failure_at.not.is.null)`);
    } else if (status) {
      next = next.eq('status', status);
    }
    if (risk) next = next.eq('withdrawal_risk_assessments.risk_level', risk);
    if (safeSearch) {
      next = next.or(`full_name.ilike.%${safeSearch}%,email.ilike.%${safeSearch}%`, { referencedTable: 'users' });
    }
    return next;
  };

  const riskRelation = risk
    ? 'withdrawal_risk_assessments!inner(risk_level, overridden_at)'
    : 'withdrawal_risk_assessments(risk_level, overridden_at)';
  const listSelect = `
      id, user_id, amount, status, requires_dual_approval, approval_cycle, created_at, updated_at,
      users!inner(full_name, email),
      withdrawal_approvals(approver_id, action, approval_cycle),
      ${riskRelation}
    `;

  const fetchPage = async (targetPage: number) => {
    const targetOffset = (targetPage - 1) * pageSize;
    const baseQuery = service
      .from('withdrawal_requests')
      .select(listSelect, { count: 'exact' });
    return applyFilters(baseQuery)
      .order('created_at', { ascending: false })
      .range(targetOffset, targetOffset + pageSize - 1);
  };

  let activePage = page;
  const { data: initialData, count, error } = await fetchPage(activePage);
  if (error) {
    console.error('[admin-withdrawals-list]', error);
    return apiFail('LIST_FAILED', 'Failed to load withdrawals', 500);
  }
  let data = initialData;

  const total = count ?? 0;
  const totalPages = Math.ceil(total / pageSize);
  if (total > 0 && activePage > totalPages) {
    activePage = Math.max(1, totalPages);
    const clampedResult = await fetchPage(activePage);
    if (clampedResult.error) {
      console.error('[admin-withdrawals-list-clamp]', clampedResult.error);
      return apiFail('LIST_FAILED', 'Failed to load withdrawals', 500);
    }
    data = clampedResult.data;
  }

  const items = ((data ?? []) as unknown as Record<string, unknown>[]).map((row) => {
    const approvals = (row.withdrawal_approvals as { approver_id: string; action: string; approval_cycle: number | null }[] | null) ?? [];
    const approvalCycle = row.approval_cycle as number | null;
    const riskRelationValue = row.withdrawal_risk_assessments as { risk_level: string; overridden_at: string | null } | { risk_level: string; overridden_at: string | null }[] | null;
    const riskRow = Array.isArray(riskRelationValue) ? riskRelationValue[0] : riskRelationValue;
    const user = row.users as { full_name: string | null; email: string | null } | null;
    return {
      id:                   row.id as string,
      userId:               row.user_id as string,
      customerDisplayName:  user?.full_name ?? 'Unknown',
      amountSen:            Math.round((row.amount as number) * 100),
      status:               row.status as string,
      requiresDualApproval: row.requires_dual_approval as boolean,
      approvalCycle:        approvalCycle ?? 1,
      approvalCount:        countCurrentCycleApprovals(approvals, approvalCycle),
      riskLevel:            (riskRow?.risk_level as 'low' | 'review' | 'high' | null) ?? null,
      riskOverridden:       riskRow?.overridden_at != null,
      createdAt:            row.created_at as string,
      updatedAt:            row.updated_at as string,
    };
  });

  const { data: summaryData, error: summaryError } = await service.rpc('get_admin_withdrawal_list_summary', {
    p_status: status ?? null,
    p_risk: risk ?? null,
    p_search: safeSearch || null,
  });
  if (summaryError || !summaryData) {
    console.error('[admin-withdrawals-summary]', summaryError);
    return apiFail('LIST_SUMMARY_UNAVAILABLE', 'Failed to compute withdrawal summary', 503);
  }
  const summary = summaryData as NonNullable<WithdrawalListResponse['summary']>;

  const payload: WithdrawalListResponse = {
    items,
    total,
    page: activePage,
    pageSize,
    totalPages,
    summary: {
      totalMatching: Number(summary.totalMatching ?? total),
      totalAmountSen: Number(summary.totalAmountSen ?? 0),
      highRiskCount: Number(summary.highRiskCount ?? 0),
      overdueCount: Number(summary.overdueCount ?? 0),
    },
  };

  const res = apiOk(payload);
  res.headers.set('Cache-Control', 'private, no-store');
  return res;
}
