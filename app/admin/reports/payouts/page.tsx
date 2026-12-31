"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Clipboard, Download, FileBarChart2, RefreshCw, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useActionFeedback } from "@/components/providers/action-feedback";
import { csvRow } from "@/lib/admin/csv";
import { useTranslation } from "react-i18next";
import { formatMYR } from "@/lib/i18n/format";
import { formatDate } from "@/lib/i18n/format";
import { DEFAULT_LOCALE, isAppLocale } from "@/lib/i18n/locale";
import { AdminFilterBar, adminFilterControlClassName } from "@/components/admin/filter-bar";
import { AdminPageHeader, AdminPageShell } from "@/components/admin/admin-page-shell";
import { AdminHubTabs } from "@/components/admin/hub-tabs";
import { AdminMobileRecordCard } from "@/components/admin/admin-mobile-record-card";

type ReportDetail = { user_id: string; user_email: string; date: string; source: string; request_count: number; amount_rm: number; payout_fees_rm: number };
type Report = { report_id: string; period_start: string; period_end: string; summary: Record<string, number> & { details?: ReportDetail[] } };

function currentMalaysiaMonth() { const parts = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kuala_Lumpur", year: "numeric", month: "2-digit" }).formatToParts(new Date()); const year = parts.find((part) => part.type === "year")?.value; const month = parts.find((part) => part.type === "month")?.value; return year && month ? `${year}-${month}` : ""; }
function monthLabel(period: string, locale: string) {
  if (!/^\d{4}-\d{2}$/.test(period)) return period;
  const date = new Date(`${period}-01T12:00:00`);
  if (Number.isNaN(date.getTime())) return period;
  return new Intl.DateTimeFormat(locale, { month: "long", year: "numeric" }).format(date);
}
function dateLabel(value: string, locale: string) {
  const date = new Date(`${value}T12:00:00+08:00`);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat(locale, { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Kuala_Lumpur" }).format(date);
}
const amountMetrics = [["amount_requested_rm", "Requested RM"], ["amount_approved_rm", "Approved RM"], ["amount_paid_rm", "Paid RM"], ["pending_withdrawal_amount_rm", "Pending withdrawal RM"], ["pending_earnings_amount_rm", "Pending earnings RM"], ["reserved_amount_rm", "Reserved RM"], ["available_amount_rm", "Available RM"], ["amount_failed_rm", "Failed RM"], ["amount_withdrawn_rm", "Withdrawn RM"], ["payout_fees_rm", "Payout fees RM"], ["vendor_clawback_shortfall_month_rm", "Vendor clawback shortfalls RM"], ["vendor_clawback_open_shortfall_rm", "Open vendor clawback shortfalls RM"]] as const;

export default function PayoutReportsPage() {
  const { showFeedback } = useActionFeedback();
  const { t, i18n } = useTranslation("admin");
  const locale = isAppLocale(i18n.resolvedLanguage) ? i18n.resolvedLanguage : DEFAULT_LOCALE;
  const displayLocale = locale === "ms" ? "ms-MY" : locale === "zh-CN" ? "zh-CN" : "en-MY";
  const [period, setPeriod] = useState(currentMalaysiaMonth);
  const [report, setReport] = useState<Report | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [search, setSearch] = useState("");
  const [source, setSource] = useState("");
  const reportEpochRef = useRef(0);
  const isActiveRef = useRef(true);

  useEffect(() => {
    isActiveRef.current = true;
    return () => {
      isActiveRef.current = false;
    };
  }, []);

  async function load() {
    const requestEpoch = ++reportEpochRef.current;
    setLoading(true); setError("");
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 15_000);
    try {
      const response = await fetch(`/api/admin/reports/payouts?period=${encodeURIComponent(period)}`, { cache: "no-store", signal: controller.signal });
      const body = await response.json().catch(() => ({})) as { data?: Report; error?: { message?: string } };
      if (!isActiveRef.current || requestEpoch !== reportEpochRef.current) return;
      if (!response.ok || !body.data) throw new Error(body.error?.message ?? t("payouts.errors.load"));
      setReport(body.data);
    } catch (err) {
      if (!isActiveRef.current || requestEpoch !== reportEpochRef.current) return;
      setReport(null);
      setError(err instanceof Error ? err.message : t("payouts.errors.load"));
    } finally {
      window.clearTimeout(timeout);
      if (isActiveRef.current && requestEpoch === reportEpochRef.current) setLoading(false);
    }
  }

  function downloadCsv() {
    if (!report) return;
    const rows = [csvRow(["section", "date_or_metric", "user_or_source", "source_or_value", "count", "amount_rm", "payout_fees_rm"]), ...Object.entries(report.summary).filter(([key]) => key !== "details").map(([key, value]) => csvRow(["summary", key, "", "", "", value, ""])), ...(report.summary.details ?? []).map((detail) => csvRow(["detail", detail.date, detail.user_email, detail.source, detail.request_count, detail.amount_rm, detail.payout_fees_rm]))];
    const url = URL.createObjectURL(new Blob([`${rows.join("\n")}\n`], { type: "text/csv;charset=utf-8" })); const link = document.createElement("a"); link.href = url; link.download = `payout-report-${report.period_start.slice(0, 7)}.csv`; link.click(); URL.revokeObjectURL(url); showFeedback("success", t("payouts.success.exported"));
  }

  function downloadReadableCsv() {
    if (!report) return;
    const header = ["section", "date_or_metric", "user_or_source", "source_or_value", "count", "amount_rm", "payout_fees_rm"]
      .map((value) => t(`payouts.csv.headers.${value}`));
    const rows = [csvRow(header),
      ...Object.entries(report.summary).filter(([key]) => key !== "details").map(([key, value]) => csvRow([
        t("payouts.csv.summary"), i18n.exists(`payouts.amountMetrics.${key}`, { ns: "admin" }) ? t(`payouts.amountMetrics.${key}`) : key, "", "", "", value, "",
      ])),
      ...(report.summary.details ?? []).map((detail) => csvRow([
        t("payouts.csv.detail"), formatDate(detail.date, locale, { timeZone: "Asia/Kuala_Lumpur" }), detail.user_email,
        detail.source, detail.request_count, detail.amount_rm, detail.payout_fees_rm,
      ])),
    ];
    const url = URL.createObjectURL(new Blob([`\uFEFF${rows.join("\n")}\n`], { type: "text/csv;charset=utf-8" }));
    const link = document.createElement("a"); link.href = url; link.download = `payout-report-${report.period_start.slice(0, 7)}-${locale}.csv`; link.click(); URL.revokeObjectURL(url);
    showFeedback("success", t("payouts.success.exported"));
  }

  // eslint-disable-next-line react-hooks/set-state-in-effect, react-hooks/exhaustive-deps
  useEffect(() => { void load(); }, []);

  // eslint-disable-next-line react-hooks/exhaustive-deps
  const details = report?.summary.details ?? [];
  const sources = useMemo(() => [...new Set(details.map((detail) => detail.source))].sort(), [details]);
  const filteredDetails = details.filter((detail) => !source || detail.source === source).filter((detail) => !search || `${detail.user_email} ${detail.user_id} ${detail.source}`.toLowerCase().includes(search.toLowerCase()));
  const totalRequests = Number(report?.summary.total_requested ?? 0);
  const statusTotal = Math.max(1, totalRequests);
  const reportMatchesSelectedPeriod = Boolean(report && report.period_start.slice(0, 7) === period);
  const safeMYR = (value: unknown) => {
    const numeric = Number(value);
    return formatMYR(Number.isFinite(numeric) ? numeric : 0);
  };

  return <AdminPageShell>
    <AdminPageHeader eyebrow={<span className="flex items-center gap-2"><FileBarChart2 size={14} /> {t("payouts.eyebrow")}</span>} title={t("payouts.title")} />
    <AdminHubTabs />
    <section className="rounded-2xl border border-border bg-card p-4 sm:p-5"><div className="flex flex-wrap items-end justify-between gap-4"><label className="w-full text-sm sm:w-auto"><span className="mb-1.5 block font-medium text-foreground">{t("payouts.reportMonth")}</span><input type="month" value={period} onChange={(event) => setPeriod(event.target.value)} className={`${adminFilterControlClassName} w-full sm:w-auto`} /></label><div className="flex w-full flex-wrap gap-2 sm:w-auto"><Button onClick={() => void load()} disabled={loading || !period}><RefreshCw size={15} /> {loading ? t("payouts.generating") : t("payouts.generate")}</Button>{report && <><Button variant="outline" disabled={loading || !reportMatchesSelectedPeriod} onClick={downloadCsv}><Download size={15} /> {t("payouts.exportCsv")}</Button><Button variant="outline" disabled={loading || !reportMatchesSelectedPeriod} onClick={downloadReadableCsv}><Download size={15} /> {t("payouts.exportReadableCsv")}</Button></>}</div></div></section>
    {error && <p role="alert" className="mt-4 rounded-xl border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive">{error}</p>}
    {report && <section className="mt-5 space-y-5"><div className="flex flex-wrap items-start justify-between gap-3 rounded-2xl border border-border bg-card p-5"><div><p className="text-xs font-semibold uppercase tracking-[0.16em] text-primary">{t("payouts.snapshot")}</p><h2 className="mt-2 text-xl font-bold text-foreground">{monthLabel(report.period_start.slice(0, 7), displayLocale)}</h2><p className="mt-1 text-sm text-muted-foreground">{dateLabel(report.period_start, displayLocale)} – {dateLabel(report.period_end, displayLocale)} <span aria-hidden="true">·</span> {t("payouts.malaysiaTime")}</p></div><button type="button" onClick={() => { void navigator.clipboard.writeText(report.report_id); showFeedback("success", t("payouts.success.reportIdCopied")); }} className="inline-flex items-center gap-2 rounded-lg border border-border px-3 py-2 text-xs text-muted-foreground hover:bg-secondary"><Clipboard size={14} /> {t("payouts.copyReportId")}</button></div>
      <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">{[[t("payouts.metrics.requested"), safeMYR(report.summary.amount_requested_rm), ""], [t("payouts.metrics.pending"), report.summary.pending_count ?? 0, t("payouts.units.requests")], [t("payouts.metrics.approved"), safeMYR(report.summary.amount_approved_rm), ""], [t("payouts.metrics.paid"), safeMYR(report.summary.amount_paid_rm), ""]].map(([label, value, unit]) => <div key={label} className="min-w-0 rounded-2xl border border-border bg-card p-3 sm:p-5"><p className="break-words text-xs font-semibold text-muted-foreground sm:text-sm">{label}</p><p className="mt-3 break-words text-xl font-bold tracking-[-0.05em] text-foreground sm:mt-4 sm:text-3xl">{value}</p>{unit && <p className="mt-1 break-words text-xs font-medium text-muted-foreground">{unit}</p>}</div>)}</div>
      <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_340px]"><div className="rounded-2xl border border-border bg-card p-5"><div className="flex flex-wrap items-start justify-between gap-3"><div><h3 className="font-semibold text-foreground">{t("payouts.requestStatus")}</h3></div><span className="text-xs text-muted-foreground">{t("payouts.total", { count: totalRequests })}</span></div><div className="mt-5 space-y-3">{[[t("payouts.status.pending"), "pending_count", "bg-amber-500"], [t("payouts.status.completed"), "total_completed", "bg-emerald-500"], [t("payouts.status.rejected"), "total_rejected", "bg-red-500"], [t("payouts.status.failed"), "total_failed", "bg-slate-400"]].map(([label, key, color]) => { const count = Number(report.summary[key] ?? 0); return <div key={key}><div className="flex justify-between text-xs"><span className="text-muted-foreground">{label}</span><span className="font-semibold text-foreground">{count}</span></div><div className="mt-1 h-2 overflow-hidden rounded-full bg-secondary"><div className={`h-full rounded-full ${color}`} style={{ width: `${Math.min(100, (count / statusTotal) * 100)}%` }} /></div></div>; })}</div></div><div className="rounded-2xl border border-border bg-card p-5"><h3 className="font-semibold text-foreground">{t("payouts.balanceSnapshot")}</h3><p className="mt-1 text-xs text-muted-foreground">{t("payouts.balanceDescription")}</p><div className="mt-5 space-y-3">{[[t("payouts.balance.pendingWithdrawal"), "pending_withdrawal_amount_rm"], [t("payouts.balance.pendingEarnings"), "pending_earnings_amount_rm"], [t("payouts.balance.reserved"), "reserved_amount_rm"], [t("payouts.balance.available"), "available_amount_rm"]].map(([label, key]) => <div key={key} className="flex items-center justify-between gap-3 border-b border-border pb-3"><span className="text-xs text-muted-foreground">{label}</span><span className="font-mono text-sm font-semibold text-foreground">{safeMYR(report.summary[key])}</span></div>)}</div></div></div>
      <div className="rounded-2xl border border-border bg-card p-4 sm:p-5"><div className="flex flex-wrap items-start justify-between gap-3"><div><h3 className="font-semibold text-foreground">{t("payouts.financialDetails")}</h3></div><p className="min-w-0 break-all text-xs text-muted-foreground">{t("payouts.reportId", { id: report.report_id })}</p></div><div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-2 lg:grid-cols-3">{amountMetrics.map(([key]) => <div key={key} className="min-w-0 rounded-xl border border-border p-3 sm:p-4"><p className="break-words text-xs text-muted-foreground">{t(`payouts.amountMetrics.${key}`)}</p><p className="mt-1 break-words font-mono text-base font-bold text-foreground sm:text-lg">{safeMYR(report.summary[key])}</p></div>)}</div></div>
      <div className="rounded-2xl border border-border bg-card p-5"><h3 className="font-semibold text-foreground">{t("payouts.riskExposureTitle")}</h3><div className="mt-4 grid gap-3 sm:grid-cols-2">{[["vendor_clawback_shortfall_month_rm", "vendor_clawback_shortfall_month_count", "payouts.riskExposure.month"], ["vendor_clawback_open_shortfall_rm", "vendor_clawback_open_shortfall_count", "payouts.riskExposure.open"]].map(([amountKey, countKey, labelKey]) => <div key={amountKey} className="rounded-xl border border-border p-4"><p className="text-xs text-muted-foreground">{t(labelKey)}</p><p className="mt-1 font-mono text-lg font-bold text-foreground">{safeMYR(report.summary[amountKey])}</p><p className="mt-1 text-xs text-muted-foreground">{t("payouts.riskExposure.count", { count: Number(report.summary[countKey] ?? 0) })}</p></div>)}</div></div>
      <div className="space-y-4">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h3 className="font-semibold text-foreground">{t("payouts.detailTitle")}</h3>
            <p className="mt-1 text-xs text-muted-foreground">{t("payouts.detailCount", { shown: filteredDetails.length, total: details.length })}</p>
          </div>
        </div>
        <AdminFilterBar>
          <div className="relative min-w-[220px] flex-1">
            <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
            <input value={search} onChange={(event) => setSearch(event.target.value)} placeholder={t("payouts.searchPlaceholder")} className={`${adminFilterControlClassName} w-full pl-8 text-xs`} />
          </div>
          <select aria-label={t("payouts.sourceFilter")} value={source} onChange={(event) => setSource(event.target.value)} className={`${adminFilterControlClassName} text-xs`}>
            <option value="">{t("payouts.allSources")}</option>
            {sources.map((value) => <option key={value} value={value}>{value}</option>)}
          </select>
        </AdminFilterBar>
        {filteredDetails.length === 0 ? <p className="py-10 text-center text-sm text-muted-foreground">{t("payouts.noDetails")}</p> : <>
          <div className="space-y-3 lg:hidden">
            {filteredDetails.map((detail) => <AdminMobileRecordCard key={`${detail.date}-${detail.user_id}-${detail.source}`} header={<div className="min-w-0"><p className="break-words font-semibold">{detail.user_email}</p><p className="mt-1 text-sm text-muted-foreground">{detail.source}</p></div>}>
              <div className="flex flex-wrap justify-between gap-2 text-sm"><span className="text-muted-foreground">{t("common:format.label", { text: t("payouts.columns.date") })} {dateLabel(detail.date, displayLocale)}</span><span>{t("common:format.label", { text: t("payouts.columns.requests") })} {detail.request_count}</span></div>
              <div className="grid grid-cols-2 gap-3"><div><p className="text-xs text-muted-foreground">{t("payouts.columns.amount")}</p><p className="font-mono font-semibold">{safeMYR(detail.amount_rm)}</p></div><div><p className="text-xs text-muted-foreground">{t("payouts.columns.fees")}</p><p className="font-mono">{safeMYR(detail.payout_fees_rm)}</p></div></div>
            </AdminMobileRecordCard>)}
          </div>
          <div className="hidden overflow-x-auto lg:block">
            <table className="w-full min-w-[720px] text-sm">
              <thead><tr className="border-b border-border text-left text-xs uppercase tracking-wide text-muted-foreground"><th className="py-3 pr-3">{t("payouts.columns.date")}</th><th className="py-3 pr-3">{t("payouts.columns.user")}</th><th className="py-3 pr-3">{t("payouts.columns.source")}</th><th className="py-3 pr-3">{t("payouts.columns.requests")}</th><th className="py-3 pr-3">{t("payouts.columns.amount")}</th><th className="py-3">{t("payouts.columns.fees")}</th></tr></thead>
              <tbody className="divide-y divide-border">{filteredDetails.map((detail) => <tr key={`${detail.date}-${detail.user_id}-${detail.source}`}><td className="py-3 pr-3 text-muted-foreground">{dateLabel(detail.date, displayLocale)}</td><td className="py-3 pr-3">{detail.user_email}</td><td className="py-3 pr-3">{detail.source}</td><td className="py-3 pr-3">{detail.request_count}</td><td className="py-3 pr-3 font-mono">{safeMYR(detail.amount_rm)}</td><td className="py-3 font-mono">{safeMYR(detail.payout_fees_rm)}</td></tr>)}</tbody>
            </table>
          </div>
        </>}
      </div>
    </section>}
  </AdminPageShell>;
}
