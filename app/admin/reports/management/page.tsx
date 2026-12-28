"use client";

import { useEffect, useState, type ReactNode } from "react";
import { Download, FileBarChart2, RefreshCw } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useAdminQueueSummary } from "@/app/admin/admin-queue-summary-context";
import { AdminMobileRecordCard } from "@/components/admin/admin-mobile-record-card";
import { AdminPageHeader, AdminPageShell } from "@/components/admin/admin-page-shell";
import { AdminFilterBar, adminFilterControlClassName } from "@/components/admin/filter-bar";
import { AdminSegmentedFilter } from "@/components/admin/segmented-filter";
import { useActionFeedback } from "@/components/providers/action-feedback";
import { EmptyState } from "@/components/shared/empty-state";
import { Button } from "@/components/ui/button";
import { adminDateLocale } from "@/lib/admin/date";
import {
  CATALOGUE_QUEUE_PERMISSION,
  MANAGEMENT_REPORTS,
  MAX_PERIOD_DAYS,
  VENDOR_QUEUE_PERMISSION,
  canOpenReport,
  defaultReportPeriod,
  formatWaitDuration,
  parseReportPeriod,
  sharePercent,
  type AiUsageRow,
  type FunnelRow,
  type ManagementReport,
  type ManagementReportResult,
  type ReasonRow,
  type TurnaroundRow,
} from "@/lib/admin/management-reports";
import { getMalaysiaTodayDate } from "@/lib/datetime/malaysia";
import { exportToCsv, type CsvColumn } from "@/lib/export-csv";
import { DEFAULT_LOCALE, isAppLocale } from "@/lib/i18n/locale";

/** One definition per column feeds the table, the phone cards and the CSV file, so they cannot disagree. */
type Column<T> = {
  label: string;
  /** Column name in the file when it needs a unit. */
  csvLabel?: string;
  value: (row: T) => string | number | null;
  /** How the value is shown on screen; a plain number or text otherwise. */
  show?: (row: T) => ReactNode;
};

const REPORT_FILE_NAMES: Record<ManagementReport, string> = {
  funnel: "onboarding-funnel",
  turnaround: "review-turnaround",
  ai: "ai-usage",
  reasons: "rejection-reasons",
};

const isEmpty = (result: ManagementReportResult) => result.report === "funnel"
  ? result.rows.every((row) => !row.inPeriod && !row.ofSubmitted)
  : result.rows.length === 0;

function ShareBar({ percent, label }: { percent: number | null; label: string }) {
  if (percent === null) return <>—</>;
  return (
    <span className="flex items-center gap-2">
      <span aria-hidden="true" className="h-2 w-20 shrink-0 overflow-hidden rounded-full bg-secondary">
        <span className="block h-full rounded-full bg-primary" style={{ width: `${percent}%` }} />
      </span>
      <span>{label}</span>
    </span>
  );
}

function ReportTable<T>({ caption, columns, rows, rowKey }: { caption: string; columns: Column<T>[]; rows: T[]; rowKey: (row: T) => string }) {
  const { i18n } = useTranslation("admin");
  const cell = (column: Column<T>, row: T) => {
    if (column.show) return column.show(row);
    const value = column.value(row);
    if (value === null) return "—";
    return typeof value === "number" ? new Intl.NumberFormat(adminDateLocale(i18n.resolvedLanguage ?? "en")).format(value) : value;
  };
  const [first, ...rest] = columns;
  return (
    <>
      <div className="space-y-3 lg:hidden">
        {rows.map((row) => (
          <AdminMobileRecordCard key={rowKey(row)} header={<p className="min-w-0 break-words font-semibold">{cell(first, row)}</p>}>
            <dl className="space-y-2 text-sm">
              {rest.map((column) => (
                <div key={column.label} className="flex items-center justify-between gap-3">
                  <dt className="min-w-0 text-muted-foreground">{column.label}</dt>
                  <dd className="shrink-0 font-semibold tabular-nums">{cell(column, row)}</dd>
                </div>
              ))}
            </dl>
          </AdminMobileRecordCard>
        ))}
      </div>
      <div className="hidden overflow-x-auto rounded-2xl border border-border bg-card lg:block">
        <table className="w-full text-sm">
          <caption className="sr-only">{caption}</caption>
          <thead>
            <tr className="border-b border-border text-left text-xs text-muted-foreground">
              {columns.map((column) => <th key={column.label} scope="col" className="px-4 py-3 align-bottom font-semibold">{column.label}</th>)}
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {rows.map((row) => (
              <tr key={rowKey(row)}>
                <th scope="row" className="px-4 py-3 text-left font-semibold text-foreground">{cell(first, row)}</th>
                {rest.map((column) => <td key={column.label} className="whitespace-nowrap px-4 py-3 tabular-nums text-foreground">{cell(column, row)}</td>)}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

export default function ManagementReportsPage() {
  const { t, i18n } = useTranslation("admin");
  const { t: tCommon } = useTranslation("common");
  const { showFeedback } = useActionFeedback();
  const { staffPermissionKeys = [] } = useAdminQueueSummary();
  const locale = adminDateLocale(isAppLocale(i18n.resolvedLanguage) ? i18n.resolvedLanguage : DEFAULT_LOCALE);
  const queues = {
    vendor: staffPermissionKeys.includes(VENDOR_QUEUE_PERMISSION),
    catalogue: staffPermissionKeys.includes(CATALOGUE_QUEUE_PERMISSION),
  };
  const visibleReports = MANAGEMENT_REPORTS.filter((name) => canOpenReport(name, queues));

  const [chosenReport, setChosenReport] = useState<ManagementReport | null>(null);
  const report = chosenReport ?? visibleReports[0];
  const [period, setPeriod] = useState(defaultReportPeriod);
  const [from, setFrom] = useState(period.from);
  const [to, setTo] = useState(period.to);
  const [attempt, setAttempt] = useState(0);
  const [loaded, setLoaded] = useState<{ key: string; result: ManagementReportResult | null } | null>(null);

  const today = getMalaysiaTodayDate();
  const draftPeriod = from && to && to <= today ? parseReportPeriod(from, to) : null;
  const key = [report, period.from, period.to, attempt].join("|");
  const loading = loaded?.key !== key;
  const result = loading ? null : loaded.result;

  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      let next: ManagementReportResult | null = null;
      try {
        const query = new URLSearchParams({ report, from: period.from, to: period.to });
        const response = await fetch(`/api/admin/reports/management?${query}`, { cache: "no-store", signal: controller.signal });
        const body = await response.json() as { data?: ManagementReportResult | null };
        if (response.ok && body.data) next = body.data;
      } catch {
        // Shown below as a failed load with a retry button.
      }
      if (!controller.signal.aborted) setLoaded({ key, result: next });
    }
    void load();
    return () => controller.abort();
  }, [key, report, period]);

  const dayLabel = (value: string) => new Intl.DateTimeFormat(locale, { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Kuala_Lumpur" }).format(new Date(`${value}T12:00:00+08:00`));
  const percentColumn = <T,>(label: string, share: (row: T) => number | null): Column<T> => ({
    label,
    csvLabel: `${label} (%)`,
    value: share,
    show: (row) => {
      const percent = share(row);
      return <ShareBar percent={percent} label={percent === null ? "" : new Intl.NumberFormat(locale, { style: "percent", maximumFractionDigits: 1 }).format(percent / 100)} />;
    },
  });
  const durationColumn = (label: string, seconds: (row: TurnaroundRow) => number | null): Column<TurnaroundRow> => ({
    label,
    csvLabel: t("managementReports.inHours", { label }),
    value: (row) => {
      const value = seconds(row);
      return value === null ? null : Math.round(value / 36) / 100;
    },
    show: (row) => {
      const value = seconds(row);
      return value === null ? "—" : formatWaitDuration(value, locale);
    },
  });
  // A type or writing place added later still shows, under its own code.
  const nameOf = (group: string, code: string) => i18n.exists(`managementReports.${group}.${code}`, { ns: "admin" }) ? t(`managementReports.${group}.${code}`) : code;

  const funnelColumns = (rows: FunnelRow[]): Column<FunnelRow>[] => {
    const submitted = rows.find((row) => row.stage === "submitted")?.ofSubmitted ?? 0;
    return [
      { label: t("managementReports.columns.stage"), value: (row) => t(`managementReports.stages.${row.stage}`) },
      { label: t("managementReports.columns.inPeriod"), value: (row) => row.inPeriod },
      { label: t("managementReports.columns.ofSubmitted"), value: (row) => row.ofSubmitted },
      percentColumn(t("managementReports.columns.conversion"), (row) => sharePercent(row.ofSubmitted, submitted)),
    ];
  };
  const turnaroundColumns: Column<TurnaroundRow>[] = [
    { label: t("managementReports.columns.queue"), value: (row) => row.item
      ? t("managementReports.catalogueItem", { item: nameOf("items", row.item) })
      : t(`managementReports.queues.${row.queue}`) },
    { label: t("managementReports.columns.decisions"), value: (row) => row.decisions },
    durationColumn(t("managementReports.columns.median"), (row) => row.medianSeconds),
    durationColumn(t("managementReports.columns.p90"), (row) => row.p90Seconds),
    durationColumn(t("managementReports.columns.average"), (row) => row.averageSeconds),
    percentColumn(t("managementReports.columns.withinTarget"), (row) => sharePercent(row.withinTarget, row.timed)),
    { label: t("managementReports.columns.overTarget"), value: (row) => (row.timed ? row.overTarget : null) },
    { label: t("managementReports.columns.untimed"), value: (row) => row.decisions - row.timed },
  ];
  const aiColumns: Column<AiUsageRow>[] = [
    { label: t("managementReports.columns.surface"), value: (row) => nameOf("surfaces", row.surface) },
    { label: t("managementReports.columns.generated"), value: (row) => row.generated },
    { label: t("managementReports.columns.applied"), value: (row) => row.applied },
    { label: t("managementReports.columns.discarded"), value: (row) => row.discarded },
    { label: t("managementReports.columns.undecided"), value: (row) => row.generated - row.applied - row.discarded },
    percentColumn(t("managementReports.columns.applyRate"), (row) => sharePercent(row.applied, row.generated)),
    { label: t("managementReports.columns.withoutDraft"), value: (row) => row.requests - row.generated },
  ];
  const reasonColumns = (rows: ReasonRow[], shown: { vendor: boolean; catalogue: boolean }): Column<ReasonRow>[] => {
    const all = rows.reduce((sum, row) => sum + row.total, 0);
    return [
      { label: t("managementReports.columns.reason"), value: (row) => row.category === "not_recorded" ? t("managementReports.notRecorded") : tCommon(`reviewReasons.${row.category}`) },
      ...(shown.vendor ? [
        { label: t("managementReports.columns.vendorInformationRequested"), value: (row: ReasonRow) => row.vendorInformationRequested },
        { label: t("managementReports.columns.vendorRejected"), value: (row: ReasonRow) => row.vendorRejected },
      ] : []),
      ...(shown.catalogue ? [
        { label: t("managementReports.columns.catalogueChangeRequested"), value: (row: ReasonRow) => row.catalogueChangeRequested },
        { label: t("managementReports.columns.catalogueRejected"), value: (row: ReasonRow) => row.catalogueRejected },
      ] : []),
      { label: t("managementReports.columns.total"), value: (row) => row.total },
      percentColumn(t("managementReports.columns.share"), (row) => sharePercent(row.total, all)),
    ];
  };

  function view<T>(columns: Column<T>[], rows: T[], rowKey: (row: T) => string) {
    return {
      table: <ReportTable caption={t(`managementReports.tabs.${report}`)} columns={columns} rows={rows} rowKey={rowKey} />,
      download: () => {
        const csvColumns: CsvColumn<T>[] = columns.map((column) => ({ header: column.csvLabel ?? column.label, accessor: column.value }));
        exportToCsv(`${REPORT_FILE_NAMES[report]}-${period.from}-to-${period.to}`, csvColumns, rows);
        showFeedback("success", t("managementReports.exported"));
      },
    };
  }
  function viewOf(data: ManagementReportResult) {
    switch (data.report) {
      case "funnel": return view(funnelColumns(data.rows), data.rows, (row) => row.stage);
      case "turnaround": return view(turnaroundColumns, data.rows, (row) => `${row.queue}-${row.item ?? "all"}`);
      case "ai": return view(aiColumns, data.rows, (row) => row.surface);
      case "reasons": return view(reasonColumns(data.rows, data.queues), data.rows, (row) => row.category);
    }
  }
  const shown = result && !isEmpty(result) ? viewOf(result) : null;

  return (
    <AdminPageShell>
      <AdminPageHeader
        eyebrow={<span className="flex items-center gap-2"><FileBarChart2 size={14} aria-hidden="true" /> {t("navigationSections.workspace")}</span>}
        title={t("navigation.Management Reports")}
        actions={<Button type="button" variant="outline" className="max-lg:min-h-11" disabled={!shown} onClick={() => shown?.download()}><Download aria-hidden="true" /> {t("payouts.exportCsv")}</Button>}
      />
      <AdminSegmentedFilter
        ariaLabel="navigation.Management Reports"
        className="max-lg:[&>button]:min-h-11"
        value={report}
        items={visibleReports.map((name) => ({ value: name, label: t(`managementReports.tabs.${name}`) }))}
        onChange={(value) => setChosenReport(value as ManagementReport)}
      />
      <AdminFilterBar>
        <form
          className="flex w-full flex-wrap items-end gap-2.5"
          onSubmit={(event) => {
            event.preventDefault();
            if (!draftPeriod) return;
            setPeriod(draftPeriod);
            setAttempt((value) => value + 1);
          }}
        >
          <label className="min-w-0 flex-1 text-xs font-medium text-muted-foreground sm:flex-none">
            {t("accessControl.filters.dateFrom")}
            <input type="date" required value={from} max={today} onChange={(event) => setFrom(event.target.value)} aria-invalid={!draftPeriod || undefined} aria-describedby={draftPeriod ? undefined : "report-period-error"} className={`${adminFilterControlClassName} mt-1 block w-full max-lg:min-h-11`} />
          </label>
          <label className="min-w-0 flex-1 text-xs font-medium text-muted-foreground sm:flex-none">
            {t("accessControl.filters.dateTo")}
            <input type="date" required value={to} max={today} onChange={(event) => setTo(event.target.value)} aria-invalid={!draftPeriod || undefined} aria-describedby={draftPeriod ? undefined : "report-period-error"} className={`${adminFilterControlClassName} mt-1 block w-full max-lg:min-h-11`} />
          </label>
          <Button type="submit" size="lg" disabled={!draftPeriod || loading} className="w-full max-lg:min-h-11 sm:w-auto"><RefreshCw aria-hidden="true" /> {t("managementReports.show")}</Button>
        </form>
        {!draftPeriod && <p id="report-period-error" role="alert" className="w-full text-sm text-destructive">{t("managementReports.invalidPeriod", { days: MAX_PERIOD_DAYS })}</p>}
      </AdminFilterBar>

      <section aria-busy={loading} aria-label={t(`managementReports.tabs.${report}`)} className="space-y-3">
        <p className="text-sm text-muted-foreground">{dayLabel(period.from)} – {dayLabel(period.to)} <span aria-hidden="true">·</span> {t("payouts.malaysiaTime")}</p>
        {loading && <p role="status" className="py-16 text-center text-sm text-muted-foreground">{tCommon("states.loadingEllipsis")}</p>}
        {!loading && !result && (
          <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-destructive/30 bg-destructive/5 p-4 text-sm text-destructive">
            {t("managementReports.loadError")}
            <Button type="button" variant="outline" className="max-lg:min-h-11" onClick={() => setAttempt((value) => value + 1)}>{tCommon("appShell.error.retry")}</Button>
          </div>
        )}
        {result && !shown && <div className="rounded-2xl border border-border bg-card"><EmptyState title={t("managementReports.empty")} /></div>}
        {shown?.table}
        {shown && result?.report === "turnaround" && result.rows.some((row) => row.timed < row.decisions) && (
          <p className="text-sm text-muted-foreground">{t("managementReports.untimedNote")}</p>
        )}
      </section>
    </AdminPageShell>
  );
}
