"use client";

// P4 — vendor order settlement breakdown, shown on /vendor/wallet. Reporting
// only — reads GET /api/vendor/settlements (which reads order_settlements); the
// money movement is DB-owned (migration 20260911000000).

import { useEffect, useState } from "react";
import { BillListIcon } from "@solar-icons/react/linear/bill-list";
import { useTranslation } from "react-i18next";
import { formatMYRFromSen } from "@/lib/i18n/format";
import type { VendorSettlementRow, VendorSettlements } from "@/lib/vendor/settlement";
import { feeLabel } from "@/lib/vendor/fee-tiers";

export function VendorSettlementPanel() {
  const { t } = useTranslation("vendor");
  const [data, setData] = useState<VendorSettlements | null | undefined>(undefined);

  useEffect(() => {
    (async () => {
      try {
        const res = await fetch("/api/vendor/settlements");
        const body = (await res.json()) as { data: VendorSettlements | null };
        setData(res.ok ? body.data ?? null : null);
      } catch {
        setData(null);
      }
    })();
  }, []);

  if (data === undefined || data === null) return null;
  if (data.settlements.length === 0 && !data.fee) return null;
  const perItem = t("ui.settlement.perItem");
  const feeBasis = (s: VendorSettlementRow) => {
    const base = s.feeType === "mixed" ? t("ui.settlement.feeMixed")
      : s.feeType === "fixed" && s.feePerItemSen != null ? `${formatMYRFromSen(s.feePerItemSen)} / ${perItem} × ${s.itemCount ?? 0}`
      : s.feeType === "fixed" ? t("ui.settlement.feeFixed")
      : `${Number((s.platformRate * 100).toFixed(2))}%`;
    return s.feeSource === "event" ? `${t("ui.settlement.eventFee")} · ${base}` : base;
  };

  return (
    <section className="overflow-hidden rounded-2xl border border-border bg-card shadow-none">
      <div className="flex items-center gap-2.5 border-b border-[#F1F3F7] px-5 py-4 dark:border-border sm:px-6">
        <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-muted text-primary dark:bg-secondary dark:text-foreground">
          <BillListIcon size={16} />
        </span>
        <div>
          <h2 className="text-sm font-bold text-foreground">{t("ui.settlement.title")}</h2>
          <p className="mt-0.5 text-xs text-muted-foreground">{t("ui.settlement.description")}</p>
        </div>
      </div>

      {data.fee && (
        <div className="border-b border-[#F1F3F7] px-5 py-4 text-sm dark:border-border sm:px-6">
          <p className="text-xs font-medium text-muted-foreground">{t("ui.settlement.yourFee")}</p>
          <p className="mt-1 font-bold text-foreground">
            {data.fee.tier.name} · {feeLabel(data.fee.tier, (sen) => formatMYRFromSen(sen), perItem)}
          </p>
          <p className="mt-1 text-xs text-muted-foreground">
            {t("ui.settlement.tierSales", { amount: formatMYRFromSen(data.fee.salesSen) })}
            {" "}
            {data.fee.pinned
              ? t("ui.settlement.tierPinned")
              : data.fee.next
                ? t("ui.settlement.tierNext", { amount: formatMYRFromSen(Math.max(0, data.fee.next.minSalesSen - data.fee.salesSen)), tier: data.fee.next.name })
                : t("ui.settlement.tierTop")}
          </p>
          <p className="mt-1 text-xs text-muted-foreground">{t("ui.settlement.feeRules")}</p>
        </div>
      )}

      {data.settlements.length > 0 && <>
      <div className="grid grid-cols-1 sm:grid-cols-3">
        <div className="px-5 py-4 sm:px-6 sm:py-5">
          <p className="text-xs font-medium text-muted-foreground">{t("ui.settlement.pending")}</p>
          <p className="mt-1.5 text-2xl font-bold leading-none tracking-[-0.025em] tabular-nums text-foreground sm:text-[1.625rem]">{formatMYRFromSen(data.totals.pendingSen)}</p>
        </div>
        <div className="relative border-t border-[#F1F3F7] px-5 py-4 dark:border-border sm:border-t-0 sm:px-6 sm:py-5 sm:before:pointer-events-none sm:before:absolute sm:before:inset-y-4 sm:before:left-0 sm:before:w-px sm:before:bg-[#F1F3F7] sm:before:content-[''] dark:sm:before:bg-border">
          <p className="text-xs font-medium text-muted-foreground">{t("ui.settlement.cleared")}</p>
          <p className="mt-1.5 text-2xl font-bold leading-none tracking-[-0.025em] tabular-nums text-foreground sm:text-[1.625rem]">{formatMYRFromSen(data.totals.clearedSen)}</p>
        </div>
        <div className="relative border-t border-[#F1F3F7] px-5 py-4 dark:border-border sm:border-t-0 sm:px-6 sm:py-5 sm:before:pointer-events-none sm:before:absolute sm:before:inset-y-4 sm:before:left-0 sm:before:w-px sm:before:bg-[#F1F3F7] sm:before:content-[''] dark:sm:before:bg-border">
          <p className="text-xs font-medium text-muted-foreground">{t("ui.settlement.lifetimeFees")}</p>
          <p className="mt-1.5 text-2xl font-bold leading-none tracking-[-0.025em] tabular-nums text-foreground sm:text-[1.625rem]">{formatMYRFromSen(data.totals.lifetimePlatformFeesSen)}</p>
        </div>
      </div>

      <div className="overflow-x-auto border-t border-border">
        <table className="w-full min-w-[560px] text-left">
          <thead className="border-b border-border bg-muted text-[11px] font-semibold uppercase tracking-[0.06em] text-muted-foreground dark:bg-muted/50">
            <tr>
              <th className="px-5 py-3">{t("ui.settlement.orderColumn")}</th>
              <th className="px-5 py-3 text-right">{t("ui.settlement.grossColumn")}</th>
              <th className="px-5 py-3 text-right">{t("ui.settlement.feeColumn")}</th>
              <th className="px-5 py-3 text-right">{t("ui.settlement.netColumn")}</th>
              <th className="px-5 py-3">{t("ui.settlement.statusColumn")}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {data.settlements.map((s) => {
              const statusLine = s.isSimulated ? t("ui.settlement.simulated") :
                s.status === "confirmed"
                  ? t("ui.settlement.statusCleared")
                  : s.status === "reversed"
                    ? t("ui.settlement.statusReversed")
                    : s.clearsInDays === 0
                      ? t("ui.settlement.clearsToday")
                      : t("ui.settlement.clearsInDays", { count: s.clearsInDays ?? 0 });
              return (
                <tr key={s.id} className={`transition-colors hover:bg-muted/60 dark:hover:bg-secondary/40 ${s.status === "reversed" ? "text-muted-foreground" : ""}`}>
                  <td className="px-5 py-3 text-xs text-muted-foreground">
                    <span className="whitespace-nowrap font-mono">{s.orderDisplayId ?? s.orderId.slice(0, 8)}</span>
                    <span className="ml-2 text-[11px]">{feeBasis(s)}</span>
                    {s.payoutFloorApplied && <span className="ml-2 text-[11px]">{t("ui.settlement.floorApplied")}</span>}
                  </td>
                  <td className="whitespace-nowrap px-5 py-3 text-right tabular-nums font-[family-name:var(--font-mono)] text-sm">{formatMYRFromSen(s.grossSen)}</td>
                  <td className="whitespace-nowrap px-5 py-3 text-right tabular-nums font-[family-name:var(--font-mono)] text-sm text-muted-foreground">−{formatMYRFromSen(s.platformFeeSen)}</td>
                  <td className={`whitespace-nowrap px-5 py-3 text-right font-bold tabular-nums font-[family-name:var(--font-mono)] text-sm ${s.status === "reversed" ? "line-through" : "text-foreground"}`}>{formatMYRFromSen(s.vendorNetSen)}</td>
                  <td className="whitespace-nowrap px-5 py-3 text-xs text-muted-foreground">{statusLine}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      </>}
    </section>
  );
}
