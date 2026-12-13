"use client";

// P4 — Member 4: leaderboard rank card. CLAUDE-QUICKWINS.md Item 1.
// "This month" (rolling 30 days) rank by commission earned — see
// lib/affiliate/leaderboard.ts for why the window differs from the
// all-time admin leaderboard while the ranking algorithm doesn't.

import { useEffect, useState } from "react";
import { Trophy } from "lucide-react";
import { useTranslation } from "react-i18next";
import { formatMYR, formatNumber } from "@/lib/i18n/format";
import { DEFAULT_LOCALE, isAppLocale } from "@/lib/i18n/locale";

import { cn } from "@/components/utils";

interface RankData {
  rank: number | null;
  totalAffiliates: number;
  commission: number;
  windowDays: number;
  topPeers: { rank: number; affiliateCode: string; commission: number }[];
}

export function AffiliateRankCard({ className }: { className?: string } = {}) {
  const { t, i18n } = useTranslation("vendor");
  const locale = isAppLocale(i18n.resolvedLanguage) ? i18n.resolvedLanguage : DEFAULT_LOCALE;
  const [rank, setRank] = useState<RankData | null | undefined>(undefined);

  useEffect(() => {
    (async () => {
      try {
        const res = await fetch("/api/affiliate/rank");
        const body = (await res.json()) as { data: RankData | null };
        setRank(res.ok ? (body.data ?? null) : null);
      } catch {
        setRank(null);
      }
    })();
  }, []);

  if (rank === undefined) return null; // loading — avoid a flash of empty state
  if (rank === null) return null; // failed to load — not critical, don't clutter the page with an error

  return (
    <div className={cn("mb-6 flex flex-col rounded-2xl border border-slate-200/80 bg-white p-5 shadow-[0_1px_3px_rgba(15,23,42,0.04)] sm:p-6 dark:border-border dark:bg-card dark:shadow-none", className)}>
      <div className="mb-3 flex items-center gap-2.5">
        <span className="flex size-8 shrink-0 items-center justify-center rounded-xl bg-slate-100 text-primary dark:bg-secondary">
          <Trophy size={15} aria-hidden="true" />
        </span>
        <h3 className="text-sm font-semibold text-foreground">{t("affiliate.rank.title")}</h3>
      </div>

      {rank.rank === null ? (
        <p className="text-sm leading-relaxed text-muted-foreground">{t("affiliate.rank.empty")}</p>
      ) : (
        <div>
          <p className="text-2xl font-bold tracking-tight text-foreground tabular-nums">
            {t("affiliate.rank.position", { rank: formatNumber(rank.rank, locale), total: formatNumber(rank.totalAffiliates, locale) })}
          </p>
          <p className="mt-1 text-xs text-muted-foreground">
            {t("affiliate.rank.earnings", { amount: formatMYR(rank.commission, locale, { minimumFractionDigits: 2 }) })}
          </p>
        </div>
      )}

      {rank.topPeers.length > 0 && (
        <div className="mt-4 border-t border-slate-100 pt-3.5 dark:border-border">
          <p className="mb-2 text-xs font-medium text-muted-foreground">{t("affiliate.rank.topFive")}</p>
          <div className="divide-y divide-slate-100 dark:divide-border">
            {rank.topPeers.map((p) => (
              <div key={p.rank} className="flex items-center justify-between py-1.5 text-xs first:pt-0 last:pb-0">
                <span className="flex items-center gap-2 text-muted-foreground">
                  <span className="w-5 font-medium tabular-nums">#{p.rank}</span>
                  <span className="font-[family-name:var(--font-mono)] font-medium text-foreground">{p.affiliateCode}</span>
                </span>
                <span className="font-medium tabular-nums text-foreground">
                  {formatMYR(p.commission, locale, { minimumFractionDigits: 2 })}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
