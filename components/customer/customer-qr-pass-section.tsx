import type { ReactNode } from "react";

export type CustomerQrPassTone = "food" | "retail" | "ticket" | "event";

interface CustomerQrPassSectionProps {
  headingId: string;
  title: string;
  action?: ReactNode;
  children: ReactNode;
  /** Semantic category tone to make Food Order, Retail Collection, Entry Pass and Event Pickup instantly distinguishable. */
  tone?: CustomerQrPassTone;
  /** Optional category icon rendered in a tinted badge beside the heading. */
  icon?: ReactNode;
  /** Optional number of passes in this category shown as a compact pill. */
  count?: number;
  /** Render as a hairline-separated group inside a parent passes surface without an outer box. */
  embedded?: boolean;
}

const TONE_STYLES: Record<
  CustomerQrPassTone,
  {
    header: string;
    iconBox: string;
    title: string;
    count: string;
  }
> = {
  food: {
    header:
      "border-l-[4px] border-l-orange-500 bg-gradient-to-r from-orange-50/90 via-amber-50/40 to-white dark:border-l-orange-400 dark:from-orange-950/35 dark:via-card dark:to-card",
    iconBox:
      "bg-orange-500/12 text-orange-700 ring-1 ring-inset ring-orange-500/20 dark:bg-orange-400/15 dark:text-orange-300 dark:ring-orange-400/25",
    title: "text-orange-950 dark:text-orange-100",
    count:
      "bg-orange-100/90 text-orange-800 dark:bg-orange-500/20 dark:text-orange-200",
  },
  retail: {
    header:
      "border-l-[4px] border-l-indigo-600 bg-gradient-to-r from-indigo-50/90 via-blue-50/40 to-white dark:border-l-indigo-400 dark:from-indigo-950/40 dark:via-card dark:to-card",
    iconBox:
      "bg-indigo-600/10 text-indigo-700 ring-1 ring-inset ring-indigo-600/20 dark:bg-indigo-400/15 dark:text-indigo-300 dark:ring-indigo-400/25",
    title: "text-indigo-950 dark:text-indigo-100",
    count:
      "bg-indigo-100/90 text-indigo-800 dark:bg-indigo-500/20 dark:text-indigo-200",
  },
  ticket: {
    header:
      "border-l-[4px] border-l-emerald-600 bg-gradient-to-r from-emerald-50/90 via-teal-50/35 to-white dark:border-l-emerald-400 dark:from-emerald-950/35 dark:via-card dark:to-card",
    iconBox:
      "bg-emerald-600/10 text-emerald-700 ring-1 ring-inset ring-emerald-600/20 dark:bg-emerald-400/15 dark:text-emerald-300 dark:ring-emerald-400/25",
    title: "text-emerald-950 dark:text-emerald-100",
    count:
      "bg-emerald-100/90 text-emerald-800 dark:bg-emerald-500/20 dark:text-emerald-200",
  },
  event: {
    header:
      "border-l-[4px] border-l-violet-600 bg-gradient-to-r from-violet-50/90 via-purple-50/35 to-white dark:border-l-violet-400 dark:from-violet-950/35 dark:via-card dark:to-card",
    iconBox:
      "bg-violet-600/10 text-violet-700 ring-1 ring-inset ring-violet-600/20 dark:bg-violet-400/15 dark:text-violet-300 dark:ring-violet-400/25",
    title: "text-violet-950 dark:text-violet-100",
    count:
      "bg-violet-100/90 text-violet-800 dark:bg-violet-500/20 dark:text-violet-200",
  },
};

export function CustomerQrPassSection({
  headingId,
  title,
  action,
  children,
  tone,
  icon,
  count,
  embedded = false,
}: CustomerQrPassSectionProps) {
  const palette = tone ? TONE_STYLES[tone] : null;

  const header = (
    <header
      className={`flex flex-wrap items-center justify-between gap-3 border-b border-slate-200/75 px-5 py-3.5 dark:border-border/70 sm:px-6 ${
        palette ? palette.header : "bg-slate-50/60 dark:bg-muted/20"
      }`}
    >
      <div className="flex min-w-0 items-center gap-2.5">
        {icon && (
          <span
            className={`flex size-8 shrink-0 items-center justify-center rounded-xl ${
              palette
                ? palette.iconBox
                : "bg-primary/10 text-primary ring-1 ring-inset ring-primary/15"
            }`}
            aria-hidden="true"
          >
            {icon}
          </span>
        )}
        <h2
          id={headingId}
          className={`text-[15px] font-bold tracking-tight sm:text-base ${
            palette ? palette.title : "text-foreground"
          }`}
        >
          {title}
        </h2>
        {typeof count === "number" && count > 0 && (
          <span
            className={`inline-flex h-5 min-w-5 items-center justify-center rounded-full px-1.5 text-[11px] font-bold tabular-nums ${
              palette
                ? palette.count
                : "bg-slate-200/80 text-foreground dark:bg-muted"
            }`}
          >
            {count}
          </span>
        )}
      </div>
      {action}
    </header>
  );

  if (embedded) {
    return (
      <section aria-labelledby={headingId}>
        {header}
        {children}
      </section>
    );
  }

  return (
    <section
      className="overflow-hidden rounded-2xl border border-slate-200/85 bg-white shadow-[0_2px_10px_-4px_rgba(15,23,42,0.05)] dark:border-border dark:bg-card"
      aria-labelledby={headingId}
    >
      {header}
      {children}
    </section>
  );
}
