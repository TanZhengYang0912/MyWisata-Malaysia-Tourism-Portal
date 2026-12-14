'use client';

import { ChecklistMinimalisticIcon } from '@solar-icons/react/linear/checklist-minimalistic';
import { CloseIcon } from '@solar-icons/react/linear/close';
import { RefreshIcon } from '@solar-icons/react/linear/refresh';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { DEFAULT_LOCALE, isAppLocale } from '@/lib/i18n/locale';
import { formatNumber } from '@/lib/i18n/format';

interface Action { value: string; label: string }
interface Props { dock?: boolean; selectedCount: number; total: number; allFilteredSelected: boolean; onSelectAllFiltered: () => void; onClear: () => void; onApply: (action: string) => void; actions: Action[]; busy?: boolean; message?: string; noActionsLabel?: string; selectAllLabel?: string; allSelectedLabel?: string }

export default function BatchActionBar({ dock = false, selectedCount, total, allFilteredSelected, onSelectAllFiltered, onClear, onApply, actions, busy = false, message = '', noActionsLabel = '', selectAllLabel = '', allSelectedLabel = '' }: Props) {
  const { t, i18n } = useTranslation('vendor');
  const locale = isAppLocale(i18n.resolvedLanguage) ? i18n.resolvedLanguage : DEFAULT_LOCALE;
  const [action, setAction] = useState(actions[0]?.value || '');
  if (!selectedCount && !allFilteredSelected && !message) return null;
  if (!selectedCount && !allFilteredSelected && message) return <div className="vp-panel-enter rounded-xl border border-primary/20 bg-secondary px-4 py-3 text-xs font-semibold text-primary">{message}</div>;
  const count = allFilteredSelected ? total : selectedCount;
  const activeAction = actions.some((item) => item.value === action) ? action : actions[0]?.value || '';
  const singleDockAction = dock && actions.length === 1 ? actions[0] : null;
  return (
    <div data-vp-dock={dock || undefined} role={dock ? 'region' : undefined} aria-label={dock ? t('batch.actionToApply') : undefined} className="vp-panel-enter flex flex-col gap-3 rounded-xl border border-primary/20 bg-secondary px-4 py-3 text-sm md:flex-row md:items-center">
      <div aria-live={dock ? 'polite' : undefined} className="flex items-center gap-2 font-semibold text-primary">
        <ChecklistMinimalisticIcon size={16} aria-hidden="true" />
        <span key={count} className="vp-badge-pop">{t('batch.selected', { count: formatNumber(count, locale) })}</span>
      </div>
      {!allFilteredSelected && selectedCount < total && (
        <button type="button" onClick={onSelectAllFiltered} className="cursor-pointer rounded-full px-2 py-0.5 text-left text-xs font-semibold text-primary transition-[background-color,color,transform] duration-150 hover:bg-primary/10 active:scale-[0.97] motion-reduce:transform-none">
          {selectAllLabel || t('batch.selectAllFiltered', { count: formatNumber(total, locale) })}
        </button>
      )}
      {allFilteredSelected && <span className="text-xs text-primary">{allSelectedLabel || t('batch.allFilteredSelected')}</span>}
      {actions.length ? (
        <div className="vp-action-group flex flex-1 items-center gap-2 md:justify-end">
          {singleDockAction ? (
            <button type="button" aria-label={singleDockAction.label} disabled={busy || !activeAction} onClick={() => onApply(activeAction)} className="vp-btn-primary inline-flex h-9 cursor-pointer items-center gap-2 px-4 text-xs font-semibold outline-none disabled:pointer-events-none disabled:opacity-50">
              {busy && <RefreshIcon size={13} className="animate-spin" aria-hidden="true" />} {singleDockAction.label}
            </button>
          ) : (
            <>
              <select aria-label={t('batch.actionToApply')} value={activeAction} onChange={(event) => setAction(event.target.value)} className="vp-select-pill h-9 cursor-pointer pl-3.5 text-xs font-semibold outline-none">
                {actions.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}
              </select>
              <button type="button" aria-label={t('batch.applyAction')} disabled={busy || !activeAction} onClick={() => onApply(activeAction)} className="vp-btn-primary inline-flex h-9 cursor-pointer items-center gap-2 px-4 text-xs font-semibold outline-none disabled:pointer-events-none disabled:opacity-50">
                {busy && <RefreshIcon size={13} className="animate-spin" aria-hidden="true" />} {t('actions.apply')}
              </button>
            </>
          )}
          <button type="button" onClick={onClear} title={t('batch.clearSelection')} aria-label={t('batch.clearSelection')} className="group inline-flex size-8 cursor-pointer items-center justify-center rounded-full text-primary transition-[background-color,box-shadow,transform] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] hover:bg-card/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring active:scale-[0.93] motion-reduce:transform-none">
            <CloseIcon size={15} className="vp-ico-close" aria-hidden="true" />
          </button>
        </div>
      ) : (
        <div className="flex flex-1 items-center justify-between gap-3 text-xs font-semibold text-primary">
          <span>{noActionsLabel}</span>
          <button type="button" onClick={onClear} title={t('batch.clearSelection')} aria-label={t('batch.clearSelection')} className="group inline-flex size-8 cursor-pointer items-center justify-center rounded-full text-primary transition-[background-color,box-shadow,transform] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] hover:bg-card/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring active:scale-[0.93] motion-reduce:transform-none">
            <CloseIcon size={15} className="vp-ico-close" aria-hidden="true" />
          </button>
        </div>
      )}
      {message && <span className="text-xs text-primary md:absolute md:ml-48">{message}</span>}
    </div>
  );
}
