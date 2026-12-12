"use client";

// P4 — Member 4: AI Vendor Revenue Assistant card. CLAUDE-VENDOR-REVENUE-ASSISTANT.md Part 5.
// Mirrors components/shared/affiliate-insight-card.tsx / affiliate-copilot-card.tsx's
// cache-in-localStorage + auto-generate-once pattern. No capability gate here
// (unlike the customer-facing cards) — by the time this renders, the vendor
// dashboard page itself has already redirected any non-vendor to /login, and
// the API route independently re-checks vendor scope server-side anyway.

import Link from "next/link";
import { useEffect, useState } from "react";
import { ArrowRightIcon } from "@solar-icons/react/linear/arrow-right";
import { RefreshIcon } from "@solar-icons/react/linear/refresh";
import { StarsMinimalisticIcon } from "@solar-icons/react/linear/stars-minimalistic";
import { useTranslation } from "react-i18next";
import { useAuth } from "@/components/providers/auth";
import { DASHBOARD_CARD, DASHBOARD_SECTION_TITLE } from "@/components/vendor/dashboard-styles";
import { DEFAULT_LOCALE, isAppLocale, type AppLocale } from "@/lib/i18n/locale";

type VendorRevenueMode = "llm" | "rule-based" | "no-data";

interface VendorRevenueAction {
  kind: "incomplete_listing" | "promo_timing" | "quality_attention";
  message: string;
  productId?: string;
  productName?: string;
}

interface CachedResult {
  actions: VendorRevenueAction[];
  mode: VendorRevenueMode;
}

// en/ms/zh-CN, matching the server's ChatLanguage enum used to phrase actions.
const LOCALE_TO_LANG: Record<AppLocale, "en" | "bm" | "zh"> = { en: "en", ms: "bm", "zh-CN": "zh" };

function storageKey(userId: string): string {
  return `mw_vendor_revenue_assistant_v2_${userId}`;
}

function readCached(userId: string): CachedResult | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(storageKey(userId));
    return raw ? (JSON.parse(raw) as CachedResult) : null;
  } catch {
    return null;
  }
}

function actionDestination(action: VendorRevenueAction): { href: string; labelKey: string } {
  if (action.kind === "promo_timing") {
    return { href: "/vendor/bookings", labelKey: "ui.revenueAssistant.actions.openBookings" };
  }
  if (action.kind === "quality_attention") {
    return { href: "/vendor/analytics", labelKey: "ui.revenueAssistant.actions.reviewFeedback" };
  }
  return { href: "/vendor/products", labelKey: "ui.revenueAssistant.actions.editListing" };
}

export function VendorRevenueAssistantCard() {
  const { currentUser } = useAuth();
  const { t, i18n } = useTranslation("vendor");
  const locale = isAppLocale(i18n.resolvedLanguage) ? i18n.resolvedLanguage : DEFAULT_LOCALE;
  const lang = LOCALE_TO_LANG[locale];
  const userId = currentUser?.id ?? "anon";
  const [cached, setCached] = useState<CachedResult | null>(() => readCached(userId));
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function generate() {
    if (loading) return;
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/vendor/revenue-assistant?lang=${lang}`);
      const body = (await res.json()) as { data: CachedResult | null; error: { message: string } | null };
      if (!res.ok || !body.data) {
        setError(body.error?.message ?? t("ui.revenueAssistant.generateFailed"));
        return;
      }
      setCached(body.data);
      if (typeof window !== "undefined") {
        window.localStorage.setItem(storageKey(userId), JSON.stringify(body.data));
      }
    } catch {
      setError(t("ui.revenueAssistant.generateFailed"));
    } finally {
      setLoading(false);
    }
  }

  // Auto-generate exactly once, only when there's nothing cached yet.
  useEffect(() => {
    if (!cached && !loading && !error) {
      (async () => {
        await generate();
      })();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userId]);

  const hasActions = Boolean(cached && cached.mode !== "no-data" && cached.actions.length > 0);

  return (
    <section className={`${DASHBOARD_CARD} p-6`}>
      <div className="flex flex-col gap-3 border-b border-border/60 pb-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-2.5">
          <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-secondary/90 text-primary dark:bg-secondary dark:text-secondary-foreground" aria-hidden="true">
            <StarsMinimalisticIcon size={18} />
          </span>
          <h2 className={DASHBOARD_SECTION_TITLE}>{t("ui.revenueAssistant.title")}</h2>
        </div>
        <button
          type="button"
          onClick={generate}
          disabled={loading}
          aria-busy={loading}
          className="group inline-flex min-h-9 shrink-0 cursor-pointer items-center justify-center self-start rounded-full bg-secondary/90 px-4 py-1.5 text-xs font-semibold text-primary shadow-[0_1px_2px_rgba(1,0,102,0.05)] transition-[background-color,box-shadow,transform,opacity] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] hover:-translate-y-[0.5px] hover:bg-secondary hover:shadow-[0_6px_16px_-6px_rgba(1,0,102,0.22)] active:translate-y-0 active:scale-[0.96] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-card disabled:cursor-not-allowed disabled:opacity-70 motion-reduce:transform-none dark:bg-secondary dark:text-secondary-foreground dark:hover:bg-primary/25 dark:shadow-none sm:self-auto"
        >
          <span className="inline-grid items-center justify-items-center">
            <span
              className={`col-start-1 row-start-1 inline-flex items-center gap-1.5 transition-opacity duration-150 ${loading ? "opacity-0" : "opacity-100"}`}
              aria-hidden={loading}
            >
              <RefreshIcon size={14} className="transition-transform duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] group-hover:rotate-90 motion-reduce:transform-none" aria-hidden="true" />
              <span>{t("ui.revenueAssistant.regenerate")}</span>
            </span>
            <span
              className={`col-start-1 row-start-1 inline-flex items-center gap-1.5 transition-opacity duration-150 ${loading ? "opacity-100" : "opacity-0"}`}
              aria-hidden={!loading}
            >
              <RefreshIcon size={14} className={loading ? "animate-spin motion-reduce:animate-none" : ""} aria-hidden="true" />
              <span>{t("ui.revenueAssistant.generating")}</span>
            </span>
          </span>
        </button>
      </div>

      <div className="pt-4">
        {error && !cached && <p className="text-sm text-destructive">{error}</p>}
        {!error && !cached && loading && <p className="text-sm text-muted-foreground">{t("ui.revenueAssistant.generatingActions")}</p>}
        {cached && (
          <div>
            {hasActions ? (
              <ul className="divide-y divide-border/60">
                {cached.actions.map((action, index) => {
                  const destination = actionDestination(action);
                  return (
                    <li
                      key={`${action.productId ?? "action"}-${index}`}
                      className="-mx-2 flex flex-col gap-3 rounded-2xl px-3 py-3.5 transition-colors duration-150 first:pt-2 last:pb-1 hover:bg-muted/45 sm:flex-row sm:items-center sm:justify-between"
                    >
                      <p className="text-sm leading-relaxed text-foreground">{action.message}</p>
                      <Link
                        href={destination.href}
                        className="group inline-flex min-h-8 shrink-0 items-center gap-1.5 self-start rounded-full bg-secondary/75 px-3.5 py-1 text-xs font-semibold text-primary transition-[background-color,transform,box-shadow] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] hover:bg-secondary hover:shadow-[0_4px_12px_-6px_rgba(1,0,102,0.22)] active:scale-[0.96] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-card motion-reduce:transform-none dark:bg-secondary dark:text-secondary-foreground sm:self-center"
                      >
                        {t(destination.labelKey)}
                        <ArrowRightIcon size={13} className="transition-transform duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] group-hover:translate-x-0.5 motion-reduce:transform-none" aria-hidden="true" />
                      </Link>
                    </li>
                  );
                })}
              </ul>
            ) : (
              <p className="text-sm text-muted-foreground">{t("ui.revenueAssistant.noData")}</p>
            )}
          </div>
        )}
      </div>
    </section>
  );
}
