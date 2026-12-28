"use client";

import { cn } from "@/components/utils";
import { StatusIcon } from "@/components/shared/status-icon";
import { useTranslation } from "react-i18next";

const STYLES: Record<string, string> = {
  DRAFT:           "bg-muted text-muted-foreground",
  draft:           "bg-muted text-muted-foreground",
  PENDING_PAYMENT: "bg-accent/25 text-amber-800 dark:text-amber-400",
  pending_payment: "bg-accent/25 text-amber-800 dark:text-amber-400",
  PAID:            "bg-primary/15 text-primary",
  COMPLETED:       "bg-primary/15 text-primary",
  CANCELLED:       "bg-destructive/12 text-destructive",
  cancelled:       "bg-destructive/12 text-destructive",
  pending:         "bg-accent/25 text-amber-800 dark:text-amber-400",
  pending_second_approval: "bg-accent/25 text-amber-800 dark:text-amber-400",
  pending_review:  "bg-accent/25 text-amber-800 dark:text-amber-400",
  pending_approval:"bg-accent/25 text-amber-800 dark:text-amber-400",
  change_requested:"bg-blue-100 text-blue-700 dark:bg-blue-900/30 dark:text-blue-400",
  changes_requested:"bg-blue-100 text-blue-700 dark:bg-blue-900/30 dark:text-blue-400",
  approved:        "bg-primary/15 text-primary",
  active:          "bg-emerald-500/12 text-emerald-700 dark:text-emerald-300",
  inactive:        "bg-muted text-muted-foreground",
  available:       "bg-emerald-500/12 text-emerald-700 dark:text-emerald-300",
  full:            "bg-amber-500/15 text-amber-800 dark:text-amber-300",
  expired:         "bg-muted text-muted-foreground",
  scheduled:       "bg-primary/10 text-primary",
  confirmed:       "bg-primary/10 text-primary",
  checked_in:      "bg-emerald-500/12 text-emerald-700 dark:text-emerald-300",
  ready:           "bg-primary/12 text-primary",
  fulfilled:       "bg-emerald-500/12 text-emerald-700 dark:text-emerald-300",
  redeemed:        "bg-emerald-500/12 text-emerald-700 dark:text-emerald-300",
  invited:         "bg-blue-100 text-blue-700 dark:bg-blue-900/30 dark:text-blue-400",
  claimed:         "bg-indigo-100 text-indigo-700 dark:bg-indigo-900/30 dark:text-indigo-400",
  onboarding:      "bg-orange-100 text-orange-700 dark:bg-orange-900/30 dark:text-orange-400",
  vendor_pending_review: "bg-accent/25 text-amber-800 dark:text-amber-400",
  converted:       "bg-teal/15 text-teal",
  rejected:        "bg-destructive/12 text-destructive",
  paused:          "bg-orange-100 text-orange-700 dark:bg-orange-900/30 dark:text-orange-400",
  archived:        "bg-muted text-muted-foreground",
  processing:      "bg-blue-100 text-blue-700 dark:bg-blue-900/30 dark:text-blue-400",
  completed:       "bg-primary/15 text-primary",
  failed:          "bg-destructive/12 text-destructive",
  paid:            "bg-primary/15 text-primary",
  hold:            "bg-teal/15 text-teal",
  open:            "bg-primary/10 text-primary",
  closed:          "bg-muted text-muted-foreground",
  resolved:        "bg-emerald-500/12 text-emerald-700 dark:text-emerald-300",
};

const LABELS: Record<string, string> = {
  DRAFT:           "Draft",
  draft:           "Draft",
  PENDING_PAYMENT: "Pending Payment",
  pending_payment: "Pending Payment",
  PAID:            "Paid",
  COMPLETED:       "Completed",
  CANCELLED:       "Cancelled",
  cancelled:       "Cancelled",
  pending:         "Pending",
  pending_review:  "Pending Review",
  pending_approval:"Pending Approval",
  change_requested:"Changes Requested",
  changes_requested:"Changes Requested",
  approved:        "Approved",
  active:          "Active",
  inactive:        "Inactive",
  available:       "Available",
  full:            "Full",
  expired:         "Expired",
  scheduled:       "Scheduled",
  confirmed:       "Confirmed",
  checked_in:      "Checked In",
  ready:           "Ready",
  fulfilled:       "Fulfilled",
  redeemed:        "Redeemed",
  invited:         "Invited",
  claimed:         "Claimed",
  onboarding:      "Onboarding",
  vendor_pending_review: "Pending Vendor Review",
  converted:       "Vendor Joined",
  rejected:        "Rejected",
  paused:          "Paused",
  archived:        "Archived",
  processing:      "Processing",
  completed:       "Completed",
  failed:          "Failed",
  paid:            "Paid",
  hold:            "On Hold",
  open:            "Open",
  closed:          "Closed",
  resolved:        "Resolved",
};

export const STATUS_LABEL_KEYS: Readonly<Record<string, string>> = {
  DRAFT: "statuses.draft",
  PENDING_PAYMENT: "statuses.pendingPayment",
  PAID: "statuses.paid",
  COMPLETED: "statuses.completed",
  CANCELLED: "statuses.cancelled",
  active: "statuses.active",
  inactive: "statuses.inactive",
  pending: "statuses.pending",
  pending_second_approval: "statuses.pendingSecondApproval",
  pending_review: "statuses.pendingReview",
  change_requested: "statuses.changesRequested",
  changes_requested: "statuses.changesRequested",
  approved: "statuses.approved",
  invited: "statuses.invited",
  claimed: "statuses.claimed",
  onboarding: "statuses.onboarding",
  vendor_pending_review: "statuses.vendorPendingReview",
  converted: "statuses.converted",
  rejected: "statuses.rejected",
  processing: "statuses.processing",
  completed: "statuses.completed",
  failed: "statuses.failed",
  paid: "statuses.paid",
  hold: "statuses.onHold",
  overdue: "statuses.overdue",
};

function ownString(map: Readonly<Record<string, string>>, key: string): string | undefined {
  return Object.prototype.hasOwnProperty.call(map, key) ? map[key] : undefined;
}

export function StatusBadge({ status, label, className }: { status: string; label?: string; className?: string }) {
  const { t } = useTranslation("common");
  const labelKey = ownString(STATUS_LABEL_KEYS, status);
  return (
    <span className={cn("inline-flex items-center gap-1 text-[0.625rem] font-bold px-2.5 py-1 rounded-full whitespace-nowrap", ownString(STYLES, status) ?? "bg-muted text-muted-foreground", className)}>
      <StatusIcon status={status} className="shrink-0" />
      {label ?? (labelKey ? t(labelKey) : (ownString(LABELS, status) ?? status))}
    </span>
  );
}
