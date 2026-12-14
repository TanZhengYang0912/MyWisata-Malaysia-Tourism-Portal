'use client';

import type { NavIcon } from '@/components/shared/nav-icon';
import { Button } from '@/components/ui/button';

export type OutletAction = {
  id: string;
  label: string;
  onSelect: () => void;
  variant: 'primary' | 'secondary' | 'tertiary' | 'destructive';
  icon?: NavIcon;
  ariaLabel?: string;
};

interface Props {
  actions: OutletAction[];
  ariaLabel: string;
  layout?: 'card' | 'detail';
}

const variantClasses: Record<OutletAction['variant'], string> = {
  primary: '',
  secondary: '',
  tertiary: 'text-primary hover:bg-secondary',
  destructive: '',
};

export default function OutletActionGroup({ actions, ariaLabel, layout = 'card' }: Props) {
  if (!actions.length) return null;

  return (
    <div role="group" aria-label={ariaLabel} className={layout === 'detail' ? 'grid grid-cols-1 gap-2 sm:grid-cols-2' : 'grid w-full grid-cols-1 gap-2 sm:flex sm:w-auto sm:flex-wrap sm:items-center sm:justify-end sm:gap-1'}>
      {actions.map(({ id, label, onSelect, variant, icon: Icon, ariaLabel: actionAriaLabel }) => (
        <Button
          key={id}
          type="button"
          variant={variant === 'primary' ? 'default' : variant === 'tertiary' ? 'ghost' : 'outline'}
          onClick={onSelect}
          aria-label={actionAriaLabel}
          data-outlet-action={id}
          data-tone={variant === 'destructive' ? 'destructive' : undefined}
          className={`group ${layout === 'detail' ? 'min-h-11 w-full px-4 py-2.5 text-sm' : 'min-h-11 w-full px-3.5 py-2.5 text-sm sm:min-h-10 sm:w-auto sm:px-3 sm:py-2 sm:text-xs'} ${layout === 'detail' && variant === 'destructive' ? 'sm:col-span-2' : ''} font-semibold ${variantClasses[variant]}`}
        >
          {Icon && <Icon size={layout === 'detail' ? 15 : 16} className="transition-transform duration-180 ease-[cubic-bezier(0.22,1,0.36,1)] group-hover:scale-110 motion-reduce:transform-none" aria-hidden="true" />}
          {label}
        </Button>
      ))}
    </div>
  );
}
