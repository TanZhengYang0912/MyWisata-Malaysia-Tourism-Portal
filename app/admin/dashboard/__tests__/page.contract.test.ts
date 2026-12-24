import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const pageSource = readFileSync(
  resolve(process.cwd(), 'app/admin/dashboard/page.tsx'),
  'utf8',
);

describe('admin approval overview workbench', () => {
  it('surfaces money, urgency, and dual-approval context', () => {
    expect(pageSource).toContain('t("dashboard.metrics.needsAttention")');
    expect(pageSource).toContain('t("dashboard.metrics.pendingPayout")');
    expect(pageSource).toContain('t("dashboard.metrics.overdue")');
    expect(pageSource).toContain('t("dashboard.metrics.dualApproval")');
    expect(pageSource).toContain('formatMYR(data.pendingPayoutValue, locale)');
  });

  it('provides an action centre with direct queue links', () => {
    expect(pageSource).toContain('t("dashboard.actionCentre")');
    expect(pageSource).toContain('t("dashboard.lanes.withdrawals.cta")');
    expect(pageSource).toContain('t("dashboard.lanes.kyc.cta")');
    expect(pageSource).toContain('t("dashboard.lanes.support.cta")');
    expect(pageSource).toContain('href="/admin/withdrawals"');
  });

  it('explains data freshness and operational health', () => {
    expect(pageSource).toContain('t("dashboard.lastRefreshed")');
    expect(pageSource).toContain('t("dashboard.queueHealth")');
    expect(pageSource).toContain('t("dashboard.allSources")');
    expect(pageSource).toContain('t("dashboard.queueActivity")');
  });

  it('uses existing localized withdrawal-age labels for the oldest-request summary', () => {
    expect(pageSource).toContain('translate("withdrawals.queue.noOpenRequests")');
    expect(pageSource).toContain('translate("withdrawals.age.lessThanHour")');
    expect(pageSource).toContain('translate("withdrawals.age.daysHours"');
  });

  it('shows platform sales and events only to staff whose permissions the APIs accept', () => {
    const panels = readFileSync(resolve(process.cwd(), 'app/admin/dashboard/dashboard-panels.tsx'), 'utf8');
    expect(pageSource).toContain('const canSeePlatformSales = staffPermissionKeys.includes("admin.reconciliation.manage");');
    expect(pageSource).toContain('{canSeePlatformSales && <PlatformPerformanceCard');
    expect(pageSource).toContain('const canSeeEvents = staffPermissionKeys.includes("admin.promotion_campaign.manage");');
    expect(pageSource).toContain('{canSeeEvents && <EventSpotlightCard />}');
    expect(pageSource).toContain('DASHBOARD_KPI_CARD');
    expect(panels).toContain('/api/admin/dashboard/platform-sales?range=${next}');
    expect(panels).toContain('request.current?.abort();');
    expect(panels).toContain('<LazySalesChart');
    expect(panels).toContain('staticMetrics={[');
  });

  it('leaves out withdrawal and support figures the staff member may not review', () => {
    expect(pageSource).toContain('queues?.withdrawals.availability !== "forbidden"');
    for (const key of ['pendingPayout', 'overdue', 'dualApproval']) {
      expect(pageSource).toContain(`{ visible: canSeeWithdrawals, label: t("dashboard.metrics.${key}")`);
    }
    expect(pageSource).toContain('{ visible: canSeeSupport, label: t("dashboard.metrics.openSupport")');
    expect(pageSource).toContain('.filter((metric) => metric.visible)');
  });
});
