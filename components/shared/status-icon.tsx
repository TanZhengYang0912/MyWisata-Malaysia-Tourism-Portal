import { createElement } from "react";
import { Ban, Check, Clock, Minus, Pause, PencilLine, X, type LucideIcon, type LucideProps } from "lucide-react";

// Each status family has its own shape, so a badge can be told apart without colour.
const FAMILIES: ReadonlyArray<readonly [LucideIcon, readonly string[]]> = [
  [Check, ["active", "approved", "available", "live", "completed", "confirmed", "checked_in", "fulfilled", "redeemed", "resolved", "paid", "ready", "claimed", "converted", "processed", "simulated"]],
  [Clock, ["pending", "pending_payment", "pending_approval", "pending_second_approval", "pending_review", "vendor_pending_review", "processing", "in_progress", "in_use", "scheduled", "upcoming", "open", "invited", "onboarding", "hold", "overdue"]],
  [PencilLine, ["draft", "change_requested", "changes_requested"]],
  [X, ["rejected", "cancelled", "failed", "no_show"]],
  [Ban, ["suspended", "full", "sales_stopped", "chargeback", "fraud"]],
  [Pause, ["paused"]],
  [Minus, ["inactive", "archived", "closed", "ended", "expired", "refunded", "withdrawn", "unverified", "dismissed"]],
];

const ICONS = new Map(FAMILIES.flatMap(([icon, statuses]) => statuses.map((status) => [status, icon] as const)));

/** Decorative: the badge always prints the status text next to it. Unknown values get no icon. */
export function StatusIcon({ status, className }: { status: string; className?: string }) {
  const icon = ICONS.get(status.trim().toLowerCase());
  if (!icon) return null;
  const props: LucideProps & { "data-status-icon": string } = { "data-status-icon": "true", "aria-hidden": true, size: 12, strokeWidth: 2.5, className };
  return createElement(icon, props);
}
