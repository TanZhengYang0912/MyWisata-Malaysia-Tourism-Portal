"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowDown, ArrowUp, ImagePlus, Loader2, Pencil, X } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useActionFeedback } from "@/components/providers/action-feedback";
import { useAppDialog } from "@/components/providers/app-dialog";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { fillHomeEventSlots, HOME_EVENT_SLOTS, type HomeEventCard } from "@/lib/customer/home-event-cards";

type Candidate = { id: string; title: string; posterUrl: string | null; locations: { id: string; name: string; startsOn: string; endsOn: string }[] };
/** One picked slot while editing; `campaignTitle` keeps the name of a stored pick that is no longer a candidate. */
export type HomeCardDraft = Omit<HomeEventCard, "slot"> & { campaignTitle: string };
type Slots = (HomeCardDraft | null)[];

const EMPTY_SLOTS: Slots = Array.from({ length: HOME_EVENT_SLOTS }, () => null);
const fieldClass = "mt-1 h-10 w-full rounded-lg border border-border bg-background px-3 text-sm font-normal text-foreground";
const labelClass = "block text-xs font-semibold text-foreground";

function toSlots(cards: (HomeEventCard & { campaignTitle: string })[]): Slots {
  const slots = [...EMPTY_SLOTS];
  for (const { slot, ...card } of cards) if (slot >= 1 && slot <= HOME_EVENT_SLOTS) slots[slot - 1] = card;
  return slots;
}
const asCards = (slots: Slots): HomeEventCard[] => slots.flatMap((draft, index) => (draft ? [{ ...draft, slot: index + 1 }] : []));

/** Admin picks for the four Home hero cards (plan 2026-12-17-1435). Empty slots show which event Home will auto-fill. */
export function HomeCardsDialog({ onClose, onSaved }: { onClose: () => void; onSaved: (slotByCampaign: Map<string, number>) => void }) {
  const { t } = useTranslation("admin");
  const { t: tCommon } = useTranslation("common");
  const { confirm } = useAppDialog();
  const { showFeedback } = useActionFeedback();
  const [status, setStatus] = useState<"loading" | "error" | "ready">("loading");
  const [candidates, setCandidates] = useState<Candidate[]>([]);
  const [baseline, setBaseline] = useState<Slots>(EMPTY_SLOTS);
  const [slots, setSlots] = useState<Slots>(EMPTY_SLOTS);
  const [updatedAt, setUpdatedAt] = useState<string | null>(null);
  const [openSlot, setOpenSlot] = useState<number | null>(null);
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  // Photos uploaded in this dialog and replaced before Save; the server deletes the ones no slot uses.
  const discarded = useRef(new Set<string>());
  const uploadedHere = useRef(new Set<string>());

  const load = useCallback(async () => {
    setStatus("loading");
    try {
      const response = await fetch("/api/admin/home-event-cards?candidates=1", { cache: "no-store" });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error?.message);
      const next = toSlots(payload.data.cards ?? []);
      setCandidates(payload.data.candidates ?? []);
      setBaseline(next);
      setSlots(next);
      setUpdatedAt(payload.data.updatedAt ?? null);
      setStatus("ready");
    } catch {
      setStatus("error");
    }
  }, []);
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => { void load(); }, [load]);

  const byId = new Map(candidates.map((candidate) => [candidate.id, candidate]));
  const preview = fillHomeEventSlots(candidates, asCards(slots));
  const dirty = JSON.stringify(slots) !== JSON.stringify(baseline);
  const busy = saving || uploading;

  const update = (index: number, change: Partial<HomeCardDraft>) =>
    setSlots((old) => old.map((draft, position) => (position === index && draft ? { ...draft, ...change } : draft)));
  const dropPhoto = (path: string | null) => { if (path && uploadedHere.current.has(path)) discarded.current.add(path); };

  function pickEvent(index: number, campaignId: string) {
    const current = slots[index];
    if (!campaignId) { dropPhoto(current?.imagePath ?? null); setSlots((old) => old.map((draft, position) => (position === index ? null : draft))); return; }
    const candidate = byId.get(campaignId);
    if (!candidate) return;
    // A new event keeps the custom title and photo the admin typed, but its stop must be chosen again.
    setSlots((old) => old.map((draft, position) => (position === index
      ? { titles: { en: null, ms: null, "zh-CN": null }, imagePath: null, imageUrl: null, showStalls: true, ...draft, campaignId, campaignTitle: candidate.title, locationId: null }
      : draft)));
  }

  function move(index: number, by: -1 | 1) {
    setSlots((old) => {
      const next = [...old];
      [next[index], next[index + by]] = [next[index + by], next[index]];
      return next;
    });
    setOpenSlot(null);
  }

  async function uploadPhoto(index: number, file: File) {
    setUploading(true);
    setMessage(null);
    try {
      const formData = new FormData();
      formData.set("file", file);
      formData.set("purpose", "home-card");
      const response = await fetch("/api/admin/promotion-campaigns/upload", { method: "POST", body: formData });
      const body = await response.json();
      if (!response.ok || !body.data?.path) throw new Error(body.error?.message);
      uploadedHere.current.add(body.data.path);
      dropPhoto(slots[index]?.imagePath ?? null);
      update(index, { imagePath: body.data.path, imageUrl: body.data.url });
    } catch (reason) {
      setMessage(reason instanceof Error && reason.message ? reason.message : t("promotionCampaigns.errors.upload"));
    } finally {
      setUploading(false);
    }
  }

  async function save() {
    if (!dirty || busy) return;
    setSaving(true);
    setMessage(null);
    const cards = asCards(slots);
    try {
      const response = await fetch("/api/admin/home-event-cards", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          cards: cards.map(({ slot, campaignId, titles, imagePath, locationId, showStalls }) => ({ slot, campaignId, titles, imagePath, locationId, showStalls })),
          expectedUpdatedAt: updatedAt,
          discardedImagePaths: [...discarded.current].slice(0, 8),
        }),
      });
      if (response.status === 409) { setMessage(t("promotionCampaigns.homeCards.stale")); await load(); return; }
      if (!response.ok) throw new Error();
      showFeedback("success", t("promotionCampaigns.homeCards.saved"));
      onSaved(new Map(cards.map((card) => [card.campaignId, card.slot])));
      onClose();
    } catch {
      setMessage(t("promotionCampaigns.homeCards.saveError"));
    } finally {
      setSaving(false);
    }
  }

  async function requestClose() {
    if (busy || (dirty && !await confirm(t("promotionCampaigns.form.discardConfirm")))) return;
    onClose();
  }

  return (
    <Dialog open onOpenChange={(open) => { if (!open) void requestClose(); }}>
      <DialogContent hideCloseButton className="flex max-h-[calc(100dvh-2rem)] flex-col gap-0 overflow-hidden p-0 sm:max-w-[640px]">
        <div className="flex shrink-0 items-center gap-3 border-b border-border px-5 py-4">
          <DialogTitle className="min-w-0 flex-1 text-lg font-bold">{t("promotionCampaigns.homeCards.title")}</DialogTitle>
          <Button type="button" variant="ghost" size="icon" className="size-8 shrink-0 rounded-full" aria-label={tCommon("actions.close")} onClick={() => void requestClose()}>
            <X size={16} aria-hidden="true" />
          </Button>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
          {status === "loading" && (
            <div aria-hidden="true" className="divide-y divide-border">
              {EMPTY_SLOTS.map((_, index) => <div key={index} className="flex h-16 items-center gap-3 px-5"><div className="size-7 animate-pulse rounded-full bg-muted motion-reduce:animate-none" /><div className="h-10 w-14 animate-pulse rounded-lg bg-muted motion-reduce:animate-none" /><div className="h-4 flex-1 animate-pulse rounded bg-muted motion-reduce:animate-none" /></div>)}
            </div>
          )}
          {status === "error" && (
            <div className="p-8 text-center">
              <p role="alert" className="text-sm text-destructive">{t("promotionCampaigns.homeCards.loadError")}</p>
              <Button type="button" variant="outline" className="mt-3" onClick={() => void load()}>{t("promotionCampaigns.refresh")}</Button>
            </div>
          )}
          {status === "ready" && (
            <ol className="m-0 list-none divide-y divide-border p-0">
              {slots.map((draft, index) => {
                const slot = index + 1;
                const candidate = draft ? byId.get(draft.campaignId) : undefined;
                const isOnHome = Boolean(draft && candidate);
                const auto = preview.find((entry) => entry.slot === slot && !entry.card)?.campaign;
                const thumb = draft ? draft.imageUrl ?? candidate?.posterUrl : auto?.posterUrl;
                const isOpen = openSlot === index;
                return (
                  <li key={slot}>
                    <div className="flex min-h-16 items-center gap-3 px-5 py-2">
                      <span className={`grid size-7 shrink-0 place-items-center rounded-full text-sm font-bold ${isOnHome ? "bg-accent text-primary" : "bg-muted text-muted-foreground"}`}>{slot}</span>
                      <span className="relative h-10 w-14 shrink-0 overflow-hidden rounded-lg bg-muted">
                        {/* eslint-disable-next-line @next/next/no-img-element -- admin preview of storage or poster URLs */}
                        {thumb && <img src={thumb} alt="" className="size-full object-cover" />}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm font-semibold text-foreground">
                          {draft ? draft.titles.en ?? draft.campaignTitle : t("promotionCampaigns.homeCards.auto")}
                        </span>
                        <span className="block truncate text-xs text-muted-foreground">
                          {draft
                            ? isOnHome ? (candidate?.locations.find((location) => location.id === draft.locationId)?.name ?? draft.campaignTitle) : t("promotionCampaigns.homeCards.notOnHome")
                            : auto ? t("promotionCampaigns.homeCards.autoEvent", { event: auto.title }) : t("promotionCampaigns.homeCards.autoEmpty")}
                        </span>
                      </span>
                      <span className="flex shrink-0 gap-1">
                        <Button type="button" variant="icon" size="icon" className="size-8" disabled={busy || index === 0} aria-label={t("promotionCampaigns.homeCards.moveUp", { slot })} onClick={() => move(index, -1)}><ArrowUp size={15} aria-hidden="true" /></Button>
                        <Button type="button" variant="icon" size="icon" className="size-8" disabled={busy || index === HOME_EVENT_SLOTS - 1} aria-label={t("promotionCampaigns.homeCards.moveDown", { slot })} onClick={() => move(index, 1)}><ArrowDown size={15} aria-hidden="true" /></Button>
                        <Button type="button" variant="icon" size="icon" className="size-8" disabled={busy} aria-expanded={isOpen} aria-label={t("promotionCampaigns.homeCards.edit", { slot })} onClick={() => setOpenSlot(isOpen ? null : index)}><Pencil size={15} aria-hidden="true" /></Button>
                        <Button type="button" variant="icon" size="icon" className="size-8" disabled={busy || !draft} aria-label={t("promotionCampaigns.homeCards.setAuto", { slot })} onClick={() => pickEvent(index, "")}><X size={15} aria-hidden="true" /></Button>
                      </span>
                    </div>

                    {isOpen && (
                      <div className="grid gap-3 bg-secondary/40 p-4">
                        <label className={labelClass}>
                          {t("promotionCampaigns.homeCards.event")}
                          <select className={fieldClass} value={draft?.campaignId ?? ""} disabled={busy} onChange={(event) => pickEvent(index, event.target.value)}>
                            <option value="">{t("promotionCampaigns.homeCards.auto")}</option>
                            {draft && !candidate && <option value={draft.campaignId}>{`${draft.campaignTitle} (${t("promotionCampaigns.homeCards.notOnHome")})`}</option>}
                            {candidates.map((option) => (
                              <option key={option.id} value={option.id} disabled={slots.some((other, position) => position !== index && other?.campaignId === option.id)}>{option.title}</option>
                            ))}
                          </select>
                        </label>
                        {draft && (
                          <>
                            <div className="grid gap-3 sm:grid-cols-3">
                              {(["en", "ms", "zh-CN"] as const).map((locale) => (
                                <label key={locale} className={labelClass}>
                                  {t(`promotionCampaigns.homeCards.title_${locale === "zh-CN" ? "zh" : locale}`)}
                                  <Input className="mt-1" maxLength={120} value={draft.titles[locale] ?? ""} placeholder={draft.campaignTitle} disabled={busy}
                                    onChange={(event) => update(index, { titles: { ...draft.titles, [locale]: event.target.value || null } })} />
                                </label>
                              ))}
                            </div>
                            <div className={labelClass}>
                              {t("promotionCampaigns.homeCards.photo")}
                              <div className="mt-1 flex flex-wrap items-center gap-3">
                                <span className="relative h-20 w-[120px] overflow-hidden rounded-lg bg-muted">
                                  {/* eslint-disable-next-line @next/next/no-img-element -- admin preview of storage or poster URLs */}
                                  {(draft.imageUrl ?? candidate?.posterUrl) && <img src={(draft.imageUrl ?? candidate?.posterUrl)!} alt="" className="size-full object-cover" />}
                                </span>
                                <label className={`${busy ? "pointer-events-none opacity-50" : "cursor-pointer"} inline-flex h-9 items-center gap-2 rounded-[8px] border border-primary px-3 text-sm font-medium text-primary hover:bg-secondary`}>
                                  {uploading ? <Loader2 size={15} className="animate-spin" aria-hidden="true" /> : <ImagePlus size={15} aria-hidden="true" />}
                                  {t("promotionCampaigns.homeCards.upload")}
                                  <input type="file" accept="image/jpeg,image/png,image/webp" className="sr-only" disabled={busy}
                                    onChange={(event) => { const file = event.target.files?.[0]; event.target.value = ""; if (file) void uploadPhoto(index, file); }} />
                                </label>
                                {draft.imagePath && (
                                  <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => { dropPhoto(draft.imagePath); update(index, { imagePath: null, imageUrl: null }); }}>
                                    {t("promotionCampaigns.homeCards.usePoster")}
                                  </Button>
                                )}
                              </div>
                            </div>
                            <label className={labelClass}>
                              {t("promotionCampaigns.homeCards.stop")}
                              <select className={fieldClass} value={draft.locationId ?? ""} disabled={busy || !candidate} onChange={(event) => update(index, { locationId: event.target.value || null })}>
                                <option value="">{t("promotionCampaigns.homeCards.auto")}</option>
                                {candidate?.locations.map((location) => <option key={location.id} value={location.id}>{location.name}</option>)}
                              </select>
                            </label>
                            <label className="flex items-center justify-between gap-3 text-sm font-semibold text-foreground">
                              {t("promotionCampaigns.homeCards.showStalls")}
                              <Switch checked={draft.showStalls} disabled={busy} onCheckedChange={(checked) => update(index, { showStalls: checked })} />
                            </label>
                          </>
                        )}
                      </div>
                    )}
                  </li>
                );
              })}
            </ol>
          )}
        </div>

        <div className="flex shrink-0 flex-wrap items-center justify-end gap-2 border-t border-border px-5 py-3">
          {message && <p role="alert" className="mr-auto text-sm text-destructive">{message}</p>}
          <Button type="button" variant="outline" disabled={busy} onClick={() => void requestClose()}>{tCommon("actions.cancel")}</Button>
          <Button type="button" disabled={!dirty || busy || status !== "ready"} onClick={() => void save()}>
            {saving && <Loader2 size={15} className="animate-spin" aria-hidden="true" />}
            {tCommon("actions.save")}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
