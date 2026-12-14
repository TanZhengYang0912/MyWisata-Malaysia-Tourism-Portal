"use client";

import { useId, useState } from "react";
import { useRouter } from "next/navigation";
import { useTranslation } from "react-i18next";
import { useActionFeedback } from "@/components/providers/action-feedback";
import { cn } from "@/components/utils";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { DEFAULT_LOCALE, isAppLocale, type AppLocale } from "@/lib/i18n/locale";
import { APP_NAMESPACES, loadLocaleResources } from "@/lib/i18n/resources";

export const LANGUAGE_OPTIONS = [
  { locale: "en", label: "English", shortLabel: "EN" },
  { locale: "zh-CN", label: "简体中文", shortLabel: "中文" },
  { locale: "ms", label: "Bahasa Melayu", shortLabel: "BM" },
] as const satisfies readonly { locale: AppLocale; label: string; shortLabel: string }[];

type LocaleFetcher = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

export async function saveLocalePreference(locale: AppLocale, fetcher: LocaleFetcher = fetch): Promise<void> {
  const response = await fetcher("/api/locale", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ locale }),
  });

  if (response.status !== 200) {
    throw new Error("Unable to save language preference");
  }
}

export function LanguageSwitcher({
  compact = false,
  shortLabelOnNarrowMobile = false,
  className,
}: {
  compact?: boolean;
  shortLabelOnNarrowMobile?: boolean;
  className?: string;
}) {
  const { t, i18n } = useTranslation("common");
  const { showFeedback } = useActionFeedback();
  const router = useRouter();
  const id = useId();
  const resolvedLocale = isAppLocale(i18n.resolvedLanguage) ? i18n.resolvedLanguage : DEFAULT_LOCALE;
  const [saving, setSaving] = useState(false);
  const [status, setStatus] = useState("");

  async function handleLocaleChange(value: string) {
    if (saving || !isAppLocale(value) || value === resolvedLocale) return;

    setSaving(true);
    try {
      const resources = await loadLocaleResources(value);
      for (const namespace of APP_NAMESPACES) {
        i18n.addResourceBundle(value, namespace, resources[namespace], true, true);
      }
      await i18n.changeLanguage(value);
      await saveLocalePreference(value);
      setStatus("language.saved");
      showFeedback("success", { key: "language.saved", namespace: "common" });
      router.refresh();
    } catch {
      await i18n.changeLanguage(resolvedLocale);
      setStatus("language.saveError");
      showFeedback("error", { key: "language.saveError", namespace: "common" });
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className={cn("flex items-center gap-2", compact ? "w-full" : "w-fit", className)}>
      <label htmlFor={id} className={compact ? "sr-only" : "text-sm font-semibold text-foreground"}>{t("language.label")}</label>
      <Select
        value={resolvedLocale}
        onValueChange={(value) => { void handleLocaleChange(value); }}
        disabled={saving}
      >
        <SelectTrigger
          id={id}
          aria-label={t("language.label")}
          aria-busy={saving}
          className={cn(
            "text-foreground transition disabled:cursor-wait disabled:opacity-60 focus-visible:border-primary focus-visible:ring-4 focus-visible:ring-primary/10",
            compact
              ? cn(
                  "h-9 min-w-0 flex-1 rounded-full border border-slate-200/90 bg-white text-xs font-medium shadow-[0_1px_2px_rgba(15,23,42,0.03)] hover:border-slate-300 hover:bg-slate-50/80 dark:border-border dark:bg-secondary/65 dark:shadow-none dark:hover:bg-secondary",
                  shortLabelOnNarrowMobile ? "px-2 sm:px-3" : "px-3",
                )
              : "h-10 min-w-44 rounded-xl border border-input bg-card px-3 text-sm dark:border-border dark:bg-background",
          )}
        >
          {shortLabelOnNarrowMobile ? (
            <SelectValue>
              {(() => {
                const selected = LANGUAGE_OPTIONS.find((option) => option.locale === resolvedLocale) ?? LANGUAGE_OPTIONS[0];
                return (
                  <>
                    <span className="sm:hidden">{selected.shortLabel}</span>
                    <span className="hidden sm:inline">{selected.label}</span>
                  </>
                );
              })()}
            </SelectValue>
          ) : (
            <SelectValue />
          )}
        </SelectTrigger>
        <SelectContent
          align="end"
          className="min-w-[10.5rem] rounded-xl border-border shadow-[0_12px_32px_rgba(1,0,102,0.14)]"
        >
          {LANGUAGE_OPTIONS.map(({ locale, label }) => (
            <SelectItem key={locale} value={locale} className="rounded-lg py-2">
              {label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <span className="sr-only" aria-live="polite">{status ? t(status) : ""}</span>
    </div>
  );
}
