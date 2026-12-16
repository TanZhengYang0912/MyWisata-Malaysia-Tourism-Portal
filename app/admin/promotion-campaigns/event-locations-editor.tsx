"use client";

import { useEffect, useRef, useState } from "react";
import { Ban, CalendarDays, ChevronLeft, Clock, Pencil, Plus, Trash2, X } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Input } from "@/components/ui/input";
import { MapView } from "@/components/map/map-view";
import { useAppDialog } from "@/components/providers/app-dialog";
import { useActionFeedback } from "@/components/providers/action-feedback";
import { LocationSearch, type PlaceHit } from "./location-search";
import { RowActionsMenu } from "./row-actions-menu";
import { DEFAULT_LOCALE, isAppLocale } from "@/lib/i18n/locale";
import { campaignLocationSchema } from "@/lib/promotion-campaigns/validation";
import { malaysiaDateTimeLocalToIso } from "@/lib/datetime/malaysia";
import { getMalaysiaDateTimeLocalValue } from "@/lib/datetime/date-input";
import { createClient } from "@/lib/supabase/client";
import { haversineKm } from "@/backend/core/helpers";
import { formatEventDateRange, formatEventHours } from "@/lib/promotion-campaigns/locations";

export type EditableLocation = {
  /** null until the location exists in the database (create-event flow). */
  id: string | null;
  key: string;
  name: string;
  address: string;
  lat: number | null;
  lng: number | null;
  startsOn: string;
  endsOn: string;
  opensAt: string;
  closesAt: string;
  /** Cancelled locations stay listed but can no longer be edited. */
  status?: "active" | "cancelled";
  updatedAt?: string;
  maxStalls?: number | null;
  applicationsOpen?: boolean;
  applicationsCloseAt?: string | null;
  approvalsCloseAt?: string | null;
  setupStartsAt?: string | null;
  /** The listed place (POI) this location runs at. */
  placeId?: string | null;
  occupiedStalls?: number;
  pendingReviewCount?: number;
  changesRequestedCount?: number;
  /** All booth registrations at this location, any status (drives the "Booths (n)" toggle). */
  registrationCount?: number;
};

export type LocationDefaults = Pick<EditableLocation, "startsOn" | "endsOn" | "opensAt" | "closesAt">;

type Props = {
  /** null = the event isn't saved yet; edits stay local and are saved on publish. */
  campaignId: string | null;
  locations: EditableLocation[];
  defaults: LocationDefaults;
  onLocalChange?: (next: EditableLocation[]) => void;
  onSaved?: () => void | Promise<void>;
  disabled?: boolean;
  onDraftChange?: (open: boolean) => void;
  onSavedLocation?: (key: string) => void;
  /** Locations dialog: no heading, editing replaces the list (with Back), Save and Add sit in sticky bars. */
  inDialog?: boolean;
  /** Extra content under a location card, e.g. its booth list. */
  renderLocationExtra?: (location: EditableLocation) => React.ReactNode;
  /** Reports a location's ⋯ menu opening or closing (the dialog keeps Escape for the menu while one is open). */
  onMenuOpenChange?: (open: boolean) => void;
};

const KUALA_LUMPUR: [number, number] = [3.139, 101.6869];
const inputClass = "mt-1 h-10 w-full rounded-lg border border-border bg-background dark:bg-background px-3 text-sm font-normal text-foreground";

type ListedPlace = { id: string; name: string; lat: number | null; lng: number | null };

/** Active listed places within about 1 km of the pin (a ±0.01° box), nearest first. The box keeps the read small. */
async function loadNearbyPlaces(lat: number, lng: number): Promise<ListedPlace[]> {
  const { data } = await createClient().from("places").select("id,name,lat,lng").eq("level", "poi").eq("status", "active")
    .gte("lat", lat - 0.01).lte("lat", lat + 0.01).gte("lng", lng - 0.01).lte("lng", lng + 0.01).limit(50);
  const distance = (place: ListedPlace) => place.lat === null || place.lng === null ? Infinity : haversineKm({ lat, lng }, { lat: place.lat, lng: place.lng });
  return [...((data ?? []) as ListedPlace[])].sort((left, right) => distance(left) - distance(right));
}

async function loadListedPlace(id: string): Promise<ListedPlace | null> {
  const { data } = await createClient().from("places").select("id,name,lat,lng").eq("id", id).maybeSingle();
  return (data as ListedPlace | null) ?? null;
}

export function toLocationPayload(location: EditableLocation) {
  return {
    name: location.name.trim(),
    address: location.address.trim() || null,
    lat: location.lat,
    lng: location.lng,
    startsOn: location.startsOn,
    endsOn: location.endsOn,
    opensAt: location.opensAt,
    closesAt: location.closesAt,
    ...(location.maxStalls !== undefined ? { maxStalls: location.maxStalls } : {}),
    ...(location.applicationsOpen !== undefined ? { applicationsOpen: location.applicationsOpen } : {}),
    ...(location.applicationsCloseAt !== undefined ? { applicationsCloseAt: location.applicationsCloseAt } : {}),
    ...(location.approvalsCloseAt !== undefined ? { approvalsCloseAt: location.approvalsCloseAt } : {}),
    ...(location.setupStartsAt !== undefined ? { setupStartsAt: location.setupStartsAt } : {}),
    ...(location.placeId !== undefined ? { placeId: location.placeId } : {}),
  };
}

function isValid(location: EditableLocation) {
  return campaignLocationSchema.safeParse(toLocationPayload(location)).success;
}

export function EventLocationsEditor({ campaignId, locations, defaults, onLocalChange, onSaved, onDraftChange, onSavedLocation, disabled = false, inDialog = false, renderLocationExtra, onMenuOpenChange }: Props) {
  const { t, i18n } = useTranslation("admin");
  const { confirm, prompt } = useAppDialog();
  const locale = isAppLocale(i18n.resolvedLanguage) ? i18n.resolvedLanguage : DEFAULT_LOCALE;
  const [draft, setDraft] = useState<EditableLocation | null>(null);
  const draftOpen = Boolean(draft);
  const validation = draft ? campaignLocationSchema.safeParse(toLocationPayload(draft)) : null;
  const invalidFields = validation && !validation.success ? [...new Set(validation.error.issues.map(issue => String(issue.path[0])))].map(field => t(`promotionCampaigns.locations.${field === "lat" || field === "lng" ? "pin" : field === "placeId" ? "place" : field}`)).join(" · ") : "";
  useEffect(() => { onDraftChange?.(draftOpen); return () => onDraftChange?.(false); }, [draftOpen, onDraftChange]);
  const [busy, setBusy] = useState(false);
  const [clock, setClock] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setClock(Date.now()), 60000);
    return () => clearInterval(timer);
  }, []);
  const [error, setError] = useState<string | null>(null);
  const [changeReason, setChangeReason] = useState("");
  const [impact, setImpact] = useState<{ affectedReservations: number; affectedVendors: number; incompatibleSlots: number } | null>(null);
  const [searchText, setSearchText] = useState("");
  const reverseRequest = useRef(0);
  // Listed places near the pin. Every way of moving the pin (search, the place-pin button, dragging) changes lat/lng,
  // so one effect keyed on them covers all three; a later answer wins over an earlier one.
  const [nearbyPlaces, setNearbyPlaces] = useState<ListedPlace[]>([]);
  const [linkedPlace, setLinkedPlace] = useState<ListedPlace | null>(null);
  const placeRequest = useRef(0);
  const draftLat = draft?.lat ?? null;
  const draftLng = draft?.lng ?? null;
  const draftPlaceId = draft?.placeId ?? null;
  useEffect(() => {
    if (draftLat === null || draftLng === null) return;
    const id = ++placeRequest.current;
    void loadNearbyPlaces(draftLat, draftLng).then((places) => { if (id === placeRequest.current) setNearbyPlaces(places); }, () => undefined);
  }, [draftLat, draftLng]);
  // The current link is never dropped for being far from the pin: it is read by id and listed first.
  const linkedMissing = Boolean(draftPlaceId) && !nearbyPlaces.some((place) => place.id === draftPlaceId) && linkedPlace?.id !== draftPlaceId;
  useEffect(() => {
    if (!linkedMissing || !draftPlaceId) return;
    let current = true;
    void loadListedPlace(draftPlaceId).then((place) => { if (current) setLinkedPlace(place); }, () => undefined);
    return () => { current = false; };
  }, [linkedMissing, draftPlaceId]);
  const placeOptions = draftPlaceId && linkedPlace?.id === draftPlaceId && !nearbyPlaces.some((place) => place.id === draftPlaceId)
    ? [linkedPlace, ...nearbyPlaces]
    : nearbyPlaces;
  const { showFeedback } = useActionFeedback();

  function openDraft(location: EditableLocation) {
    setError(null);
    setChangeReason("");
    setImpact(null);
    setSearchText(location.address);
    setDraft(location);
  }

  function startAdd() {
    openDraft({ id: null, key: `new-${Date.now()}`, name: "", address: "", lat: null, lng: null, maxStalls: null, applicationsOpen: false, applicationsCloseAt: null, approvalsCloseAt: null, setupStartsAt: null, ...defaults });
  }

  /** A search result drops the pin there and fills an empty address. */
  function choosePlace(hit: PlaceHit) {
    setSearchText(hit.label);
    setDraft((current) => (current ? { ...current, lat: hit.lat, lng: hit.lng, address: current.address.trim() ? current.address : hit.label } : current));
  }

  /** Dragging the pin shows the place under it in the search box. */
  async function dragPin(lat: number, lng: number) {
    update({ lat, lng });
    const id = ++reverseRequest.current;
    try {
      const response = await fetch(`/api/geocode?lat=${lat}&lng=${lng}`);
      const body = await response.json() as { data?: { results?: PlaceHit[] } };
      const label = body.data?.results?.[0]?.label;
      if (label && id === reverseRequest.current) {
        setSearchText(label);
        setDraft((current) => (current && !current.address.trim() ? { ...current, address: label } : current));
      }
    } catch {
      // Keep the pin; the name is only a convenience.
    }
  }

  async function saveDraft() {
    if (!draft) return;
    if (!isValid(draft)) { setError(t("promotionCampaigns.locations.invalid")); return; }
    setError(null);
    if (!campaignId) {
      const exists = locations.some((location) => location.key === draft.key);
      onLocalChange?.(exists ? locations.map((location) => (location.key === draft.key ? draft : location)) : [...locations, draft]);
      setDraft(null);
      return;
    }
    setBusy(true);
    try {
      const url = draft.id
        ? `/api/admin/promotion-campaigns/${campaignId}/locations/${draft.id}`
        : `/api/admin/promotion-campaigns/${campaignId}/locations`;
      let expectedUpdatedAt = draft.updatedAt;
      if (draft.id) {
        if (!expectedUpdatedAt) throw new Error(t("promotionCampaigns.locations.errors.CONFLICT"));
        const previewResponse = await fetch(`${url}/preview`, {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ ...toLocationPayload(draft), expectedUpdatedAt }),
        });
        const preview = await previewResponse.json();
        if (!previewResponse.ok) throw new Error(t(`promotionCampaigns.locations.errors.${preview.error?.code || "SAVE_FAILED"}`));
        setImpact(preview.data);
        expectedUpdatedAt = preview.data.locationUpdatedAt;
        if (preview.data.blockingReasons?.length) throw new Error(t(`promotionCampaigns.locations.errors.${preview.data.blockingReasons[0]}`));
        const original = locations.find((location) => location.id === draft.id);
        const changed = !original || JSON.stringify(toLocationPayload(original)) !== JSON.stringify(toLocationPayload(draft));
        if (changed && (preview.data.affectedVendors > 0 || preview.data.requiresReason)) {
          if (changeReason.trim().length < 5) throw new Error(t("promotionCampaigns.locations.errors.REASON_REQUIRED"));
          if (preview.data.affectedVendors > 0 && !await confirm(t("promotionCampaigns.locations.previewConfirm", { affectedVendors: Number(preview.data.affectedVendors) }))) return;
        }
      }
      const response = await fetch(url, {
        method: draft.id ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...toLocationPayload(draft), ...(draft.id ? { expectedUpdatedAt, ...(changeReason.trim() ? { reason: changeReason.trim() } : {}) } : {}) }),
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(t(`promotionCampaigns.locations.errors.${payload.error?.code || "SAVE_FAILED"}`));
      onSavedLocation?.(draft.key);
      setDraft(null);
      await onSaved?.();
      showFeedback("success", t(payload.data?.notificationQueued ? "promotionCampaigns.locations.notificationQueued" : "promotionCampaigns.locations.changesSaved"));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : t("promotionCampaigns.locations.saveError"));
    } finally {
      setBusy(false);
    }
  }

  async function remove(location: EditableLocation) {
    if (!await confirm(t("promotionCampaigns.locations.confirmRemove"))) return;
    setError(null);
    if (!campaignId || !location.id) {
      onLocalChange?.(locations.filter((entry) => entry.key !== location.key));
      return;
    }
    setBusy(true);
    try {
      const response = await fetch(`/api/admin/promotion-campaigns/${campaignId}/locations/${location.id}`, { method: "DELETE" });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(payload.error?.message || t("promotionCampaigns.locations.saveError"));
      await onSaved?.();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : t("promotionCampaigns.locations.saveError"));
    } finally {
      setBusy(false);
    }
  }

  async function cancelLocation(location: EditableLocation) {
    if (!campaignId || !location.id) return;
    const reason = await prompt(t("promotionCampaigns.locations.cancelPrompt", { name: location.name }));
    if (reason === null) return;
    if (reason.trim().length < 5) { setError(t("promotionCampaigns.locations.cancelReasonRequired")); return; }
    setBusy(true);
    setError(null);
    try {
      const response = await fetch(`/api/admin/promotion-campaigns/${campaignId}/locations/${location.id}/cancel`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reason: reason.trim() }),
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(payload.error?.message || t("promotionCampaigns.locations.cancelError"));
      await onSaved?.();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : t("promotionCampaigns.locations.cancelError"));
    } finally {
      setBusy(false);
    }
  }

  const update = (patch: Partial<EditableLocation>) => setDraft((current) => (current ? { ...current, ...patch } : current));
  const pin: [number, number] | null = draft && draft.lat !== null && draft.lng !== null ? [draft.lat, draft.lng] : null;

  const stickyBar = "sticky bottom-0 z-10 -mx-5 -mb-4 border-t border-border bg-card px-5 py-3";
  const closeDraft = () => { setDraft(null); setError(null); };

  return (
    <div className="space-y-3">
      {!inDialog && <p className="text-sm font-semibold text-foreground">{t("promotionCampaigns.locations.title")}</p>}

      {locations.length === 0 && !draft && (
        <p className="rounded-lg border border-dashed border-border px-3 py-3 text-xs text-muted-foreground">{t("promotionCampaigns.locations.empty")}</p>
      )}

      {locations.length > 0 && !(inDialog && draft) && (
        <ul className="space-y-2.5">
          {locations.map((location, index) => (
            <li key={location.key} className="rounded-xl border border-border bg-card">
              <div className="flex items-start justify-between gap-3 p-3.5">
                <div className="min-w-0 text-sm">
                  <p className="flex items-center gap-1.5 font-semibold text-foreground">
                    <span className="flex size-[18px] shrink-0 items-center justify-center rounded-full bg-primary/10 text-[10.5px] font-bold text-primary" aria-hidden="true">{index + 1}</span>{location.name}
                    {location.status === "cancelled" && <span className="rounded-full bg-destructive/10 px-2 py-0.5 text-[11px] font-bold text-destructive">{t("promotionCampaigns.locations.cancelled")}</span>}
                  </p>
                  <p className="mt-0.5 break-words pl-[24px] text-xs text-muted-foreground">{location.address || t("promotionCampaigns.locations.addressTba")}</p>
                  <p className="mt-1 flex flex-wrap gap-x-3.5 gap-y-0.5 pl-[24px] text-xs text-muted-foreground">
                    <span className="flex items-center gap-1"><CalendarDays size={12} aria-hidden="true" />{formatEventDateRange(location.startsOn, location.endsOn, locale)}</span>
                    <span className="flex items-center gap-1"><Clock size={12} aria-hidden="true" />{formatEventHours(location.opensAt, location.closesAt, locale)}</span>
                    <span>{location.maxStalls == null
                      ? t("promotionCampaigns.locations.capacityNotSet")
                      : t("promotionCampaigns.locations.capacityShort", { occupied: location.occupiedStalls ?? 0, capacity: location.maxStalls })}</span>
                    <span>{t(location.applicationsOpen && location.applicationsCloseAt && Date.parse(location.applicationsCloseAt) > clock
                      ? "promotionCampaigns.locations.intakeOpen" : "promotionCampaigns.locations.intakeClosed")}</span>
                  </p>
                </div>
                {!disabled && location.status !== "cancelled" && (
                  <div className="flex shrink-0 gap-2">
                    <Button type="button" variant="outline" size="sm" disabled={busy || draftOpen} onClick={() => openDraft(location)}>
                      <Pencil size={13} aria-hidden="true" /> {t("promotionCampaigns.locations.edit")}
                    </Button>
                    <RowActionsMenu
                      label={t("promotionCampaigns.locations.more", { name: location.name })}
                      disabled={busy || draftOpen}
                      onOpenChange={onMenuOpenChange}
                      actions={[
                        ...(campaignId && location.id ? [{ key: "cancel", label: t("promotionCampaigns.locations.cancelLocation"), icon: <Ban size={13} aria-hidden="true" />, onSelect: () => void cancelLocation(location) }] : []),
                        { key: "remove", label: t("promotionCampaigns.locations.remove"), icon: <Trash2 size={13} aria-hidden="true" />, destructive: true, onSelect: () => void remove(location) },
                      ]}
                    />
                  </div>
                )}
              </div>
              {renderLocationExtra?.(location)}
            </li>
          ))}
        </ul>
      )}

      {draft ? (
        <div className={inDialog ? "space-y-3" : "space-y-3 rounded-xl border border-primary/30 bg-primary/[0.03] p-4"}>
          <div className="grid gap-3 md:grid-cols-2">
            <div className="flex items-center gap-2 md:col-span-2">
              {inDialog && (
                <Button type="button" variant="ghost" size="icon" className="size-8 shrink-0 rounded-full" aria-label={t("promotionCampaigns.locations.back")} disabled={busy} onClick={closeDraft}>
                  <ChevronLeft size={18} aria-hidden="true" />
                </Button>
              )}
              <h3 className="font-semibold">{locations.some((location) => location.key === draft.key)
                ? t("promotionCampaigns.locations.placeHeading")
                : t("promotionCampaigns.locations.newLocation", { number: locations.length + 1 })}</h3>
            </div>
            <label className="text-xs font-semibold text-muted-foreground">{t("promotionCampaigns.locations.name")}
              <Input value={draft.name} maxLength={120} onChange={(event) => update({ name: event.target.value })} className={inputClass} />
            </label>
            <label className="text-xs font-semibold text-muted-foreground">{t("promotionCampaigns.locations.address")}
              <Input value={draft.address} maxLength={300} onChange={(event) => update({ address: event.target.value })} className={inputClass} />
            </label>
            <div className="md:col-span-2">
            <p className="text-xs font-semibold text-muted-foreground">{t("promotionCampaigns.locations.pin")}</p>
            <p className="mt-0.5 text-xs text-muted-foreground">
              {/* "lng" would be read by i18next as a language override, so the placeholders are latitude/longitude. */}
              {pin ? t("promotionCampaigns.locations.pinSet", { latitude: pin[0].toFixed(5), longitude: pin[1].toFixed(5) }) : t("promotionCampaigns.locations.pinHint")}
            </p>
            <div className="mt-2">
              <LocationSearch value={searchText} onChange={setSearchText} onSelect={choosePlace} />
            </div>
            <div className="mt-2 h-[26rem] overflow-hidden rounded-xl">
              <MapView
                pins={[]}
                center={pin ?? KUALA_LUMPUR}
                zoom={pin ? 16 : 11}
                height={416}
                userLocation={pin ?? undefined}
                onUserLocationDrag={(lat, lng) => void dragPin(lat, lng)}
                markerStyle="pin"
              />
            </div>
            {!pin && <Button type="button" variant="outline" className="mt-2" onClick={() => update({ lat: KUALA_LUMPUR[0], lng: KUALA_LUMPUR[1] })}>{t("promotionCampaigns.locations.placePin")}</Button>}
            {pin && (
              <Button type="button" variant="ghost" size="sm" className="mt-1" onClick={() => { reverseRequest.current += 1; update({ lat: null, lng: null }); }}>
                <X size={13} aria-hidden="true" /> {t("promotionCampaigns.locations.clearPin")}
              </Button>
            )}
            {pin && (
              <label className="mt-3 block text-xs font-semibold text-muted-foreground">{t("promotionCampaigns.locations.place")}
                <select value={draft.placeId ?? ""} onChange={(event) => update({ placeId: event.target.value || null })} className={inputClass}>
                  <option value="">{t("promotionCampaigns.locations.placeNone")}</option>
                  {placeOptions.map((place) => <option key={place.id} value={place.id}>{place.name}</option>)}
                </select>
              </label>
            )}
          </div>
            <h3 className="font-semibold md:col-span-2">{t("promotionCampaigns.locations.scheduleHeading")}</h3>
            <label className="text-xs font-semibold text-muted-foreground">{t("promotionCampaigns.locations.startsOn")}
              <Input type="date" value={draft.startsOn} onChange={(event) => update({ startsOn: event.target.value })} className={inputClass} />
            </label>
            <label className="text-xs font-semibold text-muted-foreground">{t("promotionCampaigns.locations.endsOn")}
              <Input type="date" value={draft.endsOn} min={draft.startsOn || undefined} onChange={(event) => update({ endsOn: event.target.value })} className={inputClass} />
            </label>
            <label className="text-xs font-semibold text-muted-foreground">{t("promotionCampaigns.locations.opensAt")}
              <Input type="time" value={draft.opensAt} onChange={(event) => update({ opensAt: event.target.value })} className={inputClass} />
            </label>
            <label className="text-xs font-semibold text-muted-foreground">{t("promotionCampaigns.locations.closesAt")}
              <Input type="time" value={draft.closesAt} min={draft.opensAt || undefined} onChange={(event) => update({ closesAt: event.target.value })} className={inputClass} />
            </label>
            <h3 className="font-semibold md:col-span-2">{t("promotionCampaigns.locations.intakeHeading")}</h3>
            <label className="text-xs font-semibold text-muted-foreground">{t("promotionCampaigns.locations.maxStalls")}
              <Input type="number" min="1" step="1" value={draft.maxStalls ?? ""} className={inputClass}
                onChange={(event) => update({ maxStalls: event.target.value ? Number(event.target.value) : null })} />
            </label>
            <label className="flex items-center gap-2 text-sm text-foreground">
              <input type="checkbox" checked={draft.applicationsOpen ?? false} onChange={(event) => update({ applicationsOpen: event.target.checked })} />
              {t("promotionCampaigns.locations.acceptApplications")}
            </label>
            {([{ field: "applicationsCloseAt", label: t("promotionCampaigns.locations.applicationsCloseAt") },
              { field: "approvalsCloseAt", label: t("promotionCampaigns.locations.approvalsCloseAt") },
              { field: "setupStartsAt", label: t("promotionCampaigns.locations.setupStartsAt") }] as const).map(({ field, label }) => (
              <label key={field} className="text-xs font-semibold text-muted-foreground">{label}
                <Input type="datetime-local" className={inputClass} value={draft[field] ? getMalaysiaDateTimeLocalValue(new Date(draft[field]!)) : ""}
                  onChange={(event) => update({ [field]: event.target.value ? malaysiaDateTimeLocalToIso(event.target.value) : null })} />
              </label>
            ))}
            <p className="text-xs text-muted-foreground md:col-span-2">{t("promotionCampaigns.locations.intakeScheduleHint")}</p>
          </div>
          {draft.id && (
            <label className="block text-sm font-semibold text-foreground">
              {t("promotionCampaigns.locations.changeReason")}
              <Textarea className="mt-1" value={changeReason} maxLength={500} onChange={(event) => setChangeReason(event.target.value)} />
            </label>
          )}
          {impact && <p role="status" className="text-xs text-muted-foreground">{t("promotionCampaigns.locations.impact", impact)}</p>}
          {!isValid(draft) && <p className="text-xs text-muted-foreground">{t("promotionCampaigns.locations.missingFields", { fields: invalidFields })}</p>}
          {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
          <div className={inDialog ? `${stickyBar} flex justify-end gap-2` : "flex gap-2"}>
            <Button type="button" size="sm" disabled={busy || !isValid(draft)} onClick={() => void saveDraft()}>{t("promotionCampaigns.locations.save")}</Button>
            <Button type="button" variant="outline" size="sm" disabled={busy} onClick={closeDraft}>{t("promotionCampaigns.locations.cancel")}</Button>
          </div>
        </div>
      ) : (
        <>
          {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
          {!disabled && (
            <div className={inDialog ? stickyBar : undefined}>
              <Button type="button" variant="outline" size="sm" onClick={startAdd}>
                <Plus size={14} aria-hidden="true" /> {t("promotionCampaigns.locations.add")}
              </Button>
            </div>
          )}
        </>
      )}
    </div>
  );
}
