// Shared class names for the Vendor dashboard panels. Plain constants (no 'use client') so the
// server page and the client panels read the same strings.

/** Borderless calm tonal panel with whisper top-rim light catch resting on the floating Liquid Glass canvas. */
export const DASHBOARD_CARD =
  'vp-stage-tint rounded-[22px] shadow-none';

/** Interactive KPI surface without box borders, floating gently on hover. */
export const DASHBOARD_KPI_CARD =
  'vp-stage-tint vp-card-interactive group rounded-[22px] shadow-none hover:bg-[var(--vp-surface-tint-hover,rgba(17,24,39,0.048))] dark:hover:bg-white/[0.055] motion-reduce:transform-none';

/** Focal KPI surface without visual box-in-box borders. */
export const DASHBOARD_LEAD_CARD =
  'vp-stage-tint vp-card-interactive group rounded-[22px] shadow-none hover:bg-[var(--vp-surface-tint-hover,rgba(17,24,39,0.052))] dark:hover:bg-white/[0.06] motion-reduce:transform-none';

export const DASHBOARD_SECTION_TITLE =
  'text-[1.0625rem] font-semibold leading-6 tracking-[-0.018em] text-foreground';

/** Text tabs with a sliding underline; Radix sets data-state on each trigger. */
export const DASHBOARD_TAB_LIST = 'flex h-auto w-auto items-center gap-5 rounded-none bg-transparent p-0';
export const DASHBOARD_TAB =
  'group relative inline-flex h-auto min-h-10 flex-none cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-none border-0 px-0 py-0 text-[13.5px] font-medium text-muted-foreground shadow-none outline-none transition-[color,opacity,transform] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] after:absolute after:inset-x-0 after:bottom-1 after:h-0.5 after:origin-center after:scale-x-0 after:rounded-full after:bg-primary after:transition-transform after:duration-200 after:ease-[cubic-bezier(0.22,1,0.36,1)] hover:text-foreground active:scale-[0.96] focus-visible:rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-card data-[state=active]:bg-transparent data-[state=active]:font-semibold data-[state=active]:text-primary data-[state=active]:shadow-none data-[state=active]:after:scale-x-100 [&_svg]:transition-transform [&_svg]:duration-200 [&_svg]:ease-[cubic-bezier(0.22,1,0.36,1)] hover:[&_svg]:scale-110 motion-reduce:transform-none motion-reduce:after:transition-none motion-reduce:[&_svg]:transform-none dark:data-[state=active]:border-transparent dark:data-[state=active]:bg-transparent dark:data-[state=active]:text-foreground';

export const DASHBOARD_TEXT_LINK =
  'group inline-flex min-h-9 items-center gap-1.5 rounded-full px-3 -mx-3 text-[13.5px] font-medium text-primary transition-[color,background-color,transform] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] hover:bg-secondary/80 hover:text-primary active:scale-[0.96] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-card motion-reduce:transform-none dark:text-primary dark:hover:bg-secondary/65 dark:hover:text-secondary-foreground';
