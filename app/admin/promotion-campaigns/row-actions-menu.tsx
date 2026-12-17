"use client";

import { Fragment, useEffect, useId, useRef, useState } from "react";
import { MoreHorizontal } from "lucide-react";
import { Button } from "@/components/ui/button";

export type RowAction = {
  key: string;
  label: string;
  icon?: React.ReactNode;
  destructive?: boolean;
  disabled?: boolean;
  onSelect: () => void;
};

// Rough panel height (one 36 px item each plus padding), used to open upward near the viewport bottom.
const ITEM_HEIGHT = 36;

/**
 * The ⋯ button of an event or location row: a disclosure (button + list of buttons), not an ARIA menu.
 * Escape and a pointerdown outside close it; listeners exist only while it is open.
 */
export function RowActionsMenu({ label, actions, disabled = false, size = "sm", onOpenChange }: {
  label: string;
  actions: readonly RowAction[];
  disabled?: boolean;
  size?: "sm" | "mobile";
  onOpenChange?: (open: boolean) => void;
}) {
  const [open, setOpen] = useState(false);
  const [upward, setUpward] = useState(false);
  const panelId = useId();
  const triggerRef = useRef<HTMLButtonElement>(null);
  const wrapperRef = useRef<HTMLDivElement>(null);
  const onOpenChangeRef = useRef(onOpenChange);
  useEffect(() => { onOpenChangeRef.current = onOpenChange; });

  function change(next: boolean) {
    setOpen(next);
    onOpenChangeRef.current?.(next);
  }

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      if (wrapperRef.current?.contains(event.target as Node)) return;
      setOpen(false);
      onOpenChangeRef.current?.(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      setOpen(false);
      onOpenChangeRef.current?.(false);
      triggerRef.current?.focus();
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  if (actions.length === 0) return null;
  const lastDestructive = actions.findLastIndex((action) => action.destructive);

  function toggle() {
    if (!open) {
      const rect = triggerRef.current?.getBoundingClientRect();
      const spaceBelow = rect ? window.innerHeight - rect.bottom : Infinity;
      setUpward(spaceBelow < actions.length * ITEM_HEIGHT + 24);
    }
    change(!open);
  }

  return (
    <div ref={wrapperRef} className={size === "mobile" ? "relative min-w-0" : "relative"}>
      <Button
        ref={triggerRef}
        type="button"
        variant="outline"
        size={size === "mobile" ? "default" : "sm"}
        className={size === "mobile" ? "h-auto min-h-11 w-full px-0 has-[>svg]:px-0" : "w-8 px-0 has-[>svg]:px-0"}
        disabled={disabled}
        aria-label={label}
        aria-expanded={open}
        aria-controls={open ? panelId : undefined}
        onClick={toggle}
      >
        <MoreHorizontal size={15} aria-hidden="true" />
      </Button>
      {open && (
        <div
          id={panelId}
          className={`absolute right-0 z-30 min-w-[210px] rounded-xl border border-border bg-card p-1.5 shadow-[0_12px_30px_rgba(15,27,76,0.14)] ${upward ? "bottom-[calc(100%+6px)]" : "top-[calc(100%+6px)]"}`}
        >
          {actions.map((action, index) => (
            <Fragment key={action.key}>
              {index === lastDestructive && index > 0 && <div aria-hidden="true" className="mx-0.5 my-1 h-px bg-border" />}
              <button
                type="button"
                disabled={action.disabled}
                onClick={() => { change(false); action.onSelect(); }}
                className={`flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-[13px] hover:bg-secondary focus-visible:bg-secondary focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-50 ${action.destructive ? "text-destructive" : "text-foreground"}`}
              >
                {action.icon}
                {action.label}
              </button>
            </Fragment>
          ))}
        </div>
      )}
    </div>
  );
}
