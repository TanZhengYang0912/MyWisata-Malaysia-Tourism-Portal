'use client';

import { useEffect, useState } from 'react';
import { CheckIcon } from '@solar-icons/react/linear/check';
import { RefreshIcon } from '@solar-icons/react/linear/refresh';
import { MapPointIcon } from '@solar-icons/react/linear/map-point';
import { MagnifierIcon } from '@solar-icons/react/linear/magnifier';
import { Input } from '@/components/ui/input';
import { cn } from '@/components/utils';
import { useTranslation } from 'react-i18next';

export interface AddressSelection {
  providerId: string;
  label: string;
  address: string;
  city: string;
  state: string;
  postcode: string;
  country: string;
  lat: number | null;
  lng: number | null;
}

interface Suggestion {
  providerId: string;
  label: string;
  name: string;
  type: string;
}

interface Props {
  value?: string;
  onChange: (value: string) => void;
  onSelect: (value: AddressSelection) => void;
  placeholder?: string;
  inputClassName?: string;
}

export default function AddressAutocomplete({ value = '', onChange, onSelect, placeholder, inputClassName }: Props) {
  const { t } = useTranslation('vendor');
  const [suggestions, setSuggestions] = useState<Suggestion[]>([]);
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [serviceError, setServiceError] = useState('');

  useEffect(() => {
    const query = value.trim();
    if (query.length < 3) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setSuggestions([]);
      setOpen(false);
      return;
    }

    const timeout = window.setTimeout(async () => {
      setLoading(true);
      try {
        const response = await fetch(`/api/address/search?q=${encodeURIComponent(query)}`, { cache: 'no-store' });
        // A missing or failing route answers with an HTML page, not JSON; treat that as "unavailable".
        const payload = await response.json().catch(() => null);
        if (!response.ok || !payload) {
          setServiceError(payload?.error?.message || t('address.serviceUnavailable'));
          setSuggestions([]);
          setOpen(false);
          return;
        }
        setServiceError('');
        setSuggestions(payload.data || []);
        setOpen(Boolean(payload.data?.length));
      } catch {
        setServiceError(t('address.serviceUnavailable'));
        setSuggestions([]);
        setOpen(false);
      } finally {
        setLoading(false);
      }
    }, 300);

    return () => window.clearTimeout(timeout);
  }, [t, value]);

  function chooseSuggestion(suggestion: Suggestion) {
    setLoading(true);
    try {
      const selected = suggestion as unknown as AddressSelection;
      onSelect(selected);
      onChange(selected.address || selected.label);
      setSuggestions([]);
      setOpen(false);
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="relative">
      <div className="relative">
        <MapPointIcon className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-primary" size={16} />
        <Input value={value} onChange={(event) => onChange(event.target.value)} onFocus={() => suggestions.length && setOpen(true)} placeholder={placeholder || t('address.placeholder')} className={cn(inputClassName, 'pl-10 pr-10')} autoComplete="off" />
        {loading ? <RefreshIcon className="pointer-events-none absolute right-3.5 top-1/2 -translate-y-1/2 animate-spin text-muted-foreground" size={16} /> : <MagnifierIcon className="pointer-events-none absolute right-3.5 top-1/2 -translate-y-1/2 text-muted-foreground/60" size={16} />}
      </div>
      {serviceError && <p className="mt-1 text-xs text-amber-700 dark:text-amber-200">{serviceError} {t('address.manualEntryHint')}</p>}
      {open && suggestions.length > 0 && (
        <div className="absolute z-30 mt-2 w-full overflow-hidden rounded-xl border border-border bg-card shadow-xl">
          {suggestions.map((suggestion) => (
            <button key={suggestion.providerId} type="button" onMouseDown={(event) => event.preventDefault()} onClick={() => chooseSuggestion(suggestion)} className="flex w-full cursor-pointer items-start gap-3 border-b border-border px-3 py-3 text-left transition-[background-color,scale] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] last:border-0 hover:bg-secondary active:scale-[0.99] motion-reduce:active:scale-100">
              <MapPointIcon className="mt-0.5 shrink-0 text-primary" size={15} />
              <span className="min-w-0"><span className="block truncate text-sm font-medium text-foreground">{suggestion.name || suggestion.label}</span><span className="mt-0.5 block truncate text-xs text-muted-foreground">{suggestion.label}</span></span>
              {suggestion.type && <span className="ml-auto shrink-0 text-[10px] uppercase tracking-wide text-muted-foreground">{suggestion.type}</span>}
            </button>
          ))}
          <div className="flex items-center gap-1 px-3 py-2 text-[10px] text-muted-foreground"><CheckIcon size={11} /> {t('address.poweredByNominatim')}</div>
        </div>
      )}
    </div>
  );
}
