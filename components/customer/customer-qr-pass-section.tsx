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

const SHARED_TONE_STYLE = {
  header: "bg-slate-50/75 dark:bg-secondary/30",
  iconBox:
    "bg-primary/[0.07] text-primary ring-1 ring-inset ring-primary/12 dark:bg-primary/20 dark:text-foreground dark:ring-white/10",
  title: "text-foreground",
  count:
    "bg-slate-200/75 text-slate-700 dark:bg-secondary dark:text-foreground",
} as const;

const TONE_STYLES: Record<
  CustomerQrPassTone,
  {
    header: string;
    iconBox: string;
    title: string;
    count: string;
  }
> = {
  food: SHARED_TONE_STYLE,
  retail: SHARED_TONE_STYLE,
  ticket: SHARED_TONE_STYLE,
  event: SHARED_TONE_STYLE,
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
