import type { ReactNode } from "react";

export type CustomerQrPassTone = "food" | "retail" | "ticket" | "event";

interface CustomerQrPassSectionProps {
  headingId: string;
  title: string;
  action?: ReactNode;
  children: ReactNode;
  /** Semantic category tone for pickup pass sections. */
  tone?: CustomerQrPassTone;
  /** Optional category icon rendered in a tinted badge beside the heading. */
  icon?: ReactNode;
  /** Optional number of passes in this category shown as a compact pill. */
  count?: number;
  /** Render as a hairline-separated group inside a parent passes surface without an outer box. */
  embedded?: boolean;
}

export function CustomerQrPassSection({
  headingId,
  title,
  action,
  children,
  icon,
  count,
  embedded = false,
}: CustomerQrPassSectionProps) {
  const header = (
    <header className="flex flex-wrap items-center justify-between gap-2.5 border-b border-border/70 bg-muted/40 px-4 py-3 sm:px-5">
      <div className="flex min-w-0 items-center gap-2.5">
        {icon && (
          <span
            className="flex size-7 shrink-0 items-center justify-center rounded-full bg-primary/[0.08] text-primary dark:bg-primary/20 dark:text-secondary-foreground"
            aria-hidden="true"
          >
            {icon}
          </span>
        )}
        <h2
          id={headingId}
          className="text-sm font-semibold tracking-tight text-foreground sm:text-[15px]"
        >
          {title}
        </h2>
        {typeof count === "number" && count > 0 && (
          <span className="inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-secondary px-1.5 text-[11px] font-semibold tabular-nums text-secondary-foreground">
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
      className="overflow-hidden rounded-2xl border border-border bg-card shadow-[0_2px_10px_-4px_rgba(1,0,102,0.05)] dark:shadow-none"
      aria-labelledby={headingId}
    >
      {header}
      {children}
    </section>
  );
}
