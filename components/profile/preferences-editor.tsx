"use client";

// Single preferences editor used by the standalone Preferences slot
// (app/customer/preferences), the onboarding wizard, and the profile settings
// card — one source of truth for the §11.1 form. Loads current answers from
// GET /api/profile/survey and saves personalization preferences via POST.

import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { ArrowLeft, ArrowRight, CheckCircle2, Loader2, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  INTEREST_OPTIONS, TRAVEL_STYLES, BUDGET_RANGES, MOBILITY_NEEDS, DISTANCE_OPTIONS,
} from "@/backend/domains/preferences";
import { getOptionalDiscoveryCategoryLabelKey, normalizeCategorySlugs } from "@/lib/customer/discovery-categories";

type SurveyResponse = {
  interests: string[] | null;
  travel_style: string | null;
  budget_range: string | null;
  mobility_needs: string | null;
  pet_friendly: boolean | null;
  preferred_radius_km: number | null;
  notes: string | null;
  learned_affinity: Record<string, number> | null;
} | null;

type PreferencesEditorProps = {
  onSaved?: () => void | Promise<void>;
  submitLabel?: string;
  onBack?: () => void;
  onBeforeSave?: () => boolean;
  onBusyChange?: (busy: boolean) => void;
};

export function PreferencesEditor({ onSaved, submitLabel, onBack, onBeforeSave, onBusyChange }: PreferencesEditorProps) {
  const { t } = useTranslation("customer");
  const [interests, setInterests] = useState<string[]>([]);
  const [travelStyle, setTravelStyle] = useState("solo");
  const [budgetRange, setBudgetRange] = useState("mid_range");
  const [mobilityNeeds, setMobilityNeeds] = useState("none");
  const [petFriendly, setPetFriendly] = useState(false);
  const [radiusKm, setRadiusKm] = useState(20);
  const [notes, setNotes] = useState("");
  const [learned, setLearned] = useState<Record<string, number>>({});
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [refreshError, setRefreshError] = useState(false);
  const loadGeneration = useRef(0);
  const savedAnswers = useRef<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  const loadPreferences = useCallback(async (initial = false) => {
    const generation = ++loadGeneration.current;
    if (!initial) {
      setLoading(true);
      setLoadError(false);
    }
    try {
      const response = await fetch("/api/profile/survey", { cache: "no-store" });
      if (!response.ok) throw new Error("survey_load_failed");
      const body = await response.json() as { data?: SurveyResponse };
      if (generation !== loadGeneration.current) return;
      const s = body.data;
      savedAnswers.current = s ? JSON.stringify({
        interests: normalizeCategorySlugs(s.interests), travelStyle: s.travel_style ?? "solo",
        budgetRange: s.budget_range ?? "mid_range", mobilityNeeds: s.mobility_needs ?? "none",
        petFriendly: Boolean(s.pet_friendly), preferredRadiusKm: s.preferred_radius_km ?? 20, notes: (s.notes ?? "").trim(),
      }) : null;
      if (s) {
        setInterests(normalizeCategorySlugs(s.interests));
        setTravelStyle(s.travel_style ?? "solo");
        setBudgetRange(s.budget_range ?? "mid_range");
        setMobilityNeeds(s.mobility_needs ?? "none");
        setPetFriendly(Boolean(s.pet_friendly));
        setRadiusKm(s.preferred_radius_km ?? 20);
        setNotes(s.notes ?? "");
        setLearned(s.learned_affinity ?? {});
      }
    } catch {
      if (generation === loadGeneration.current) setLoadError(true);
    } finally {
      if (generation === loadGeneration.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    // Start the async read and expose its initial loading state.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void loadPreferences(true);
    return () => { loadGeneration.current += 1; };
  }, [loadPreferences]);

  const toggle = (list: string[], set: (v: string[]) => void, value: string) =>
    set(list.includes(value) ? list.filter((x) => x !== value) : [...list, value]);

  async function save() {
    if (interests.length === 0) { setError(t("ui.preferencesEditor.selectInterest")); return; }
    if (onBeforeSave?.() === false) return;
    const nextAnswers = {
      interests: normalizeCategorySlugs(interests), travelStyle, budgetRange, mobilityNeeds,
      petFriendly, preferredRadiusKm: radiusKm, notes: notes.trim(),
    };
    if (savedAnswers.current !== null && savedAnswers.current === JSON.stringify(nextAnswers)) {
      setSaved(true);
      return;
    }
    setBusy(true); setError(null); setSaved(false);
    onBusyChange?.(true);
    try {
      const res = await fetch("/api/profile/survey", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          interests, travelStyle, budgetRange, mobilityNeeds,
          petFriendly, preferredRadiusKm: radiusKm,
          notes: nextAnswers.notes || undefined,
        }),
      });
      if (!res.ok) {
        throw new Error(t("ui.preferencesEditor.saveError"));
      }
      savedAnswers.current = JSON.stringify(nextAnswers);
      setSaved(true);
      try {
        await onSaved?.();
      } catch {
        setRefreshError(true);
      }
    } catch {
      setError(t("ui.preferencesEditor.saveError"));
    } finally {
      setBusy(false);
      onBusyChange?.(false);
    }
  }

  if (loading) return <p className="py-8 text-center text-sm text-muted-foreground">{t("ui.preferencesEditor.loading")}</p>;
  if (loadError) return <div role="alert" className="space-y-3 py-6 text-center">
    <p className="text-sm text-destructive">{t("ui.preferencesEditor.loadError")}</p>
    <Button type="button" variant="outline" onClick={() => void loadPreferences()}>{t("ui.actions.retry")}</Button>
  </div>;

  const topLearned = Object.entries(learned).sort((a, b) => b[1] - a[1]).slice(0, 3);

  return (
    <div className="space-y-4">
      {topLearned.length > 0 && (
        <div className="rounded-xl border border-primary/20 bg-primary/[0.04] p-3">
          <p className="flex items-center gap-1.5 text-xs font-semibold text-primary"><Sparkles size={13} /> {t("ui.preferencesEditor.basedOnActivity")}</p>
          <p className="mt-1 text-xs text-muted-foreground">{t("ui.preferencesEditor.learnedHint", { interests: topLearned.map(([slug]) => { const key = getOptionalDiscoveryCategoryLabelKey(slug); return key ? t(key) : slug; }).join(", ") })}</p>
        </div>
      )}

      <Field label={t("ui.preferencesEditor.interests")}>
        <div className="flex flex-wrap gap-2">
          {INTEREST_OPTIONS.map(({ slug, labelKey }) => {
            const sel = interests.includes(slug);
            return <Chip key={slug} selected={sel} onClick={() => toggle(interests, setInterests, slug)}>{t(labelKey)}</Chip>;
          })}
        </div>
      </Field>

      <Field label={t("ui.preferencesEditor.travelStyle")}>
        <div className="grid grid-cols-2 gap-2">
          {TRAVEL_STYLES.map(({ value, labelKey }) => <Option key={value} selected={travelStyle === value} onClick={() => setTravelStyle(value)}>{t(labelKey)}</Option>)}
        </div>
      </Field>

      <Field label={t("ui.preferencesEditor.budgetRange")}>
        <div className="space-y-1.5">
          {BUDGET_RANGES.map(({ value, labelKey }) => <Row key={value} selected={budgetRange === value} onClick={() => setBudgetRange(value)}>{t(labelKey)}</Row>)}
        </div>
      </Field>

      <Field label={t("ui.preferencesEditor.preferredDistance")}>
        <div className="grid grid-cols-2 gap-2">
          {DISTANCE_OPTIONS.map(({ value, labelKey }) => <Option key={value} selected={radiusKm === value} onClick={() => setRadiusKm(value)}>{t(labelKey)}</Option>)}
        </div>
      </Field>

      <Field label={t("ui.preferencesEditor.mobilityAccessibility")}>
        <div className="space-y-1.5">
          {MOBILITY_NEEDS.map(({ value, labelKey }) => <Row key={value} selected={mobilityNeeds === value} onClick={() => setMobilityNeeds(value)}>{t(labelKey)}</Row>)}
        </div>
        <button
          type="button"
          aria-pressed={petFriendly}
          onClick={() => setPetFriendly((v) => !v)}
          className="mt-1.5 flex w-full items-center gap-2 rounded-xl border px-3 py-2 text-left text-sm transition-colors"
          style={{
            backgroundColor: petFriendly ? "color-mix(in srgb, var(--primary) 12%, transparent)" : "transparent",
            borderColor: petFriendly ? "var(--primary)" : "var(--border)",
            color: petFriendly ? "var(--primary)" : "var(--foreground)",
            fontWeight: petFriendly ? 600 : 400,
          }}
        >
          {petFriendly && <CheckCircle2 size={13} />} {t("ui.preferencesEditor.petFriendly")}
        </button>
      </Field>

      <Field label={t("ui.preferencesEditor.anythingElse")}>
        <textarea
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
          maxLength={500}
          rows={3}
          placeholder={t("ui.preferencesEditor.notesPlaceholder")}
          className="w-full resize-none rounded-xl border border-border bg-background px-3 py-2.5 text-sm outline-none focus:ring-2 focus:ring-primary/30"
        />
      </Field>

      {error && <p className="text-xs text-destructive">{error}</p>}
      {saved && <p className="text-xs text-primary">{t("ui.preferencesEditor.saved")}</p>}
      {refreshError && <p role="status" className="text-xs text-muted-foreground">{t("ui.preferencesEditor.refreshError")}</p>}
      <div className={onBack ? "grid grid-cols-2 gap-3" : "grid gap-3"}>
        {onBack && <Button variant="outline" className="w-full min-w-0" onClick={onBack} disabled={busy}><ArrowLeft aria-hidden="true" />{t("ui.profileWizard.previous")}</Button>}
        <Button onClick={save} disabled={busy || interests.length === 0} className="w-full min-w-0">
          {busy && <Loader2 size={14} className="mr-1.5 animate-spin" />}
          {busy ? t("ui.preferencesEditor.saving") : (submitLabel ?? t("ui.preferencesEditor.save"))}
          {onBack && <ArrowRight aria-hidden="true" />}
        </Button>
      </div>
    </div>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return <div className="space-y-2"><p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{label}</p>{children}</div>;
}

function Chip({ selected, onClick, children }: { selected: boolean; onClick: () => void; children: React.ReactNode }) {
  return <button type="button" aria-pressed={selected} onClick={onClick} className="rounded-full border px-3 py-1.5 text-xs font-semibold transition-colors" style={{ backgroundColor: selected ? "var(--primary)" : "transparent", borderColor: selected ? "var(--primary)" : "var(--border)", color: selected ? "white" : "var(--foreground)" }}>{children}</button>;
}

function Option({ selected, onClick, children }: { selected: boolean; onClick: () => void; children: React.ReactNode }) {
  return <button type="button" aria-pressed={selected} onClick={onClick} className="rounded-xl border px-3 py-2 text-left text-sm transition-colors" style={{ backgroundColor: selected ? "color-mix(in srgb, var(--primary) 12%, transparent)" : "transparent", borderColor: selected ? "var(--primary)" : "var(--border)", color: selected ? "var(--primary)" : "var(--foreground)", fontWeight: selected ? 600 : 400 }}>{children}</button>;
}

function Row({ selected, onClick, children }: { selected: boolean; onClick: () => void; children: React.ReactNode }) {
  return <button type="button" aria-pressed={selected} onClick={onClick} className="flex w-full items-center gap-2 rounded-xl border px-3 py-2 text-left text-sm transition-colors" style={{ backgroundColor: selected ? "color-mix(in srgb, var(--primary) 12%, transparent)" : "transparent", borderColor: selected ? "var(--primary)" : "var(--border)", color: selected ? "var(--primary)" : "var(--foreground)", fontWeight: selected ? 600 : 400 }}>{selected && <CheckCircle2 size={13} />}{children}</button>;
}
