'use client';

import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { AddCircleIcon } from '@solar-icons/react/linear/add-circle';
import { ClockCircleIcon } from '@solar-icons/react/linear/clock-circle';
import { TrashBinTrashIcon } from '@solar-icons/react/linear/trash-bin-trash';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useActionFeedback } from '@/components/providers/action-feedback';
import { useAppDialog } from '@/components/providers/app-dialog';
import { DEFAULT_LOCALE, isAppLocale } from '@/lib/i18n/locale';
import { formatEventDate, formatEventHours } from '@/lib/promotion-campaigns/locations';
import { requestErrorMessage } from '@/lib/request-error-message';
import { useVendorReadOnly } from '@/hooks/use-vendor-read-only';

export interface PickupSlot {
  id: string;
  /** null = every day of the location; a date = extra slot on that day only. */
  slotDate: string | null;
  startsAt: string;
  endsAt: string;
  capacity: number;
}

interface Props {
  vendorId: string;
  registrationId: string;
  slots: PickupSlot[];
  location: { startsOn: string; endsOn: string; opensAt: string; closesAt: string };
  onSaved: () => Promise<void>;
}

const ERROR_KEYS: Record<string, string> = {
  OUTSIDE_HOURS: 'ui.events.pickup.errors.outsideHours',
  OUTSIDE_DATES: 'ui.events.pickup.errors.outsideDates',
  DUPLICATE: 'ui.events.pickup.errors.duplicate',
  IN_USE: 'ui.events.pickup.errors.inUse',
};

const FIELD_CLASS =
  'mt-1.5 h-10 w-full rounded-lg border border-border/75 bg-background/75 px-3 text-sm text-foreground shadow-none outline-none transition-[border-color,background-color,box-shadow] hover:border-border focus:outline-none focus-visible:border-primary focus-visible:bg-background focus-visible:ring-2 focus-visible:ring-primary/20 dark:bg-white/[0.04]';

/** Pickup windows customers choose from: the same every day, plus extras on chosen dates. */
export function PickupSlotsManager({ vendorId, registrationId, slots, location, onSaved }: Props) {
  const { t, i18n } = useTranslation('vendor');
  const readOnly = useVendorReadOnly();
  const locale = isAppLocale(i18n.resolvedLanguage) ? i18n.resolvedLanguage : DEFAULT_LOCALE;
  const { showFeedback } = useActionFeedback();
  const { confirm } = useAppDialog();
  const [showAddForm, setShowAddForm] = useState(slots.length === 0);
  const [scope, setScope] = useState<'daily' | 'date'>('daily');
  const [slotDate, setSlotDate] = useState(location.startsOn);
  const [startsAt, setStartsAt] = useState(location.opensAt);
  const [endsAt, setEndsAt] = useState(location.closesAt);
  const [capacity, setCapacity] = useState('10');
  const [busy, setBusy] = useState(false);

  async function failureMessage(response: Response, fallback: string) {
    const body = await response.json().catch(() => ({})) as { error?: { code?: string } };
    const key = body.error?.code ? ERROR_KEYS[body.error.code] : undefined;
    return key ? t(key) : fallback;
  }

  async function add(event: FormEvent) {
    event.preventDefault();
    const max = Number(capacity);
    if (!Number.isInteger(max) || max < 1 || max > 10000 || endsAt <= startsAt) {
      showFeedback('error', t('ui.events.pickup.errors.invalid'));
      return;
    }
    setBusy(true);
    try {
      const response = await fetch(`/api/vendors/${vendorId}/pickup-slots`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ registrationId, slotDate: scope === 'date' ? slotDate : null, startsAt, endsAt, capacity: max }),
      });
      if (!response.ok) throw new Error(await failureMessage(response, t('ui.events.pickup.errors.saveFailed')));
      showFeedback('success', t('ui.events.pickup.saved'));
      setShowAddForm(false);
      await onSaved();
    } catch (err) {
      showFeedback('error', requestErrorMessage(err, t('ui.events.pickup.errors.saveFailed')));
    } finally {
      setBusy(false);
    }
  }

  async function remove(slot: PickupSlot) {
    if (!(await confirm(t('ui.events.pickup.confirmRemove')))) return;
    setBusy(true);
    try {
      const response = await fetch(`/api/vendors/${vendorId}/pickup-slots/${slot.id}`, { method: 'DELETE' });
      if (!response.ok) throw new Error(await failureMessage(response, t('ui.events.pickup.errors.removeFailed')));
      showFeedback('success', t('ui.events.pickup.removed'));
      await onSaved();
    } catch (err) {
      showFeedback('error', requestErrorMessage(err, t('ui.events.pickup.errors.removeFailed')));
    } finally {
      setBusy(false);
    }
  }

  const orderedSlots = [
    ...slots.filter((slot) => !slot.slotDate),
    ...slots.filter((slot) => slot.slotDate),
  ];

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <h3 className="text-xs font-semibold uppercase tracking-[0.08em] text-muted-foreground">
            {t('ui.events.pickup.title')}
          </h3>
          <p className="mt-0.5 text-xs text-muted-foreground">{t('ui.events.pickup.hint')}</p>
        </div>
        {!showAddForm && !readOnly && (
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => setShowAddForm(true)}
            className="h-8 shrink-0 rounded-full px-3.5 text-xs font-semibold"
          >
            <AddCircleIcon size={14} aria-hidden="true" />
            {t('ui.events.pickup.addSlot')}
          </Button>
        )}
      </div>

      {orderedSlots.length === 0 ? (
        <p className="rounded-lg bg-amber-50/80 px-3.5 py-2.5 text-xs text-amber-900 dark:bg-amber-900/20 dark:text-amber-300">
          {t('ui.events.pickup.none')}
        </p>
      ) : (
        <ul className="divide-y divide-border/60">
          {orderedSlots.map((slot) => (
            <li key={slot.id} className="flex items-center justify-between gap-3 py-3 first:pt-1 last:pb-1 text-sm">
              <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
                <span className="inline-flex items-center gap-1.5 font-medium text-foreground">
                  <ClockCircleIcon size={15} className="shrink-0 text-primary" aria-hidden="true" />
                  <span className="text-xs font-semibold text-muted-foreground">
                    {slot.slotDate ? formatEventDate(slot.slotDate, locale) : t('ui.events.pickup.everyDay')}
                  </span>
                </span>
                <span className="font-semibold tabular-nums text-foreground">
                  {formatEventHours(slot.startsAt, slot.endsAt, locale)}
                </span>
                <span className="text-xs tabular-nums text-muted-foreground">
                  {t('ui.events.pickup.capacity', { count: slot.capacity })}
                </span>
              </div>
              {!readOnly && <button
                type="button"
                disabled={busy}
                onClick={() => void remove(slot)}
                aria-label={t('ui.events.pickup.remove')}
                className="inline-flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-lg text-muted-foreground outline-none transition-colors duration-150 hover:bg-destructive/10 hover:text-destructive focus:outline-none focus-visible:ring-2 focus-visible:ring-destructive/30 disabled:pointer-events-none disabled:opacity-50"
              >
                <TrashBinTrashIcon size={15} aria-hidden="true" />
              </button>}
            </li>
          ))}
        </ul>
      )}

      {showAddForm && (
        <form
          onSubmit={(event) => void add(event)}
          className="vp-panel-enter space-y-4 border-t border-[#F1F3F7] pt-4 dark:border-border"
        >
          <div className={`grid gap-3 ${scope === 'date' ? 'sm:grid-cols-2 lg:grid-cols-5' : 'sm:grid-cols-2 lg:grid-cols-4'}`}>
            <label className="block text-xs font-medium text-muted-foreground">
              {t('ui.events.pickup.when')}
              <select
                value={scope}
                onChange={(e) => setScope(e.target.value as 'daily' | 'date')}
                className={FIELD_CLASS}
              >
                <option value="daily">{t('ui.events.pickup.everyDay')}</option>
                <option value="date">{t('ui.events.pickup.onDate')}</option>
              </select>
            </label>

            {scope === 'date' && (
              <label className="block text-xs font-medium text-muted-foreground">
                {t('ui.events.pickup.date')}
                <Input
                  type="date"
                  min={location.startsOn}
                  max={location.endsOn}
                  value={slotDate}
                  onChange={(e) => setSlotDate(e.target.value)}
                  className={`${FIELD_CLASS} tabular-nums`}
                  required
                />
              </label>
            )}

            <label className="block text-xs font-medium text-muted-foreground">
              {t('ui.events.pickup.from')}
              <Input
                type="time"
                min={location.opensAt}
                max={location.closesAt}
                step={900}
                value={startsAt}
                onChange={(e) => setStartsAt(e.target.value)}
                className={`${FIELD_CLASS} tabular-nums`}
                required
              />
            </label>

            <label className="block text-xs font-medium text-muted-foreground">
              {t('ui.events.pickup.to')}
              <Input
                type="time"
                min={location.opensAt}
                max={location.closesAt}
                step={900}
                value={endsAt}
                onChange={(e) => setEndsAt(e.target.value)}
                className={`${FIELD_CLASS} tabular-nums`}
                required
              />
            </label>

            <label className="block text-xs font-medium text-muted-foreground">
              {t('ui.events.pickup.max')}
              <Input
                type="number"
                min={1}
                max={10000}
                step={1}
                value={capacity}
                onChange={(e) => setCapacity(e.target.value)}
                className={`${FIELD_CLASS} tabular-nums`}
                required
              />
            </label>
          </div>

          <div className="flex flex-wrap items-center justify-end gap-2">
            {orderedSlots.length > 0 && (
              <Button
                type="button"
                size="sm"
                variant="ghost"
                disabled={busy}
                onClick={() => setShowAddForm(false)}
                className="h-9 px-3.5 text-muted-foreground"
              >
                {t('ui.events.pickup.cancelAdd')}
              </Button>
            )}
            <Button type="submit" size="sm" disabled={busy} className="h-9 px-4">
              {t('ui.events.pickup.add')}
            </Button>
          </div>
        </form>
      )}
    </div>
  );
}
