"use client";

import { useId, useImperativeHandle, useMemo, useRef, useState, type Ref } from "react";
import { useTranslation } from "react-i18next";
import { ChevronDown, ChevronLeft, ChevronRight, X } from "lucide-react";
import { ReferencePrice } from "@/components/shared/reference-price";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
  formatBookingCalendarMonth,
  formatBookingSlotTime,
  getAdjacentBookingMonth,
  getBookingCalendarDays,
  getBookingSlotAvailability,
  getUpcomingSlotState,
  groupBookableBookingSlotsByDate,
  groupBookingSlotsByDate,
} from "@/lib/customer/booking-slot-presenter";
import type { BookingSlot } from "@/backend/core/types";

const LABEL = "trim-text mb-2 block text-sm font-semibold text-foreground";
// Shared by the date button and the time select so the two fields look the same.
const FIELD = "flex h-12 w-full cursor-pointer items-center justify-between gap-2 rounded-[8px] border border-border bg-card px-3 text-left text-sm text-foreground outline-none transition-[border-color,box-shadow] focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 aria-invalid:border-destructive dark:bg-card dark:hover:bg-card data-[size=default]:h-12 [&>svg:last-child]:opacity-100 [&_svg:not([class*='text-'])]:text-primary";

export type BookingPanelHandle = { focusFirstMissing: () => void };

export interface BookingPanelProps {
  /** Slots of the chosen outlet only; the caller filters them. */
  slots: BookingSlot[];
  slotId: string;
  onSlotChange: (slotId: string) => void;
  error: "date" | "time" | null;
  onDateChange: () => void;
  ref?: Ref<BookingPanelHandle>;
}

/**
 * Date and time fields of a booking product. The date lives here because the
 * cart only needs the chosen slot id.
 */
export function BookingPanel({ slots, slotId, onSlotChange, error, onDateChange, ref }: BookingPanelProps) {
  const { t, i18n } = useTranslation("customer");
  const locale = i18n.resolvedLanguage || "en-MY";
  const id = useId();
  const dateRef = useRef<HTMLButtonElement>(null);
  const timeRef = useRef<HTMLButtonElement>(null);
  const now = useMemo(() => new Date(), []);
  const bookableDates = useMemo(() => groupBookableBookingSlotsByDate(slots, now), [slots, now]);
  const firstMonth = bookableDates[0]?.key.slice(0, 7) ?? "";
  const lastMonth = bookableDates.at(-1)?.key.slice(0, 7) ?? "";
  const [dateKey, setDateKey] = useState("");
  const [calendarOpen, setCalendarOpen] = useState(false);
  const [monthKey, setMonthKey] = useState(firstMonth);

  // Full times stay in the list, past or paused ones do not.
  const listedDates = useMemo(() => groupBookingSlotsByDate(slots.filter((slot) => getBookingSlotAvailability(slot, now) !== "unavailable")), [slots, now]);
  const slotsOn = (key: string) => listedDates.find((group) => group.key === key)?.slots ?? [];
  const daySlots = slotsOn(dateKey);
  const calendarDays = useMemo(() => getBookingCalendarDays(slots, monthKey, now, locale), [slots, monthKey, now, locale]);

  useImperativeHandle(ref, () => ({
    focusFirstMissing: () => {
      if (!dateKey) dateRef.current?.focus();
      else if (!slotId) timeRef.current?.focus();
    },
  }), [dateKey, slotId]);

  if (bookableDates.length === 0) {
    const message = slots.length === 0 ? "ui.states.noSlots" : getUpcomingSlotState(slots, now) === "full" ? "ui.states.allDatesFull" : "ui.states.noDates";
    return (
      <div>
        <p className={LABEL}>{t("ui.labels.date")}</p>
        <p className="trim-text text-sm text-muted-foreground">{t(message)}</p>
      </div>
    );
  }

  const openCalendar = (open: boolean) => {
    if (open) setMonthKey(dateKey ? dateKey.slice(0, 7) : firstMonth);
    setCalendarOpen(open);
  };

  const chooseDate = (key: string) => {
    setCalendarOpen(false);
    if (key === dateKey) return;
    const times = slotsOn(key);
    setDateKey(key);
    onDateChange();
    onSlotChange(times.length === 1 ? times[0].id : "");
  };

  const timeText = (slot: BookingSlot) => {
    const time = formatBookingSlotTime(slot.startsAt, locale);
    const text = getBookingSlotAvailability(slot, now) === "full" ? t("ui.booking.timeFull", { time }) : t("ui.booking.timeOption", { time, count: slot.capacity - slot.booked });
    // Only times with their own price show one; the others cost what the page says.
    return slot.priceOverride == null ? text : <>{text} · <ReferencePrice amountMYR={slot.priceOverride} /></>;
  };

  const weekdays = Array.from({ length: 7 }, (_, day) => new Intl.DateTimeFormat(locale, { weekday: "short", timeZone: "Asia/Kuala_Lumpur" }).format(new Date(Date.UTC(2026, 0, 4 + day))));
  // Blank cells only before the first day, so the grid ends with the month.
  const monthDays = calendarDays.slice(0, calendarDays.findLastIndex((day) => day.isCurrentMonth) + 1);

  return (
    <div className="grid gap-6">
      <div>
        <span id={`${id}-date`} className={LABEL}>{t("ui.labels.date")}</span>
        <Dialog open={calendarOpen} onOpenChange={openCalendar}>
          <DialogTrigger asChild>
            <button
              ref={dateRef}
              type="button"
              aria-labelledby={`${id}-date ${id}-date-value`}
              aria-invalid={error === "date" || undefined}
              aria-describedby={error === "date" ? `${id}-error` : undefined}
              className={FIELD}
            >
              <span id={`${id}-date-value`}>
                {dateKey
                  ? new Intl.DateTimeFormat(locale, { timeZone: "Asia/Kuala_Lumpur", weekday: "short", day: "numeric", month: "short" }).format(new Date(`${dateKey}T00:00:00+08:00`))
                  : t("ui.booking.chooseDate")}
              </span>
              <ChevronDown className="size-4 shrink-0" aria-hidden="true" />
            </button>
          </DialogTrigger>
          <DialogContent hideCloseButton aria-describedby={undefined} className="max-h-[calc(100dvh-2rem)] gap-3 overflow-y-auto rounded-2xl border-border bg-card p-5 sm:max-w-[380px]">
            <DialogTitle className="sr-only">{t("ui.booking.chooseDate")}</DialogTitle>
            <div className="flex items-center justify-between gap-2">
              <p aria-live="polite" className="font-bold text-foreground">{formatBookingCalendarMonth(monthKey, locale)}</p>
              <div className="flex gap-1.5">
                <Button variant="icon" size="icon" className="size-10" disabled={monthKey <= firstMonth} aria-label={t("ui.promotionCampaigns.datePicker.previousMonth")} onClick={() => setMonthKey(getAdjacentBookingMonth(monthKey, -1))}>
                  <ChevronLeft aria-hidden="true" />
                </Button>
                <Button variant="icon" size="icon" className="size-10" disabled={monthKey >= lastMonth} aria-label={t("ui.promotionCampaigns.datePicker.nextMonth")} onClick={() => setMonthKey(getAdjacentBookingMonth(monthKey, 1))}>
                  <ChevronRight aria-hidden="true" />
                </Button>
                <DialogClose asChild>
                  <Button variant="icon" size="icon" className="size-10" aria-label={t("actions.close", { ns: "common" })}><X aria-hidden="true" /></Button>
                </DialogClose>
              </div>
            </div>
            <div aria-hidden="true" className="grid grid-cols-7 gap-1 text-center text-xs text-muted-foreground">
              {weekdays.map((weekday) => <span key={weekday}>{weekday}</span>)}
            </div>
            <div className="grid grid-cols-7 gap-1">
              {monthDays.map((day) => {
                if (!day.isCurrentMonth) return <span key={day.key} />;
                const selected = day.key === dateKey;
                const stateLabel = day.status === "available" ? `${day.availableSlotCount} ${t("ui.booking.available")}` : day.status === "full" ? t("ui.booking.full") : t("ui.booking.unavailable");
                return (
                  <button
                    key={day.key}
                    type="button"
                    disabled={day.status !== "available"}
                    aria-pressed={selected}
                    aria-label={`${day.label}: ${stateLabel}`}
                    onClick={() => chooseDate(day.key)}
                    className={`h-11 cursor-pointer rounded-[8px] text-sm outline-none transition-colors focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:text-muted-foreground/60 ${selected ? "bg-primary font-bold text-primary-foreground" : "font-bold text-foreground enabled:hover:bg-secondary disabled:font-normal"}`}
                  >
                    {day.day}
                  </button>
                );
              })}
            </div>
          </DialogContent>
        </Dialog>
        {error === "date" && <p id={`${id}-error`} role="alert" className="trim-text mt-2 text-sm text-destructive">{t("ui.booking.chooseDateFirst")}</p>}
      </div>

      <div>
        <span id={`${id}-time`} className={LABEL}>{t("ui.labels.time")}</span>
        {daySlots.length === 1 ? (
          <p className="trim-text text-sm text-foreground">{timeText(daySlots[0])}</p>
        ) : (
          <Select value={slotId} disabled={!dateKey} onValueChange={onSlotChange}>
            <SelectTrigger
              ref={timeRef}
              aria-labelledby={`${id}-time ${id}-time-value`}
              aria-invalid={error === "time" || undefined}
              aria-describedby={error === "time" ? `${id}-error` : undefined}
              className={FIELD}
            >
              <span id={`${id}-time-value`}><SelectValue placeholder={t("ui.booking.chooseTime")} /></span>
            </SelectTrigger>
            <SelectContent className="bg-card">
              {daySlots.map((slot) => <SelectItem key={slot.id} value={slot.id} disabled={getBookingSlotAvailability(slot, now) !== "available"}>{timeText(slot)}</SelectItem>)}
            </SelectContent>
          </Select>
        )}
        {error === "time" && <p id={`${id}-error`} role="alert" className="trim-text mt-2 text-sm text-destructive">{t("ui.booking.chooseTimeFirst")}</p>}
      </div>
    </div>
  );
}
