import type { ReactNode } from "react";

interface CustomerQrPassCardProps {
  title: string;
  merchantLabel?: string | null;
  outletLabel?: string | null;
  qr?: ReactNode;
  children: ReactNode;
}

export function CustomerQrPassCard({
  title,
  merchantLabel,
  outletLabel,
  qr,
  children,
}: CustomerQrPassCardProps) {
  const hasCodeSlot = qr !== null && qr !== undefined && qr !== false;

  return (
    <article
      data-qr-pass-card="true"
      className="flex flex-col gap-3 border-b border-border/60 px-4 py-3.5 last:border-b-0 sm:flex-row sm:items-center sm:justify-between sm:gap-5 sm:px-5 sm:py-4"
    >
      <div data-qr-pass-details="true" className="min-w-0 flex-1">
        <h3 className="break-words text-[15px] font-semibold leading-snug tracking-tight text-foreground">
          {title}
        </h3>
        {(merchantLabel || outletLabel) && (
          <p className="mt-0.5 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs text-muted-foreground">
            {merchantLabel && <span>{merchantLabel}</span>}
            {merchantLabel && outletLabel && (
              <span aria-hidden="true" className="text-muted-foreground/40">·</span>
            )}
            {outletLabel && <span>{outletLabel}</span>}
          </p>
        )}
        <div className="mt-2 min-w-0">{children}</div>
      </div>
      {hasCodeSlot && (
        <div
          data-qr-pass-code="true"
          className="flex w-full shrink-0 flex-col items-stretch sm:w-auto sm:items-end"
        >
          {qr}
        </div>
      )}
    </article>
  );
}
