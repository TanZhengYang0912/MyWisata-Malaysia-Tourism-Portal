import type { ReactNode } from 'react';

interface VendorPageHeaderProps {
  title: ReactNode;
  eyebrow?: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  className?: string;
  titleClassName?: string;
}

/** Calm Apple-inspired editorial heading unified across all Vendor & Outlet Portal routes. */
export function VendorPageHeader({
  title,
  eyebrow,
  description,
  actions,
  className = '',
  titleClassName = '',
}: VendorPageHeaderProps) {
  return (
    <header className={`grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1.5 md:flex md:flex-row md:items-end md:justify-between md:gap-6 ${className}`}>
      <div className="contents md:block md:min-w-0 md:flex-1">
        {eyebrow && (
          <div className="order-1 col-span-2 flex flex-wrap items-center gap-1.5 text-[11.5px] font-medium tracking-[0.02em] text-muted-foreground/75 [&_svg]:hidden md:mb-1">
            {eyebrow}
          </div>
        )}
        <h1 className={`order-2 min-w-0 break-words max-[359px]:col-span-2 text-[1.625rem] font-semibold leading-[1.16] tracking-[-0.03em] text-foreground sm:text-[1.875rem] ${titleClassName}`}>
          {title}
        </h1>
        {description && (
          <div className="order-4 col-span-2 max-w-2xl text-[13.5px] leading-5 text-muted-foreground sm:text-[14px] sm:leading-6 md:mt-1.5">
            {description}
          </div>
        )}
      </div>
      {actions && (
        <div className="vp-action-group order-3 flex shrink-0 flex-wrap max-[359px]:col-span-2 max-[359px]:justify-start items-center justify-end gap-2 md:order-none md:gap-2.5">
          {actions}
        </div>
      )}
    </header>
  );
}
