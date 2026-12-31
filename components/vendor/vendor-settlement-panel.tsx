"use client";

// P4 — vendor order settlement breakdown, shown on /vendor/wallet. Reporting
// only — reads GET /api/vendor/settlements (which reads order_settlements); the
// money movement is DB-owned (migration 20260911000000).

import { useCallback, useEffect, useRef, useState } from "react";
import { BillListIcon } from "@solar-icons/react/linear/bill-list";
import { useTranslation } from "react-i18next";
import { formatMYRFromSen } from "@/lib/i18n/format";
import type { VendorSettlementRow, VendorSettlements } from "@/lib/vendor/settlement";
import { feeLabel } from "@/lib/vendor/fee-tiers";
import { Button } from "@/components/ui/button";
import { VendorMobileRecordCard } from "@/components/vendor/mobile-record-card";

const SETTLEMENT_LOAD_TIMEOUT_MS = 8_000;

export function VendorSettlementPanel() {
  const { t } = useTranslation("vendor");
  const { t: tCommon } = useTranslation("common");
  const [data, setData] = useState<VendorSettlements | null>(null);
  const [hasFailed, setHasFailed] = useState(false);
  const isActiveRef = useRef(true);
  const loadEpochRef = useRef(0);

  useEffect(() => {
    isActiveRef.current = true;
    return () => {
      isActiveRef.current = false;
    };
  }, []);

  const load = useCallback(async () => {
    const requestEpoch = ++loadEpochRef.current;
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), SETTLEMENT_LOAD_TIMEOUT_MS);
    try {
      const res = await fetch("/api/vendor/settlements", { cache: "no-store", signal: controller.signal });
      const body = (await res.json().catch(() => ({}))) as { data?: VendorSettlements | null };
      if (!isActiveRef.current || requestEpoch !== loadEpochRef.current) return;
      setData(res.ok ? body.data ?? null : null);
      setHasFailed(!res.ok);
    } catch {
      if (!isActiveRef.current || requestEpoch !== loadEpochRef.current) return;
      setHasFailed(true);
    } finally {
      window.clearTimeout(timer);
    }
  }, []);

  useEffect(() => {
    void Promise.resolve().then(load);
  }, [load]);

  if (hasFailed) {
    return (
      <section role="alert" className="vp-stage-tint flex flex-wrap items-center justify-between gap-3 rounded-[22px] p-4 sm:p-6">
        <p className="text-sm text-foreground">{t("ui.settlement.loadFailed")}</p>
        <Button type="button" variant="outline" size="sm" className="rounded-full max-lg:min-h-11" onClick={() => void load()}>
          {tCommon("appShell.error.retry")}
        </Button>
      </section>
    );
  }
  if (!data) return null;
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
    <section className="vp-stage-tint overflow-hidden rounded-[22px] p-4 sm:p-6">
      <div className="flex items-center gap-2.5 pb-4">
        <span className="flex size-8 shrink-0 items-center justify-center rounded-xl bg-primary/[0.08] text-primary dark:bg-primary/20 dark:text-secondary-foreground">
          <BillListIcon size={16} />
        </span>
        <div>
          <h2 className="text-[1.0625rem] font-semibold tracking-[-0.018em] text-foreground">{t("ui.settlement.title")}</h2>
          <p className="mt-0.5 text-xs text-muted-foreground">{t("ui.settlement.description")}</p>
        </div>
      </div>

      {data.fee && (
        <div className="pb-5 text-sm">
          <p className="text-xs font-medium text-muted-foreground">{t("ui.settlement.yourFee")}</p>
          <p className="mt-1 font-semibold text-foreground">
            {data.fee.tier.name} · {feeLabel(data.fee.tier, (sen) => formatMYRFromSen(sen), perItem)}
          </p>
          {!data.fee.pinned && data.fee.next && data.fee.next.minSalesSen > 0 && (
            <div className="vp-progress-rail mt-2.5 max-w-md" aria-hidden="true">
              <div
                className="h-full rounded-full bg-primary transition-[width] duration-300"
                style={{ width: `${Math.min(100, Math.max(4, Math.round((data.fee.salesSen / data.fee.next.minSalesSen) * 100)))}%` }}
              />
            </div>
          )}
          <p className="mt-1.5 text-xs text-muted-foreground">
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
      <div className="grid grid-cols-1 gap-4 pb-5 sm:grid-cols-3 sm:gap-6">
        <div>
          <p className="text-xs font-medium text-muted-foreground">{t("ui.settlement.pending")}</p>
          <p className="mt-1.5 text-[1.5rem] font-semibold leading-none tracking-[-0.03em] tabular-nums text-foreground">{formatMYRFromSen(data.totals.pendingSen)}</p>
        </div>
        <div>
          <p className="text-xs font-medium text-muted-foreground">{t("ui.settlement.cleared")}</p>
          <p className="mt-1.5 text-[1.5rem] font-semibold leading-none tracking-[-0.03em] tabular-nums text-foreground">{formatMYRFromSen(data.totals.clearedSen)}</p>
        </div>
        <div>
          <p className="text-xs font-medium text-muted-foreground">{t("ui.settlement.lifetimeFees")}</p>
          <p className="mt-1.5 text-[1.5rem] font-semibold leading-none tracking-[-0.03em] tabular-nums text-foreground">{formatMYRFromSen(data.totals.lifetimePlatformFeesSen)}</p>
        </div>
      </div>

      <div data-mobile-settlement-list className="grid gap-3 border-t border-border/60 pt-4 sm:grid-cols-2 xl:hidden">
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
            <VendorMobileRecordCard
              key={s.id}
              header={
                <div className="flex min-w-0 flex-1 items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="truncate font-mono text-sm font-semibold tabular-nums text-foreground">
                      {s.orderDisplayId ?? s.orderId.slice(0, 8)}
                    </p>
                    <p className="mt-0.5 break-words text-[11px] text-muted-foreground">
                      {feeBasis(s)}{s.payoutFloorApplied ? ` · ${t("ui.settlement.floorApplied")}` : ""}
                    </p>
                  </div>
                  <span className="shrink-0 rounded-full bg-secondary/80 px-2.5 py-0.5 text-[11px] font-medium text-foreground/75">
                    {statusLine}
                  </span>
                </div>
              }
            >
              <dl className="grid grid-cols-3 gap-2 rounded-xl bg-[var(--vp-soft,#f3f4f6)] px-3 py-2.5 text-xs dark:bg-white/[0.04]">
                <div className="min-w-0">
                  <dt className="text-[11px] text-foreground/75">{t("ui.settlement.grossColumn")}</dt>
                  <dd className="mt-0.5 truncate font-medium tabular-nums text-foreground">{formatMYRFromSen(s.grossSen)}</dd>
                </div>
                <div className="min-w-0">
                  <dt className="text-[11px] text-foreground/75">{t("ui.settlement.feeColumn")}</dt>
                  <dd className="mt-0.5 truncate tabular-nums text-foreground/75">−{formatMYRFromSen(s.platformFeeSen)}</dd>
                </div>
                <div className="min-w-0 text-right">
                  <dt className="text-[11px] text-foreground/75">{t("ui.settlement.netColumn")}</dt>
                  <dd className={`mt-0.5 truncate font-semibold tabular-nums ${s.status === "reversed" ? "line-through text-foreground/75" : "text-foreground"}`}>{formatMYRFromSen(s.vendorNetSen)}</dd>
                </div>
              </dl>
            </VendorMobileRecordCard>
          );
        })}
      </div>
      <div className="hidden overflow-x-auto border-t border-border/60 pt-2 xl:block">
        <table className="w-full min-w-[500px] text-left">
          <thead className="border-b border-border/60 bg-transparent text-[12px] font-medium text-muted-foreground">
            <tr>
              <th className="py-2.5 pr-2.5 font-medium">{t("ui.settlement.orderColumn")}</th>
              <th className="px-2.5 py-2.5 text-right font-medium">{t("ui.settlement.grossColumn")}</th>
              <th className="px-2.5 py-2.5 text-right font-medium">{t("ui.settlement.feeColumn")}</th>
              <th className="px-2.5 py-2.5 text-right font-medium">{t("ui.settlement.netColumn")}</th>
              <th className="py-2.5 pl-2.5 font-medium">{t("ui.settlement.statusColumn")}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border/50">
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
                <tr key={s.id} className={`vp-row-interactive ${s.status === "reversed" ? "text-muted-foreground" : ""}`}>
                  <td className="py-3 pr-2.5 text-xs text-muted-foreground">
                    <span className="whitespace-nowrap font-medium tabular-nums text-foreground">{s.orderDisplayId ?? s.orderId.slice(0, 8)}</span>
                    <span className="ml-2 text-[11px]">{feeBasis(s)}</span>
                    {s.payoutFloorApplied && <span className="ml-2 text-[11px]">{t("ui.settlement.floorApplied")}</span>}
                  </td>
                  <td className="whitespace-nowrap px-2.5 py-3 text-right tabular-nums text-sm">{formatMYRFromSen(s.grossSen)}</td>
                  <td className="whitespace-nowrap px-2.5 py-3 text-right tabular-nums text-sm text-muted-foreground">−{formatMYRFromSen(s.platformFeeSen)}</td>
                  <td className={`whitespace-nowrap px-2.5 py-3 text-right font-semibold tabular-nums text-sm ${s.status === "reversed" ? "line-through" : "text-foreground"}`}>{formatMYRFromSen(s.vendorNetSen)}</td>
                  <td className="py-3 pl-2.5 text-xs text-muted-foreground">{statusLine}</td>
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
