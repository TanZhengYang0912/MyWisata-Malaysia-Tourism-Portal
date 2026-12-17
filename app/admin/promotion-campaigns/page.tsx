"use client";

import { useCallback, useEffect, useState } from "react";
import { Pagination } from "@/components/shared/pagination";
import { useActionFeedback } from "@/components/providers/action-feedback";
import { CalendarClock, ImagePlus, LayoutGrid, Loader2, MapPin, Megaphone, Pencil, Plus, RefreshCw, Save, Send, ShieldCheck, X } from "lucide-react";
import { useTranslation } from "react-i18next";
import { AdminMobileRecordCard } from "@/components/admin/admin-mobile-record-card";
import { AdminPageHeader, AdminPageShell } from "@/components/admin/admin-page-shell";
import { AdminHubTabs } from "@/components/admin/hub-tabs";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { AdminFilterBar, adminFilterControlClassName } from "@/components/admin/filter-bar";
import { paginateStaffConductRecords } from "@/components/admin/staff-conduct-filtering";
import { campaignCreateSchema } from "@/lib/promotion-campaigns/validation";
import { formatEventDateRange, getAdminEventScheduleStatus } from "@/lib/promotion-campaigns/locations";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { useAppDialog } from "@/components/providers/app-dialog";
import { DEFAULT_LOCALE, isAppLocale } from "@/lib/i18n/locale";
import { getMalaysiaDateInputValue, getMalaysiaDateRangeDefaults } from "@/lib/datetime/date-input";
import type { DateRange } from "@/lib/customer/explore-events";
import { isInvalidMalaysiaDateRange, malaysiaCalendarDateToIso } from "@/lib/datetime/malaysia";
import { PROMOTION_CAMPAIGN_STATUSES, type PromotionCampaignStatus } from "@/lib/promotion-campaigns/types";
import { EventLocationsEditor, toLocationPayload, type EditableLocation, type LocationDefaults } from "./event-locations-editor";
import { EventLocationsDialog } from "./event-locations-dialog";
import { DateRangeFilter } from "./date-range-filter";
import { RowActionsMenu } from "./row-actions-menu";
import { HomeCardsDialog } from "./home-cards-dialog";

type LocationRow = {
  id: string; name: string; address: string | null; lat: number | null; lng: number | null;
  starts_on: string; ends_on: string; opens_at: string; closes_at: string; status?: string; updated_at?: string;
  max_stalls?: number | null; applications_open?: boolean; applications_close_at?: string | null;
  approvals_close_at?: string | null; setup_starts_at?: string | null; place_id?: string | null; registrations?: { status: string }[];
};
type CampaignRow = {
  id: string; slug: string; title: string; summary: string; description: string;
  poster_url: string | null; operating_hours: string | null;
  status: PromotionCampaignStatus; starts_at: string; ends_at: string;
  created_by: string; updated_at: string; rejection_note: string | null;
  locations?: LocationRow[];
};

function toEditableLocations(rows: LocationRow[] | undefined): EditableLocation[] {
  return [...(rows ?? [])]
    .sort((left, right) => left.starts_on.localeCompare(right.starts_on))
    .map((row) => ({
      id: row.id, key: row.id, name: row.name, address: row.address ?? "", lat: row.lat, lng: row.lng,
      startsOn: row.starts_on, endsOn: row.ends_on, opensAt: row.opens_at.slice(0, 5), closesAt: row.closes_at.slice(0, 5),
      status: row.status === "cancelled" ? "cancelled" as const : "active" as const,
      updatedAt: row.updated_at,
      maxStalls: row.max_stalls ?? null, applicationsOpen: row.applications_open ?? false,
      applicationsCloseAt: row.applications_close_at ?? null, approvalsCloseAt: row.approvals_close_at ?? null, setupStartsAt: row.setup_starts_at ?? null, placeId: row.place_id ?? null,
      occupiedStalls: row.registrations?.filter((r) => r.status === "approved").length ?? 0,
      registrationCount: row.registrations?.length ?? 0,
      pendingReviewCount: row.registrations?.filter((r) => r.status === "pending").length ?? 0,
      changesRequestedCount: row.registrations?.filter((r) => r.status === "changes_requested").length ?? 0,
    }));
}
type DraftForm = {
  title: string; slug: string; summary: string; description: string;
  startsAt: string; endsAt: string; posterUrl: string | null; operatingHours: string;
};

function malaysiaLocalDateTime(value: string) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kuala_Lumpur", year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  }).formatToParts(new Date(value));
  const fields = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return `${fields.year}-${fields.month}-${fields.day}T${fields.hour}:${fields.minute}`;
}

function initialForm(): DraftForm {
  const defaults = getMalaysiaDateRangeDefaults();
  return { title: "", slug: "", summary: "", description: "", startsAt: defaults.from, endsAt: defaults.to, posterUrl: null, operatingHours: composeOperatingHours("10:00", "22:00") };
}

function formatTimeOfDay(hhmm: string): string {
  const [hour, minute] = hhmm.split(":").map(Number);
  if (!Number.isFinite(hour) || !Number.isFinite(minute)) return "";
  return new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit", hour12: true }).format(new Date(2000, 0, 1, hour, minute));
}

function composeOperatingHours(from: string, to: string): string {
  if (!from || !to) return "";
  return `${formatTimeOfDay(from)} – ${formatTimeOfDay(to)} daily`;
}

function parseOperatingHours(text: string): { from: string; to: string } | null {
  const match = text.match(/(\d{1,2}):(\d{2})\s*(AM|PM)\s*[–-]\s*(\d{1,2}):(\d{2})\s*(AM|PM)/i);
  if (!match) return null;
  const to24 = (hourText: string, minuteText: string, meridiem: string) => {
    let hour = Number(hourText) % 12;
    if (meridiem.toUpperCase() === "PM") hour += 12;
    return `${String(hour).padStart(2, "0")}:${minuteText}`;
  };
  return { from: to24(match[1], match[2], match[3]), to: to24(match[4], match[5], match[6]) };
}

function actionForStatus(status: PromotionCampaignStatus) {
  if (status === "draft" || status === "rejected") return ["submit"] as const;
  if (status === "pending_approval") return ["approve", "reject"] as const;
  if (status === "approved") return ["pause", "archive"] as const;
  if (status === "paused") return ["resume", "archive"] as const;
  return [] as const;
}

export default function PromotionCampaignsPage() {
  const { t, i18n } = useTranslation("admin");
  const { confirm, prompt } = useAppDialog();
  const locale = isAppLocale(i18n.resolvedLanguage) ? i18n.resolvedLanguage : DEFAULT_LOCALE;
  const [campaigns, setCampaigns] = useState<CampaignRow[]>([]);
  const [newFormBaseline, setNewFormBaseline] = useState<DraftForm>(initialForm);
  const [form, setForm] = useState<DraftForm>(newFormBaseline);
  const [editing, setEditing] = useState<CampaignRow | null>(null);
  const { showFeedback } = useActionFeedback();
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [forbidden, setForbidden] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const { t: tCommon } = useTranslation("common");
  const [hoursFrom, setHoursFrom] = useState("10:00");
  const [hoursTo, setHoursTo] = useState("22:00");
  const [formLocations, setFormLocations] = useState<EditableLocation[]>([]);
  const [openLocationsFor, setOpenLocationsFor] = useState<string | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [formLocationEditing, setFormLocationEditing] = useState(false);
  const [listLocationEditing, setListLocationEditing] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [touched, setTouched] = useState<Record<string, boolean>>({});
  const [query, setQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  // Lists start on events that have not ended; "all" and each schedule state stay selectable.
  const [scheduleFilter, setScheduleFilter] = useState("not_ended");
  const [dateRange, setDateRange] = useState<DateRange | null>(null);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(15);
  const [clock, setClock] = useState(() => new Date());
  const [homeCardsOpen, setHomeCardsOpen] = useState(false);
  // Home hero picks by event id, for the "Home N" pills; a failed read just shows no pills.
  const [homeSlots, setHomeSlots] = useState<Map<string, number>>(() => new Map());
  const childEditing = formLocationEditing || listLocationEditing;
  const awaitingApproval = editing?.status === "pending_approval";
  // Live and paused events can be corrected in place; the address stays fixed (shared links).
  const live = editing?.status === "approved" || editing?.status === "paused";
  const actualLocations = editing ? [...(campaigns.find(row => row.id === editing.id)?.locations ? toEditableLocations(campaigns.find(row => row.id === editing.id)?.locations) : toEditableLocations(editing.locations)), ...formLocations] : formLocations;
  let draftFields: Record<string, unknown>;
  try { draftFields = { ...form, startsAt: malaysiaCalendarDateToIso(form.startsAt, "start"), endsAt: malaysiaCalendarDateToIso(form.endsAt, "end") }; }
  catch { draftFields = { ...form, startsAt: "", endsAt: "" }; }
  const parsedFields = campaignCreateSchema.safeParse(draftFields);
  const fieldIssues = parsedFields.success ? [] : [...new Set(parsedFields.error.issues.map(issue => String(issue.path[0])))];
  const hoursInvalid = !hoursFrom || !hoursTo || hoursTo <= hoursFrom;
  const basicReady = parsedFields.success && !hoursInvalid;
  const hasOpenLocation = actualLocations.some(location => location.status !== "cancelled" && location.startsOn >= form.startsAt && location.endsOn <= form.endsAt && Date.parse(`${location.endsOn}T${location.closesAt.slice(0, 5)}:00+08:00`) > clock.getTime());
  const publishChecks = [
    { key: "basics", done: basicReady }, { key: "poster", done: Boolean(form.posterUrl) },
    { key: "location", done: hasOpenLocation }, { key: "savedLocations", done: !childEditing },
  ];
  const publishReady = publishChecks.every(check => check.done);
  const dirty = childEditing || Boolean(formLocations.length) || (editing
    ? [form.title !== editing.title, form.slug !== editing.slug, form.summary !== editing.summary, form.description !== editing.description, form.posterUrl !== editing.poster_url, form.operatingHours !== editing.operating_hours, form.startsAt !== malaysiaLocalDateTime(editing.starts_at).slice(0, 10), form.endsAt !== malaysiaLocalDateTime(editing.ends_at).slice(0, 10)].some(Boolean)
    : Boolean(form.title || form.slug || form.summary || form.description || form.posterUrl || form.startsAt !== newFormBaseline.startsAt || form.endsAt !== newFormBaseline.endsAt || form.operatingHours !== newFormBaseline.operatingHours));
  useEffect(() => {
    if (childEditing) return;
    const timer = setInterval(() => setClock(new Date()), 60000);
    return () => clearInterval(timer);
  }, [childEditing]);
  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ""; };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);
  const filteredCampaigns = campaigns.filter(campaign => (!query.trim() || `${campaign.title} ${campaign.slug}`.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()))
    && (statusFilter === "all" || campaign.status === statusFilter)
    && (scheduleFilter === "all" || (scheduleFilter === "not_ended" ? getAdminEventScheduleStatus(campaign, clock) !== "ended" : getAdminEventScheduleStatus(campaign, clock) === scheduleFilter))
    && (!dateRange || (malaysiaLocalDateTime(campaign.ends_at).slice(0, 10) >= dateRange.from && malaysiaLocalDateTime(campaign.starts_at).slice(0, 10) <= dateRange.to)));
  const pagedCampaigns = paginateStaffConductRecords(filteredCampaigns, page, pageSize);
  const openLocationsCampaign = campaigns.find((campaign) => campaign.id === openLocationsFor) ?? null;
  function pendingBooths(campaign: CampaignRow) { return (campaign.locations ?? []).reduce((sum, location) => sum + (location.registrations?.filter((row) => row.status === "pending").length ?? 0), 0); }
  function canPublishRow(campaign: CampaignRow) { return Boolean(campaign.poster_url && campaign.locations?.some(location => location.status !== "cancelled" && Date.parse(`${location.ends_on}T${location.closes_at.slice(0, 5)}:00+08:00`) > clock.getTime())); }
  function fieldProps(field: string) { return { name: field, disabled: busy || awaitingApproval, "aria-invalid": Boolean(touched[field] && fieldIssues.includes(field)), onBlur: () => setTouched(old => ({ ...old, [field]: true })) }; }
  function fieldError(field: string) { return touched[field] && fieldIssues.includes(field) ? <span role="alert" className="mt-1 block text-xs font-normal text-destructive">{t(`promotionCampaigns.form.fieldErrors.${field}`)}</span> : null; }


  const load = useCallback(async () => {
    try {
      const response = await fetch("/api/admin/promotion-campaigns", { cache: "no-store" });
      const payload = await response.json();
      if (response.status === 403 || response.status === 401) {
        setForbidden(true);
        return;
      }
      if (!response.ok) throw new Error(payload.error?.message || t("promotionCampaigns.errors.load"));
      setCampaigns(payload.data?.campaigns ?? []);
      setForbidden(false);
      return payload.data?.campaigns as CampaignRow[];
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : t("promotionCampaigns.errors.load"));
    } finally {
      setLoading(false);
    }
  }, [t]);

  const reload = useCallback(async () => {
    if (childEditing) return;
    setRefreshing(true);
    setError(null);
    try { await load(); } finally { setRefreshing(false); }
  }, [load, childEditing]);

  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => { void load(); }, [load]);

  useEffect(() => {
    let isCurrent = true;
    fetch("/api/admin/home-event-cards", { cache: "no-store" })
      .then((response) => (response.ok ? response.json() : null))
      .then((payload: { data?: { cards?: { campaignId: string; slot: number }[] } } | null) => {
        if (isCurrent && payload?.data?.cards) setHomeSlots(new Map(payload.data.cards.map((card) => [card.campaignId, card.slot])));
      })
      .catch(() => {});
    return () => { isCurrent = false; };
  }, []);
  // A pick shows its pill only while Home can show it (published and not ended); otherwise Home auto-fills that slot.
  function homeSlotOf(campaign: CampaignRow) {
    return campaign.status === "approved" && getAdminEventScheduleStatus(campaign, clock) !== "ended" ? homeSlots.get(campaign.id) : undefined;
  }
  function homePill(campaign: CampaignRow, className = "") {
    const slot = homeSlotOf(campaign);
    return slot ? <span className={`w-fit rounded-full bg-accent px-2 py-0.5 text-xs font-semibold text-primary ${className}`}>{t("promotionCampaigns.homeCards.pill", { slot })}</span> : null;
  }

  function resetForm() {
    const next = initialForm();
    setNewFormBaseline(next);
    setForm(next);
    setEditing(null);
    setHoursFrom("10:00");
    setHoursTo("22:00");
    setTouched({});
    setFormLocations([]);
  }

  function openNewEvent() {
    if (uploading || childEditing) return;
    resetForm();
    setFormOpen(true);
  }

  async function closeForm() {
    if (uploading || childEditing || busy || (dirty && !await confirm(t("promotionCampaigns.form.discardConfirm")))) return;
    resetForm();
    setFormOpen(false);
  }

  // New locations start on the event's dates and default hours; the admin adjusts per stop.
  function locationDefaultsFor(startsAt: string, endsAt: string): LocationDefaults {
    return { startsOn: startsAt.slice(0, 10), endsOn: endsAt.slice(0, 10), opensAt: hoursFrom || "10:00", closesAt: hoursTo || "22:00" };
  }

  async function editCampaign(campaign: CampaignRow) {
    if (uploading || childEditing || (dirty && !await confirm(t("promotionCampaigns.form.discardConfirm")))) return;
    setFormLocations([]);
    setTouched({});
    setEditing(campaign);
    setForm({
      title: campaign.title,
      slug: campaign.slug,
      summary: campaign.summary,
      description: campaign.description,
      startsAt: malaysiaLocalDateTime(campaign.starts_at).slice(0, 10),
      endsAt: malaysiaLocalDateTime(campaign.ends_at).slice(0, 10),
      posterUrl: campaign.poster_url,
      operatingHours: campaign.operating_hours ?? "",
    });
    const parsedHours = parseOperatingHours(campaign.operating_hours ?? "");
    setHoursFrom(parsedHours?.from ?? "");
    setHoursTo(parsedHours?.to ?? "");
    setFormOpen(true);
  }

  function updateOperatingHours(nextFrom: string, nextTo: string) {
    setHoursFrom(nextFrom);
    setHoursTo(nextTo);
    setForm((prev) => ({ ...prev, operatingHours: composeOperatingHours(nextFrom, nextTo) }));
  }

  async function handlePosterChange(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file) return;
    setUploading(true);
    try {
      const formData = new FormData();
      formData.append("file", file);
      const response = await fetch("/api/admin/promotion-campaigns/upload", { method: "POST", body: formData });
      const body = await response.json() as { data?: { url?: string }; error?: { message?: string } };
      if (!response.ok || !body.data?.url) throw new Error(body.error?.message ?? t("promotionCampaigns.errors.upload"));
      setForm((prev) => ({ ...prev, posterUrl: body.data!.url! }));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : t("promotionCampaigns.errors.upload"));
    } finally {
      setUploading(false);
      event.target.value = "";
    }
  }

  function removePoster() {
    setForm((prev) => ({ ...prev, posterUrl: null }));
  }

  async function publishCampaign(campaign: CampaignRow, progress?: (row: CampaignRow) => void) {
    let current = campaign;
    if (current.status === "draft" || current.status === "rejected") {
      const response = await fetch(`/api/admin/promotion-campaigns/${current.id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "submit", expectedUpdatedAt: current.updated_at }) });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error?.message || t("promotionCampaigns.errors.transition"));
      current = { ...current, ...payload.data };
      progress?.(current);
    }
    if (current.status !== "pending_approval") throw new Error(t("promotionCampaigns.errors.transition"));
    const response = await fetch(`/api/admin/promotion-campaigns/${current.id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "approve", expectedUpdatedAt: current.updated_at }) });
    const payload = await response.json();
    if (!response.ok) throw new Error(payload.error?.message || t("promotionCampaigns.errors.transition"));
    return { ...current, ...payload.data } as CampaignRow;
  }

  async function saveDraft(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const publish = (event.nativeEvent as SubmitEvent).submitter?.getAttribute("value") === "publish";
    if (uploading || childEditing || !basicReady || (publish && !publishReady)) {
      setTouched(Object.fromEntries(fieldIssues.map(field => [field, true])));
      setError(t("promotionCampaigns.form.completeChecklist"));
      return;
    }
    if (live && !await confirm(t("promotionCampaigns.form.liveSaveConfirm"))) return;
    setBusy(true); setError(null);
    let saved = editing;
    try {
      if (!awaitingApproval && (!editing || dirty || editing.status === "rejected")) {
        const datesUnchanged = editing && form.startsAt === malaysiaLocalDateTime(editing.starts_at).slice(0, 10) && form.endsAt === malaysiaLocalDateTime(editing.ends_at).slice(0, 10);
        const campaignPayload = { ...parsedFields.data!, startsAt: datesUnchanged ? editing.starts_at : malaysiaCalendarDateToIso(form.startsAt, "start"), endsAt: datesUnchanged ? editing.ends_at : malaysiaCalendarDateToIso(form.endsAt, "end") };
        const response = await fetch(editing ? `/api/admin/promotion-campaigns/${editing.id}` : "/api/admin/promotion-campaigns", { method: editing ? "PATCH" : "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(editing ? { action: "save_draft", campaign: { ...campaignPayload, expectedUpdatedAt: editing.updated_at } } : campaignPayload) });
        const payload = await response.json();
        if (!response.ok) throw new Error(payload.error?.message || t("promotionCampaigns.errors.save"));
        saved = payload.data as CampaignRow;
        setEditing(saved);
        const savedLocations = [...(saved.locations ?? campaigns.find(row => row.id === saved!.id)?.locations ?? [])];
        const pendingLocations = [...formLocations];
        for (let index = 0; index < pendingLocations.length; index += 1) {
          const location = pendingLocations[index];
          const locationResponse = await fetch(`/api/admin/promotion-campaigns/${saved.id}/locations`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(toLocationPayload(location)) });
          const locationPayload = await locationResponse.json().catch(() => ({}));
          if (!locationResponse.ok) throw new Error(locationPayload.error?.message ?? t("promotionCampaigns.locations.saveError"));
          if (locationPayload.data) savedLocations.push(locationPayload.data);
          saved = { ...saved, locations: savedLocations };
          setEditing(saved);
          setFormLocations(pendingLocations.slice(index + 1));
        }
      }
      if (!saved) throw new Error(t("promotionCampaigns.errors.save"));
      if (publish) await publishCampaign(saved, setEditing);
      showFeedback("success", t(publish ? "promotionCampaigns.form.published" : live ? "promotionCampaigns.form.liveSaved" : "promotionCampaigns.form.draftSaved"));
      resetForm();
      setFormOpen(false);
      await load();
    } catch (reason) {
      await load();
      setError(`${reason instanceof Error ? reason.message : t("promotionCampaigns.errors.save")}${saved ? ` ${t("promotionCampaigns.form.savedRecovery")}` : ""}`);
    } finally { setBusy(false); }
  }

  async function transition(campaign: CampaignRow, action: "submit" | "approve" | "reject" | "pause" | "resume" | "archive") {
    if (uploading || childEditing || editing?.id === campaign.id) return;
    let note: string | undefined;
    let confirmationMessage: string | null = null;
    if (action === "reject") {
      const value = await prompt(t("promotionCampaigns.prompts.rejectReason"));
      if (value === null) return;
      note = value;
    } else {
      switch (action) {
        case "submit": confirmationMessage = t("promotionCampaigns.prompts.confirm.submit"); break;
        case "approve": confirmationMessage = t("promotionCampaigns.prompts.confirm.approve"); break;
        case "pause": confirmationMessage = t("promotionCampaigns.prompts.confirm.pause"); break;
        case "resume": confirmationMessage = t("promotionCampaigns.prompts.confirm.resume"); break;
        case "archive": confirmationMessage = t("promotionCampaigns.prompts.confirm.archive"); break;
      }
      if (confirmationMessage && !await confirm(confirmationMessage)) return;
    }
    setBusy(true);
    setError(null);
    try {
      if (action === "submit") { await publishCampaign(campaign); await load(); return; }
      const response = await fetch(`/api/admin/promotion-campaigns/${campaign.id}`, {
        method: "PATCH", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, expectedUpdatedAt: campaign.updated_at, ...(note ? { note } : {}) }),
      });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error?.message || t("promotionCampaigns.errors.transition"));
      await reload();
    } catch (reason) {
      await load();
      setError(reason instanceof Error ? reason.message : t("promotionCampaigns.errors.transition"));
    } finally {
      setBusy(false);
    }
  }

  function renderCampaignActions(campaign: CampaignRow, mobile: boolean) {
    const buttonClassName = mobile
      ? "h-auto min-h-11 w-full min-w-0 whitespace-normal px-2 py-2 text-center text-xs leading-tight"
      : undefined;

    return (
      <div className={mobile ? "grid grid-cols-2 gap-2" : "flex flex-wrap justify-end gap-2"}>
        <Button
          type="button"
          variant="outline"
          size={mobile ? "default" : "sm"}
          className={buttonClassName}
          disabled={childEditing || busy || uploading}
          aria-haspopup="dialog"
          onClick={() => setOpenLocationsFor(campaign.id)}
        >
          <MapPin size={14} /> {t("promotionCampaigns.locations.toggle", { count: campaign.locations?.length ?? 0 })}
          {pendingBooths(campaign) > 0 && <span className="rounded-full bg-amber-100 px-1.5 text-[11px] font-semibold text-amber-900 dark:bg-amber-500/15 dark:text-amber-200"><span aria-hidden="true">{pendingBooths(campaign)}</span><span className="sr-only">{t("promotionCampaigns.booths.pending", { count: pendingBooths(campaign) })}</span></span>}
        </Button>
        {(campaign.status === "draft" || campaign.status === "rejected" || campaign.status === "approved" || campaign.status === "paused") && (
          <Button
            type="button"
            variant="outline"
            size={mobile ? "default" : "sm"}
            className={buttonClassName}
            disabled={busy || childEditing || uploading}
            onClick={() => void editCampaign(campaign)}
          >
            <Pencil size={14} /> {t("promotionCampaigns.actions.edit")}
          </Button>
        )}
        {actionForStatus(campaign.status).filter((action) => action !== "pause" && action !== "archive").map((action) => (
          <Button
            key={action}
            type="button"
            size={mobile ? "default" : "sm"}
            className={buttonClassName}
            variant={action === "reject" ? "outline" : "default"}
            disabled={busy || childEditing || uploading || editing?.id === campaign.id || ((action === "submit" || action === "approve" || action === "resume") && !canPublishRow(campaign))}
            title={(action === "submit" || action === "approve" || action === "resume") && !canPublishRow(campaign) ? t("promotionCampaigns.form.rowNotReady") : undefined}
            onClick={() => void transition(campaign, action)}
          >
            {action === "approve" ? <ShieldCheck size={14} /> : action === "submit" ? <Send size={14} /> : null}
            {t(`promotionCampaigns.actions.${action}`)}
          </Button>
        ))}
        <RowActionsMenu
          label={t("promotionCampaigns.actions.more", { title: campaign.title })}
          size={mobile ? "mobile" : "sm"}
          disabled={busy || childEditing || uploading || editing?.id === campaign.id}
          actions={actionForStatus(campaign.status).filter((action) => action === "pause" || action === "archive").map((action) => ({
            key: action,
            label: t(`promotionCampaigns.actions.${action}`),
            destructive: action === "archive",
            onSelect: () => void transition(campaign, action),
          }))}
        />
      </div>
    );
  }

  return (
    <AdminPageShell>
      <AdminPageHeader
        eyebrow={<><Megaphone size={15} /> {t("promotionCampaigns.eyebrow")}</>}
        title={t("promotionCampaigns.title")}
        actions={<div className="flex flex-wrap gap-2">
          <Button type="button" variant="outline" onClick={() => void reload()} disabled={loading || refreshing || busy || childEditing}><RefreshCw size={15} className="vp-ico-spin" /> {t("promotionCampaigns.refresh")}</Button>
          <Button type="button" variant="outline" onClick={() => setHomeCardsOpen(true)} disabled={loading || forbidden || busy || childEditing}><LayoutGrid size={15} /> {t("promotionCampaigns.homeCards.title")}</Button>
          <Button type="button" onClick={openNewEvent} disabled={loading || forbidden || busy || uploading || childEditing}><Plus size={15} /> {t("promotionCampaigns.actions.newEvent")}</Button>
        </div>}
      />
      <AdminHubTabs />

      {loading ? (
        <section className="rounded-2xl border border-border bg-card shadow-sm">
          <p role="status" className="sr-only">{t("promotionCampaigns.states.loading")}</p>
          <div aria-hidden="true" className="divide-y divide-border">
            {Array.from({ length: 5 }, (_, index) => (
              <div key={index} className="grid gap-4 p-5 xl:grid-cols-[minmax(0,1fr)_210px_120px_360px] xl:items-center">
                <div className="space-y-2"><div className="h-4 w-2/3 animate-pulse rounded bg-muted motion-reduce:animate-none" /><div className="h-3 w-1/3 animate-pulse rounded bg-muted motion-reduce:animate-none" /></div>
                <div className="h-4 w-40 animate-pulse rounded bg-muted motion-reduce:animate-none" />
                <div className="h-6 w-20 animate-pulse rounded-full bg-muted motion-reduce:animate-none" />
                <div className="flex gap-2 xl:justify-end">{[28, 16, 8].map((width) => <div key={width} style={{ width: width * 4 }} className="h-8 animate-pulse rounded-lg bg-muted motion-reduce:animate-none" />)}</div>
              </div>
            ))}
          </div>
        </section>
      ) : forbidden ? (
        <div role="alert" className="rounded-2xl border border-destructive/30 bg-destructive/10 p-5 text-sm text-destructive">{t("promotionCampaigns.errors.forbidden")}</div>
      ) : (
        <>
          {error && !formOpen && <p role="alert" className="rounded-xl border border-destructive/30 bg-destructive/10 px-4 py-3 text-sm text-destructive">{error}</p>}

          {/* No overflow-hidden: the Dates calendar and the row ⋯ menus must be able to extend past the list. */}
          <section className="rounded-2xl border border-border bg-card shadow-sm">
            <div className="border-b border-border px-5 py-4"><h2 className="font-bold text-foreground">{t("promotionCampaigns.list.title")}</h2><p className="mt-1 text-sm text-muted-foreground">{t("promotionCampaigns.list.description", { count: filteredCampaigns.length })}</p></div>
            <div className="p-4"><AdminFilterBar>
              <label className="text-xs text-muted-foreground">{t("promotionCampaigns.list.search")}<input disabled={childEditing} className={`${adminFilterControlClassName} ml-2`} type="search" value={query} onChange={event => { setQuery(event.target.value); setPage(1); }} /></label>
              <label className="text-xs text-muted-foreground">{t("promotionCampaigns.list.statusFilter")}<select disabled={childEditing} className={`${adminFilterControlClassName} ml-2`} value={statusFilter} onChange={event => { setStatusFilter(event.target.value); setPage(1); }}><option value="all">{tCommon("filters.all")}</option>{PROMOTION_CAMPAIGN_STATUSES.map(status => <option key={status} value={status}>{t(`promotionCampaigns.status.${status}`)}</option>)}</select></label>
              <label className="text-xs text-muted-foreground">{t("promotionCampaigns.list.scheduleLabel")}<select disabled={childEditing} className={`${adminFilterControlClassName} ml-2`} value={scheduleFilter} onChange={event => { setScheduleFilter(event.target.value); setPage(1); }}><option value="all">{tCommon("filters.all")}</option><option value="not_ended">{t("promotionCampaigns.filters.notEnded")}</option>{["unconfigured", "upcoming", "operating", "between_sessions", "ended"].map(status => <option key={status} value={status}>{t(`promotionCampaigns.schedule.${status}`)}</option>)}</select></label>
              <DateRangeFilter disabled={childEditing} today={getMalaysiaDateInputValue(clock)} value={dateRange} onChange={next => { setDateRange(next); setPage(1); }} />
              <select disabled={childEditing} aria-label={t("ui.pagination.perPage", { count: pageSize })} className={adminFilterControlClassName} value={pageSize} onChange={event => { setPageSize(Number(event.target.value)); setPage(1); }}>{[15,25,50].map(size => <option key={size} value={size}>{t("ui.pagination.perPage", { count: size })}</option>)}</select>
              <Button type="button" disabled={childEditing} variant="ghost" onClick={() => { setQuery(""); setStatusFilter("all"); setScheduleFilter("all"); setDateRange(null); setPage(1); }}>{tCommon("filters.clear")}</Button>
            </AdminFilterBar></div>
            {filteredCampaigns.length === 0 ? <div className="p-8 text-center"><CalendarClock size={24} className="mx-auto text-muted-foreground" /><p className="mt-3 font-semibold text-foreground">{t(campaigns.length ? "promotionCampaigns.list.noMatches" : "promotionCampaigns.states.empty")}</p><p className="mt-1 text-sm text-muted-foreground">{t("promotionCampaigns.states.emptyDescription")}</p></div> : <div className="divide-y divide-border">{pagedCampaigns.items.map((campaign) => {
              const dateRangeText = formatEventDateRange(malaysiaLocalDateTime(campaign.starts_at).slice(0, 10), malaysiaLocalDateTime(campaign.ends_at).slice(0, 10), locale);
              const allLocationsCancelled = Boolean(campaign.locations?.length && campaign.locations.every((location) => location.status === "cancelled"));

              return (
                <div key={campaign.id} className="min-w-0">
                  <AdminMobileRecordCard
                    className="rounded-none border-0 bg-transparent px-4 py-4 shadow-none xl:hidden"
                    header={(
                      <>
                        <div className="min-w-0 flex-1">
                          <h3 className="break-words text-sm font-semibold leading-5 text-foreground">{campaign.title}</h3>
                          <p className="mt-1 break-all text-[11px] leading-4 text-muted-foreground">/customer/events/{campaign.slug}</p>
                          {homePill(campaign, "mt-1.5 inline-block")}
                        </div>
                        <span className="max-w-[42%] shrink-0 break-words rounded-full bg-secondary px-2.5 py-1 text-center text-[11px] font-bold leading-tight text-foreground">
                          {t(`promotionCampaigns.status.${campaign.status}`)}
                        </span>
                      </>
                    )}
                    footer={renderCampaignActions(campaign, true)}
                  >
                    <div className="min-w-0 space-y-1">
                      <p className="break-words text-xs leading-5 text-foreground tabular-nums">{dateRangeText}</p>
                      {allLocationsCancelled && <p className="break-words text-xs text-destructive">{t("promotionCampaigns.allLocationsCancelled")}</p>}
                    </div>
                    {campaign.rejection_note && (
                      <p className="break-words rounded-lg bg-destructive/10 px-3 py-2 text-xs text-destructive">
                        <span>{t("promotionCampaigns.list.rejection")}</span><span aria-hidden="true">: </span><span>{campaign.rejection_note}</span>
                      </p>
                    )}
                  </AdminMobileRecordCard>

                  <article className="hidden gap-4 p-5 xl:grid xl:grid-cols-[minmax(0,1fr)_210px_120px_360px] xl:items-center">
                    <div className="min-w-0"><h3 className="break-words font-semibold text-foreground">{campaign.title}</h3><p className="mt-1 truncate text-xs text-muted-foreground">/customer/events/{campaign.slug}</p>{homePill(campaign, "mt-2 inline-block")}{campaign.rejection_note && <p className="mt-2 break-words rounded-lg bg-destructive/10 px-3 py-2 text-xs text-destructive"><span>{t("promotionCampaigns.list.rejection")}</span><span aria-hidden="true">: </span><span>{campaign.rejection_note}</span></p>}</div>
                    <p className="whitespace-nowrap text-sm text-foreground tabular-nums">{dateRangeText}</p>
                    <div><span className="w-fit rounded-full bg-secondary px-3 py-1 text-xs font-bold text-foreground">{t(`promotionCampaigns.status.${campaign.status}`)}</span>
                    {allLocationsCancelled && <p className="mt-2 text-xs text-destructive">{t("promotionCampaigns.allLocationsCancelled")}</p>}</div>
                    {renderCampaignActions(campaign, false)}
                  </article>
                </div>
              );
            })}</div>}
            <Pagination currentPage={pagedCampaigns.page} totalPages={pagedCampaigns.totalPages} totalItems={filteredCampaigns.length} pageSize={pageSize} onPageChange={setPage} disabled={childEditing} className="mt-0 border-t border-border px-5 py-3" />
          </section>

          {homeCardsOpen && <HomeCardsDialog onClose={() => setHomeCardsOpen(false)} onSaved={setHomeSlots} />}

          {openLocationsCampaign && (
            <EventLocationsDialog
              key={openLocationsCampaign.id}
              campaign={openLocationsCampaign}
              onClose={() => setOpenLocationsFor(null)}
              locations={toEditableLocations(openLocationsCampaign.locations)}
              defaults={locationDefaultsFor(malaysiaLocalDateTime(openLocationsCampaign.starts_at), malaysiaLocalDateTime(openLocationsCampaign.ends_at))}
              disabled={busy || openLocationsCampaign.status === "archived"}
              onChanged={async () => { await load(); }}
              onDraftChange={setListLocationEditing}
            />
          )}

          <Dialog open={formOpen} onOpenChange={(open) => { if (!open) void closeForm(); }}>
            <DialogContent hideCloseButton className="flex max-h-[calc(100dvh-2rem)] flex-col gap-0 overflow-hidden p-0 sm:max-w-3xl">
              <form noValidate onSubmit={(event) => void saveDraft(event)} className="flex min-h-0 flex-1 flex-col">
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-5 py-4 sm:px-6">
                  <DialogTitle className="text-lg font-bold text-foreground">{editing ? t("promotionCampaigns.form.editTitle") : t("promotionCampaigns.form.title")}</DialogTitle>
                  <Button type="button" variant="ghost" disabled={childEditing || busy || uploading} onClick={() => void closeForm()}><X size={15} /> {editing ? t("promotionCampaigns.form.cancelEdit") : tCommon("actions.cancel")}</Button>
                </div>
                <div className="min-h-0 flex-1 space-y-5 overflow-y-auto overscroll-contain px-5 py-5 sm:px-6">
                {error && <p role="alert" className="rounded-xl border border-destructive/30 bg-destructive/10 px-4 py-3 text-sm text-destructive">{error}</p>}
                {dirty && <p className="text-xs text-muted-foreground">{t("promotionCampaigns.form.unsaved")}</p>}
                {awaitingApproval && <p role="status" className="text-sm text-muted-foreground">{t("promotionCampaigns.form.pendingRecovery")}</p>}
                {live && <p role="status" data-live-event-edit className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200">{t("promotionCampaigns.form.liveEditing")}</p>}
                <div className="grid gap-4 md:grid-cols-2">
                  <label className="text-sm font-semibold text-foreground">{t("promotionCampaigns.form.name")}<Input {...fieldProps("title")} required minLength={3} maxLength={120} value={form.title} onChange={(event) => setForm({ ...form, title: event.target.value })} className="mt-2 h-10 w-full rounded-lg border border-border bg-background dark:bg-background px-3 font-normal" />{fieldError("title")}</label>
                  <label className="text-sm font-semibold text-foreground">{t("promotionCampaigns.form.slug")}<Input {...fieldProps("slug")} disabled={busy || awaitingApproval || live} required pattern="[a-z0-9]+(?:-[a-z0-9]+)*" minLength={3} maxLength={120} value={form.slug} onChange={(event) => setForm({ ...form, slug: event.target.value.toLowerCase().replace(/\s+/g, "-") })} className="mt-2 h-10 w-full rounded-lg border border-border bg-background dark:bg-background px-3 font-normal" />{fieldError("slug")}</label>
                  <p className="text-xs text-muted-foreground md:col-span-2">{t(live ? "promotionCampaigns.form.slugLocked" : "promotionCampaigns.form.slugHint")} <span className="break-all font-mono">/customer/events/{form.slug || "event-name"}</span></p>
                  <label className="text-sm font-semibold text-foreground md:col-span-2">{t("promotionCampaigns.form.summary")}<Input {...fieldProps("summary")} required minLength={10} maxLength={240} value={form.summary} onChange={(event) => setForm({ ...form, summary: event.target.value })} className="mt-2 h-10 w-full rounded-lg border border-border bg-background dark:bg-background px-3 font-normal" />{fieldError("summary") ?? <span className="mt-1 block text-xs font-normal text-muted-foreground">{t("promotionCampaigns.form.hints.summary")}</span>}</label>
                  <label className="text-sm font-semibold text-foreground md:col-span-2">{t("promotionCampaigns.form.description")}<Textarea {...fieldProps("description")} required minLength={10} maxLength={5000} rows={4} value={form.description} onChange={(event) => setForm({ ...form, description: event.target.value })} className="mt-2 w-full rounded-lg border border-border bg-background dark:bg-background px-3 py-2 font-normal" />{fieldError("description") ?? <span className="mt-1 block text-xs font-normal text-muted-foreground">{t("promotionCampaigns.form.hints.description")}</span>}</label>
                  <label className="text-sm font-semibold text-foreground">{t("promotionCampaigns.form.startsAt")}<Input {...fieldProps("startsAt")} required type="date" value={form.startsAt} onChange={(event) => setForm({ ...form, startsAt: event.target.value })} className="mt-2 h-10 w-full rounded-lg border border-border bg-background dark:bg-background px-3 font-normal" />{fieldError("startsAt")}</label>
                  <label className="text-sm font-semibold text-foreground">{t("promotionCampaigns.form.endsAt")}<Input {...fieldProps("endsAt")} required type="date" min={form.startsAt || undefined} value={form.endsAt} onChange={(event) => setForm({ ...form, endsAt: event.target.value })} className="mt-2 h-10 w-full rounded-lg border border-border bg-background dark:bg-background px-3 font-normal" />{fieldError("endsAt")}</label>
                  <div className="md:col-span-2">
                    <span className="text-sm font-semibold text-foreground">{t("promotionCampaigns.form.operatingHours")}</span>
                    <p className="mt-1 text-xs text-muted-foreground">{t("promotionCampaigns.form.defaultsHint")}</p>
                    <div className="mt-2 grid gap-3 sm:grid-cols-2">
                      <label className="text-xs font-semibold text-muted-foreground">{t("promotionCampaigns.form.operatingHoursFrom")}<Input disabled={busy || awaitingApproval} required type="time" value={hoursFrom} onChange={(event) => updateOperatingHours(event.target.value, hoursTo)} className="mt-1 h-10 w-full rounded-lg border border-border bg-background dark:bg-background px-3 font-normal text-foreground" /></label>
                      <label className="text-xs font-semibold text-muted-foreground">{t("promotionCampaigns.form.operatingHoursTo")}<Input disabled={busy || awaitingApproval} required type="time" value={hoursTo} min={hoursFrom || undefined} onChange={(event) => updateOperatingHours(hoursFrom, event.target.value)} className="mt-1 h-10 w-full rounded-lg border border-border bg-background dark:bg-background px-3 font-normal text-foreground" /></label>
                    </div>
                    {form.operatingHours && <p className="mt-1.5 text-xs text-muted-foreground">{form.operatingHours}</p>}
                    {hoursFrom && hoursTo && hoursTo <= hoursFrom && <p role="alert" className="mt-1.5 text-xs text-destructive">{t("promotionCampaigns.form.invalidOperatingHours")}</p>}
                  </div>
                </div>
                <div>
                  <span className="mb-1 block text-sm font-semibold text-foreground">{t("promotionCampaigns.form.poster")}</span>
                  {form.posterUrl ? (
                    <div className="flex items-center gap-3">
                      <button type="button" aria-label={t("promotionCampaigns.form.previewPoster")} onClick={() => setPreviewUrl(form.posterUrl)} className="rounded-lg border border-border focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40">
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img src={form.posterUrl} alt="" className="h-16 w-16 rounded-lg object-cover" />
                      </button>
                      {live ? (
                        // A live event must keep a poster, so it can be replaced but not removed.
                        <label className="inline-flex cursor-pointer items-center gap-2 rounded-lg border border-border px-3 py-2 text-sm font-medium text-foreground hover:bg-secondary">
                          {uploading ? <Loader2 className="animate-spin" size={16} aria-hidden="true" /> : <ImagePlus size={16} aria-hidden="true" />}
                          {t("promotionCampaigns.form.replacePoster")}
                          <input type="file" accept="image/jpeg,image/png,image/webp" className="hidden" onChange={(event) => void handlePosterChange(event)} disabled={uploading || busy} />
                        </label>
                      ) : <Button type="button" variant="destructive" size="sm" disabled={busy || awaitingApproval} onClick={removePoster}><X size={14} aria-hidden="true" /> {t("promotionCampaigns.form.removePoster")}</Button>}
                    </div>
                  ) : (
                    <label className="inline-flex cursor-pointer items-center gap-2 rounded-lg border border-border px-3 py-2 text-sm font-medium text-foreground hover:bg-secondary">
                      {uploading ? <Loader2 className="animate-spin" size={16} aria-hidden="true" /> : <ImagePlus size={16} aria-hidden="true" />}
                      {t("promotionCampaigns.form.choosePoster")}
                      <input type="file" accept="image/jpeg,image/png,image/webp" className="hidden" onChange={(event) => void handlePosterChange(event)} disabled={uploading || busy || awaitingApproval} />
                    </label>
                  )}
                </div>
                <div className="rounded-xl border border-border p-4">
                  <EventLocationsEditor
                    campaignId={editing?.id ?? null}
                    locations={actualLocations}
                    defaults={locationDefaultsFor(form.startsAt, form.endsAt)}
                    onLocalChange={setFormLocations}
                    onDraftChange={setFormLocationEditing}
                    onSavedLocation={key => setFormLocations(old => old.filter(location => location.key !== key))}
                    disabled={busy || awaitingApproval}
                    onSaved={async () => { await load(); }}
                  />
                </div>
                {isInvalidMalaysiaDateRange(form.startsAt, form.endsAt) && <p role="alert" className="text-sm text-destructive">{t("promotionCampaigns.form.invalidRange")}</p>}
                {!live && <section className="rounded-xl border border-border bg-background p-4" aria-label={t("promotionCampaigns.form.checklistTitle")}>
                  <h3 className="text-sm font-semibold">{t("promotionCampaigns.form.checklistTitle")}</h3>
                  <ul className="mt-2 grid gap-2 text-xs sm:grid-cols-2">{publishChecks.map(check => <li key={check.key} className={check.done ? "text-foreground" : "text-muted-foreground"}>{t(check.done ? "promotionCampaigns.form.checkDone" : "promotionCampaigns.form.checkMissing", { item: t(`promotionCampaigns.form.checks.${check.key}`) })}</li>)}</ul>
                  {!publishReady && <p className="mt-2 text-xs text-muted-foreground">{t("promotionCampaigns.form.completeChecklist")}</p>}
                </section>}
                </div>
                <div className="flex flex-wrap gap-2 border-t border-border px-5 py-4 sm:px-6">
                  <Button type="submit" name="intent" value="draft" variant="outline" disabled={busy || uploading || childEditing || !basicReady || awaitingApproval}><Save size={15} /> {editing ? t("promotionCampaigns.form.saveChanges") : t("promotionCampaigns.form.saveOnly")}</Button>
                  {!live && <Button type="submit" name="intent" value="publish" disabled={busy || uploading || childEditing || !publishReady}><Send size={15} /> {t("promotionCampaigns.form.saveDraft")}</Button>}
                  <span className="self-center text-xs text-muted-foreground">{t("promotionCampaigns.form.timezone")}</span>
                </div>
              </form>
            </DialogContent>
          </Dialog>

          <Dialog open={Boolean(previewUrl)} onOpenChange={(open) => { if (!open) setPreviewUrl(null); }}>
            <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto overscroll-contain sm:max-w-xl">
              <DialogTitle className="sr-only">{t("promotionCampaigns.form.poster")}</DialogTitle>
              {previewUrl && (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={previewUrl} alt="" className="max-h-[calc(100dvh-8rem)] w-full rounded-lg object-contain" />
              )}
            </DialogContent>
          </Dialog>
        </>
      )}
    </AdminPageShell>
  );
}
