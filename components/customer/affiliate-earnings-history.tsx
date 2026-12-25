"use client";

import { useEffect, useRef, useState } from "react";
import { Download } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Pagination } from "@/components/shared/pagination";
import { useActionFeedback } from "@/components/providers/action-feedback";
import { SeeMoreLink } from "@/components/customer/see-more-link";
import { useAuth } from "@/components/providers/auth";
import { useCustomerCapabilityGate } from "@/components/customer/use-customer-capability-gate";
import { rangeCutoffIso, type EarningsExportRange } from "@/lib/affiliate/earnings-range";
import type { AffiliateCommission } from "@/lib/affiliate/stats";
import type { AffiliateEarningsPage } from "@/lib/affiliate/earnings-history";
import { formatMYR, displayDateLocale } from "@/lib/i18n/format";

/**
 * Affiliate earnings history with a period filter and CSV download. The period
 * filters the list and the download alike. With `limit` + `viewAllHref` it is the
 * dashboard's short version: the newest `limit` rows and a link to the full page.
 */
export function AffiliateEarningsHistory({
  commissions,
  returnPath,
  limit,
  viewAllHref,
}: {
  commissions: AffiliateCommission[];
  /** Where the capability gate sends the user back to after verifying. */
  returnPath: string;
  limit?: number;
  viewAllHref?: string;
}) {
  const { t: tCustomer, i18n } = useTranslation("customer");
  const { capabilities } = useAuth();
  const canLoadHistory = capabilities["affiliate.earn_commission"].allowed;
  const gate = useCustomerCapabilityGate();
  const { showFeedback } = useActionFeedback();
  const [range, setRange] = useState<EarningsExportRange>("all");
  const [exporting, setExporting] = useState(false);
  const [historyPage, setHistoryPage] = useState<AffiliateEarningsPage | null>(null);
  const [historyUnavailable, setHistoryUnavailable] = useState(false);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [cursorHistory, setCursorHistory] = useState<Array<{ createdAt: string; id: string } | null>>([null]);
  const cursor = cursorHistory[cursorHistory.length - 1] ?? null;
  const snapshotCutoffRef = useRef<string | null>(null);

  useEffect(() => {
    if (!canLoadHistory) return;
    let active = true;
    const params = new URLSearchParams({ range, pageSize: "10" });
    if (snapshotCutoffRef.current) params.set("snapshotCutoff", snapshotCutoffRef.current);
    if (cursor) {
      params.set("beforeCreatedAt", cursor.createdAt);
      params.set("beforeId", cursor.id);
    }
    void fetch(`/api/affiliate/earnings-history?${params.toString()}`)
      .then(async (response) => {
        const body = await response.json() as { data?: AffiliateEarningsPage };
        if (!response.ok || !body.data) throw new Error("earnings_history_unavailable");
        if (active) {
          snapshotCutoffRef.current = body.data.snapshotCutoff;
          setHistoryPage(body.data);
        }
      })
      .catch(() => { if (active) setHistoryUnavailable(true); })
      .finally(() => { if (active) setHistoryLoading(false); });
    return () => { active = false; };
  }, [canLoadHistory, limit, range, cursor]);

  // `commissions` arrive newest first (lib/affiliate/stats.ts), so a slice is "the latest N".
  const cutoff = historyPage ? null : rangeCutoffIso(range);
  const sourceCommissions = historyPage?.commissions ?? commissions;
  const inRange = cutoff ? sourceCommissions.filter((c) => Date.parse(c.createdAt) >= Date.parse(cutoff)) : sourceCommissions;
  const shown = limit ? inRange.slice(0, limit) : inRange;

  async function downloadEarnings() {
    if (exporting) return;
    if (!gate("affiliate.earn_commission", returnPath)) return;
    setExporting(true);
    try {
      const res = await fetch(`/api/affiliate/earnings-export?range=${range}`);
      if (await gate.handleResponse(res, returnPath)) return;
      if (!res.ok) {
        showFeedback("error", tCustomer("strictMigration.affiliate.earnings.exportFailed"));
        return;
      }
      const blob = await res.blob();
      const disposition = res.headers.get("Content-Disposition") ?? "";
      const fileName = /filename="([^"]+)"/.exec(disposition)?.[1] ?? "mylawatan-affiliate-earnings.csv";
      const objectUrl = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = objectUrl;
      anchor.download = fileName;
      anchor.click();
      URL.revokeObjectURL(objectUrl);
    } catch {
      showFeedback("error", tCustomer("strictMigration.affiliate.earnings.exportFailed"));
    } finally {
      setExporting(false);
    }
  }

  return (
    <div className="overflow-hidden rounded-2xl border border-slate-200/80 bg-white shadow-[0_1px_3px_rgba(15,23,42,0.04)] dark:border-border dark:bg-card dark:shadow-none">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 px-5 py-4 dark:border-border">
        <div className="flex flex-wrap items-center gap-2.5">
          <h3 className="text-sm font-semibold text-foreground">{tCustomer("strictMigration.affiliate.earningsHistory")}</h3>
          {limit && (historyPage?.totalCount ?? inRange.length) > limit ? (
            <span className="text-xs text-muted-foreground">
              {tCustomer("strictMigration.affiliate.earnings.latest", { shown: limit, total: historyPage?.totalCount ?? inRange.length })}
            </span>
          ) : null}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <select
            value={range}
            onChange={(e) => {
              setRange(e.target.value as EarningsExportRange);
              setHistoryLoading(true);
              setHistoryUnavailable(false);
              snapshotCutoffRef.current = null;
              setHistoryPage(null);
              setCursorHistory([null]);
            }}
            aria-label={tCustomer("strictMigration.affiliate.earnings.period")}
            className="h-8 rounded-full border border-slate-200/90 bg-white px-3 text-xs font-medium text-foreground outline-none transition hover:border-slate-300 focus-visible:border-primary/60 focus-visible:ring-4 focus-visible:ring-primary/10 dark:border-border dark:bg-background"
          >
            <option value="month">{tCustomer("strictMigration.affiliate.thisMonth")}</option>
            <option value="year">{tCustomer("strictMigration.affiliate.thisYear")}</option>
            <option value="all">{tCustomer("strictMigration.affiliate.allTime")}</option>
          </select>
          <Button
            size="sm"
            variant="outline"
            className="h-8 px-3 text-xs font-medium"
            onClick={downloadEarnings}
            disabled={exporting}
          >
            <Download size={12} aria-hidden="true" />{" "}
            {exporting ? tCustomer("strictMigration.affiliate.earnings.exporting") : tCustomer("strictMigration.affiliate.earnings.download")}
          </Button>
          {viewAllHref && (
            <SeeMoreLink href={viewAllHref} ariaLabel={tCustomer("strictMigration.affiliate.earningsHistory")} />
          )}
        </div>
      </div>
      {!limit && historyPage && historyPage.totalCount > 0 && (
        <div className="border-b border-slate-100 px-5 py-2.5 dark:border-border">
          <Pagination
            stepOnly
            className="mt-0"
            ariaLabel={tCustomer("strictMigration.affiliate.earningsHistory")}
            currentPage={cursorHistory.length}
            totalPages={Math.ceil(historyPage.totalCount / 10)}
            totalItems={historyPage.totalCount}
            pageSize={10}
            disabled={historyLoading}
            onPageChange={(next) => {
              if (next < cursorHistory.length) { setHistoryLoading(true); setCursorHistory((history) => history.slice(0, -1)); }
              else if (historyPage.hasMore && historyPage.nextCursor) { const nextCursor = historyPage.nextCursor; setHistoryLoading(true); setCursorHistory((history) => [...history, nextCursor]); }
            }}
          />
        </div>
      )}
      {shown.some((commission) => commission.status === "pending") ? (
        <p role="status" className="border-b border-slate-100 bg-slate-50/70 px-5 py-2.5 text-xs text-muted-foreground dark:border-border dark:bg-muted/35">
          {tCustomer("strictMigration.affiliate.earnings.pendingNotice")}
        </p>
      ) : null}
      <div className="divide-y divide-slate-100 dark:divide-border">
        {canLoadHistory && !historyPage && !historyUnavailable ? (
          <p className="px-5 py-8 text-center text-sm text-muted-foreground">{tCustomer("ui.loading")}</p>
        ) : historyUnavailable ? (
          <p role="alert" className="px-5 py-8 text-center text-sm text-muted-foreground">{tCustomer("strictMigration.affiliate.earnings.exportFailed")}</p>
        ) : shown.length === 0 ? (
          <p className="px-5 py-8 text-center text-sm text-muted-foreground">
            {(limit ? commissions : historyPage?.totalCount ? [1] : []).length === 0 ? tCustomer("strictMigration.affiliate.noCommissions") : tCustomer("strictMigration.affiliate.earnings.noneInRange")}
          </p>
        ) : (
          shown.map((c) => (
            <div key={c.id} className="flex items-center justify-between gap-3 px-5 py-3.5 transition-colors hover:bg-slate-50/60 dark:hover:bg-muted/30">
              <div className="min-w-0">
                <p className="break-words whitespace-normal text-sm font-medium text-foreground">{c.productName ?? tCustomer("strictMigration.affiliate.earnings.referral")}</p>
                <p className="mt-0.5 text-xs text-muted-foreground">
                  {new Date(c.createdAt).toLocaleDateString(displayDateLocale(i18n?.language))}
                  {c.orderAmount !== null && ` · ${tCustomer("strictMigration.affiliate.earnings.order", { amount: formatMYR(c.orderAmount) })}`} · {tCustomer("strictMigration.affiliate.rate", { percent: (c.rate * 100).toFixed(0) })}
                </p>
                <p className="mt-0.5 text-xs text-muted-foreground">
                  {c.status === "confirmed" && tCustomer("strictMigration.affiliate.earnings.cleared")}
                  {c.status === "pending" &&
                    (c.clearsInDays === 0 ? tCustomer("strictMigration.affiliate.earnings.pendingToday") : tCustomer("strictMigration.affiliate.earnings.pendingIn", { count: c.clearsInDays ?? 0 }))}
                  {c.status === "reversed" && tCustomer("strictMigration.affiliate.earnings.reversed")}
                  {c.status === "rejected" && tCustomer("strictMigration.affiliate.earnings.rejected")}
                </p>
              </div>
              <p
                className={`shrink-0 text-sm font-semibold tabular-nums ${c.status === "reversed" || c.status === "rejected" ? "text-muted-foreground line-through" : "text-foreground"}`}
              >
                {formatMYR(c.amount)}
              </p>
            </div>
          ))
        )}
      </div>
    </div>
  );
}
