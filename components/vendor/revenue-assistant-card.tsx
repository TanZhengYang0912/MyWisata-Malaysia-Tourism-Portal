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
import { getMalaysiaTodayDate } from "@/lib/datetime/malaysia";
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
  /** Malaysia calendar day; suggestions from an earlier day are fetched again. */
  savedOn?: string;
}

// en/ms/zh-CN, matching the server's ChatLanguage enum used to phrase actions.
const LOCALE_TO_LANG: Record<AppLocale, "en" | "bm" | "zh"> = { en: "en", ms: "bm", "zh-CN": "zh" };

function storageKey(userId: string, shop: string, lang: string): string {
  return `mw_vendor_revenue_assistant_v4_${userId}_${shop}_${lang}`;
}

function readCached(userId: string, shop: string, lang: string): CachedResult | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(storageKey(userId, shop, lang));
    const saved = raw ? (JSON.parse(raw) as CachedResult) : null;
    return saved?.savedOn === getMalaysiaTodayDate() ? saved : null;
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
  const { currentUser, activeWorkspaceKey } = useAuth();
  const { i18n } = useTranslation("vendor");
  const locale = isAppLocale(i18n.resolvedLanguage) ? i18n.resolvedLanguage : DEFAULT_LOCALE;
  const lang = LOCALE_TO_LANG[locale];
  const userId = currentUser?.id ?? "anon";
  const shop = activeWorkspaceKey ?? "none";
  // Remounts when the account, shop or language changes, so the saved text always matches all three.
  return <RevenueAssistantContent key={`${userId}:${shop}:${lang}`} userId={userId} shop={shop} lang={lang} />;
}

function RevenueAssistantContent({ userId, shop, lang }: { userId: string; shop: string; lang: "en" | "bm" | "zh" }) {
  const { t } = useTranslation("vendor");
  const [cached, setCached] = useState<CachedResult | null>(() => readCached(userId, shop, lang));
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
      const result = { ...body.data, savedOn: getMalaysiaTodayDate() };
      setCached(result);
      if (typeof window !== "undefined") {
        window.localStorage.setItem(storageKey(userId, shop, lang), JSON.stringify(result));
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
      <div className="flex flex-col gap-3 pb-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-2.5">
          <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-primary/[0.08] text-primary shadow-[inset_0_1px_0_rgba(255,255,255,0.7)] dark:bg-primary/20 dark:text-secondary-foreground dark:shadow-none" aria-hidden="true">
            <StarsMinimalisticIcon size={17} />
          </span>
          <h2 className={DASHBOARD_SECTION_TITLE}>{t("ui.revenueAssistant.title")}</h2>
        </div>
        <button
          type="button"
          onClick={generate}
          disabled={loading}
          aria-busy={loading}
          className="vp-btn-secondary group inline-flex min-h-8 shrink-0 cursor-pointer items-center justify-center self-start px-3.5 py-1.5 text-xs font-medium outline-none disabled:cursor-not-allowed disabled:opacity-70 sm:self-auto"
        >
          <span className="inline-grid items-center justify-items-center">
            <span
              className={`col-start-1 row-start-1 inline-flex items-center gap-1.5 transition-opacity duration-150 ${loading ? "opacity-0" : "opacity-100"}`}
              aria-hidden={loading}
            >
              <RefreshIcon size={14} className="vp-ico-spin" aria-hidden="true" />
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

      <div className="pt-2">
        {error && !cached && <p className="text-sm text-destructive">{error}</p>}
        {!error && !cached && loading && <p className="text-sm text-muted-foreground">{t("ui.revenueAssistant.generatingActions")}</p>}
        {cached && (
          <div>
            {hasActions ? (
              <ul className="space-y-1">
                {cached.actions.map((action, index) => {
                  const destination = actionDestination(action);
                  return (
                    <li
                      key={`${action.productId ?? "action"}-${index}`}
                      className="vp-row-interactive -mx-2.5 flex flex-col gap-3 rounded-2xl px-3 py-3 sm:flex-row sm:items-center sm:justify-between"
                    >
                      <p className="text-sm leading-relaxed text-foreground">{action.message}</p>
                      <Link
                        href={destination.href}
                        className="vp-btn-secondary group inline-flex min-h-8 shrink-0 items-center gap-1.5 self-start px-3.5 py-1 text-xs font-medium outline-none sm:self-center"
                      >
                        {t(destination.labelKey)}
                        <ArrowRightIcon size={13} className="vp-ico-arrow-r" aria-hidden="true" />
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
