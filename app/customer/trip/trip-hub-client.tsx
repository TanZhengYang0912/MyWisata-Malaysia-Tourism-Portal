"use client";

import { type FormEvent, useEffect, useMemo, useRef, useState } from "react";
import { useFormStatus } from "react-dom";
import { useTranslation } from "react-i18next";
import type { Trip, TripHubPage } from "@/backend/domains/trips";
import { ArrowUpRight, Calendar, Filter, Navigation, Plus, Sparkles, Trash2, X } from "lucide-react";
import { DiscoverySearchField } from "@/components/customer/discovery-filters";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Pagination } from "@/components/shared/pagination";
import { createTripAction, deleteTripAction, restoreLegacyTripsAction, updateTripDatesAction } from "./actions";
import { CustomerCardGrid, CustomerPageShell, CustomerPageTitle } from "@/components/customer/customer-page-shell";
import { type TripFilters, type TripFilterStatus, type TripSort } from "@/lib/customer/trip-filters";
import { getMalaysiaDateRangeDefaults } from "@/lib/datetime/date-input";
import { useAppDialog } from "@/components/providers/app-dialog";
import { formatDate } from "@/lib/i18n/format";
import { DEFAULT_LOCALE, matchAcceptedLocale } from "@/lib/i18n/locale";
import { isMeaningfulTripIdea, nextDefaultTripName, parseSubmittedTripDates, tripDuration } from "@/lib/customer/trip-name";

const DEFAULT_TRIP_FILTERS: TripFilters = { query: "", status: "all", from: "", to: "", sort: "newest" };
const TRIP_STATUS_OPTIONS: TripFilterStatus[] = ["all", "upcoming", "past", "unscheduled"];

function CreateTripSubmitButton({ label }: { label: string }) {
  const { pending } = useFormStatus();
  return (
    <button
      type="submit"
      disabled={pending}
      aria-busy={pending}
      className="rounded-full bg-primary px-5 py-2 text-sm font-bold text-white hover:bg-primary/90 disabled:cursor-not-allowed disabled:opacity-60"
    >
      {label}
    </button>
  );
}

export function TripHubClient({ initialPage, hasLegacyTrips=false, initialError }: { initialPage: TripHubPage; hasLegacyTrips?:boolean; initialError?: string }) {
  const { t, i18n } = useTranslation("customer");
  const dayLocale = matchAcceptedLocale(i18n?.resolvedLanguage || i18n?.language) ?? DEFAULT_LOCALE;
  // Trip dates are calendar days; formatting them in UTC keeps the same day everywhere.
  const tripDay = (value: string) => formatDate(value, dayLocale, { timeZone: "UTC" });
  const { confirm, alert } = useAppDialog();
  const [legacyVisible,setLegacyVisible]=useState(hasLegacyTrips);
  const [restoring,setRestoring]=useState(false);
  const [pageData, setPageData] = useState<TripHubPage>(initialPage);
  const [syncedInitialPage, setSyncedInitialPage] = useState(initialPage);
  const [currentPage, setCurrentPage] = useState(initialPage.page);
  const [hasTrips, setHasTrips] = useState(initialPage.total > 0);
  const [pageLoading, setPageLoading] = useState(false);
  const [pageError, setPageError] = useState(false);
  const [pageRequestVersion, setPageRequestVersion] = useState(0);
  const pageRequestSequenceRef = useRef(0);
  const pageRequestEnabledRef = useRef(false);
  const currentPageRef = useRef(initialPage.page);
  const previousQueryRef = useRef("");
  if (syncedInitialPage !== initialPage) {
    setSyncedInitialPage(initialPage);
    setPageData(initialPage);
    setCurrentPage(initialPage.page);
    setHasTrips(initialPage.total > 0);
  }
  const trips = pageData.items;
  const [editingTripId, setEditingTripId] = useState<string | null>(null);
  const [editStartDate, setEditStartDate] = useState("");
  const [editEndDate, setEditEndDate] = useState("");
  const [savingDatesTripId, setSavingDatesTripId] = useState<string | null>(null);
  const [deletingTripId, setDeletingTripId] = useState<string | null>(null);
  const deleteInFlightRef = useRef(false);
  const [isCreating, setIsCreating] = useState(false);
  const initialDateRange = useMemo(() => getMalaysiaDateRangeDefaults(), []);
  const initialDefaultTripName = useMemo(
    () => nextDefaultTripName(initialPage.items, initialPage.defaultTripNameSequence),
    [initialPage],
  );
  const [defaultTripName, setDefaultTripName] = useState(initialDefaultTripName);
  const [tripName, setTripName] = useState(initialDefaultTripName);
  const [createStartDate, setCreateStartDate] = useState(initialDateRange.from);
  const [createEndDate, setCreateEndDate] = useState(initialDateRange.to);
  const [createDateError, setCreateDateError] = useState<string | null>(null);
  const [invalidTripNotice, setInvalidTripNotice] = useState<boolean>(() => (
    initialError === "invalid_trip"
    || (typeof window !== "undefined" && new URLSearchParams(window.location?.search ?? "").get("error") === "invalid_trip")
  ));
  const [nameSuggestions, setNameSuggestions] = useState<string[]>([]);
  const [nameSuggestionsLoading, setNameSuggestionsLoading] = useState(false);
  const [nameSuggestionsFallback, setNameSuggestionsFallback] = useState(false);
  const [nameSuggestionsPrivacyBlocked, setNameSuggestionsPrivacyBlocked] = useState(false);
  const [nameSuggestionError, setNameSuggestionError] = useState<"phone" | "generic" | null>(null);
  const nameInputRef = useRef<HTMLInputElement>(null);
  const nameReqControllerRef = useRef<AbortController | null>(null);
  const [tripFilters, setTripFilters] = useState<TripFilters>(DEFAULT_TRIP_FILTERS);
  const [mobileFiltersOpen, setMobileFiltersOpen] = useState(false);
  const hasActiveFilters = Boolean(tripFilters.query.trim() || tripFilters.status !== "all" || tripFilters.from || tripFilters.to);
  const activeFilterCount = [Boolean(tripFilters.query.trim()), tripFilters.status !== "all", Boolean(tripFilters.from), Boolean(tripFilters.to)].filter(Boolean).length;

  const requestTripPage = () => {
    pageRequestEnabledRef.current = true;
    setPageRequestVersion((version) => version + 1);
  };

  const updateTripFilter = <K extends keyof TripFilters>(key: K, value: TripFilters[K]) => {
    if (tripFilters[key] === value) return;
    setTripFilters((current) => ({ ...current, [key]: value }));
    setCurrentPage(1);
    requestTripPage();
  };

  const primeDateRange = () => {
    const defaults = getMalaysiaDateRangeDefaults();
    const nextFrom = tripFilters.from || defaults.from;
    const nextTo = tripFilters.to || defaults.to;
    if (nextFrom === tripFilters.from && nextTo === tripFilters.to) return;
    setTripFilters((current) => ({ ...current, from: nextFrom, to: nextTo }));
    setCurrentPage(1);
    requestTripPage();
  };

  const clearFilters = () => {
    setTripFilters(DEFAULT_TRIP_FILTERS);
    setCurrentPage(1);
    requestTripPage();
  };

  useEffect(() => {
    currentPageRef.current = currentPage;
  }, [currentPage]);

  useEffect(() => {
    if (!pageRequestEnabledRef.current) return;

    const controller = new AbortController();
    const requestSequence = ++pageRequestSequenceRef.current;
    const queryChanged = previousQueryRef.current !== tripFilters.query;
    previousQueryRef.current = tripFilters.query;
    const isCurrentRequest = () => requestSequence === pageRequestSequenceRef.current && !controller.signal.aborted;
    const params = new URLSearchParams({
      page: String(currentPageRef.current),
      query: tripFilters.query,
      status: tripFilters.status,
      from: tripFilters.from,
      to: tripFilters.to,
      sort: tripFilters.sort,
    });

    setPageLoading(true);
    setPageError(false);
    const timer = window.setTimeout(async () => {
      try {
        const response = await fetch(`/api/customer/trips?${params.toString()}`, { signal: controller.signal });
        const body = await response.json() as { data?: TripHubPage };
        const nextPage = body.data;
        if (!response.ok || !nextPage || !Array.isArray(nextPage.items) || nextPage.items.length > 10
          || !Number.isSafeInteger(nextPage.total) || !Number.isSafeInteger(nextPage.page)
          || nextPage.pageSize !== 10 || !Number.isSafeInteger(nextPage.totalPages)) {
          throw new Error("Trip page request failed");
        }
        if (!isCurrentRequest()) return;
        setPageData(nextPage);
        setCurrentPage(nextPage.page);
        if (hasActiveFilters) {
          if (nextPage.total > 0) setHasTrips(true);
        } else {
          setHasTrips(nextPage.total > 0);
        }
      } catch {
        if (!isCurrentRequest()) return;
        setPageError(true);
      } finally {
        if (isCurrentRequest()) setPageLoading(false);
      }
    }, queryChanged ? 250 : 0);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [hasActiveFilters, pageRequestVersion, tripFilters]);

  const renderTripStatusOptions = (compact = false) => (
    <div role="group" aria-label={t("ui.trip.status")} className="flex flex-wrap gap-2">
      {TRIP_STATUS_OPTIONS.map((status) => {
        const selected = tripFilters.status === status;
        const labelKey = status === "all" ? "ui.trip.allStatuses" : `ui.trip.${status}`;
        return <button key={status} type="button" aria-pressed={selected} onClick={() => updateTripFilter("status", status)} className={`rounded-full border px-3 py-1.5 text-xs font-bold transition-colors focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-primary/20 ${compact ? "min-h-10" : ""} ${selected ? "border-primary bg-primary text-white" : "border-border bg-background text-muted-foreground hover:border-primary/40 hover:text-primary"}`}>{t(labelKey)}</button>;
      })}
    </div>
  );

  const abortNameSuggestions = () => {
    nameReqControllerRef.current?.abort();
    nameReqControllerRef.current = null;
  };

  useEffect(() => () => {
    abortNameSuggestions();
  }, []);

  const openCreateForm = () => {
    abortNameSuggestions();
    const nextName = nextDefaultTripName(trips, pageData.defaultTripNameSequence);
    const dates = getMalaysiaDateRangeDefaults();
    setDefaultTripName(nextName);
    setTripName(nextName);
    setCreateStartDate(dates.from);
    setCreateEndDate(dates.to);
    setCreateDateError(null);
    setInvalidTripNotice(false);
    setNameSuggestions([]);
    setNameSuggestionsFallback(false);
    setNameSuggestionsPrivacyBlocked(false);
    setNameSuggestionError(null);
    setNameSuggestionsLoading(false);
    setIsCreating(true);
  };

  const closeCreateForm = () => {
    abortNameSuggestions();
    setIsCreating(false);
    setNameSuggestions([]);
    setNameSuggestionsFallback(false);
    setNameSuggestionError(null);
    setNameSuggestionsLoading(false);
    setCreateDateError(null);
  };

  useEffect(() => {
    if (!isCreating) return;
    nameInputRef.current?.focus();
    nameInputRef.current?.select?.();
  }, [defaultTripName, isCreating]);

  const canRequestNameSuggestions = useMemo(() => {
    if (!isMeaningfulTripIdea(tripName, defaultTripName)) return false;
    try {
      tripDuration(createStartDate, createEndDate);
      return true;
    } catch {
      return false;
    }
  }, [createEndDate, createStartDate, defaultTripName, tripName]);

  const requestNameSuggestions = async () => {
    if (!canRequestNameSuggestions || nameSuggestionsLoading) return;
    abortNameSuggestions();
    const controller = new AbortController();
    nameReqControllerRef.current = controller;
    setNameSuggestionsLoading(true);
    setNameSuggestionError(null);
    setNameSuggestionsFallback(false);
    try {
      const language = i18n.resolvedLanguage || i18n.language;
      const locale = matchAcceptedLocale(language) ?? DEFAULT_LOCALE;
      const response = await fetch("/api/trips/name-suggestions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: controller.signal,
        body: JSON.stringify({
          idea: tripName.trim(),
          startDate: createStartDate,
          endDate: createEndDate,
          locale,
        }),
      });
      if (controller.signal.aborted) return;
      const body = await response.json() as {
        data: { suggestions: string[]; aiAvailable: boolean; privacyBlocked?: boolean } | null;
        error: { code?: string } | null;
      };
      if (controller.signal.aborted) return;
      if (!response.ok || !body.data?.suggestions.length) {
        setNameSuggestionError(body.error?.code === "PHONE_VERIFICATION_REQUIRED" ? "phone" : "generic");
        return;
      }
      setNameSuggestions(body.data.suggestions);
      setTripName(body.data.suggestions[0]);
      setNameSuggestionsFallback(!body.data.aiAvailable);
      setNameSuggestionsPrivacyBlocked(Boolean(body.data.privacyBlocked));
    } catch (error) {
      if ((error instanceof DOMException && error.name === "AbortError") || controller.signal.aborted) {
        return;
      }
      setNameSuggestionError("generic");
    } finally {
      if (nameReqControllerRef.current === controller) {
        nameReqControllerRef.current = null;
        setNameSuggestionsLoading(false);
      }
    }
  };

  const handleCreateStartDateChange = (nextStartDate: string) => {
    setCreateStartDate(nextStartDate);
    setCreateDateError(null);
    if (nextStartDate && createEndDate && createEndDate < nextStartDate) {
      setCreateEndDate(nextStartDate);
    }
  };

  const handleCreateSubmit = (event: FormEvent<HTMLFormElement>) => {
    setCreateDateError(null);
    setInvalidTripNotice(false);
    try {
      const parsed = parseSubmittedTripDates(createStartDate, createEndDate);
      if (parsed.startDate && parsed.endDate && tripDuration(parsed.startDate, parsed.endDate).days > 90) {
        throw new RangeError("Trip cannot exceed 90 days");
      }
    } catch {
      event.preventDefault();
      setCreateDateError(t("ui.trip.invalidChange"));
    }
  };

  const handleDelete = async (tripId: string) => {
    if (deleteInFlightRef.current || deletingTripId !== null || savingDatesTripId !== null) return;
    const target = trips.find((trip) => trip.id === tripId);
    if (!target) return;
    deleteInFlightRef.current = true;
    setDeletingTripId(tripId);
    try {
      if (!(await confirm(t("ui.trip.confirmDelete")))) return;
      const result = await deleteTripAction(tripId, target.updated_at);
      if (result.ok) {
        requestTripPage();
      }
      else await alert(t(result.code === "TRIP_CHANGED" ? "ui.trip.versionConflict" : "strictMigration.tripPlanner.scheduleFailed"));
    } catch {
      await alert(t("strictMigration.tripPlanner.scheduleFailed"));
    } finally {
      deleteInFlightRef.current = false;
      setDeletingTripId(null);
    }
  };

  const openDateEditor = (trip: Trip) => {
    setEditingTripId(trip.id);
    setEditStartDate(trip.start_date ?? "");
    setEditEndDate(trip.end_date ?? "");
  };

  const saveTripDates = async (event: FormEvent<HTMLFormElement>, trip: Trip) => {
    event.preventDefault();
    if (!editStartDate || !editEndDate || editEndDate < editStartDate || savingDatesTripId !== null || deletingTripId !== null || deleteInFlightRef.current) return;
    if (editStartDate === trip.start_date && editEndDate === trip.end_date) {
      setEditingTripId(null);
      return;
    }

    setSavingDatesTripId(trip.id);
    try {
      const result = await updateTripDatesAction(trip.id, { start_date: editStartDate, end_date: editEndDate }, trip.updated_at);
      if (result.ok) {
        setEditingTripId(null);
        requestTripPage();
      } else {
        const messageKey = result.code === "TRIP_CHANGED" ? "ui.trip.versionConflict"
          : result.code === "TRIP_INVALID" ? "ui.trip.dateRangeConflict"
          : "ui.trip.dateUpdateFailed";
        await alert(t(messageKey));
        if (result.code === "TRIP_CHANGED") window.location.reload();
      }
    } catch {
      await alert(t("ui.trip.dateUpdateFailed"));
    } finally {
      setSavingDatesTripId(null);
    }
  };

  return (
    <>
      <CustomerPageTitle
        eyebrow={t("accountGroups.myTravel")}
        title={t("ui.trip.title")}
        icon={<Navigation size={14} />}
        actions={
          <button
            onClick={openCreateForm}
            className="inline-flex h-10 items-center gap-2 rounded-full bg-primary px-4 text-sm font-bold text-white transition hover:bg-primary/90 focus:outline-none focus:ring-2 focus:ring-primary/30"
          >
            <Plus size={16} /> {t("ui.trip.create")}
          </button>
        }
      />

      <CustomerPageShell wide className="pt-0 sm:pt-0">
        {invalidTripNotice && (
          <div role="alert" className="mb-6 flex items-center justify-between gap-3 rounded-2xl border border-destructive/30 bg-destructive/10 px-4 py-3 text-sm font-medium text-destructive">
            <span>{t("ui.trip.invalidChange")}</span>
            <button
              type="button"
              onClick={() => setInvalidTripNotice(false)}
              aria-label={t("ui.actions.cancel")}
              className="rounded-full p-1 transition hover:bg-destructive/10"
            >
              <X size={15} aria-hidden="true" />
            </button>
          </div>
        )}
        {pageError && (
          <div role="alert" className="mb-6 flex items-center justify-between gap-3 rounded-2xl border border-destructive/30 bg-destructive/10 px-4 py-3 text-sm font-medium text-destructive">
            <span>{t("strictMigration.tripPlanner.scheduleFailed")}</span>
            <button type="button" onClick={requestTripPage} className="rounded-full px-3 py-1 font-bold hover:bg-destructive/10">
              {t("ui.actions.retry")}
            </button>
          </div>
        )}
        {legacyVisible && <div className="rounded-2xl border border-border bg-card p-4 sm:p-6">
          <p className="mb-3 text-sm text-muted-foreground">{t("ui.trip.legacyRestoreHint")}</p>
          <Button disabled={restoring} onClick={async () => {
            if (restoring) return;
            try {
              if (!(await confirm(t("ui.trip.legacyRestoreConfirm")))) return;
              setRestoring(true);
              const result = await restoreLegacyTripsAction();
              if (result.ok) {
                setLegacyVisible(false);
                requestTripPage();
              } else {
                await alert(t("strictMigration.tripPlanner.scheduleFailed"));
              }
            } catch {
              await alert(t("strictMigration.tripPlanner.scheduleFailed"));
            } finally {
              setRestoring(false);
            }
          }}>{t("ui.trip.legacyRestore")}</Button>
        </div>}
        {isCreating && (
          <form action={createTripAction} onSubmit={handleCreateSubmit} className="rounded-2xl border border-border bg-card p-4 shadow-[0_8px_24px_rgba(1,0,102,0.06)] sm:p-6">
            <h2 className="mb-4 text-lg font-bold text-foreground">{t("ui.trip.newTitle")}</h2>
            <div className="grid gap-4 sm:grid-cols-3">
              <div>
                <label className="mb-2 block text-xs font-bold uppercase tracking-wider text-muted-foreground">{t("ui.trip.name")}</label>
                <input
                  ref={nameInputRef}
                  name="name"
                  required
                  maxLength={60}
                  value={tripName}
                  onChange={(event) => {
                    abortNameSuggestions();
                    setTripName(event.target.value);
                    setNameSuggestions([]);
                    setNameSuggestionsFallback(false);
                    setNameSuggestionError(null);
                    setNameSuggestionsLoading(false);
                  }}
                  placeholder={t("ui.trip.namePlaceholder")}
                  className="w-full rounded-xl border border-border bg-background px-3 py-2.5 text-sm text-foreground outline-none focus:border-primary focus:ring-2 focus:ring-primary/20"
                />
                <button type="button" onClick={requestNameSuggestions} disabled={!canRequestNameSuggestions || nameSuggestionsLoading} className="mt-2 inline-flex items-center gap-1.5 rounded-full border border-primary/20 bg-secondary/50 px-3 py-1.5 text-xs font-bold text-primary transition hover:border-primary/40 hover:bg-secondary disabled:cursor-not-allowed disabled:opacity-45">
                  <Sparkles size={13} aria-hidden="true" />
                  {nameSuggestionsLoading ? t("ui.trip.aiNameLoading") : t("ui.trip.aiNameAction")}
                </button>
              </div>
              <div>
                <label className="mb-2 block text-xs font-bold uppercase tracking-wider text-muted-foreground">{t("ui.trip.startDate")}</label>
                <input name="start_date" type="date" value={createStartDate} onChange={(event) => handleCreateStartDateChange(event.target.value)} className="w-full rounded-xl border border-border bg-background px-3 py-2.5 text-sm text-foreground outline-none focus:border-primary focus:ring-2 focus:ring-primary/20" />
              </div>
              <div>
                <label className="mb-2 block text-xs font-bold uppercase tracking-wider text-muted-foreground">{t("ui.trip.endDate")}</label>
                <input name="end_date" type="date" value={createEndDate} min={createStartDate} onChange={(event) => { setCreateEndDate(event.target.value); setCreateDateError(null); }} className="w-full rounded-xl border border-border bg-background px-3 py-2.5 text-sm text-foreground outline-none focus:border-primary focus:ring-2 focus:ring-primary/20" />
              </div>
            </div>
            {createDateError && (
              <p role="alert" className="mt-3 text-xs font-medium text-destructive">
                {createDateError}
              </p>
            )}
            <div className="mt-3" aria-live="polite">
              {nameSuggestions.length > 0 && (
                <div>
                  <p className="text-xs font-semibold text-muted-foreground">{t("ui.trip.aiNameAlternatives")}</p>
                  <div className="mt-2 flex flex-wrap gap-2">
                    {nameSuggestions.map((suggestion) => (
                      <button key={suggestion} type="button" onClick={() => { setTripName(suggestion); nameInputRef.current?.focus(); }} className={`rounded-full border px-3 py-1.5 text-xs font-semibold transition ${tripName === suggestion ? "border-primary bg-primary text-white" : "border-border bg-background text-foreground hover:border-primary/40"}`}>
                        {suggestion}
                      </button>
                    ))}
                  </div>
                </div>
              )}
              {nameSuggestionsFallback && <p className="mt-2 text-xs text-amber-700 dark:text-amber-300">{t(nameSuggestionsPrivacyBlocked ? "ui.trip.aiNamePrivacyFallback" : "ui.trip.aiNameFallback")}</p>}
              {nameSuggestionError && <p className="mt-2 text-xs text-destructive">{t(nameSuggestionError === "phone" ? "ui.trip.aiNamePhoneRequired" : "ui.trip.aiNameError")}</p>}
            </div>
            <div className="mt-5 flex justify-end gap-3">
              <button type="button" onClick={closeCreateForm} className="rounded-full px-4 py-2 text-sm font-bold text-muted-foreground hover:bg-muted">{t("ui.actions.cancel")}</button>
              <CreateTripSubmitButton label={t("ui.trip.createAndStart")} />
            </div>
          </form>
        )}

        {hasTrips && (
          <section aria-label={t("ui.trip.filterTitle")} aria-busy={pageLoading} className="mb-6 overflow-hidden rounded-2xl border border-border bg-card shadow-[0_8px_24px_rgba(1,0,102,0.06)]">
            <div className="flex flex-col gap-3 px-4 py-3 md:flex-row md:items-center md:justify-between md:px-5 md:py-4">
              <div>
                <div className="flex items-center gap-2">
                  <span className="grid h-8 w-8 place-items-center rounded-full bg-secondary text-primary"><Filter size={15} aria-hidden="true" /></span>
                  <h2 className="text-sm font-bold text-foreground">{t("ui.trip.filterTitle")}</h2>
                  {activeFilterCount > 0 && <span className="inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-primary px-1.5 text-[10px] font-bold text-white">{activeFilterCount}</span>}
                </div>
                <p className="mt-1 pl-10 text-xs text-muted-foreground">{t("ui.trip.results", { count: pageData.total })}</p>
              </div>
              <div className="flex min-w-0 gap-2 md:hidden">
                <DiscoverySearchField value={tripFilters.query} onChange={(query) => updateTripFilter("query", query)} placeholder={t("ui.trip.searchPlaceholder")} ariaLabel={t("ui.trip.searchPlaceholder")} />
                <button type="button" onClick={() => setMobileFiltersOpen((open) => !open)} aria-expanded={mobileFiltersOpen} aria-controls="trip-mobile-advanced-filters" className={`inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-xl border px-3 text-xs font-bold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/30 ${mobileFiltersOpen || hasActiveFilters || tripFilters.sort !== "newest" ? "border-primary bg-secondary text-primary" : "border-border bg-background text-foreground hover:border-primary/30"}`}>
                  <Filter size={14} className="text-primary" aria-hidden="true" />
                  <span>{t("ui.trip.filterTitle")}</span>
                  {activeFilterCount > 0 && <span className="inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-primary px-1.5 text-[10px] text-white">{activeFilterCount}</span>}
                </button>
              </div>
              <div className="md:hidden">
                {renderTripStatusOptions(true)}
              </div>
              {(hasActiveFilters || tripFilters.sort !== "newest") && (
                <button type="button" onClick={clearFilters} className="inline-flex items-center gap-1 self-start text-xs font-bold text-primary hover:underline md:self-auto">
                  <X size={13} aria-hidden="true" /> {t("ui.actions.clearFilters")}
                </button>
              )}
            </div>

            <div className="hidden border-t border-border px-4 py-4 sm:px-5 md:block">
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-[minmax(0,1.5fr)_minmax(140px,0.8fr)_minmax(140px,0.8fr)_minmax(160px,0.9fr)]">
                <div className="flex min-w-0">
                  <DiscoverySearchField value={tripFilters.query} onChange={(query) => updateTripFilter("query", query)} placeholder={t("ui.trip.searchPlaceholder")} ariaLabel={t("ui.trip.searchPlaceholder")} />
                </div>
                <label className="flex flex-col justify-center rounded-xl border border-border bg-background px-3 py-1.5 text-[10px] font-bold uppercase tracking-[0.12em] text-muted-foreground">
                  <span>{t("ui.trip.fromDate")}</span>
                  <input type="date" value={tripFilters.from} onFocus={primeDateRange} onChange={(event) => updateTripFilter("from", event.target.value)} aria-label={t("ui.trip.fromDate")} className="mt-0.5 bg-transparent text-sm font-semibold normal-case tracking-normal text-foreground outline-none" />
                </label>
                <label className="flex flex-col justify-center rounded-xl border border-border bg-background px-3 py-1.5 text-[10px] font-bold uppercase tracking-[0.12em] text-muted-foreground">
                  <span>{t("ui.trip.toDate")}</span>
                  <input type="date" value={tripFilters.to} min={tripFilters.from || undefined} onFocus={primeDateRange} onChange={(event) => updateTripFilter("to", event.target.value)} aria-label={t("ui.trip.toDate")} className="mt-0.5 bg-transparent text-sm font-semibold normal-case tracking-normal text-foreground outline-none" />
                </label>
                <label className="flex flex-col justify-center rounded-xl border border-border bg-background px-3 py-1.5 text-[10px] font-bold uppercase tracking-[0.12em] text-muted-foreground">
                  <span>{t("ui.trip.sortBy")}</span>
                  <select value={tripFilters.sort} onChange={(event) => updateTripFilter("sort", event.target.value as TripSort)} aria-label={t("ui.trip.sortBy")} className="mt-0.5 bg-transparent text-sm font-semibold normal-case tracking-normal text-foreground outline-none">
                    <option value="newest">{t("ui.trip.sortNewest")}</option>
                    <option value="oldest">{t("ui.trip.sortOldest")}</option>
                    <option value="tripDate">{t("ui.trip.sortTripDate")}</option>
                  </select>
                </label>
              </div>

              <div className="mt-3 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                {renderTripStatusOptions()}
                {activeFilterCount > 0 && <p className="text-xs text-muted-foreground">{t("ui.trip.activeFilters", { count: activeFilterCount })}</p>}
              </div>
            </div>

            <div id="trip-mobile-advanced-filters" className={`${mobileFiltersOpen ? "block" : "hidden"} border-t border-border px-4 py-3 md:hidden`}>
                <div className="grid gap-2 min-[380px]:grid-cols-2">
                  <label className="flex min-h-11 flex-col justify-center rounded-xl border border-border bg-background px-3 py-1.5 text-[10px] font-bold uppercase tracking-[0.12em] text-muted-foreground">
                    <span>{t("ui.trip.fromDate")}</span>
                    <input type="date" value={tripFilters.from} onFocus={primeDateRange} onChange={(event) => updateTripFilter("from", event.target.value)} aria-label={t("ui.trip.fromDate")} className="mt-0.5 min-w-0 bg-transparent text-sm font-semibold normal-case tracking-normal text-foreground outline-none" />
                  </label>
                  <label className="flex min-h-11 flex-col justify-center rounded-xl border border-border bg-background px-3 py-1.5 text-[10px] font-bold uppercase tracking-[0.12em] text-muted-foreground">
                    <span>{t("ui.trip.toDate")}</span>
                    <input type="date" value={tripFilters.to} min={tripFilters.from || undefined} onFocus={primeDateRange} onChange={(event) => updateTripFilter("to", event.target.value)} aria-label={t("ui.trip.toDate")} className="mt-0.5 min-w-0 bg-transparent text-sm font-semibold normal-case tracking-normal text-foreground outline-none" />
                  </label>
                  <label className="flex min-h-11 flex-col justify-center rounded-xl border border-border bg-background px-3 py-1.5 text-[10px] font-bold uppercase tracking-[0.12em] text-muted-foreground min-[380px]:col-span-2">
                    <span>{t("ui.trip.sortBy")}</span>
                    <select value={tripFilters.sort} onChange={(event) => updateTripFilter("sort", event.target.value as TripSort)} aria-label={t("ui.trip.sortBy")} className="mt-0.5 min-w-0 bg-transparent text-sm font-semibold normal-case tracking-normal text-foreground outline-none">
                      <option value="newest">{t("ui.trip.sortNewest")}</option>
                      <option value="oldest">{t("ui.trip.sortOldest")}</option>
                      <option value="tripDate">{t("ui.trip.sortTripDate")}</option>
                    </select>
                  </label>
                </div>
            </div>
          </section>
        )}

        {!hasTrips && !isCreating ? (
          <div className="flex flex-col items-center justify-center rounded-3xl border border-dashed border-border bg-card px-6 py-24 text-center shadow-sm">
            <Navigation className="mb-4 h-12 w-12 text-primary opacity-50" />
            <h3 className="text-lg font-bold text-foreground">{t("ui.trip.emptyTitle")}</h3>
            <button onClick={openCreateForm} className="mt-6 rounded-full bg-primary px-6 py-2.5 text-sm font-bold text-white transition hover:bg-primary/90 focus:outline-none focus:ring-2 focus:ring-primary/30">
              {t("ui.trip.createFirst")}
            </button>
          </div>
        ) : hasTrips && pageData.total === 0 ? (
          <div className="flex flex-col items-center justify-center rounded-3xl border border-dashed border-border bg-card px-6 py-20 text-center shadow-sm">
            <Filter className="mb-4 h-10 w-10 text-primary opacity-50" aria-hidden="true" />
            <h3 className="text-lg font-bold text-foreground">{t("ui.trip.noMatches")}</h3>
            <p className="mt-1 max-w-md text-sm leading-6 text-muted-foreground">{t("ui.trip.noMatchesDescription")}</p>
            <button type="button" onClick={clearFilters} className="mt-6 inline-flex items-center gap-1.5 rounded-full bg-primary px-5 py-2.5 text-sm font-bold text-white transition hover:bg-primary/90 focus:outline-none focus:ring-2 focus:ring-primary/30">
              <X size={15} aria-hidden="true" /> {t("ui.actions.clearFilters")}
            </button>
          </div>
        ) : (
          <CustomerCardGrid aria-busy={pageLoading} className="sm:grid-cols-2 lg:grid-cols-3">
            {trips.map((trip) => (
              <div key={trip.id} className="group relative flex flex-col justify-between rounded-2xl border border-border bg-card p-4 shadow-[0_8px_24px_rgba(1,0,102,0.06)] md:p-6">
                <div>
                  <div className="mb-4 flex items-center justify-between gap-3 md:mb-5">
                    <span className="inline-flex items-center gap-1.5 rounded-full bg-secondary px-2.5 py-1 text-[10px] font-bold uppercase tracking-[0.12em] text-primary">
                      <Navigation size={11} /> {t("accountGroups.myTravel")}
                    </span>
                    <button
                      type="button"
                      onClick={() => openDateEditor(trip)}
                      disabled={savingDatesTripId !== null || deletingTripId !== null}
                      aria-label={t("ui.trip.editDates")}
                      className="grid h-11 w-11 place-items-center rounded-full text-muted-foreground transition hover:bg-secondary hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/30 disabled:cursor-not-allowed disabled:opacity-45"
                    >
                      <Calendar size={16} aria-hidden="true" />
                    </button>
                  </div>
                  <h3 className="text-xl font-bold text-foreground">{trip.name}</h3>
                  <p className="mt-1 flex items-center gap-1.5 text-xs font-semibold text-muted-foreground md:mt-2">
                    <Calendar size={13} />
                    {trip.start_date ? (trip.end_date ? t("ui.trip.dateRange", { start: tripDay(trip.start_date), end: tripDay(trip.end_date) }) : tripDay(trip.start_date)) : t("ui.trip.datesPending")}
                  </p>
                  {editingTripId === trip.id && (
                    <form onSubmit={(event) => void saveTripDates(event, trip)} className="mt-4 rounded-xl border border-border bg-background p-3">
                      <div className="grid gap-3 sm:grid-cols-2">
                        <label className="flex flex-col gap-1 text-xs font-semibold text-muted-foreground">
                          {t("ui.trip.startDate")}
                          <input type="date" required value={editStartDate} onChange={(event) => setEditStartDate(event.target.value)} className="min-h-10 w-full rounded-lg border border-border bg-card px-2.5 text-sm text-foreground outline-none focus:border-primary focus:ring-2 focus:ring-primary/20" />
                        </label>
                        <label className="flex flex-col gap-1 text-xs font-semibold text-muted-foreground">
                          {t("ui.trip.endDate")}
                          <input type="date" required min={editStartDate || undefined} value={editEndDate} onChange={(event) => setEditEndDate(event.target.value)} className="min-h-10 w-full rounded-lg border border-border bg-card px-2.5 text-sm text-foreground outline-none focus:border-primary focus:ring-2 focus:ring-primary/20" />
                        </label>
                      </div>
                      <div className="mt-3 flex justify-end gap-2">
                        <Button type="button" size="sm" variant="ghost" disabled={savingDatesTripId === trip.id} onClick={() => setEditingTripId(null)}>{t("ui.actions.cancel")}</Button>
                        <Button type="submit" size="sm" disabled={!editStartDate || !editEndDate || editEndDate < editStartDate || savingDatesTripId === trip.id || deletingTripId !== null}>
                          {savingDatesTripId === trip.id ? t("ui.trip.savingDates") : t("ui.trip.saveDates")}
                        </Button>
                      </div>
                    </form>
                  )}
                </div>
                <div className="mt-5 flex items-center justify-between gap-3 border-t border-border pt-4 md:mt-7">
                  <Link href={`/customer/trip/${trip.id}`} className="group/open inline-flex min-h-11 flex-1 items-center justify-between rounded-xl border border-primary/15 bg-secondary/40 px-3.5 py-2 text-sm font-bold text-primary transition hover:border-primary/30 hover:bg-secondary focus:outline-none focus:ring-2 focus:ring-primary/30 md:min-h-10">
                    <span>{t("ui.trip.openPlanner")}</span>
                    <span aria-hidden="true" className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-primary text-white transition-transform group-hover/open:translate-x-0.5">
                      <ArrowUpRight size={14} strokeWidth={2.5} />
                    </span>
                  </Link>
                  <button
                    type="button"
                    onClick={() => void handleDelete(trip.id)}
                    disabled={deletingTripId !== null || savingDatesTripId !== null}
                    className="grid h-8 w-8 place-items-center rounded-full text-muted-foreground transition hover:bg-destructive/10 hover:text-destructive opacity-0 group-hover:opacity-100 focus:opacity-100 max-md:h-11 max-md:w-11 max-md:opacity-100 focus:outline-none focus:ring-2 focus:ring-destructive/30 disabled:cursor-not-allowed disabled:opacity-40"
                    aria-label={t("ui.trip.delete")}
                  >
                    <Trash2 size={15} />
                  </button>
                </div>
              </div>
            ))}
          </CustomerCardGrid>
        )}
        {hasTrips && pageData.total > 0 && (
          <Pagination
            currentPage={currentPage}
            totalPages={pageData.totalPages}
            totalItems={pageData.total}
            pageSize={10}
            onPageChange={(page) => {
              setCurrentPage(page);
              requestTripPage();
            }}
            disabled={pageLoading}
          />
        )}
      </CustomerPageShell>
    </>
  );
}
