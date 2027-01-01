import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AdminDashboardSummary } from '@/lib/admin/queue-summary';
import en from '@/app/i18n/locales/en/admin.json';

const mocks = vi.hoisted(() => ({ summary: null as unknown }));
vi.mock('react-i18next', () => ({ useTranslation: () => ({
  t: (key: string, values?: Record<string, unknown>) => `${key}${values ? ` ${JSON.stringify(values)}` : ''}`,
  i18n: { resolvedLanguage: 'en' },
}) }));
vi.mock('@/app/admin/admin-queue-summary-context', () => ({
  useAdminQueueSummary: () => ({ summary: mocks.summary, error: false, refresh: () => undefined, staffPermissionKeys: [] }),
}));
vi.mock('../dashboard-panels', () => ({ PlatformPerformanceCard: () => null, EventSpotlightCard: () => null }));

import AdminDashboardPage from '../page';

const forbidden = { availability: 'forbidden', count: null } as const;
function render(lateJobs: AdminDashboardSummary['lateJobs']) {
  mocks.summary = {
    asOf: '2027-01-02T12:00:00Z', lateJobs,
    queues: {
      vendors: forbidden, kyc: forbidden, recommendations: forbidden, support: forbidden,
      withdrawals: { ...forbidden, amount: null, overdueCount: null, dualApprovalCount: null, oldestCreatedAt: null, activity: null },
    },
  } satisfies AdminDashboardSummary;
  return renderToStaticMarkup(<AdminDashboardPage />);
}

describe('late jobs on the admin overview', () => {
  beforeEach(() => { mocks.summary = null; });

  it('names the late jobs and links to the report', () => {
    const html = render(['process_event_refunds', 'vendor_suspension_deadlines']);
    expect(html).toContain('dashboard.lateJobs');
    expect(html).toContain('eventOperations.refundJob, eventOperations.deadlineJob');
    expect(html).toContain('href="/admin/reports/reconciliation"');
  });

  it.each([[[]], [null]])('shows nothing for %j', (lateJobs) => {
    const html = render(lateJobs);
    expect(html).not.toContain('dashboard.lateJobs');
    expect(html).not.toContain('/admin/reports/reconciliation');
  });

  it('has the approved copy', () => {
    expect(en.dashboard).toHaveProperty('lateJobs', 'A timed job is late: {{jobs}}');
    expect(en.eventOperations).toHaveProperty('deadlineJob', 'Shop suspension deadlines');
  });
});
