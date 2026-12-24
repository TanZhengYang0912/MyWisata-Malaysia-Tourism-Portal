import type { ComponentProps, ReactNode } from "react";
import { cn } from "@/components/utils";

// Customer pages use four gaps only: 8px joined, 16px same group, 24px block to block, 48px section to section.
// The pieces in this file own those gaps: a shell or stack cancels the top and bottom margins of its direct
// children (*:my-0!), so a leftover margin on a page cannot add to the gap. A child that is a link or button needs
// self-start, and a centred child needs w-full, because the column stretches its children.
// 24px is what people see: from capital top, baseline, line or box edge. `trim-text` cuts the blank space above and
// under the letters, so each gap is a plain 6 (24px). It has no effect on a flex box, so text beside an icon sits in
// its own span, and an icon taller than the letters is kept from adding height.
const CUSTOMER_PAGE_SHELL_CLASS =
  "mx-auto flex w-full max-w-7xl flex-col gap-6 px-4 pt-6 pb-12 sm:px-6 *:my-0! [[data-customer-title]+&]:pt-0";

const CUSTOMER_PAGE_TITLE_CLASS =
  "mx-auto w-full max-w-7xl px-4 pt-6 pb-6 sm:px-6";

/** The single row above a page title: a breadcrumb trail, a back link or the purchase progress. */
export const CUSTOMER_ROW_CLASS = "mx-auto w-full max-w-7xl px-4 pt-6 sm:px-6 *:trim-text";

const CUSTOMER_PANEL_CLASS =
  "rounded-2xl border border-border bg-card p-4 shadow-[0_8px_24px_rgba(1,0,102,0.06)] sm:p-6";

/** Page body. Its direct children sit 24px apart; a hidden child leaves no gap. */
export function CustomerPageShell({ children, className }: {
  children: ReactNode;
  className?: string;
  /** @deprecated Every page has the same width now; this has no effect. */
  wide?: boolean;
}) {
  return <div data-customer-stack="" className={cn(CUSTOMER_PAGE_SHELL_CLASS, className)}>{children}</div>;
}

/** A column of blocks (24px apart) or of titled sections (48px apart). */
export function CustomerStack({ className, gap = "block", ...props }: ComponentProps<"div"> & { gap?: "block" | "section" }) {
  return <div data-customer-stack="" className={cn("flex flex-col *:my-0!", gap === "section" ? "gap-12" : "gap-6", className)} {...props} />;
}

/** Cards 16px apart. Pass the columns in className. */
export function CustomerCardGrid({ className, ...props }: ComponentProps<"div">) {
  return <div className={cn("grid gap-4", className)} {...props} />;
}

/** A label, its control and its hint, 8px apart. A flex column, because margins do nothing on an inline label. */
export function CustomerField({ className, ...props }: ComponentProps<"div">) {
  return <div className={cn("flex flex-col gap-2", className)} {...props} />;
}

type CustomerPageHeaderProps = {
  eyebrow?: ReactNode;
  title: ReactNode;
  description?: ReactNode;
  icon?: ReactNode;
  actions?: ReactNode;
  className?: string;
};

export function CustomerPageTitle(props: CustomerPageHeaderProps) {
  return (
    <div data-customer-title="" className={CUSTOMER_PAGE_TITLE_CLASS}>
      <CustomerPageHeader {...props} />
    </div>
  );
}

export function CustomerPageHeader({
  eyebrow,
  title,
  description,
  icon,
  actions,
  className,
}: CustomerPageHeaderProps) {
  const hasEyebrow = eyebrow !== null && eyebrow !== undefined && eyebrow !== false;

  // The line stays right under the title on every page: details go below it, and buttons do too until lg.
  return (
    <header className={cn("grid gap-x-6 lg:grid-cols-[minmax(0,1fr)_auto]", className)}>
      <div className="min-w-0 pb-6">
        {hasEyebrow && (
          <p className="flex items-center gap-2 text-[11px] font-bold uppercase tracking-[0.18em] text-primary [&>svg]:-my-1">
            {icon}
            <span className="trim-text">{eyebrow}</span>
          </p>
        )}
        <h1 className={cn("trim-text", hasEyebrow && "mt-6", "font-[family-name:var(--font-display)] text-[26px] font-bold leading-tight tracking-tight text-foreground sm:text-4xl")}>
          {title}
        </h1>
      </div>
      <div data-title-line="" aria-hidden="true" className="col-span-full border-b border-border lg:row-start-2" />
      {description && <p className="trim-text col-span-full mt-6 max-w-2xl text-sm leading-6 text-muted-foreground lg:row-start-3">{description}</p>}
      {/* From lg the buttons may rise above the title; the negative margin stops them from pushing it off the line. */}
      {actions && <div className="mt-6 flex flex-wrap items-center gap-2 lg:col-start-2 lg:row-start-1 lg:-mt-6 lg:self-end lg:pb-6">{actions}</div>}
    </header>
  );
}

type CustomerSectionHeaderProps = {
  id?: string;
  /** Heading level; Home makes its first section the page h1 when there is no event hero. */
  as?: "h1" | "h2";
  title: ReactNode;
  eyebrow?: ReactNode;
  icon?: ReactNode;
  action?: ReactNode;
  /** Optional meta line under the title, such as a status or a short summary. */
  children?: ReactNode;
  className?: string;
};

/** The Home section title: display font, a line underneath and an optional action (See more) on the right. */
export function CustomerSectionHeader({ id, as: Heading = "h2", title, eyebrow, icon, action, children, className }: CustomerSectionHeaderProps) {
  return (
    <div data-section-title="" className={cn("mb-6 flex flex-wrap items-end justify-between gap-4 border-b border-border pb-6", className)}>
      <div className="min-w-0">
        {eyebrow && <p className="trim-text text-[11px] font-bold uppercase tracking-[0.18em] text-primary">{eyebrow}</p>}
        <Heading id={id} className={cn(eyebrow && "mt-6", "flex items-center gap-2 font-[family-name:var(--font-display)] text-2xl font-bold text-foreground [&>svg]:-my-1")}>
          {icon}
          <span className="trim-text min-w-0">{title}</span>
        </Heading>
        {children && <div className="mt-6 *:trim-text">{children}</div>}
      </div>
      {/* A plain link has a 40px touch area but no visible box, so its blank space (half of 40px minus the letters) is cancelled. */}
      {action && <div className="flex max-w-full shrink-0 flex-wrap items-center gap-2 *:trim-text [&>a]:-my-[calc((2.5rem-1cap)/2)]">{action}</div>}
    </div>
  );
}

export function CustomerPanel({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cn(CUSTOMER_PANEL_CLASS, className)}>{children}</div>;
}
