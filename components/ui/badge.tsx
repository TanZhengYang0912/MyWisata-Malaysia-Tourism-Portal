import * as React from "react";
import { Slot } from "@radix-ui/react-slot";
import { cva, type VariantProps } from "class-variance-authority";

import { cn } from "@/components/utils";

const badgeVariants = cva(
  "inline-flex items-center justify-center rounded-md border px-2 py-0.5 text-xs font-medium w-fit whitespace-nowrap shrink-0 [&>svg]:size-3 gap-1 [&>svg]:pointer-events-none focus-visible:border-ring focus-visible:ring-ring/50 focus-visible:ring-[3px] aria-invalid:ring-destructive/20 dark:aria-invalid:ring-destructive/40 aria-invalid:border-destructive transition-[color,box-shadow] overflow-hidden",
  {
    variants: {
      variant: {
        default:
          "border-transparent bg-primary text-primary-foreground [a&]:hover:bg-primary/90",
        secondary:
          "border-transparent bg-secondary text-secondary-foreground [a&]:hover:bg-secondary/90",
        destructive:
          "border-transparent bg-destructive text-white [a&]:hover:bg-destructive/90 focus-visible:ring-destructive/20 dark:focus-visible:ring-destructive/40 dark:bg-destructive/60",
        outline:
          "text-foreground [a&]:hover:bg-accent [a&]:hover:text-accent-foreground",
      },
    },
    defaultVariants: {
      variant: "default",
    },
  },
);

function Badge({
  className,
  variant,
  asChild = false,
  ...props
}: React.ComponentProps<"span"> &
  VariantProps<typeof badgeVariants> & { asChild?: boolean }) {
  const Comp = asChild ? Slot : "span";

  return (
    <Comp
      data-slot="badge"
      className={cn(badgeVariants({ variant }), className)}
      {...props}
    />
  );
}

export { Badge, badgeVariants };

const COLOURS: Record<string, string> = {
  active:
    "bg-emerald-50 text-emerald-700 border-transparent dark:bg-emerald-500/15 dark:text-emerald-300",
  approved:
    "bg-emerald-50 text-emerald-700 border-transparent dark:bg-emerald-500/15 dark:text-emerald-300",
  completed:
    "bg-emerald-50 text-emerald-700 border-transparent dark:bg-emerald-500/15 dark:text-emerald-300",
  fulfilled:
    "bg-emerald-50 text-emerald-700 border-transparent dark:bg-emerald-500/15 dark:text-emerald-300",
  confirmed:
    "bg-emerald-50 text-emerald-700 border-transparent dark:bg-emerald-500/15 dark:text-emerald-300",
  checked_in:
    "bg-emerald-50 text-emerald-700 border-transparent dark:bg-emerald-500/15 dark:text-emerald-300",
  redeemed:
    "bg-emerald-50 text-emerald-700 border-transparent dark:bg-emerald-500/15 dark:text-emerald-300",
  resolved:
    "bg-emerald-50 text-emerald-700 border-transparent dark:bg-emerald-500/15 dark:text-emerald-300",
  available:
    "bg-emerald-50 text-emerald-700 border-transparent dark:bg-emerald-500/15 dark:text-emerald-300",
  live:
    "bg-emerald-50 text-emerald-700 border-transparent dark:bg-emerald-500/15 dark:text-emerald-300",
  paid: "bg-primary/10 text-primary border-transparent dark:bg-primary/20 dark:text-primary",
  ready: "bg-primary/10 text-primary border-transparent dark:bg-primary/20 dark:text-primary",
  scheduled: "bg-primary/10 text-primary border-transparent dark:bg-primary/20 dark:text-primary",
  in_progress:
    "bg-primary/10 text-primary border-transparent dark:bg-primary/20 dark:text-primary",
  pending:
    "bg-amber-50 text-amber-800 border-transparent dark:bg-amber-500/15 dark:text-amber-300",
  pending_payment:
    "bg-amber-50 text-amber-800 border-transparent dark:bg-amber-500/15 dark:text-amber-300",
  pending_approval:
    "bg-amber-50 text-amber-800 border-transparent dark:bg-amber-500/15 dark:text-amber-300",
  pending_review:
    "bg-amber-50 text-amber-800 border-transparent dark:bg-amber-500/15 dark:text-amber-300",
  processing:
    "bg-amber-50 text-amber-800 border-transparent dark:bg-amber-500/15 dark:text-amber-300",
  upcoming:
    "bg-amber-50 text-amber-800 border-transparent dark:bg-amber-500/15 dark:text-amber-300",
  open: "bg-amber-50 text-amber-800 border-transparent dark:bg-amber-500/15 dark:text-amber-300",
  draft:
    "bg-muted text-muted-foreground border-transparent",
  unverified:
    "bg-muted text-muted-foreground border-transparent",
  inactive:
    "bg-muted text-muted-foreground border-transparent",
  archived:
    "bg-muted text-muted-foreground border-transparent",
  closed:
    "bg-muted text-muted-foreground border-transparent",
  ended:
    "bg-muted text-muted-foreground border-transparent",
  expired:
    "bg-muted text-muted-foreground border-transparent",
  refunded:
    "bg-muted text-muted-foreground border-transparent",
  withdrawn:
    "bg-muted text-muted-foreground border-transparent",
  rejected:
    "bg-rose-50 text-rose-700 border-transparent dark:bg-rose-500/15 dark:text-rose-300",
  change_requested:
    "bg-amber-50 text-amber-800 border-transparent dark:bg-amber-500/15 dark:text-amber-300",
  changes_requested:
    "bg-amber-50 text-amber-800 border-transparent dark:bg-amber-500/15 dark:text-amber-300",
  cancelled:
    "bg-rose-50 text-rose-700 border-transparent dark:bg-rose-500/15 dark:text-rose-300",
  failed:
    "bg-rose-50 text-rose-700 border-transparent dark:bg-rose-500/15 dark:text-rose-300",
  sales_stopped: "bg-slate-100 text-slate-700 border-transparent dark:bg-slate-500/20 dark:text-slate-200",
  full: "bg-rose-50 text-rose-700 border-transparent dark:bg-rose-500/15 dark:text-rose-300",
  suspended:
    "bg-rose-50 text-rose-700 border-transparent dark:bg-rose-500/15 dark:text-rose-300",
};

type StatusTone = "emerald" | "primary" | "amber" | "rose" | "neutral";

const TONES: Record<string, StatusTone> = {
  active: "emerald",
  approved: "emerald",
  completed: "emerald",
  fulfilled: "emerald",
  confirmed: "emerald",
  checked_in: "emerald",
  redeemed: "emerald",
  resolved: "emerald",
  available: "emerald",
  live: "emerald",
  paid: "primary",
  ready: "primary",
  scheduled: "primary",
  in_progress: "primary",
  pending: "amber",
  pending_payment: "amber",
  pending_approval: "amber",
  pending_review: "amber",
  processing: "amber",
  upcoming: "amber",
  open: "amber",
  change_requested: "amber",
  changes_requested: "amber",
  rejected: "rose",
  cancelled: "rose",
  failed: "rose",
  full: "rose",
  suspended: "rose",
};

function formatHumanStatus(status: string): string {
  const cleaned = status.trim().replace(/[_-]+/g, " ");
  if (!cleaned) return "";
  return cleaned
    .split(/\s+/)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1).toLowerCase())
    .join(" ");
}

export function StatusBadge({ status, label: translatedLabel, className }: { status: string; label?: string; className?: string }) {
  const normalizedKey = status.trim().toLowerCase();
  const label = translatedLabel ?? formatHumanStatus(status);
  const colorClass =
    COLOURS[status] ??
    COLOURS[normalizedKey] ??
    "bg-muted text-muted-foreground border-transparent";
  const tone: StatusTone = TONES[status] ?? TONES[normalizedKey] ?? "neutral";
  return (
    <Badge
      data-status-badge="true"
      data-status-tone={tone}
      className={cn(colorClass, className)}
    >
      <span
        data-status-dot="true"
        aria-hidden="true"
        className="hidden size-1.5 shrink-0 rounded-full bg-current [.vendor-portal_&]:inline-block"
      />
      <span>{label}</span>
    </Badge>
  );
}
