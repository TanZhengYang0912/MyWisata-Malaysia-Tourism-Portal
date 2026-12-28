"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { Check, ClipboardCheck, Pencil, Plus, RefreshCw, X } from "lucide-react";
import { useTranslation } from "react-i18next";
import { AdminConfirmDialog } from "@/components/admin/confirm-dialog";
import { AdminPageHeader, AdminPageShell } from "@/components/admin/admin-page-shell";
import { ReviewDecisionDialog, type ReviewDecisionDraft } from "@/components/admin/review-decision-dialog";
import { ReviewRefreshStatus } from "@/components/admin/review-refresh-status";
import { ReviewWait } from "@/components/admin/review-wait";
import { useActionFeedback } from "@/components/providers/action-feedback";
import { EmptyState } from "@/components/shared/empty-state";
import { Pagination } from "@/components/shared/pagination";
import { StatusBadge } from "@/components/shared/status-badge";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useVisibleReviewRefresh } from "@/hooks/use-visible-review-refresh";
import { badgeLabel, type BadgeName } from "@/lib/outlet-badges";
import { BADGE_LABEL_MAX } from "@/lib/validation/outlet-badge-schemas";

type BadgeRow = BadgeName & { id: string; is_active: boolean };
type BadgeRequest = {
  outletId: string;
  outletName: string;
  vendorName: string;
  version: string;
  waitingSince: string;
  current: BadgeName[];
  proposed: BadgeName[];
};
type ApiBody<T> = { data?: T; error?: { code?: string; message?: string } } | null;
type Queue = { items: BadgeRequest[]; total: number; totalPages: number; pageSize: number };

const EMPTY_FORM = { labelEn: "", labelMs: "", labelZh: "" };
const EMPTY_QUEUE: Queue = { items: [], total: 0, totalPages: 0, pageSize: 10 };
const PANEL = "rounded-2xl border border-border bg-card p-4 sm:p-5";

export default function OutletBadgesPage() {
  const { t, i18n } = useTranslation("admin");
  const { t: tCommon } = useTranslation("common");
  const { showFeedback } = useActionFeedback();
  const [queue, setQueue] = useState(EMPTY_QUEUE);
  const [page, setPage] = useState(1);
  const [loadedAt, setLoadedAt] = useState(0);
  const [queueState, setQueueState] = useState<"loading" | "ready" | "error">("loading");
  const [badges, setBadges] = useState<BadgeRow[]>([]);
  const [badgeState, setBadgeState] = useState<"loading" | "ready" | "error">("loading");
  const [rejecting, setRejecting] = useState<BadgeRequest | null>(null);
  const [drafts, setDrafts] = useState<Record<string, ReviewDecisionDraft>>({});
  const [form, setForm] = useState(EMPTY_FORM);
  const [editing, setEditing] = useState<BadgeRow | null>(null);
  const [turningOff, setTurningOff] = useState<BadgeRow | null>(null);
  const [busy, setBusy] = useState(false);
  const firstField = useRef<HTMLInputElement>(null);

  const loadQueue = useCallback(async (signal?: AbortSignal) => {
    try {
      const response = await fetch(`/api/admin/outlet-badges/reviews?page=${page}`, { cache: "no-store", signal });
      const body = await response.json().catch(() => null) as ApiBody<Queue>;
      if (!response.ok || !body?.data) throw Object.assign(new Error("queue"), { status: response.status });
      // Deciding the last request of a page leaves that page empty.
      if (page > Math.max(1, body.data.totalPages)) { setPage(Math.max(1, body.data.totalPages)); return; }
      setQueue(body.data);
      setLoadedAt(Date.now());
      setQueueState("ready");
    } catch (error) {
      if (signal) throw error;
      setQueueState("error");
    }
  }, [page]);

  const loadBadges = useCallback(async () => {
    try {
      const response = await fetch("/api/admin/outlet-badges", { cache: "no-store" });
      const body = await response.json().catch(() => null) as ApiBody<{ badges: BadgeRow[] }>;
      if (!response.ok || !body?.data) throw new Error("badges");
      setBadges(body.data.badges);
      setBadgeState("ready");
    } catch {
      setBadgeState("error");
    }
  }, []);

  useEffect(() => { void loadQueue(); }, [loadQueue]);
  useEffect(() => { void loadBadges(); }, [loadBadges]);
  const refresh = useVisibleReviewRefresh({ enabled: true, onRefresh: loadQueue });

  /** Sends one change; false means it failed and the reason is on screen. */
  async function send(url: string, method: "POST" | "PATCH", payload: unknown, success: string): Promise<boolean> {
    setBusy(true);
    try {
      const response = await fetch(url, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) });
      if (response.ok) {
        showFeedback("success", success);
        return true;
      }
      const body = await response.json().catch(() => null) as ApiBody<never>;
      const badgeError = { REVIEW_CONFLICT: "conflict", SELF_DEALING: "ownVendor", DUPLICATE_BADGE: "duplicate" }[body?.error?.code ?? ""];
      showFeedback("error", t(`outletBadges.errors.${badgeError ?? "save"}`));
      return false;
    } catch {
      showFeedback("error", tCommon("errors.network"));
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function decide(request: BadgeRequest, action: "approve" | "reject", draft?: ReviewDecisionDraft) {
    const saved = await send("/api/admin/outlet-badges/reviews", "POST", {
      outletId: request.outletId, action, expectedVersion: request.version, note: draft?.note, reasonCategory: draft?.category || undefined,
    }, t(`outletBadges.success.${action}`, { name: request.outletName }));
    if (saved) setDrafts(({ [request.outletId]: _done, ...rest }) => { void _done; return rest; });
    await loadQueue();
  }

  function closeForm() {
    setForm(EMPTY_FORM);
    setEditing(null);
  }

  function startRename(badge: BadgeRow) {
    setEditing(badge);
    setForm({ labelEn: badge.label_en, labelMs: badge.label_ms, labelZh: badge.label_zh });
    firstField.current?.focus();
  }

  async function saveBadge() {
    const saved = editing
      ? await send("/api/admin/outlet-badges", "PATCH", { id: editing.id, ...form }, t("outletBadges.success.renamed"))
      : await send("/api/admin/outlet-badges", "POST", form, t("outletBadges.success.added"));
    if (!saved) return;
    closeForm();
    await Promise.all([loadBadges(), editing ? loadQueue() : undefined]);
  }

  async function setActive(badge: BadgeRow, isActive: boolean) {
    const saved = await send("/api/admin/outlet-badges", "PATCH", { id: badge.id, isActive }, t(isActive ? "outletBadges.success.on" : "outletBadges.success.off"));
    setTurningOff(null);
    if (saved) await Promise.all([loadBadges(), loadQueue()]);
  }

  const names = (list: BadgeName[], label: string) => (
    <div className="min-w-0">
      <p className="text-xs font-medium text-muted-foreground">{label}</p>
      <div className="mt-1.5 flex flex-wrap gap-1.5">
        {list.length
          ? list.map((badge) => <Badge key={badge.slug} variant="outline" className="max-w-full whitespace-normal break-words">{badgeLabel(badge, i18n.language)}</Badge>)
          : <span className="text-sm text-muted-foreground">{t("outletBadges.none")}</span>}
      </div>
    </div>
  );
  const field = (key: keyof typeof EMPTY_FORM, ref?: typeof firstField) => (
    <label className="text-sm">
      <span className="mb-1.5 block font-medium text-foreground">{t(`outletBadges.form.${key}`)}</span>
      <Input ref={ref} value={form[key]} maxLength={BADGE_LABEL_MAX} required onChange={(event) => setForm((current) => ({ ...current, [key]: event.target.value }))} />
    </label>
  );
  const loadError = (retry: () => void) => (
    <EmptyState title={t("outletBadges.errors.load")} action={<Button variant="outline" size="sm" onClick={retry}>{t("actions.refresh")}</Button>} />
  );

  return (
    <AdminPageShell>
      <AdminPageHeader
        eyebrow={<><ClipboardCheck size={15} /> {t("catalogue.title")}</>}
        title={t("outletBadges.title")}
        actions={(
          <>
            <ReviewRefreshStatus refresh={refresh} className="text-xs text-muted-foreground" />
            <Button variant="outline" size="sm" onClick={refresh.refresh} disabled={busy}><RefreshCw size={14} />{t("actions.refresh")}</Button>
            <Button asChild variant="outline" size="sm"><Link href="/admin/catalogue">{t("catalogue.title")}</Link></Button>
          </>
        )}
      />

      <section aria-labelledby="badge-requests" className={PANEL}>
        <h2 id="badge-requests" className="text-lg font-semibold text-foreground">{t("outletBadges.requests", { total: queue.total })}</h2>
        {queueState === "loading" ? (
          <p className="py-8 text-center text-sm text-muted-foreground">{tCommon("states.loadingEllipsis")}</p>
        ) : queueState === "error" ? loadError(() => void loadQueue()) : queue.items.length === 0 ? (
          <EmptyState title={t("outletBadges.noRequests")} />
        ) : (
          <ul className="mt-3 divide-y divide-border">
            {queue.items.map((request) => (
              <li key={request.outletId} className="grid gap-4 py-4 lg:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)_minmax(0,1fr)_auto] lg:items-start">
                <div className="min-w-0">
                  <h3 className="break-words font-semibold text-foreground">{request.outletName}</h3>
                  <p className="break-words text-sm text-muted-foreground">{request.vendorName}</p>
                  <p className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">{t("reviewReason.waiting")} <ReviewWait since={request.waitingSince} now={loadedAt} /></p>
                </div>
                {names(request.current, t("outletBadges.current"))}
                {names(request.proposed, t("outletBadges.proposed"))}
                <div className="flex flex-wrap gap-2 lg:justify-end">
                  <Button size="sm" disabled={busy} aria-label={t("outletBadges.approveFor", { name: request.outletName })} onClick={() => void decide(request, "approve")}><Check size={14} />{t("batchActions.approve")}</Button>
                  <Button size="sm" variant="outline" disabled={busy} aria-label={t("outletBadges.rejectFor", { name: request.outletName })} onClick={() => setRejecting(request)}><X size={14} />{t("batchActions.reject")}</Button>
                </div>
              </li>
            ))}
          </ul>
        )}
        {queue.totalPages > 1 && <Pagination currentPage={page} totalPages={queue.totalPages} totalItems={queue.total} pageSize={queue.pageSize} onPageChange={setPage} disabled={busy} />}
      </section>

      <section aria-labelledby="badge-list" className={`mt-5 ${PANEL}`}>
        <h2 id="badge-list" className="text-lg font-semibold text-foreground">{t("outletBadges.list")}</h2>
        <form
          className="mt-3 grid gap-3 sm:grid-cols-3 lg:grid-cols-[1fr_1fr_1fr_auto] lg:items-end"
          onSubmit={(event) => { event.preventDefault(); if (!busy) void saveBadge(); }}
        >
          {field("labelEn", firstField)}
          {field("labelMs")}
          {field("labelZh")}
          <div className="flex flex-wrap gap-2 sm:col-span-3 lg:col-span-1">
            <Button type="submit" disabled={busy || Object.values(form).some((value) => !value.trim())}>
              {editing ? t("outletBadges.form.save") : <><Plus size={15} />{t("outletBadges.form.add")}</>}
            </Button>
            {editing && <Button type="button" variant="outline" onClick={closeForm}>{tCommon("actions.cancel")}</Button>}
          </div>
        </form>
        {badgeState === "loading" ? (
          <p className="py-8 text-center text-sm text-muted-foreground">{tCommon("states.loadingEllipsis")}</p>
        ) : badgeState === "error" ? loadError(() => void loadBadges()) : badges.length === 0 ? (
          <EmptyState title={t("outletBadges.empty")} />
        ) : (
          <ul className="mt-4 divide-y divide-border border-t border-border">
            {badges.map((badge) => (
              <li key={badge.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 py-3">
                <div className="min-w-0 flex-1 basis-48">
                  <p className="break-words font-medium text-foreground">{badge.label_en}</p>
                  <p className="break-words text-sm text-muted-foreground">{badge.label_ms} · {badge.label_zh}</p>
                </div>
                <StatusBadge status={badge.is_active ? "active" : "inactive"} />
                <div className="flex flex-wrap gap-2">
                  <Button size="sm" variant="outline" disabled={busy} aria-label={t("outletBadges.renameFor", { name: badge.label_en })} onClick={() => startRename(badge)}><Pencil size={14} />{t("outletBadges.rename")}</Button>
                  <Button
                    size="sm"
                    variant={badge.is_active ? "danger" : "outline"}
                    disabled={busy}
                    aria-label={t(badge.is_active ? "outletBadges.turnOffFor" : "outletBadges.turnOnFor", { name: badge.label_en })}
                    onClick={() => (badge.is_active ? setTurningOff(badge) : void setActive(badge, true))}
                  >
                    {t(badge.is_active ? "outletBadges.turnOff" : "outletBadges.turnOn")}
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      {rejecting && (
        <ReviewDecisionDialog
          action="reject"
          names={[rejecting.outletName]}
          initialDraft={drafts[rejecting.outletId]}
          busy={busy}
          onCancel={(draft) => { setDrafts((current) => ({ ...current, [rejecting.outletId]: draft })); setRejecting(null); }}
          onConfirm={(draft) => {
            setDrafts((current) => ({ ...current, [rejecting.outletId]: draft }));
            setRejecting(null);
            void decide(rejecting, "reject", draft);
          }}
        />
      )}
      <AdminConfirmDialog
        open={turningOff !== null}
        titleIsTranslated
        title={t("outletBadges.turnOffTitle", { name: turningOff?.label_en ?? "" })}
        description={t("outletBadges.turnOffImpact")}
        confirmLabel="outletBadges.turnOff"
        confirmVariant="destructive"
        busy={busy}
        onCancel={() => setTurningOff(null)}
        onConfirm={() => { if (turningOff) void setActive(turningOff, false); }}
      />
    </AdminPageShell>
  );
}
