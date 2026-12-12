// Shared class names for the Vendor dashboard panels. Plain constants (no 'use client') so the
// server page and the client panels read the same strings.

/** Crisp card framed with a whisper hairline border on the Inset Studio floating canvas. */
export const DASHBOARD_CARD =
  'rounded-2xl border border-border bg-card shadow-none transition-[box-shadow,transform,border-color] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)]';

/** Interactive KPI card with whisper hairline border and subtle lift on hover. */
export const DASHBOARD_KPI_CARD =
  'group rounded-2xl border border-border bg-card shadow-none transition-[transform,box-shadow,border-color] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] hover:-translate-y-0.5 hover:border-foreground/15 hover:shadow-[0_6px_18px_-10px_rgba(15,23,42,0.10)] motion-reduce:transform-none dark:hover:border-primary/35 dark:hover:shadow-none';

/** Focal KPI card: whisper hairline border without visual drift. */
export const DASHBOARD_LEAD_CARD =
  'group rounded-2xl border border-border bg-card shadow-none transition-[transform,box-shadow,border-color] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] hover:-translate-y-0.5 hover:border-primary/30 hover:shadow-[0_6px_18px_-10px_rgba(15,23,42,0.12)] motion-reduce:transform-none dark:hover:border-primary/40 dark:hover:shadow-none';

export const DASHBOARD_SECTION_TITLE = 'text-lg font-semibold leading-7 tracking-[-0.01em] text-foreground';

/** Text tabs with a sliding underline; Radix sets data-state on each trigger. */
export const DASHBOARD_TAB_LIST = 'flex h-auto w-auto items-center gap-5 rounded-none bg-transparent p-0';
export const DASHBOARD_TAB =
  'group relative inline-flex h-auto min-h-10 flex-none cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-none border-0 px-0 py-0 text-sm font-medium text-muted-foreground shadow-none outline-none transition-[color,opacity,transform] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] after:absolute after:inset-x-0 after:bottom-1 after:h-0.5 after:origin-center after:scale-x-0 after:rounded-full after:bg-primary after:transition-transform after:duration-200 after:ease-[cubic-bezier(0.22,1,0.36,1)] hover:text-foreground active:scale-[0.96] focus-visible:rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-card data-[state=active]:bg-transparent data-[state=active]:font-semibold data-[state=active]:text-primary data-[state=active]:shadow-none data-[state=active]:after:scale-x-100 [&_svg]:transition-transform [&_svg]:duration-200 [&_svg]:ease-[cubic-bezier(0.22,1,0.36,1)] hover:[&_svg]:scale-110 motion-reduce:transform-none motion-reduce:after:transition-none motion-reduce:[&_svg]:transform-none dark:data-[state=active]:border-transparent dark:data-[state=active]:bg-transparent dark:data-[state=active]:text-foreground';

export const DASHBOARD_TEXT_LINK =
  'group inline-flex min-h-9 items-center gap-1.5 rounded-full px-3 -mx-3 text-sm font-semibold text-primary transition-[color,background-color,transform] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] hover:bg-secondary/80 hover:text-primary active:scale-[0.96] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-card motion-reduce:transform-none dark:text-primary dark:hover:bg-secondary/65 dark:hover:text-secondary-foreground';
