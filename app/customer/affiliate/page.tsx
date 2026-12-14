"use client";

import { useTranslation } from "react-i18next";
// P4 — Member 4: user affiliate dashboard. See CLAUDE.md Step 6, rebuilt per
// CLAUDE-FIXES.md Fix 3. Now reachable from the main customer nav
// (app/customer/layout.tsx's "Earn & Share" entry) — Fix 3a.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useVisibleReviewRefresh } from "@/hooks/use-visible-review-refresh";
import Link from "next/link";
import { Copy, Gift, Link2, Megaphone, Share2, Wallet } from "lucide-react";
import { useAuth } from "@/components/providers/auth";
import { sanitizeCampaign } from "@/lib/affiliate/campaign";
import { AffiliateClicksChart } from "@/components/customer/affiliate-clicks-chart";
import { AffiliateFunnelSection } from "@/components/shared/affiliate-funnel";
import { AffiliateInsightCard } from "@/components/shared/affiliate-insight-card";
import { AffiliateCopilotCard } from "@/components/customer/affiliate-copilot-card";
import { AffiliateRankCard } from "@/components/shared/affiliate-rank-card";
import { RecommendationEarningsPanel } from "@/components/customer/recommendation-earnings-panel";
import { AffiliateQrCode } from "@/components/shared/affiliate-qr-code";
import { AffiliateEarningsHistory } from "@/components/customer/affiliate-earnings-history";
import { CustomerPageShell, CustomerPageTitle } from "@/components/customer/customer-page-shell";
import { EmptyState } from "@/components/shared/empty-state";
import { Button } from "@/components/ui/button";
import { useActionFeedback } from "@/components/providers/action-feedback";
import type { AffiliateCampaignStat, AffiliateCommission, AffiliateDailyClicks, AffiliateProductStat } from "@/lib/affiliate/stats";
import type { Funnel } from "@/lib/affiliate/funnel";
import type { TierInfo } from "@/lib/affiliate/tier";
import { formatMYR } from "@/lib/i18n/format";
import { useCustomerCapabilityGate } from "@/components/customer/use-customer-capability-gate";
import { CUSTOMER_CAPABILITY } from "@/lib/auth/customer-capabilities";

interface StatsResponse {
  affiliateCode: string | null;
  affiliateUrl: string | null;
  totals: { clicks: number; referrals: number; pendingEarnings: number; availableToWithdraw: number; totalEarnings: number };
  byProduct: AffiliateProductStat[];
  byCampaign: AffiliateCampaignStat[];
  clicksByDay: AffiliateDailyClicks[];
  commissions: AffiliateCommission[];
  funnel: Funnel;
  tier: TierInfo;
}

type SortKey = "shares" | "clicks" | "referrals" | "earnings";

export default function AffiliateDashboardPage() {
  const { currentUser, capabilities } = useAuth();
  const eligible = capabilities.affiliate_full.allowed || capabilities.affiliate_limited.allowed;
  return <AffiliateDashboardOwner key={`${currentUser?.id ?? 'guest'}:${eligible}`} />;
}

function AffiliateDashboardOwner() {
  const { t: tCustomer } = useTranslation("customer");
  const { currentUser, capabilities, loading: authLoading } = useAuth();
  const gate = useCustomerCapabilityGate();
  const { showFeedback } = useActionFeedback();
  const [stats, setStats] = useState<StatsResponse | null | undefined>(undefined); // undefined = loading
  const [generating, setGenerating] = useState(false);
  const [copied, setCopied] = useState(false);
  const [sortKey, setSortKey] = useState<SortKey>("clicks");
  const [sortDir, setSortDir] = useState<"asc" | "desc">("desc");
  const affiliateEligible = capabilities.affiliate_full.allowed || capabilities.affiliate_limited.allowed;
  const affiliateCapability = capabilities.affiliate_full.allowed
    ? CUSTOMER_CAPABILITY.AFFILIATE_FULL
    : CUSTOMER_CAPABILITY.AFFILIATE_LIMITED;

  // CLAUDE-CAMPAIGN-CLEARING-TRANSLATE.md Feature 1.
  const [campaignInput, setCampaignInput] = useState("");
  const [campaignCopied, setCampaignCopied] = useState(false);
  const alive = useRef(true);
  const linkEpoch = useRef(0);
  const linkRequest = useRef<AbortController | null>(null);
  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; linkRequest.current?.abort(); };
  }, []);

  const loadStats = useCallback(async (signal: AbortSignal) => {
    const epoch = linkEpoch.current;
    try {
      const res = await fetch("/api/affiliate/stats", { cache: 'no-store', signal });
      if (!alive.current || signal.aborted) return;
      if (!res.ok) {
        if (res.status === 401 || res.status === 403) setStats(null);
        throw Object.assign(new Error('Affiliate statistics unavailable'), { status: res.status });
      }
      const body = (await res.json()) as { data: StatsResponse | null };
      if (alive.current && !signal.aborted && epoch === linkEpoch.current) setStats(body.data);
    } catch (error) {
      if (alive.current && !signal.aborted) setStats(previous => previous === undefined ? null : previous);
      throw error;
    }
  }, []);
  const statsRefresh = useVisibleReviewRefresh({
    enabled: !authLoading && Boolean(currentUser) && affiliateEligible,
    onRefresh: loadStats, intervalMs: null, identityKey: currentUser?.id,
    refreshKey: currentUser, initialRefresh: true, coalesceMs: 250,
  });

  const sortedProducts = useMemo(() => {
    if (!stats) return [];
    return [...stats.byProduct].sort((a, b) => {
      const diff = a[sortKey] - b[sortKey];
      return sortDir === "asc" ? diff : -diff;
    });
  }, [stats, sortKey, sortDir]);

  // Feature 1's "quick pick of recent campaigns" — campaigns this affiliate
  // has already used, tap to reuse the name instead of retyping it.
  const recentCampaigns = useMemo(
    () => (stats?.byCampaign ?? []).map((c) => c.campaign).filter((c): c is string => c !== null),
    [stats],
  );

  function toggleSort(key: SortKey) {
    if (sortKey === key) {
      setSortDir((d) => (d === "asc" ? "desc" : "asc"));
    } else {
      setSortKey(key);
      setSortDir("desc");
    }
  }

  async function generateLink() {
    if (generating || linkRequest.current || !alive.current) return;
    if (!gate(affiliateCapability, "/customer/affiliate")) return;
    const controller = new AbortController();
    linkRequest.current = controller;
    linkEpoch.current += 1;
    setGenerating(true);
    try {
      const response = await fetch("/api/affiliate/link", { method: "POST", signal: controller.signal });
      if (!alive.current || controller.signal.aborted) return;
      if (await gate.handleResponse(response, "/customer/affiliate")) return;
      if (!alive.current || controller.signal.aborted) return;
      await response.json().catch(() => ({}));
      if (!alive.current || controller.signal.aborted) return;
      if (!response.ok) { showFeedback("error", tCustomer("strictMigration.affiliate.createLinkFailed")); return; }
      showFeedback("success", tCustomer("strictMigration.affiliate.linkReady"));
    } catch {
      if (alive.current && !controller.signal.aborted) showFeedback("error", tCustomer("strictMigration.affiliate.createLinkFailed"));
    } finally {
      if (alive.current && linkRequest.current === controller) {
        linkRequest.current = null;
        setGenerating(false);
        statsRefresh.refresh();
      }
    }
  }

  async function copyLink() {
    if (!stats?.affiliateUrl) return;
    try {
      await navigator.clipboard.writeText(stats.affiliateUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // best-effort — nothing more to do if clipboard access is denied
    }
  }

  // CLAUDE-CAMPAIGN-CLEARING-TRANSLATE.md Feature 1: builds `?utm_campaign=`
  // onto the existing affiliate link and copies it — same URL the plain Copy
  // button produces, plus the tag. Sanitized client-side only for an honest
  // preview of what will be stored; lib/affiliate/redirect.ts re-sanitizes
  // server-side, which is the enforcement that actually matters.
  async function copyCampaignLink(label: string) {
    if (!stats?.affiliateUrl) return;
    const campaign = sanitizeCampaign(label);
    if (!campaign) return;
    const url = `${stats.affiliateUrl}?utm_campaign=${campaign}`;
    try {
      await navigator.clipboard.writeText(url);
      setCampaignCopied(true);
      setTimeout(() => setCampaignCopied(false), 2000);
    } catch {
      showFeedback("error", "Couldn't copy link");
    }
  }

  if (authLoading || (currentUser && affiliateEligible && stats === undefined && !statsRefresh.hasRefreshError)) {
    return <CustomerPageShell><div className="py-8 text-sm text-muted-foreground">{tCustomer("ui.affiliate.loadingDashboard")}</div></CustomerPageShell>;
  }

  if (!currentUser) {
    return <>
      <CustomerPageTitle
        eyebrow={tCustomer("ui.recommendations.community")}
        title={tCustomer("accountItems.earnShare.label")}
        icon={<Gift size={14} />}
      />
      <CustomerPageShell>
        <EmptyState
          title={tCustomer("strictMigration.affiliate.signInRequired")}
          description={tCustomer("strictMigration.affiliate.signInDescription")}
          action={<Button onClick={() => void generateLink()}>{tCustomer("strictMigration.affiliate.generateLink")}</Button>}
        />
      </CustomerPageShell>
    </>;
  }

  // Fix 3a: a real teaser with a path forward, not a dead-end EmptyState —
  // this is how the feature recruits affiliates in the first place.
  if (!affiliateEligible) {
    return (
      <>
        <CustomerPageTitle
          eyebrow={tCustomer("ui.recommendations.community")}
          title={tCustomer("accountItems.earnShare.label")}
          description={tCustomer("strictMigration.affiliate.eligibilityDescription")}
          icon={<Gift size={14} />}
        />
        <CustomerPageShell wide className="pt-0 sm:pt-0">
          <div className="mx-auto max-w-md py-4 text-center sm:py-8">
            <div className="w-14 h-14 rounded-2xl bg-primary/10 flex items-center justify-center mx-auto mb-4">
              <Gift size={24} className="text-primary" />
            </div>
            <p className="text-sm text-muted-foreground mb-6">{tCustomer("strictMigration.affiliate.verifyUnlock")}</p>
            <Button onClick={() => void generateLink()}>{tCustomer("strictMigration.affiliate.generateLink")}</Button>
          </div>
        </CustomerPageShell>
      </>
    );
  }

  if (stats == null) {
    return (
      <CustomerPageShell><EmptyState
        title={tCustomer("ui.states.noStats")}
        description={tCustomer("strictMigration.affiliate.loadFailed")}
        action={<Button onClick={statsRefresh.refresh}>{tCustomer('ui.actions.retry')}</Button>}
      /></CustomerPageShell>
    );
  }

  const nearestClearsInDays = stats.commissions
    .filter((c) => c.status === "pending" && c.clearsInDays !== null)
    .reduce((min, c) => Math.min(min, c.clearsInDays as number), Infinity);

  const tierPercent = Math.min(
    100,
    (stats.tier.referralCount / (stats.tier.referralCount + (stats.tier.referralsToNext ?? 0) || 1)) * 100,
  );

  return (
    <>
      <CustomerPageTitle
        eyebrow={tCustomer("ui.recommendations.community")}
        title={tCustomer("accountItems.earnShare.label")}
        icon={<Gift size={14} />}
      />

      <CustomerPageShell wide className="pt-0 sm:pt-0">
        {statsRefresh.hasRefreshError && (
          <div role="status" className="mb-6 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200/80 bg-white px-5 py-4 text-sm text-muted-foreground dark:border-border dark:bg-card">
            <p>{tCustomer('ui.backgroundRefresh.staleData')}</p>
            <Button size="sm" variant="outline" className="rounded-full" onClick={statsRefresh.refresh}>
              {tCustomer('ui.actions.retry')}
            </Button>
          </div>
        )}

        {!capabilities.affiliate_full.allowed && (
          <div className="mb-6 flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-primary/20 bg-primary/[0.04] px-5 py-4">
            <p className="max-w-2xl text-sm text-muted-foreground">{tCustomer("strictMigration.affiliate.verifyUnlock")}</p>
            <Button
              size="sm"
              variant="outline"
              className="rounded-full border-primary/30 bg-white px-4 font-medium hover:bg-primary/5 dark:bg-card"
              onClick={() => gate(CUSTOMER_CAPABILITY.AFFILIATE_FULL, "/customer/affiliate")}
            >
              {tCustomer("strictMigration.affiliate.verifyAccount")}
            </Button>
          </div>
        )}

        {/* Unified 5-column KPI strip — eliminates the 4+1 orphan card hole */}
        <section className="mb-6 overflow-hidden rounded-2xl border border-slate-200/80 bg-white shadow-[0_1px_3px_rgba(15,23,42,0.04)] dark:border-border dark:bg-card dark:shadow-none">
          <div className="grid grid-cols-2 divide-y divide-slate-100 sm:grid-cols-3 lg:grid-cols-5 lg:divide-y-0 lg:divide-x dark:divide-border">
            <div className="flex flex-col justify-between p-5">
              <p className="text-xs font-medium text-muted-foreground">{tCustomer("ui.affiliate.clicks")}</p>
              <p className="mt-2 text-2xl font-bold tracking-tight text-foreground tabular-nums">{stats.totals.clicks}</p>
            </div>
            <div className="flex flex-col justify-between border-l border-slate-100 p-5 lg:border-l-0 dark:border-border">
              <p className="text-xs font-medium text-muted-foreground">{tCustomer("strictMigration.affiliate.peopleOrdered")}</p>
              <p className="mt-2 text-2xl font-bold tracking-tight text-foreground tabular-nums">{stats.totals.referrals}</p>
            </div>
            <div className="flex flex-col justify-between p-5 sm:border-l sm:border-slate-100 lg:border-l-0 dark:sm:border-border">
              <p className="text-xs font-medium text-muted-foreground">{tCustomer("ui.wallet.destinationStatus.pending")}</p>
              <div className="mt-2">
                <p className="text-2xl font-bold tracking-tight text-foreground tabular-nums">
                  {formatMYR(stats.totals.pendingEarnings)}
                </p>
                {Number.isFinite(nearestClearsInDays) && (
                  <p className="mt-1 text-[11px] text-muted-foreground">
                    {tCustomer("strictMigration.affiliate.clearsIn", { count: nearestClearsInDays })}
                  </p>
                )}
              </div>
            </div>
            <div className="flex flex-col justify-between border-l border-slate-100 p-5 sm:border-l-0 dark:border-border">
              <p className="text-xs font-medium text-muted-foreground">{tCustomer("ui.booking.available")}</p>
              <div className="mt-2">
                <p className="text-2xl font-bold tracking-tight text-foreground tabular-nums">
                  {formatMYR(stats.totals.availableToWithdraw)}
                </p>
                <p className="mt-1 text-[11px] text-muted-foreground">{tCustomer("strictMigration.affiliate.withdrawableSpans")}</p>
                {stats.totals.availableToWithdraw > 0 ? (
                  <Button size="sm" asChild className="mt-2.5 h-7 rounded-full px-3 text-xs font-semibold shadow-sm">
                    <Link href="/customer/wallet">
                      <Wallet size={12} aria-hidden="true" /> {tCustomer("strictMigration.affiliate.cashOut")}
                    </Link>
                  </Button>
                ) : (
                  <p className="mt-1 text-[11px] text-muted-foreground">{tCustomer("strictMigration.affiliate.earnToWithdraw")}</p>
                )}
              </div>
            </div>
            <div className="col-span-2 flex flex-col justify-between p-5 sm:col-span-2 sm:border-l sm:border-slate-100 lg:col-span-1 lg:border-l-0 dark:sm:border-border">
              <p className="text-xs font-medium text-muted-foreground">{tCustomer("strictMigration.affiliate.totalEarnings")}</p>
              <p className="mt-2 text-2xl font-bold tracking-tight text-primary tabular-nums">
                {formatMYR(stats.totals.totalEarnings)}
              </p>
            </div>
          </div>
        </section>

        {/* Balanced 2-column hero: Referral Link + Tier Progress paired with Monthly Rank */}
        <div className="mb-6 grid gap-6 lg:grid-cols-[minmax(0,1fr)_360px] lg:items-stretch">
          <div className="flex flex-col justify-between divide-y divide-slate-100 rounded-2xl border border-slate-200/80 bg-white shadow-[0_1px_3px_rgba(15,23,42,0.04)] dark:divide-border dark:border-border dark:bg-card dark:shadow-none">
            <div className="p-5 sm:p-6">
              <div className="mb-3 flex items-center gap-2.5">
                <span className="flex size-8 shrink-0 items-center justify-center rounded-xl bg-slate-100 text-primary dark:bg-secondary">
                  <Link2 size={15} aria-hidden="true" />
                </span>
                <h2 className="text-sm font-semibold text-foreground">{tCustomer("strictMigration.affiliate.myLink")}</h2>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200/80 bg-slate-50/70 px-3.5 py-2.5 dark:border-border dark:bg-muted/30">
                <div className="min-w-0 flex-1">
                  {stats.affiliateCode ? (
                    <span className="break-all whitespace-normal text-sm font-medium text-foreground font-[family-name:var(--font-mono)]">
                      {stats.affiliateUrl}
                    </span>
                  ) : (
                    <span className="text-sm text-muted-foreground">{tCustomer("strictMigration.affiliate.noLink")}</span>
                  )}
                </div>
                {stats.affiliateCode ? (
                  <div className="flex shrink-0 items-center gap-2">
                    <Button size="sm" onClick={copyLink} className="h-9 rounded-full px-4 text-xs font-semibold shadow-sm">
                      <Copy size={13} aria-hidden="true" /> {copied ? tCustomer("strictMigration.affiliate.copied") : tCustomer("strictMigration.affiliate.copy")}
                    </Button>
                    <AffiliateQrCode resolveUrl={() => stats.affiliateUrl!} label={tCustomer("strictMigration.affiliate.myLink")} />
                  </div>
                ) : (
                  <Button size="sm" onClick={generateLink} disabled={generating} className="h-9 shrink-0 rounded-full px-4 text-xs font-semibold shadow-sm">
                    {generating ? tCustomer("strictMigration.affiliate.generating") : tCustomer("strictMigration.affiliate.generateLink")}
                  </Button>
                )}
              </div>
              {stats.affiliateCode && (
                <p className="mt-2.5 text-xs leading-relaxed text-muted-foreground">{tCustomer("strictMigration.affiliate.linkHint")}</p>
              )}
            </div>

            <div className="p-5 sm:p-6">
              <div className="mb-2 flex items-center justify-between gap-3">
                <p className="text-sm font-semibold capitalize text-foreground">
                  {stats.tier.tierName}
                </p>
                <span className="rounded-full bg-primary/[0.08] px-2.5 py-0.5 text-xs font-semibold tabular-nums text-primary">
                  {(stats.tier.rate * 100).toFixed(0)}%
                </span>
              </div>
              <p className="text-xs leading-relaxed text-muted-foreground">
                {tCustomer("strictMigration.affiliate.confirmedReferrals", { count: stats.tier.referralCount })}
                {stats.tier.nextTier
                  ? tCustomer("strictMigration.affiliate.nextTier", { count: stats.tier.referralsToNext, tier: stats.tier.nextTier.tierName, percent: (stats.tier.nextTier.rate * 100).toFixed(0) })
                  : tCustomer("strictMigration.affiliate.topTier")}
              </p>
              {stats.tier.nextTier && (
                <div className="mt-3 h-2 overflow-hidden rounded-full bg-slate-100 dark:bg-muted">
                  <div
                    className="h-full rounded-full bg-primary transition-all"
                    style={{ width: `${tierPercent}%` }}
                  />
                </div>
              )}
            </div>
          </div>

          <AffiliateRankCard className="mb-0 h-full" />
        </div>

        <RecommendationEarningsPanel />

        {/* Campaigns + Share Funnel side-by-side */}
        <div className={`mb-6 grid gap-6 ${stats.affiliateCode ? "xl:grid-cols-2" : ""} xl:items-start`}>
          {stats.affiliateCode && (
            <div className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-[0_1px_3px_rgba(15,23,42,0.04)] sm:p-6 dark:border-border dark:bg-card dark:shadow-none">
              <div className="mb-3 flex items-center gap-2.5">
                <span className="flex size-8 shrink-0 items-center justify-center rounded-xl bg-slate-100 text-primary dark:bg-secondary">
                  <Megaphone size={15} aria-hidden="true" />
                </span>
                <h2 className="text-sm font-semibold text-foreground">{tCustomer("ui.affiliate.campaigns.title")}</h2>
              </div>
              <p className="mb-4 text-xs leading-relaxed text-muted-foreground">
                {tCustomer("ui.affiliate.campaigns.description")}
              </p>
              <div className="mb-3 flex flex-wrap items-center gap-2">
                <input
                  type="text"
                  value={campaignInput}
                  onChange={(e) => setCampaignInput(e.target.value)}
                  placeholder={tCustomer("ui.affiliate.campaigns.namePlaceholder")}
                  maxLength={50}
                  className="h-10 min-w-0 flex-1 rounded-xl border border-slate-200/90 bg-white px-3.5 text-sm text-foreground outline-none transition focus:border-primary/60 focus:ring-4 focus:ring-primary/10 dark:border-border dark:bg-background"
                />
                <Button
                  size="sm"
                  onClick={() => copyCampaignLink(campaignInput)}
                  disabled={!sanitizeCampaign(campaignInput)}
                  className="h-10 rounded-full px-4 text-xs font-semibold shadow-sm"
                >
                  <Copy size={13} aria-hidden="true" /> {campaignCopied ? tCustomer("ui.affiliate.campaigns.copied") : tCustomer("ui.affiliate.campaigns.getLink")}
                </Button>
              </div>
              {recentCampaigns.length > 0 && (
                <div className="mb-4 flex flex-wrap gap-1.5">
                  {recentCampaigns.map((c) => (
                    <button
                      key={c}
                      type="button"
                      onClick={() => setCampaignInput(c)}
                      className="rounded-full border border-slate-200/80 bg-slate-50 px-2.5 py-1 text-xs font-medium text-muted-foreground transition hover:border-slate-300 hover:bg-slate-100 hover:text-foreground dark:border-border dark:bg-muted/50"
                    >
                      {c}
                    </button>
                  ))}
                </div>
              )}
              {stats.byCampaign.length > 0 && (
                <div className="overflow-x-auto rounded-xl border border-slate-200/80 dark:border-border">
                  <table className="w-full text-xs">
                    <thead className="bg-slate-50/80 text-muted-foreground dark:bg-muted/60">
                      <tr>
                        <th className="px-3.5 py-2.5 text-left font-medium">{tCustomer("ui.affiliate.campaigns.columns.campaign")}</th>
                        <th className="px-3.5 py-2.5 text-right font-medium">{tCustomer("ui.affiliate.campaigns.columns.clicks")}</th>
                        <th className="px-3.5 py-2.5 text-right font-medium">{tCustomer("ui.affiliate.campaigns.columns.orders")}</th>
                        <th className="px-3.5 py-2.5 text-right font-medium">{tCustomer("ui.affiliate.campaigns.columns.earned")}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-border">
                      {stats.byCampaign.map((row) => (
                        <tr key={row.campaign ?? "untagged"} className="transition-colors hover:bg-slate-50/60 dark:hover:bg-muted/30">
                          <td className="px-3.5 py-2.5 font-medium text-foreground">{row.campaign ?? tCustomer("ui.affiliate.campaigns.untagged")}</td>
                          <td className="px-3.5 py-2.5 text-right tabular-nums text-foreground">{row.clicks}</td>
                          <td className="px-3.5 py-2.5 text-right tabular-nums text-foreground">{row.referrals}</td>
                          <td className="px-3.5 py-2.5 text-right font-medium tabular-nums text-foreground">{formatMYR(row.earnings)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}

          <div className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-[0_1px_3px_rgba(15,23,42,0.04)] sm:p-6 dark:border-border dark:bg-card dark:shadow-none">
            <div className="mb-4 flex items-center gap-2.5">
              <span className="flex size-8 shrink-0 items-center justify-center rounded-xl bg-slate-100 text-primary dark:bg-secondary">
                <Share2 size={15} aria-hidden="true" />
              </span>
              <h2 className="text-sm font-semibold text-foreground">{tCustomer("strictMigration.affiliate.funnel")}</h2>
            </div>
            <AffiliateFunnelSection funnel={stats.funnel} conversionLabel={tCustomer("ui.labels.bookings")} />
          </div>
        </div>

        {/* AI Insights + Copilot side-by-side */}
        <div className="mb-6 grid gap-6 lg:grid-cols-2 lg:items-stretch">
          <AffiliateInsightCard scope="user" requiredCapability="affiliate.earn_commission" nextPath="/customer/affiliate" />
          <AffiliateCopilotCard />
        </div>

        {/* Activity performance + 30-day clicks chart */}
        <div className="mb-6 grid gap-6 xl:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)] xl:items-start">
          <div className="overflow-x-auto rounded-2xl border border-slate-200/80 bg-white shadow-[0_1px_3px_rgba(15,23,42,0.04)] dark:border-border dark:bg-card dark:shadow-none">
            <table className="w-full text-sm">
              <thead className="border-b border-slate-100 bg-slate-50/80 text-xs text-muted-foreground dark:border-border dark:bg-muted/60">
                <tr>
                  <th className="px-5 py-3 text-left font-medium">{tCustomer("categories.activity")}</th>
                  {(["shares", "clicks", "referrals", "earnings"] as SortKey[]).map((key) => (
                    <th key={key} className="px-4 py-3 text-right font-medium">
                      <button
                        type="button"
                        onClick={() => toggleSort(key)}
                        className="cursor-pointer font-medium capitalize transition-colors hover:text-foreground"
                      >
                        {key === "earnings" ? "Earned" : key === "referrals" ? "Orders" : key}
                        {sortKey === key ? (sortDir === "asc" ? " ↑" : " ↓") : ""}
                      </button>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-border">
                {sortedProducts.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="px-5 py-10 text-center text-sm text-muted-foreground">
                      {tCustomer("strictMigration.affiliate.noSharedActivity")}
                    </td>
                  </tr>
                ) : (
                  sortedProducts.map((p) => (
                    <tr key={p.productId} className="transition-colors hover:bg-slate-50/60 dark:hover:bg-muted/30">
                      <td className="px-5 py-3.5 font-medium text-foreground">{p.productName}</td>
                      <td className="px-4 py-3.5 text-right tabular-nums text-foreground">{p.shares}</td>
                      <td className="px-4 py-3.5 text-right tabular-nums text-foreground">{p.clicks}</td>
                      <td className="px-4 py-3.5 text-right tabular-nums text-foreground">{p.referrals}</td>
                      <td className="px-4 py-3.5 text-right font-medium tabular-nums text-foreground">
                        {formatMYR(p.earnings)}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>

          <div className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-[0_1px_3px_rgba(15,23,42,0.04)] sm:p-6 dark:border-border dark:bg-card dark:shadow-none">
            <h2 className="mb-4 text-sm font-semibold text-foreground">{tCustomer("strictMigration.affiliate.clicksLast30Days")}</h2>
            <AffiliateClicksChart data={stats.clicksByDay} />
          </div>
        </div>

        <AffiliateEarningsHistory commissions={stats.commissions} limit={5} viewAllHref="/customer/affiliate/earnings" returnPath="/customer/affiliate" />
      </CustomerPageShell>
    </>
  );
}
