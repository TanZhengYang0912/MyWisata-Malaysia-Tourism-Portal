'use client';

import { useEffect, useId, useRef, type ReactNode } from 'react';
import { X } from 'lucide-react';
import { Button } from '@/components/ui/button';

interface Props {
  eyebrow?: string;
  title: string;
  subtitle?: string;
  closeLabel: string;
  labelledBy?: string;
  onClose: () => void;
  children: ReactNode;
  size?: 'md' | 'lg' | 'xl';
  layout?: 'scroll' | 'fixed';
  solidSurface?: boolean;
  headerClassName?: string;
  className?: string;
  overlayClassName?: string;
}

export default function CenteredDetailModal({ eyebrow, title, subtitle, closeLabel, labelledBy, onClose, children, size = 'md', layout = 'scroll', solidSurface = false, headerClassName, className, overlayClassName }: Props) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const onCloseRef = useRef(onClose);
  const titleId = useId();
  const sizeClassName = size === 'xl' ? 'max-w-5xl' : size === 'lg' ? 'max-w-2xl' : 'max-w-lg';
  const titleColorClassName = 'text-gray-950 dark:text-foreground';
  const layoutClassName = layout === 'fixed'
    ? `vp-sheet-up-in flex h-[100dvh] max-h-[100dvh] w-full flex-col overflow-hidden rounded-none bg-card p-4 shadow-2xl ring-1 ring-primary/[0.08] outline-none dark:ring-border sm:h-[90vh] sm:max-h-[90vh] sm:rounded-[24px] ${sizeClassName}`
    : `vp-sheet-up-in max-h-[90vh] w-full overscroll-contain overflow-y-auto rounded-[24px] bg-card p-6 shadow-2xl ring-1 ring-primary/[0.08] outline-none dark:ring-border ${sizeClassName}`;

  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    const previousActiveElement = document.activeElement as HTMLElement | null;
    const previousOverflow = document.body.style.overflow;
    const dialog = dialogRef.current;
    const focusableSelector = 'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

    dialog?.focus();
    document.body.style.overflow = 'hidden';

    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        onCloseRef.current();
        return;
      }

      if (event.key !== 'Tab' || !dialog) return;
      const focusable = Array.from(dialog.querySelectorAll<HTMLElement>(focusableSelector));
      if (!focusable.length) return;

      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (document.activeElement === dialog) {
        event.preventDefault();
        (event.shiftKey ? last : first).focus();
      } else if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    }

    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.body.style.overflow = previousOverflow;
      document.removeEventListener('keydown', onKeyDown);
      previousActiveElement?.focus();
    };
  }, []);

  return (
    <div
      className={`vp-scrim-in fixed inset-0 z-[60] flex items-center justify-center bg-slate-950/35 p-4 backdrop-blur-[2px] dark:bg-black/60 ${overlayClassName || ''}`}
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={labelledBy || titleId}
        data-vp-solid-surface={solidSurface ? 'true' : undefined}
        tabIndex={-1}
        onMouseDown={(event) => event.stopPropagation()}
        className={`${layoutClassName} ${className || ''}`}
      >
        <div className={`flex items-start justify-between gap-4 ${headerClassName || ''}`}>
          <div className="min-w-0">
            {eyebrow && <p className="text-[11px] font-semibold uppercase tracking-[0.12em] text-primary">{eyebrow}</p>}
            <h2 id={titleId} className={`mt-1 text-balance text-xl font-bold tracking-[-0.015em] ${titleColorClassName}`}>{title}</h2>
            {subtitle && <p className="mt-1 text-sm text-muted-foreground">{subtitle}</p>}
          </div>
          <Button type="button" variant="ghost" size="icon" onClick={onClose} aria-label={closeLabel} title={closeLabel} className="shrink-0 rounded-full bg-primary/[0.06] text-muted-foreground transition-[background-color,color,transform] duration-150 hover:bg-primary/[0.12] hover:text-primary active:scale-[0.95] dark:bg-secondary dark:hover:text-foreground">
            <X size={18} aria-hidden="true" />
          </Button>
        </div>
        {children}
      </div>
    </div>
  );
}
