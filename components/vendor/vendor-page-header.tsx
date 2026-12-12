import type { ReactNode } from 'react';

interface VendorPageHeaderProps {
  title: ReactNode;
  eyebrow?: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  className?: string;
  titleClassName?: string;
}

/** Calm editorial single-row heading for Vendor Portal routes. */
export function VendorPageHeader({
  title,
  eyebrow,
  description,
  actions,
  className = '',
  titleClassName = '',
}: VendorPageHeaderProps) {
  return (
    <header className={`grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-x-2.5 gap-y-1.5 md:flex md:flex-row md:items-end md:justify-between md:gap-4 ${className}`}>
      <div className="contents md:block md:min-w-0 md:flex-1">
        {eyebrow && (
          <div className="order-1 col-span-2 flex flex-wrap items-center gap-1.5 text-[11px] font-medium uppercase tracking-[0.08em] text-muted-foreground/80 [&_svg]:hidden md:mb-1">
            {eyebrow}
          </div>
        )}
        <h1 className={`order-2 min-w-0 break-words text-[1.375rem] font-bold leading-7 tracking-[-0.025em] text-foreground sm:text-2xl sm:leading-8 ${titleClassName}`}>
          {title}
        </h1>
        {description && (
          <p className="order-4 col-span-2 max-w-2xl text-[13px] leading-5 text-muted-foreground sm:text-sm sm:leading-6 md:mt-1.5">
            {description}
          </p>
        )}
      </div>
      {actions && (
        <div className="order-3 flex shrink-0 flex-wrap items-center justify-end gap-1.5 md:order-none md:gap-2">
          {actions}
        </div>
      )}
    </header>
  );
}
