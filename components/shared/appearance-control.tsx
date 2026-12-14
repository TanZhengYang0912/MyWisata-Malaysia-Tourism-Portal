"use client";

// CLAUDE-DARKMODE-A11Y.md — one shared "Appearance" popover (theme +
// text size) mounted in every shell's header/sidebar so both settings live
// in one place platform-wide, per the doc's acceptance criteria. `variant`
// only changes the trigger's chrome to match where it's mounted — the admin
// sidebar is a permanently-dark rail (not itself part of the light/dark
// switch, same as most admin shells), so its trigger uses the sidebar's own
// white/10 hover style instead of the light-shell token classes.

import { createContext, useContext, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import { Laptop, Moon, Palette, Sun } from "lucide-react";
import { useTheme } from "@/components/providers/theme";
import { useFontSize, type FontSize } from "@/components/providers/font-size";
import { useViewportClampedPopoverPosition } from "@/components/shared/use-viewport-clamped-popover-position";

export interface AppearanceTransparencyOption {
  label: string;
  reduced: boolean;
  onChange?: (next: boolean) => void;
}

const AppearanceTransparencyContext = createContext<AppearanceTransparencyOption | undefined>(undefined);

export function AppearanceTransparencyProvider({
  value,
  children,
}: {
  value: AppearanceTransparencyOption | undefined;
  children: React.ReactNode;
}) {
  return (
    <AppearanceTransparencyContext.Provider value={value}>
      {children}
    </AppearanceTransparencyContext.Provider>
  );
}

const THEME_OPTIONS = [
  { value: "light", icon: Sun },
  { value: "dark", icon: Moon },
  { value: "system", icon: Laptop },
] as const;

const FONT_SIZE_OPTIONS: { value: FontSize }[] = [
  { value: "normal" },
  { value: "large" },
  { value: "larger" },
];

export function AppearanceControl({ variant = "light", transparency }: {
  variant?: "light" | "sidebar-dark";
  transparency?: AppearanceTransparencyOption;
}) {
  const contextTransparency = useContext(AppearanceTransparencyContext);
  const resolvedTransparency = transparency ?? contextTransparency;
  const { t } = useTranslation("common");
  const { theme, setTheme } = useTheme();
  const { fontSize, setFontSize } = useFontSize();
  const [open, setOpen] = useState(false);
  // next-themes' `theme` isn't reliable until after mount (it reads
  // localStorage client-side); avoid a hydration mismatch on the active tab.
  const [mounted, setMounted] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const popoverPosition = useViewportClampedPopoverPosition(open && variant === "light", triggerRef, panelRef);

  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => setMounted(true), []);

  useEffect(() => {
    if (!open) return;
    function closeOnOutsideClick(event: PointerEvent) {
      const target = event.target as Node;
      // The light popover is portalled to <body>, so it is not inside `ref`.
      if (ref.current && !ref.current.contains(target) && !panelRef.current?.contains(target)) setOpen(false);
    }
    function closeOnEscape(event: KeyboardEvent) {
      if (event.key === "Escape") setOpen(false);
    }
    document.addEventListener("pointerdown", closeOnOutsideClick);
    document.addEventListener("keydown", closeOnEscape);
    return () => {
      document.removeEventListener("pointerdown", closeOnOutsideClick);
      document.removeEventListener("keydown", closeOnEscape);
    };
  }, [open]);

  // The popover is `position: fixed`, but a header with backdrop-blur (the
  // vendor and admin shells) becomes the containing block for fixed children,
  // so it shifted by the header's own offset (240px behind the vendor
  // sidebar) and ran off the right edge. Render it at <body> instead. The
  // sidebar-dark variant is absolute inside its rail and stays in place.
  const inPortal = (panel: React.ReactNode) =>
    variant === "light" && mounted ? createPortal(panel, document.body) : panel;

  const activeTheme = mounted ? (theme ?? "system") : "system";

  const triggerClass =
    variant === "sidebar-dark"
      ? "flex w-full items-center gap-3 rounded-xl px-4 py-2.5 text-left text-sm text-white/55 transition-colors hover:bg-gray-800 hover:text-white"
      : "relative inline-flex h-9 w-9 shrink-0 cursor-pointer items-center justify-center rounded-full text-foreground transition-colors hover:bg-[#F1F5F9] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/30 dark:hover:bg-secondary";

  return (
    <div ref={ref} className={variant === "sidebar-dark" ? "relative" : "relative shrink-0"}>
      <button
        ref={triggerRef}
        type="button"
        aria-label={t("appearance.settings")}
        aria-expanded={open}
        aria-haspopup="menu"
        onClick={() => setOpen((v) => !v)}
        className={triggerClass}
      >
        <Palette size={variant === "sidebar-dark" ? 15 : 18} />
        {variant === "sidebar-dark" && t("appearance.label")}
      </button>

      {open && inPortal(
        <div
          ref={panelRef}
          role="menu"
          aria-label={t("appearance.settings")}
          className={`z-50 w-72 max-w-[calc(100vw-1rem)] overflow-y-auto rounded-xl border border-[#EAECF0] bg-white p-3.5 text-foreground shadow-[0_12px_32px_-8px_rgba(15,23,42,0.12),0_2px_6px_rgba(15,23,42,0.04)] dark:border-border dark:bg-popover dark:shadow-xl ${variant === "sidebar-dark" ? "absolute" : "fixed"}`}
          style={variant === "sidebar-dark"
            ? { bottom: "calc(100% + 0.5rem)", left: 0 }
            : popoverPosition ?? { visibility: "hidden" }}
        >
          <p className="px-1 pb-2 text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">{t("appearance.theme")}</p>
          <div className="grid grid-cols-3 gap-1.5">
            {THEME_OPTIONS.map((opt) => (
              <button
                key={opt.value}
                type="button"
                onClick={() => setTheme(opt.value)}
                aria-pressed={activeTheme === opt.value}
                className={`flex cursor-pointer flex-col items-center gap-1 rounded-lg border px-2 py-2 text-xs font-medium transition-colors ${
                  activeTheme === opt.value
                    ? "border-[#0F1B4C]/20 bg-[#EEF2FA] font-semibold text-[#0F1B4C] dark:border-primary/40 dark:bg-primary/15 dark:text-primary"
                    : "border-[#EAECF0] bg-white text-muted-foreground hover:border-[#D5DBE5] hover:bg-[#F8FAFC] hover:text-foreground dark:border-border dark:bg-transparent dark:hover:bg-secondary"
                }`}
              >
                <opt.icon size={16} /> {t(`appearance.themes.${opt.value}`)}
              </button>
            ))}
          </div>

          {resolvedTransparency && (
            <button
              type="button"
              role="switch"
              aria-checked={resolvedTransparency.reduced}
              disabled={!resolvedTransparency.onChange}
              onClick={() => resolvedTransparency.onChange?.(!resolvedTransparency.reduced)}
              className="mt-3 flex w-full cursor-pointer items-center justify-between gap-2 rounded-lg px-1 py-2 text-left text-sm font-medium disabled:cursor-default"
            >
              {resolvedTransparency.label}
              <span aria-hidden="true" className={`flex h-6 w-10 shrink-0 rounded-full p-0.5 ${resolvedTransparency.reduced ? "bg-emerald-700" : "bg-slate-500"}`}>
                <span className={`size-5 rounded-full bg-white motion-safe:transition-transform ${resolvedTransparency.reduced ? "translate-x-4" : ""}`} />
              </span>
            </button>
          )}

          <p className="mt-3.5 px-1 pb-2 text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">{t("appearance.textSize")}</p>
          <div className="grid grid-cols-3 gap-1.5">
            {FONT_SIZE_OPTIONS.map((opt) => (
              <button
                key={opt.value}
                type="button"
                onClick={() => setFontSize(opt.value)}
                aria-pressed={fontSize === opt.value}
                className={`flex cursor-pointer items-center justify-center rounded-lg border px-2 py-2 text-xs font-medium transition-colors ${
                  fontSize === opt.value
                    ? "border-[#0F1B4C]/20 bg-[#EEF2FA] font-semibold text-[#0F1B4C] dark:border-primary/40 dark:bg-primary/15 dark:text-primary"
                    : "border-[#EAECF0] bg-white text-muted-foreground hover:border-[#D5DBE5] hover:bg-[#F8FAFC] hover:text-foreground dark:border-border dark:bg-transparent dark:hover:bg-secondary"
                }`}
              >
                {t(`appearance.fontSizes.${opt.value}`)}
              </button>
            ))}
          </div>
        </div>,
      )}
    </div>
  );
}
