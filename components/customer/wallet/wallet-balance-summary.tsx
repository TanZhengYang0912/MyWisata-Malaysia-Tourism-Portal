"use client";

import { ArrowDownCircle, ArrowUpCircle } from "lucide-react";
import { useTranslation } from "react-i18next";
import { formatMYR } from "@/lib/i18n/format";

export type WalletBuckets = {
  topup: number;
  earnings: number;
  pendingEarnings: number;
  reservedEarnings: number;
  withdrawnEarnings: number;
};

export function WalletBalanceSummary({ buckets, onTopUp, onWithdraw, withdrawalsPaused = false }: {
  buckets: WalletBuckets | null;
  onTopUp: () => void;
  onWithdraw: () => void;
  /** Their shop is suspended. */
  withdrawalsPaused?: boolean;
}) {
  const { t } = useTranslation("customer");
  const totalBalance = (buckets?.topup ?? 0) + (buckets?.earnings ?? 0);
  const values = [
    ["ui.wallet.topupBalance", buckets?.topup],
    ["ui.wallet.earningsBalance", buckets?.earnings],
    ["ui.wallet.pendingRewards", buckets?.pendingEarnings],
    ["ui.wallet.reservedWithdrawals", buckets?.reservedEarnings],
    ["ui.wallet.withdrawnEarnings", buckets?.withdrawnEarnings],
  ] as const;

  return <section className="mb-8 rounded-2xl bg-gradient-to-br from-[#010066] to-[#1D2A8A] p-6 text-white shadow-[0_18px_40px_rgba(1,0,102,0.16)] sm:p-7">
    <p className="mb-1 text-sm opacity-75">{t("ui.checkout.total")}</p>
    <p className="font-sans text-4xl font-bold">{buckets === null ? "—" : formatMYR(totalBalance)}</p>
    <div className="mt-4 grid gap-4 sm:grid-cols-3 lg:grid-cols-5">
      {values.map(([label, amount]) => <div key={label} className="min-h-[64px] rounded-xl bg-white/10 dark:bg-card/10 px-4 py-2"><p className="text-xs opacity-60">{t(label)}</p><p className="mt-0.5 font-sans text-sm font-bold">{amount == null ? "—" : formatMYR(amount)}</p>{label === "ui.wallet.pendingRewards" && <p className="mt-1 text-[10px] leading-snug opacity-60">{t("ui.wallet.pendingRewardsHint")}</p>}</div>)}
    </div>
    <div className="mt-6 flex gap-4">
      <button type="button" onClick={onTopUp} className="flex items-center gap-2 rounded-xl bg-white/20 dark:bg-card/20 px-4 py-2 text-sm font-semibold transition hover:bg-white/30 dark:hover:bg-card/30"><ArrowUpCircle size={16} />{t("ui.wallet.topUp")}</button>
      <button type="button" onClick={onWithdraw} disabled={withdrawalsPaused} className="flex items-center gap-2 rounded-xl bg-white/20 dark:bg-card/20 px-4 py-2 text-sm font-semibold transition hover:bg-white/30 dark:hover:bg-card/30 disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:bg-white/20"><ArrowDownCircle size={16} />{t("ui.wallet.withdraw")}</button>
    </div>
    {withdrawalsPaused && <p role="status" className="mt-3 text-sm">{t("ui.wallet.withdrawalsPaused")}</p>}
  </section>;
}
