"use client";

import { useState } from "react";
import { Minus, Plus } from "lucide-react";
import { useTranslation } from "react-i18next";

/** The cart API keeps at most this many of one line. */
const MAX_QUANTITY = 99;
const stepClass = "grid h-10 w-10 cursor-pointer place-items-center text-primary outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary/50 disabled:cursor-not-allowed disabled:opacity-35";

/** Buttons and a field for one line's quantity. Reaching 0 asks for removal instead of saving 0. */
export function CartQuantity({ name, quantity, max, removeOnly, busy, onChange, onRemove }: {
  name: string;
  quantity: number;
  /** Stock or seats left. */
  max?: number;
  /** The item cannot be bought any more: it can only be taken out. */
  removeOnly: boolean;
  busy: boolean;
  onChange: (quantity: number) => void;
  onRemove: () => void;
}) {
  const { t } = useTranslation("customer");
  // Null shows the saved quantity, so a refused or cancelled change always falls back to it.
  const [draft, setDraft] = useState<string | null>(null);
  const limit = Math.min(max ?? MAX_QUANTITY, MAX_QUANTITY);
  const isLast = removeOnly || quantity <= 1;

  function change(next: number) {
    if (next === 0) onRemove();
    else if (Math.min(next, limit) !== quantity) onChange(Math.min(next, limit));
  }

  function commit() {
    const typed = draft?.trim() ?? "";
    setDraft(null);
    if (/^\d+$/.test(typed)) change(Number(typed));
  }

  return (
    <div aria-busy={busy} className={`inline-flex h-10 items-center rounded-[8px] border border-border bg-card ${busy ? "opacity-60" : ""}`}>
      <button
        type="button"
        data-cart-minus=""
        aria-label={isLast ? t("ui.cart.removeItem", { item: name }) : t("ui.activityDetail.decreaseQuantity")}
        disabled={busy}
        onClick={() => change(isLast ? 0 : quantity - 1)}
        className={stepClass}
      >
        <Minus size={14} aria-hidden="true" />
      </button>
      <input
        inputMode="numeric"
        autoComplete="off"
        maxLength={3}
        aria-label={t("ui.cart.quantityOf", { item: name })}
        value={draft ?? String(quantity)}
        disabled={busy || removeOnly}
        onFocus={(event) => event.currentTarget.select()}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={commit}
        onKeyDown={(event) => {
          if (event.key !== "Enter") return;
          // Typing 0 opens a question; without this the same key press would also push its first button.
          event.preventDefault();
          commit();
        }}
        className="h-10 w-8 bg-transparent text-center text-sm font-semibold tabular-nums text-foreground outline-none focus-visible:underline focus-visible:decoration-primary focus-visible:decoration-2 focus-visible:underline-offset-4 disabled:text-muted-foreground"
      />
      <button
        type="button"
        aria-label={t("ui.activityDetail.increaseQuantity")}
        disabled={busy || removeOnly || quantity >= limit}
        onClick={() => change(quantity + 1)}
        className={stepClass}
      >
        <Plus size={14} aria-hidden="true" />
      </button>
    </div>
  );
}
