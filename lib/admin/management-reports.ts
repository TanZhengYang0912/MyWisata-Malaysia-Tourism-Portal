import { getMalaysiaTodayDate, malaysiaCalendarDateToIso, shiftMalaysiaDate } from '@/lib/datetime/malaysia';
import type { StaffPermissionKey } from '@/lib/staff-permissions/types';

export const MANAGEMENT_REPORTS_PERMISSION: StaffPermissionKey = 'admin.overview.read';
export const VENDOR_QUEUE_PERMISSION: StaffPermissionKey = 'admin.vendor.manage';
export const CATALOGUE_QUEUE_PERMISSION: StaffPermissionKey = 'admin.catalogue.review';

export const MANAGEMENT_REPORTS = ['funnel', 'turnaround', 'ai', 'reasons'] as const;
export type ManagementReport = (typeof MANAGEMENT_REPORTS)[number];

export type ReportQueues = { vendor: boolean; catalogue: boolean };

/** A report shows only the queues this person may review; AI usage belongs to no queue. */
export function canOpenReport(report: ManagementReport, queues: ReportQueues): boolean {
  if (report === 'ai') return true;
  if (report === 'funnel') return queues.vendor;
  return queues.vendor || queues.catalogue;
}

/** Calendar days in Malaysia, both included. */
export type ReportPeriod = { from: string; to: string };

const DEFAULT_PERIOD_DAYS = 30;
export const MAX_PERIOD_DAYS = 366;

export function defaultReportPeriod(now: Date = new Date()): ReportPeriod {
  return { from: shiftMalaysiaDate(1 - DEFAULT_PERIOD_DAYS, now), to: getMalaysiaTodayDate(now) };
}

/** Both dates or neither; null when they do not form a real period of at most MAX_PERIOD_DAYS. */
export function parseReportPeriod(from: string | null, to: string | null, now: Date = new Date()): ReportPeriod | null {
  if (!from && !to) return defaultReportPeriod(now);
  if (!from || !to) return null;
  try {
    const days = (Date.parse(malaysiaCalendarDateToIso(to, 'start')) - Date.parse(malaysiaCalendarDateToIso(from, 'start'))) / 86_400_000 + 1;
    return days >= 1 && days <= MAX_PERIOD_DAYS ? { from, to } : null;
  } catch {
    return null;
  }
}

export type FunnelRow = {
  stage: 'submitted' | 'information_requested' | 'approved' | 'rejected' | 'waiting';
  /** Applications that reached this stage in the period; null where a stage is only a current state. */
  inPeriod: number | null;
  /** Applications sent in the period that are, or for information requests ever were, at this stage. */
  ofSubmitted: number;
};
export type TurnaroundRow = {
  queue: 'vendor' | 'catalogue';
  /** null is the whole queue. */
  item: string | null;
  decisions: number;
  timed: number;
  medianSeconds: number | null;
  p90Seconds: number | null;
  averageSeconds: number | null;
  withinTarget: number;
  overTarget: number;
};
export type AiUsageRow = { surface: string; requests: number; generated: number; applied: number; discarded: number };
export type ReasonRow = {
  category: string;
  vendorInformationRequested: number;
  vendorRejected: number;
  catalogueChangeRequested: number;
  catalogueRejected: number;
  total: number;
};
export type ReportRows = { funnel: FunnelRow[]; turnaround: TurnaroundRow[]; ai: AiUsageRow[]; reasons: ReasonRow[] };
export type ManagementReportResult = {
  [K in ManagementReport]: ReportPeriod & { report: K; queues: ReportQueues; rows: ReportRows[K] };
}[ManagementReport];

/** Percentage with one decimal, or null when there is nothing to divide by. */
export function sharePercent(part: number, whole: number): number | null {
  return whole > 0 ? Math.round((part / whole) * 1000) / 10 : null;
}

/** The two largest units: "1 day 4 hrs", "3 hrs 20 mins", "45 mins". */
export function formatWaitDuration(seconds: number, locale: string): string {
  const unit = (value: number, name: 'day' | 'hour' | 'minute' | 'second') =>
    new Intl.NumberFormat(locale, { style: 'unit', unit: name, unitDisplay: 'short' }).format(value);
  const minutes = Math.floor(seconds / 60);
  if (minutes < 1) return unit(Math.round(seconds), 'second');
  const parts = minutes >= 1440
    ? [unit(Math.floor(minutes / 1440), 'day'), minutes % 1440 >= 60 ? unit(Math.floor((minutes % 1440) / 60), 'hour') : '']
    : minutes >= 60
      ? [unit(Math.floor(minutes / 60), 'hour'), minutes % 60 ? unit(minutes % 60, 'minute') : '']
      : [unit(minutes, 'minute')];
  return parts.filter(Boolean).join(' ');
}
