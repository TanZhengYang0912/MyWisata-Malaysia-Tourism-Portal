"use client";

// P4 — Member 4: shares -> clicks -> bookings funnel. CLAUDE-FUNNEL-AI.md Part 1.
// Shared between /customer/affiliate (one user) and /admin/affiliate
// (platform-wide) — same shape, same honesty rules either way.

import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { useTranslation } from "react-i18next";
import type { Funnel } from "@/lib/affiliate/funnel";

function pct(rate: number | null): string {
  return rate === null ? "—" : `${(rate * 100).toFixed(rate * 100 >= 10 ? 0 : 1)}%`;
}

const PLATFORM_KEY: Record<string, string> = {
  native: "affiliate.platforms.shareSheet",
  copy_link: "affiliate.platforms.copiedLink",
  unknown: "affiliate.platforms.unknown",
};

function humanizePlatform(platform: string): string {
  return platform
    .split(/[_-]+/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

interface AffiliateFunnelSectionProps {
  funnel: Funnel;
  /** "Bookings" on the user dashboard, "Conversions" platform-wide — same data, different framing. */
  conversionLabel?: string;
}

export function AffiliateFunnelSection({ funnel, conversionLabel = "Bookings" }: AffiliateFunnelSectionProps) {
  const { t } = useTranslation("vendor");
  const resolvedConversionLabel = conversionLabel === "Conversions"
    ? t("affiliate.conversions")
    : conversionLabel === "Bookings"
      ? t("affiliate.bookings")
      : conversionLabel;
  const platformLabel = (platform: string) =>
    PLATFORM_KEY[platform] ? t(PLATFORM_KEY[platform]) : humanizePlatform(platform);
  if (funnel.shares === 0) {
    return <p className="py-8 text-center text-sm text-muted-foreground">{t('affiliate.funnelEmpty')}</p>;
  }

  const chartData = [
    { stage: t('affiliate.shares'), value: funnel.shares },
    { stage: t('affiliate.clicks'), value: funnel.clicks },
    { stage: resolvedConversionLabel, value: funnel.conversions },
  ];

  return (
    <div className="space-y-5">
      <div className="grid grid-cols-3 divide-x divide-slate-100 rounded-xl border border-slate-100 bg-slate-50/50 py-3 dark:divide-border dark:border-border dark:bg-muted/25">
        <div className="px-3 text-center">
          <p className="text-xl font-bold text-foreground tabular-nums sm:text-2xl">{funnel.shares}</p>
          <p className="mt-0.5 text-xs font-medium text-muted-foreground">{t("affiliate.shares")}</p>
        </div>
        <div className="px-3 text-center">
          <p className="text-xl font-bold text-foreground tabular-nums sm:text-2xl">{funnel.clicks}</p>
          <p className="mt-0.5 text-xs font-medium text-muted-foreground">{t("affiliate.clicks")}</p>
          <p className="mt-1 inline-flex rounded-full bg-primary/[0.08] px-2 py-0.5 text-[11px] font-semibold tabular-nums text-primary">{pct(funnel.shareToClickRate)}</p>
        </div>
        <div className="px-3 text-center">
          <p className="text-xl font-bold text-foreground tabular-nums sm:text-2xl">{funnel.conversions}</p>
          <p className="mt-0.5 text-xs font-medium text-muted-foreground">{resolvedConversionLabel}</p>
          <p className="mt-1 inline-flex rounded-full bg-primary/[0.08] px-2 py-0.5 text-[11px] font-semibold tabular-nums text-primary">{pct(funnel.clickToConversionRate)}</p>
        </div>
      </div>

      <ResponsiveContainer width="100%" height={160}>
        <BarChart data={chartData} margin={{ top: 8, right: 12, left: -12, bottom: 0 }} barSize={44} maxBarSize={56}>
          <CartesianGrid stroke="var(--border)" strokeDasharray="3 3" strokeOpacity={0.6} vertical={false} />
          <XAxis dataKey="stage" axisLine={false} tickLine={false} tick={{ fill: "var(--muted-foreground)", fontSize: 12 }} />
          <YAxis allowDecimals={false} axisLine={false} tickLine={false} tick={{ fill: "var(--muted-foreground)", fontSize: 11 }} />
          <Tooltip
            cursor={{ fill: "rgba(15, 23, 42, 0.04)" }}
            contentStyle={{
              borderRadius: "12px",
              border: "1px solid var(--border)",
              backgroundColor: "var(--card)",
              fontSize: "12px",
              boxShadow: "0 8px 24px rgba(15, 23, 42, 0.08)",
            }}
          />
          <Bar dataKey="value" fill="var(--primary)" radius={[8, 8, 0, 0]} />
        </BarChart>
      </ResponsiveContainer>

      {funnel.byPlatform.length > 0 && (
        <div className="overflow-hidden rounded-xl border border-slate-200/80 dark:border-border">
          <table className="w-full text-xs">
            <thead className="bg-slate-50/80 text-muted-foreground dark:bg-muted/60">
              <tr>
                <th className="px-3.5 py-2.5 text-left font-medium">{t('affiliate.platform')}</th>
                <th className="px-3.5 py-2.5 text-right font-medium">{t('affiliate.shares')}</th>
                <th className="px-3.5 py-2.5 text-right font-medium">{t('affiliate.clicks')}</th>
                <th className="px-3.5 py-2.5 text-right font-medium">{resolvedConversionLabel}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-border">
              {funnel.byPlatform.map((row) => (
                <tr key={row.platform} className="transition-colors hover:bg-slate-50/60 dark:hover:bg-muted/30">
                  <td className="px-3.5 py-2.5 font-medium text-foreground">{platformLabel(row.platform)}</td>
                  <td className="px-3.5 py-2.5 text-right tabular-nums text-foreground">{row.shares}</td>
                  <td className="px-3.5 py-2.5 text-right tabular-nums text-foreground">{row.clicks ?? "—"}</td>
                  <td className="px-3.5 py-2.5 text-right tabular-nums text-foreground">{row.conversions ?? "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {!funnel.sourceTrackingActive && (
            <p className="border-t border-slate-100 bg-slate-50/60 px-3.5 py-2.5 text-[11px] leading-relaxed text-muted-foreground dark:border-border dark:bg-muted/40">
              {t("affiliate.trackingNotice", { conversion: resolvedConversionLabel.toLowerCase() })}
            </p>
          )}
        </div>
      )}
    </div>
  );
}
