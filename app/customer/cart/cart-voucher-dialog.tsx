"use client";

import { useRef, useState, type FormEvent } from "react";
import { Check } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import type { PricedVoucher, Voucher } from "@/backend/core/types";
import { formatDate, formatMYRNumber } from "@/lib/i18n/format";
import { DEFAULT_LOCALE, isAppLocale } from "@/lib/i18n/locale";
import { voucherDiscountLabel, voucherProblemLabel } from "./cart-voucher-row";
import type { VoucherMessage } from "./use-cart-vouchers";

type VoucherListProps = {
  title: string;
  choices: PricedVoucher[];
  appliedId?: string;
  scopeLabel: (voucher: Voucher) => string;
  /** Null means done; anything else says why not. */
  onApply: (voucher: Voucher | null) => Promise<VoucherMessage | null>;
  onApplyCode: (code: string) => Promise<VoucherMessage | null>;
};

/** The vouchers of one slot. One tap applies a voucher and closes the list. */
export function CartVoucherDialog({ open, onOpenChange, ...list }: VoucherListProps & { open: boolean; onOpenChange: (open: boolean) => void }) {
  const opener = useRef<HTMLElement | null>(null);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        // Focus starts on the window itself, so a phone does not open its keyboard for the code field.
        onOpenAutoFocus={(event) => {
          opener.current = document.activeElement as HTMLElement | null;
          event.preventDefault();
          (event.currentTarget as HTMLElement).focus();
        }}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          opener.current?.focus({ preventScroll: true });
        }}
        className="flex max-h-[min(680px,calc(100dvh-3rem))] flex-col rounded-2xl border-border bg-card outline-none sm:max-w-[520px]"
      >
        {open && <VoucherList {...list} onDone={() => onOpenChange(false)} />}
      </DialogContent>
    </Dialog>
  );
}

function VoucherList({ title, choices, appliedId, scopeLabel, onApply, onApplyCode, onDone }: VoucherListProps & { onDone: () => void }) {
  const { t, i18n } = useTranslation("customer");
  const locale = isAppLocale(i18n.resolvedLanguage) ? i18n.resolvedLanguage : DEFAULT_LOCALE;
  const [code, setCode] = useState("");
  const [message, setMessage] = useState("");
  const [isBusy, setIsBusy] = useState(false);

  function messageText(result: VoucherMessage) {
    if (result === "failed") return t("ui.cart.voucherCheckFailed");
    if (result === "notFound") return t("ui.cart.voucherNotFound");
    if (result === "otherVendor") return t("ui.cart.voucherOtherVendor");
    if (result === "isPlatform") return t("ui.cart.voucherIsPlatform");
    return voucherProblemLabel(result, t);
  }

  async function run(task: () => Promise<VoucherMessage | null>) {
    if (isBusy) return;
    setIsBusy(true);
    setMessage("");
    const result = await task();
    setIsBusy(false);
    if (result) setMessage(messageText(result));
    else onDone();
  }

  function submitCode(event: FormEvent) {
    event.preventDefault();
    if (code.trim()) void run(() => onApplyCode(code));
  }

  const itemClass = "flex w-full cursor-pointer items-start gap-3 rounded-lg px-1 py-3.5 text-left text-sm outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary/50 disabled:cursor-default";
  const mark = (id: string) => (
    <span className="mt-0.5 size-[18px] shrink-0 text-primary">{id === (appliedId ?? "") && <Check size={18} strokeWidth={2.5} aria-hidden="true" />}</span>
  );

  return (
    <>
      <DialogHeader className="pr-8 text-left">
        <DialogTitle className="break-words font-[family-name:var(--font-display)] text-xl leading-tight font-bold">{title}</DialogTitle>
        <DialogDescription className="sr-only">{t("ui.cart.selectVoucher")}</DialogDescription>
      </DialogHeader>
      <form onSubmit={submitCode} className="flex gap-3">
        <Input
          value={code}
          onChange={(event) => { setCode(event.target.value); setMessage(""); }}
          aria-label={t("ui.cart.voucherCode")}
          placeholder={t("ui.cart.voucherCode")}
          autoComplete="off"
          maxLength={50}
          className="h-10 flex-1"
        />
        <Button type="submit" variant="outline" size="lg" disabled={!code.trim() || isBusy}>{t("ui.actions.apply")}</Button>
      </form>
      {message && <p role="alert" className="text-sm text-destructive">{message}</p>}
      <ul aria-busy={isBusy} className="-mx-1 min-h-0 flex-1 divide-y divide-border overflow-y-auto">
        {choices.map(({ voucher, discount, problem }) => (
          <li key={voucher.id}>
            <button
              type="button"
              data-voucher={voucher.id}
              aria-current={voucher.id === appliedId || undefined}
              disabled={Boolean(problem) || isBusy}
              onClick={() => void run(() => onApply(voucher))}
              className={itemClass}
            >
              <span className="min-w-0 flex-1 break-words">
                <span className={problem ? "block font-semibold text-muted-foreground" : "block font-semibold text-foreground"}>{voucherDiscountLabel(voucher, t)}</span>
                <span className="block text-[13px] text-muted-foreground">{scopeLabel(voucher)}</span>
                <span className="flex flex-wrap gap-x-3 text-[13px] text-muted-foreground">
                  {voucher.minSpend > 0 && <span>{t("ui.cart.minimumSpend", { value: formatMYRNumber(voucher.minSpend) })}</span>}
                  {voucher.expiresAt && <span>{t("ui.cart.voucherEnds", { date: formatDate(voucher.expiresAt, locale, { day: "numeric", month: "short" }) })}</span>}
                </span>
              </span>
              {problem ? (
                <span className="max-w-[45%] shrink-0 text-right text-[13px] font-semibold text-amber-700 dark:text-amber-300">{voucherProblemLabel(problem, t)}</span>
              ) : (
                <span className="shrink-0 text-[13px] font-semibold tabular-nums text-emerald-700 dark:text-emerald-300">{t("strictMigration.cart.discountValue", { amount: `RM${formatMYRNumber(discount)}` })}</span>
              )}
              {mark(voucher.id)}
            </button>
          </li>
        ))}
        <li>
          <button type="button" data-voucher="" aria-current={!appliedId || undefined} disabled={isBusy} onClick={() => void run(() => onApply(null))} className={itemClass}>
            <span className="flex-1 font-semibold text-foreground">{t("ui.cart.noVoucher")}</span>
            {mark("")}
          </button>
        </li>
      </ul>
    </>
  );
}
