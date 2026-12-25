"use client";

import { useEffect, useId, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import Image from "next/image";
import { useRouter } from "next/navigation";
import { useTranslation } from "react-i18next";
import { AlertCircle, ChevronDown, Laptop, Moon, Palette, Sun } from "lucide-react";
import { useActionFeedback } from "@/components/providers/action-feedback";
import { useFontSize, type FontSize } from "@/components/providers/font-size";
import { useReferenceCurrency } from "@/components/providers/reference-currency";
import { useTheme } from "@/components/providers/theme";
import {
  CURRENCY_FLAG_ASSETS,
  isReferenceRateUnavailable,
  saveCurrencyPreference,
  shouldNotifyRateUnavailable,
} from "@/components/shared/currency-switcher";
import { LANGUAGE_OPTIONS, saveLocalePreference } from "@/components/shared/language-switcher";
import { useViewportClampedPopoverPosition } from "@/components/shared/use-viewport-clamped-popover-position";
import { cn } from "@/components/utils";
import {
  isReferenceCurrency,
  REFERENCE_CURRENCIES,
  type ReferenceCurrency,
} from "@/lib/currency/reference";
import { DEFAULT_LOCALE, isAppLocale } from "@/lib/i18n/locale";
import { APP_NAMESPACES, loadLocaleResources } from "@/lib/i18n/resources";

const THEME_OPTIONS = [
  { value: "light", icon: Sun },
  { value: "dark", icon: Moon },
  { value: "system", icon: Laptop },
] as const;

const FONT_SIZE_OPTIONS: readonly { value: FontSize }[] = [
  { value: "normal" },
  { value: "large" },
  { value: "larger" },
];

const subscribeNoop = () => () => {};

const OPTION_ACTIVE_CLASS =
  "border-[#0F1B4C]/25 bg-[#EEF2FA] font-semibold text-[#0F1B4C] dark:border-primary/40 dark:bg-primary/15 dark:text-primary";
const OPTION_IDLE_CLASS =
  "border-[#EAECF0] bg-white text-muted-foreground hover:border-[#D5DBE5] hover:bg-[#F8FAFC] hover:text-foreground dark:border-border dark:bg-transparent dark:hover:bg-secondary";

export function CustomerPreferencesMenu({ className }: { className?: string }) {
  const { t, i18n } = useTranslation("common");
  const { showFeedback } = useActionFeedback();
  const { currency, snapshot } = useReferenceCurrency();
  const { theme, setTheme } = useTheme();
  const { fontSize, setFontSize } = useFontSize();
  const router = useRouter();

  const id = useId();
  const panelId = `${id}-panel`;
  const rateStatusId = `${id}-rate-status`;
  const [open, setOpen] = useState(false);
  // next-themes reads localStorage client-side; wait for client snapshot to avoid a hydration mismatch.
  const mounted = useSyncExternalStore(subscribeNoop, () => true, () => false);
  const [savingLocale, setSavingLocale] = useState(false);
  const [savingCurrency, setSavingCurrency] = useState(false);
  const [statusMessage, setStatusMessage] = useState("");
  const lastNotifiedUnavailableCurrency = useRef<ReferenceCurrency | null>(null);

  const containerRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const popoverPosition = useViewportClampedPopoverPosition(open, triggerRef, panelRef);

  const resolvedLocale = isAppLocale(i18n.resolvedLanguage) ? i18n.resolvedLanguage : DEFAULT_LOCALE;
  const selectedLanguage =
    LANGUAGE_OPTIONS.find((option) => option.locale === resolvedLocale) ?? LANGUAGE_OPTIONS[0];
  const rateUnavailable = isReferenceRateUnavailable(currency, snapshot);
  const rateUnavailableMessage = rateUnavailable
    ? t("currency.rateUnavailable", { currency: t(`currency.options.${currency}`) })
    : "";
  const activeTheme = mounted ? (theme ?? "system") : "system";
  const busy = savingLocale || savingCurrency;


  useEffect(() => {
    if (!rateUnavailable) {
      lastNotifiedUnavailableCurrency.current = null;
      return;
    }
    if (!shouldNotifyRateUnavailable(lastNotifiedUnavailableCurrency.current, currency, rateUnavailable)) return;
    lastNotifiedUnavailableCurrency.current = currency;
    showFeedback("error", rateUnavailableMessage, 8_000);
  }, [currency, rateUnavailable, rateUnavailableMessage, showFeedback]);

  useEffect(() => {
    if (!open) return;

    const focusFrame = window.requestAnimationFrame(() => {
      panelRef.current?.focus({ preventScroll: true });
    });

    function closeOnOutsideClick(event: PointerEvent) {
      const target = event.target as Node;
      // The popover is portalled to document.body so it is outside containerRef.
      if (
        containerRef.current &&
        !containerRef.current.contains(target) &&
        !panelRef.current?.contains(target)
      ) {
        setOpen(false);
      }
    }

    function closeOnOutsideFocus(event: FocusEvent) {
      const target = event.target as Node | null;
      if (
        target &&
        containerRef.current &&
        !containerRef.current.contains(target) &&
        !panelRef.current?.contains(target)
      ) {
        setOpen(false);
      }
    }

    function closeOnEscape(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setOpen(false);
        triggerRef.current?.focus();
      }
    }

    document.addEventListener("pointerdown", closeOnOutsideClick);
    document.addEventListener("focusin", closeOnOutsideFocus);
    document.addEventListener("keydown", closeOnEscape);
    return () => {
      window.cancelAnimationFrame(focusFrame);
      document.removeEventListener("pointerdown", closeOnOutsideClick);
      document.removeEventListener("focusin", closeOnOutsideFocus);
      document.removeEventListener("keydown", closeOnEscape);
    };
  }, [open]);

  async function handleLocaleChange(value: string) {
    if (savingLocale || !isAppLocale(value) || value === resolvedLocale) return;

    setSavingLocale(true);
    try {
      const resources = await loadLocaleResources(value);
      for (const namespace of APP_NAMESPACES) {
        i18n.addResourceBundle(value, namespace, resources[namespace], true, true);
      }
      await i18n.changeLanguage(value);
      await saveLocalePreference(value);
      const savedMessage =
        typeof i18n.t === "function"
          ? i18n.t("language.saved", { ns: "common", lng: value })
          : t("language.saved");
      setStatusMessage(savedMessage);
      showFeedback("success", { key: "language.saved", namespace: "common" });
      router.refresh();
    } catch {
      await i18n.changeLanguage(resolvedLocale);
      setStatusMessage(t("language.saveError"));
      showFeedback("error", { key: "language.saveError", namespace: "common" });
    } finally {
      setSavingLocale(false);
    }
  }

  async function handleCurrencyChange(value: string) {
    if (savingCurrency || !isReferenceCurrency(value) || value === currency) return;

    setSavingCurrency(true);
    try {
      await saveCurrencyPreference(value);
      const message = t("currency.saved");
      setStatusMessage(message);
      showFeedback("success", message);
      router.refresh();
    } catch {
      const message = t("currency.saveError");
      setStatusMessage(message);
      showFeedback("error", message);
    } finally {
      setSavingCurrency(false);
    }
  }

  const panel = (
    <div
      ref={panelRef}
      id={panelId}
      tabIndex={-1}
      role="dialog"
      aria-label={t("command.preferences")}
      className="thin-scrollbar fixed z-50 w-80 max-w-[calc(100vw-1rem)] overflow-x-hidden overflow-y-auto rounded-2xl border border-[#EAECF0] bg-white p-3.5 text-foreground shadow-[0_18px_45px_rgba(1,0,102,0.16)] focus:outline-none dark:border-border dark:bg-popover dark:shadow-xl"
      style={popoverPosition ?? { visibility: "hidden" }}
    >
      <section aria-labelledby={`${id}-language-heading`}>
        <p
          id={`${id}-language-heading`}
          className="px-1 pb-2 text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground"
        >
          {t("language.label")}
        </p>
        <div className="flex flex-wrap gap-1.5">
          {LANGUAGE_OPTIONS.map(({ locale, label }) => {
            const active = resolvedLocale === locale;
            return (
              <button
                key={locale}
                type="button"
                disabled={savingLocale}
                aria-pressed={active}
                onClick={() => { void handleLocaleChange(locale); }}
                className={cn(
                  "flex-1 cursor-pointer whitespace-nowrap rounded-lg border px-2.5 py-2 text-center text-xs font-medium transition-colors disabled:cursor-wait disabled:opacity-60",
                  active ? OPTION_ACTIVE_CLASS : OPTION_IDLE_CLASS,
                )}
              >
                {label}
              </button>
            );
          })}
        </div>
      </section>

      <section aria-labelledby={`${id}-currency-heading`} className="mt-3.5">
        <p
          id={`${id}-currency-heading`}
          className="px-1 pb-2 text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground"
        >
          {t("currency.label")}
        </p>
        <div className="grid grid-cols-3 gap-1.5">
          {REFERENCE_CURRENCIES.map((code) => {
            const active = currency === code;
            return (
              <button
                key={code}
                type="button"
                disabled={savingCurrency}
                aria-pressed={active}
                onClick={() => { void handleCurrencyChange(code); }}
                className={cn(
                  "flex cursor-pointer items-center justify-center gap-1.5 rounded-lg border px-2 py-2 text-xs font-medium transition-colors disabled:cursor-wait disabled:opacity-60",
                  active ? OPTION_ACTIVE_CLASS : OPTION_IDLE_CLASS,
                )}
              >
                <Image
                  src={CURRENCY_FLAG_ASSETS[code]}
                  alt=""
                  aria-hidden="true"
                  width={16}
                  height={12}
                  className="h-3 w-4 shrink-0 rounded-[2px] border border-foreground/10 object-cover"
                />
                <span className="truncate">{t(`currency.options.${code}`)}</span>
              </button>
            );
          })}
        </div>
        {rateUnavailable && (
          <p className="mt-2 flex items-start gap-1.5 rounded-lg bg-amber-50 px-2.5 py-1.5 text-[11px] leading-snug text-amber-800 dark:bg-amber-950/50 dark:text-amber-200">
            <AlertCircle size={13} aria-hidden="true" className="mt-0.5 shrink-0" />
            <span>{rateUnavailableMessage}</span>
          </p>
        )}
      </section>

      <section aria-labelledby={`${id}-theme-heading`} className="mt-3.5 border-t border-border/70 pt-3">
        <p
          id={`${id}-theme-heading`}
          className="px-1 pb-2 text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground"
        >
          {t("appearance.theme")}
        </p>
        <div className="grid grid-cols-3 gap-1.5">
          {THEME_OPTIONS.map((opt) => (
            <button
              key={opt.value}
              type="button"
              onClick={() => setTheme(opt.value)}
              aria-pressed={activeTheme === opt.value}
              className={cn(
                "flex cursor-pointer flex-col items-center gap-1 rounded-lg border px-2 py-2 text-xs font-medium transition-colors",
                activeTheme === opt.value ? OPTION_ACTIVE_CLASS : OPTION_IDLE_CLASS,
              )}
            >
              <opt.icon size={16} aria-hidden="true" />
              {t(`appearance.themes.${opt.value}`)}
            </button>
          ))}
        </div>
      </section>

      <section aria-labelledby={`${id}-font-size-heading`} className="mt-3.5">
        <p
          id={`${id}-font-size-heading`}
          className="px-1 pb-2 text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground"
        >
          {t("appearance.textSize")}
        </p>
        <div className="grid grid-cols-3 gap-1.5">
          {FONT_SIZE_OPTIONS.map((opt) => (
            <button
              key={opt.value}
              type="button"
              onClick={() => setFontSize(opt.value)}
              aria-pressed={fontSize === opt.value}
              className={cn(
                "flex cursor-pointer items-center justify-center rounded-lg border px-2 py-2 text-xs font-medium transition-colors",
                fontSize === opt.value ? OPTION_ACTIVE_CLASS : OPTION_IDLE_CLASS,
              )}
            >
              {t(`appearance.fontSizes.${opt.value}`)}
            </button>
          ))}
        </div>
      </section>
    </div>
  );

  return (
    <div ref={containerRef} className={cn("relative flex shrink-0 items-center", className)}>
      <button
        ref={triggerRef}
        type="button"
        aria-label={`${t("command.preferences")}: ${selectedLanguage.label}, ${t(`currency.options.${currency}`)}`}
        aria-controls={open ? panelId : undefined}
        aria-describedby={rateUnavailable ? rateStatusId : undefined}
        aria-expanded={open}
        aria-haspopup="dialog"
        aria-busy={busy}
        onClick={() => setOpen((current) => !current)}
        className={cn(
          "inline-flex h-9 shrink-0 cursor-pointer items-center gap-2 rounded-full border bg-white px-2.5 text-xs max-[359px]:gap-1 max-[359px]:px-2 font-medium text-foreground shadow-[0_1px_2px_rgba(15,23,42,0.03)] transition sm:gap-2.5 sm:px-3.5 focus-visible:border-primary focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-primary/10 dark:bg-secondary/65 dark:shadow-none dark:focus-visible:border-primary/80 dark:focus-visible:ring-primary/20",
          open
            ? "border-primary ring-4 ring-primary/10 dark:border-primary/80 dark:ring-primary/20"
            : "border-slate-200/90 hover:border-primary/40 hover:bg-slate-50/70 dark:border-border dark:hover:border-primary/45 dark:hover:bg-secondary",
          busy && "opacity-75",
        )}
      >
        <span className="truncate">
          <span className="sm:hidden">{selectedLanguage.shortLabel}</span>
          <span className="hidden sm:inline">{selectedLanguage.label}</span>
        </span>
        <span aria-hidden="true" className="h-3.5 w-px shrink-0 bg-slate-200 dark:bg-border" />
        <span className="inline-flex min-w-0 items-center gap-1.5">
          <Image
            src={CURRENCY_FLAG_ASSETS[currency]}
            alt=""
            aria-hidden="true"
            width={16}
            height={12}
            className="h-3 w-4 shrink-0 rounded-[2px] border border-foreground/10 object-cover max-[419px]:hidden"
          />
          <span className="truncate max-[359px]:hidden">{t(`currency.options.${currency}`)}</span>
          {rateUnavailable && (
            <AlertCircle size={13} aria-hidden="true" className="shrink-0 text-amber-600 dark:text-amber-300" />
          )}
        </span>
        <span aria-hidden="true" className="h-3.5 w-px shrink-0 bg-slate-200 dark:bg-border" />
        <span className="inline-flex shrink-0 items-center gap-1.5 sm:gap-2">
          <Palette size={16} aria-hidden="true" className="shrink-0 text-foreground" />
          <ChevronDown
            size={14}
            aria-hidden="true"
            className={cn(
              // Under 420 px the header row has no room for it (see the customer header contract test).
              "shrink-0 text-muted-foreground transition-transform duration-150 max-[419px]:hidden",
              open && "rotate-180 text-primary",
            )}
          />
        </span>
      </button>

      {rateUnavailable && (
        <span id={rateStatusId} role="status" className="sr-only">
          {rateUnavailableMessage}
        </span>
      )}
      <span className="sr-only" aria-live="polite">
        {statusMessage}
      </span>

      {open && (mounted ? createPortal(panel, document.body) : panel)}
    </div>
  );
}
