import type { MouseEventHandler, ReactNode } from "react";
import { cn } from "@/components/utils";

interface VendorMobileRecordCardProps {
  header: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
  className?: string;
  onClick?: MouseEventHandler<HTMLElement>;
}

export function VendorMobileRecordCard({
  header,
  children,
  footer,
  className,
  onClick,
}: VendorMobileRecordCardProps) {
  return (
    <article
      data-mobile-record-card
      onClick={onClick}
      className={cn(
        "flex min-w-0 flex-col rounded-2xl border border-border bg-card p-3.5 text-card-foreground transition-colors sm:p-4",
        className,
      )}
    >
      <header
        data-mobile-record-card-header
        className="flex min-w-0 items-start justify-between gap-3"
      >
        {header}
      </header>
      <div data-mobile-record-card-content className="mt-3 flex-1 space-y-2.5">
        {children}
      </div>
      {footer ? (
        <footer
          data-mobile-record-card-footer
          className="mt-3 border-t border-border/80 pt-2.5"
        >
          {footer}
        </footer>
      ) : null}
    </article>
  );
}
