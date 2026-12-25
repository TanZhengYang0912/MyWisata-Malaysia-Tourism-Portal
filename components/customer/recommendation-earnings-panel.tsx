"use client";

// P4 — recommendation earnings, shown on both /customer/affiliate and
// /customer/recommendations (and filtered to one recommendation on the
// detail page). Reporting only — reads GET /api/recommendations/earnings,
// which reads recommendation_commissions; no money path involved.

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { Sparkles } from "lucide-react";
import { useTranslation } from "react-i18next";
import { formatMYR, displayDateLocale } from "@/lib/i18n/format";
import type { RecommendationEarnings } from "@/lib/recommendations/earnings";
import { Button } from "@/components/ui/button";
import { Pagination } from "@/components/shared/pagination";

interface Props {
  /** Limit the list to a single recommendation (detail page). */
  recommendationId?: string;
  /** Render a one-line "no earnings yet" note instead of nothing when empty. */
  showEmpty?: boolean;
}

export function RecommendationEarningsPanel({ recommendationId, showEmpty = false }: Props) {
  const { t, i18n } = useTranslation("customer");
  const [dataState, setDataState] = useState<{ recommendationId?: string; data: RecommendationEarnings | null | undefined }>(() => ({ recommendationId, data: undefined }));
  const [cursorState, setCursorState] = useState<{ recommendationId?: string; history: Array<{ createdAt: string; id: string } | null> }>(() => ({ recommendationId, history: [null] }));
  const [loadError, setLoadError] = useState(false);
  const [retryCount, setRetryCount] = useState(0);
  const loadGeneration = useRef(0);
  const cursorHistory = cursorState.recommendationId === recommendationId ? cursorState.history : [null];
  const cursor = cursorHistory[cursorHistory.length - 1] ?? null;
  const data = dataState.recommendationId === recommendationId ? dataState.data : undefined;
  const snapshotCutoffRef = useRef<{ recommendationId?: string; snapshotCutoff: string } | null>(null);

  useEffect(() => {
    const generation = ++loadGeneration.current;
    if (snapshotCutoffRef.current?.recommendationId !== recommendationId) snapshotCutoffRef.current = null;
    (async () => {
      try {
        const params = new URLSearchParams({ pageSize: "10" });
        if (recommendationId) params.set("recommendationId", recommendationId);
        const snapshot = snapshotCutoffRef.current;
        if (snapshot && snapshot.recommendationId === recommendationId) params.set("snapshotCutoff", snapshot.snapshotCutoff);
        if (cursor) {
          params.set("beforeCreatedAt", cursor.createdAt);
          params.set("beforeId", cursor.id);
        }
        const res = await fetch(`/api/recommendations/earnings?${params.toString()}`);
        if (!res.ok) throw new Error("earnings_load_failed");
        const body = (await res.json()) as { data: RecommendationEarnings | null };
        if (generation !== loadGeneration.current) return;
        setDataState({ recommendationId, data: res.ok ? body.data ?? null : null });
        setLoadError(false);
        if (res.ok && body.data) snapshotCutoffRef.current = { recommendationId, snapshotCutoff: body.data.snapshotCutoff };
      } catch {
        if (generation === loadGeneration.current) setLoadError(true);
      }
    })();
    return () => { loadGeneration.current += 1; };
  }, [recommendationId, cursor, retryCount]);

  if (loadError) {
    return (
      <div role="alert" className="mb-6 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-destructive/25 bg-white px-5 py-4 text-sm dark:bg-card">
        <p className="text-destructive">{t("ui.recommendationEarnings.loadError")}</p>
        <Button size="sm" variant="outline" onClick={() => setRetryCount((count) => count + 1)}>
          {t("ui.actions.retry")}
        </Button>
      </div>
    );
  }
  if (data === undefined || data === null) return null;

  const commissions = data.commissions;

  if (commissions.length === 0) {
    if (!showEmpty) return null;
    return (
      <div className="mb-5 flex items-center gap-2.5 rounded-xl border border-slate-200/80 bg-white/85 px-4 py-3 text-sm text-muted-foreground dark:border-border dark:bg-card/85">
        <Sparkles size={15} className="shrink-0 text-primary/70" aria-hidden="true" />
        <p className="leading-relaxed">{t("ui.recommendationEarnings.empty")}</p>
      </div>
    );
  }

  const scoped = recommendationId;
  const pending = data.totals.pending;
  const lifetime = data.totals.lifetimeCleared;

  return (
    <div className="mb-6 overflow-hidden rounded-2xl border border-slate-200/80 bg-white shadow-[0_1px_3px_rgba(15,23,42,0.04)] dark:border-border dark:bg-card dark:shadow-none">
      <div className="flex items-center gap-2.5 border-b border-slate-100 px-5 py-4 dark:border-border">
        <span className="flex size-8 items-center justify-center rounded-xl bg-slate-100 text-primary dark:bg-secondary">
          <Sparkles size={15} aria-hidden="true" />
        </span>
        <h2 className="text-sm font-semibold text-foreground">{t("ui.recommendationEarnings.title")}</h2>
      </div>

      <div className="grid grid-cols-2 divide-x divide-slate-100 sm:grid-cols-3 dark:divide-border">
        <div className="px-5 py-4">
          <p className="text-xs font-medium text-muted-foreground">{t("ui.recommendationEarnings.pending")}</p>
          <p className="mt-1 text-lg font-bold text-foreground tabular-nums">{formatMYR(pending)}</p>
        </div>
        <div className="px-5 py-4">
          <p className="text-xs font-medium text-muted-foreground">{t("ui.recommendationEarnings.lifetime")}</p>
          <p className="mt-1 text-lg font-bold text-foreground tabular-nums">{formatMYR(lifetime)}</p>
        </div>
        {!scoped && (
          <div className="col-span-2 border-t border-slate-100 px-5 py-4 sm:col-span-1 sm:border-t-0 dark:border-border">
            <p className="text-xs font-medium text-muted-foreground">{t("ui.recommendationEarnings.convertedVendors")}</p>
            <p className="mt-1 text-lg font-bold text-foreground tabular-nums">{data.totals.convertedVendors}</p>
          </div>
        )}
      </div>

      <div className="divide-y divide-slate-100 border-t border-slate-100 dark:divide-border dark:border-border">
        {commissions.map((c) => {
          const inactive = c.status === "reversed";
          const statusLine =
            c.status === "confirmed"
              ? t("ui.recommendationEarnings.statusCleared")
              : c.status === "reversed"
                ? t("ui.recommendationEarnings.statusReversed")
                : c.clearsInDays === 0
                  ? t("ui.recommendationEarnings.clearsToday")
                  : t("ui.recommendationEarnings.clearsInDays", { count: c.clearsInDays ?? 0 });
          const label = c.type === "bonus" ? t("ui.recommendationEarnings.bonusLabel") : t("ui.recommendationEarnings.ongoingLabel");
          const name = c.vendorName ?? label;
          return (
            <div key={c.id} className="flex items-center justify-between gap-3 px-5 py-3.5 transition-colors hover:bg-slate-50/60 dark:hover:bg-muted/30">
              <div className="min-w-0">
                {c.recommendationId ? (
                  <Link href={`/customer/recommendations/${c.recommendationId}`} className="break-words whitespace-normal text-sm font-medium text-foreground hover:text-primary hover:underline">
                    {name}
                  </Link>
                ) : (
                  <p className="break-words whitespace-normal text-sm font-medium text-foreground">{name}</p>
                )}
                <p className="mt-0.5 text-xs text-muted-foreground">
                  {label}
                  {c.type === "ongoing" && c.rate !== null && ` · ${(c.rate * 100).toFixed(0)}%`}
                  {" · "}
                  {new Date(c.createdAt).toLocaleDateString(displayDateLocale(i18n?.language))}
                </p>
                <p className="mt-0.5 text-xs text-muted-foreground">{statusLine}</p>
              </div>
              <p className={`shrink-0 text-sm font-semibold tabular-nums ${inactive ? "text-muted-foreground line-through" : "text-foreground"}`}>
                {formatMYR(c.amount)}
              </p>
            </div>
          );
        })}
      </div>
      {data.totalCount > 10 && (
        <div className="border-t border-slate-100 px-5 pb-3 dark:border-border">
          <Pagination
            stepOnly
            ariaLabel={t("ui.recommendationEarnings.title")}
            currentPage={cursorHistory.length}
            totalPages={Math.ceil(data.totalCount / 10)}
            totalItems={data.totalCount}
            pageSize={10}
            onPageChange={(next) => {
              if (next < cursorHistory.length) setCursorState({ recommendationId, history: cursorHistory.slice(0, -1) });
              else if (data.hasMore && data.nextCursor) setCursorState({ recommendationId, history: [...cursorHistory, data.nextCursor] });
            }}
          />
        </div>
      )}
    </div>
  );
}
