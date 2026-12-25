'use client';

import { useEffect, useRef, useState } from 'react';
import { CheckIcon } from '@solar-icons/react/linear/check';
import { RefreshIcon } from '@solar-icons/react/linear/refresh';
import { MapPointIcon } from '@solar-icons/react/linear/map-point';
import { MagnifierIcon } from '@solar-icons/react/linear/magnifier';
import { Input } from '@/components/ui/input';
import { cn } from '@/components/utils';
import type { GeoHit } from '@/lib/routing';
import { useTranslation } from 'react-i18next';

interface Props {
  value?: string;
  onChange: (value: string) => void;
  onSelect: (value: GeoHit) => void;
  placeholder?: string;
  inputClassName?: string;
}

export default function AddressAutocomplete({ value = '', onChange, onSelect, placeholder, inputClassName }: Props) {
  const { t } = useTranslation('vendor');
  const [suggestions, setSuggestions] = useState<GeoHit[]>([]);
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [isUnavailable, setIsUnavailable] = useState(false);
  // Only what the vendor types is searched, not the saved address or a chosen suggestion.
  const typed = useRef(false);

  useEffect(() => {
    const query = value.trim();
    if (!typed.current) return;
    if (query.length < 3) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setSuggestions([]);
      setOpen(false);
      return;
    }

    const controller = new AbortController();
    const timeout = window.setTimeout(async () => {
      setLoading(true);
      try {
        const response = await fetch(`/api/geocode?q=${encodeURIComponent(query.slice(0, 200))}`, { cache: 'no-store', signal: controller.signal });
        const payload = await response.json() as { data?: { results?: GeoHit[] } | null };
        if (!response.ok) throw new Error('address_search_unavailable');
        const results = payload.data?.results ?? [];
        setIsUnavailable(false);
        setSuggestions(results);
        setOpen(results.length > 0);
      } catch {
        if (controller.signal.aborted) return;
        setIsUnavailable(true);
        setSuggestions([]);
        setOpen(false);
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }, 350);

    return () => { window.clearTimeout(timeout); controller.abort(); setLoading(false); };
  }, [value]);

  function chooseSuggestion(suggestion: GeoHit) {
    typed.current = false;
    onSelect(suggestion);
    setSuggestions([]);
    setOpen(false);
  }

  return (
    <div className="relative">
      <div className="relative">
        <MapPointIcon className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-primary" size={16} />
        <Input value={value} onChange={(event) => { typed.current = true; onChange(event.target.value); }} onFocus={() => { if (suggestions.length) setOpen(true); }} onBlur={() => setOpen(false)} placeholder={placeholder || t('address.placeholder')} className={cn(inputClassName, 'pl-10 pr-10')} autoComplete="off" />
        {loading ? <RefreshIcon className="pointer-events-none absolute right-3.5 top-1/2 -translate-y-1/2 animate-spin text-muted-foreground" size={16} /> : <MagnifierIcon className="pointer-events-none absolute right-3.5 top-1/2 -translate-y-1/2 text-muted-foreground/60" size={16} />}
      </div>
      {isUnavailable && <p role="status" className="mt-1.5 text-xs text-muted-foreground"><span className="block">{t('address.serviceUnavailable')}</span><span className="block">{t('address.manualEntryHint')}</span></p>}
      {open && suggestions.length > 0 && (
        <div className="absolute z-30 mt-2 w-full overflow-hidden rounded-xl border border-border bg-card shadow-xl">
          {suggestions.map((suggestion) => (
            <button key={`${suggestion.lat},${suggestion.lng},${suggestion.label}`} type="button" onMouseDown={(event) => event.preventDefault()} onClick={() => chooseSuggestion(suggestion)} className="flex w-full cursor-pointer items-start gap-3 border-b border-border px-3 py-3 text-left transition-[background-color,scale] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] last:border-0 hover:bg-secondary active:scale-[0.99] motion-reduce:active:scale-100">
              <MapPointIcon className="mt-0.5 shrink-0 text-primary" size={15} />
              <span className="min-w-0 text-sm font-medium text-foreground">{suggestion.label}</span>
            </button>
          ))}
          <div className="flex items-center gap-1 px-3 py-2 text-[10px] text-muted-foreground"><CheckIcon size={11} /> {t('address.poweredBy')}</div>
        </div>
      )}
    </div>
  );
}
