import React, { act } from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { findElements, findOne, installTestDom, TestEvent, TestElement, type TestDocument } from '@/components/shared/__tests__/render-test-dom';

const mocks = vi.hoisted(() => ({ exportToCsv: vi.fn(), permissions: [] as string[] }));
vi.mock('react-i18next', () => {
  const t = (key: string, values?: Record<string, unknown>) => `${key}${values ? ` ${JSON.stringify(values)}` : ''}`;
  const i18n = { resolvedLanguage: 'en', exists: (key: string) => !key.endsWith('.new_type') };
  return { useTranslation: () => ({ t, i18n }) };
});
vi.mock('@/app/admin/admin-queue-summary-context', () => ({ useAdminQueueSummary: () => ({ staffPermissionKeys: mocks.permissions }) }));
vi.mock('@/components/providers/action-feedback', () => ({ useActionFeedback: () => ({ showFeedback: vi.fn() }) }));
vi.mock('@/lib/export-csv', async (original) => ({ ...await original<typeof import('@/lib/export-csv')>(), exportToCsv: mocks.exportToCsv }));

import ManagementReportsPage from '@/app/admin/reports/management/page';
import { generateCsvContent } from '@/lib/export-csv';

const queues = { vendor: true, catalogue: true };
const turnaround = [
  { queue: 'vendor', item: null, decisions: 5, timed: 4, medianSeconds: 64800, p90Seconds: 207360, averageSeconds: 97200, withinTarget: 3, overTarget: 1 },
  { queue: 'catalogue', item: 'new_type', decisions: 2, timed: 0, medianSeconds: null, p90Seconds: null, averageSeconds: null, withinTarget: 0, overTarget: 0 },
];
let rows: unknown[];
let ok: boolean;
let createRoot: typeof import('react-dom/client').createRoot;
let document: TestDocument;
let container: TestElement;
let root: ReturnType<typeof import('react-dom/client').createRoot>;

async function render() {
  root = createRoot(container as unknown as Element);
  await act(async () => { root.render(<ManagementReportsPage />); await new Promise((resolve) => setTimeout(resolve, 0)); });
}
async function click(label: string) {
  const button = findOne(container, (element) => element.tagName === 'BUTTON' && element.textContent.includes(label));
  await act(async () => { button.dispatchEvent(new TestEvent('click', { bubbles: true })); await new Promise((resolve) => setTimeout(resolve, 0)); });
}
const tabs = () => findElements(container, (element) => element.getAttribute('role') === 'tab').map((element) => element.textContent);

describe('management reports page', () => {
  beforeAll(async () => {
    document = installTestDom();
    ({ createRoot } = await import('react-dom/client'));
  });
  beforeEach(() => {
    mocks.permissions = ['admin.overview.read', 'admin.vendor.manage', 'admin.catalogue.review'];
    mocks.exportToCsv.mockClear();
    rows = turnaround;
    ok = true;
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      const report = new URL(url, 'http://localhost').searchParams.get('report');
      return { ok, json: async () => (ok ? { data: { report, queues, rows } } : { data: null }) };
    }));
    container = document.createElement('div');
    document.body.appendChild(container);
  });
  afterEach(() => {
    act(() => root.unmount());
    document.body.removeChild(container);
    vi.unstubAllGlobals();
  });

  it('shows only the reports behind this person\'s permissions', async () => {
    mocks.permissions = ['admin.overview.read'];
    rows = [];
    await render();
    expect(tabs()).toEqual(['managementReports.tabs.ai']);
    expect(container.textContent).toContain('managementReports.empty');
  });

  it('exports the figures on screen, in hours and percent, and never shows a time that was not recorded', async () => {
    rows = [];
    await render();
    rows = turnaround;
    await click('managementReports.tabs.turnaround');
    const table = findOne(container, (element) => element.tagName === 'TBODY').textContent;
    expect(table).toContain('18 hr');
    expect(table).toContain('75%');
    expect(table).toContain('new_type');
    expect(container.textContent).toContain('managementReports.untimedNote');

    await click('payouts.exportCsv');
    const [name, columns, exported] = mocks.exportToCsv.mock.calls[0];
    expect(name).toMatch(/^review-turnaround-\d{4}-\d\d-\d\d-to-\d{4}-\d\d-\d\d$/);
    const lines = generateCsvContent(columns, exported).split('\r\n');
    expect(lines).toHaveLength(3);
    expect(lines[1]).toBe('"managementReports.queues.vendor","5","18","57.6","27","75","1","1"');
    expect(lines[2]).toMatch(/,"2","","","","","","2"$/);
  });

  it('says that loading failed, blocks the export and can try again', async () => {
    ok = false;
    await render();
    expect(container.textContent).toContain('managementReports.loadError');
    expect(container.textContent).not.toContain('managementReports.empty');
    await click('payouts.exportCsv');
    expect(mocks.exportToCsv).not.toHaveBeenCalled();
    ok = true;
    rows = [];
    await click('appShell.error.retry');
    expect(container.textContent).toContain('managementReports.empty');
  });
});
