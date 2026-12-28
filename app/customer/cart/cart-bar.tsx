"use client";

import { useEffect, useRef, type ReactNode } from "react";
import Link from "next/link";
import { ChevronUp } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { ReferencePrice } from "@/components/shared/reference-price";
import type { CartTotals } from "@/backend/core/helpers";
import { NAV_FORWARD } from "@/lib/customer/page-transitions";
import { formatMYRNumber } from "@/lib/i18n/format";

/** While the bar spans the screen, its content keeps the edges of the cards above: the page's 24px and their 1px border. */
const PAGE_FRAME = "mx-auto max-w-7xl lg:max-[85.99rem]:px-[25px]";

/**
 * The cart's bottom bar: platform voucher, select all, the total and Check Out.
 * Below 1376px it is fixed and globals.css keeps the footer and the chat button clear of it;
 * wider screens have room for the chat button beside the page, so there it sticks and ends with the list.
 */
export function CartBar({ voucherRow, selectAll, count, totals, checkoutHref }: {
  voucherRow?: ReactNode;
  selectAll: ReactNode;
  /** Ticked lines. */
  count: number;
  totals: CartTotals;
  checkoutHref: string;
}) {
  const { t } = useTranslation("customer");
  const details = useRef<HTMLDetailsElement>(null);
  const vendorVouchers = totals.vouchers.filter((entry) => entry.voucher.vendorId && !entry.problem);
  const sum = (entries: typeof totals.vouchers) => entries.reduce((total, entry) => total + entry.discount, 0);
  const platformDiscount = sum(totals.vouchers.filter((entry) => !entry.voucher.vendorId));

  useEffect(() => {
    function closeOutside(event: PointerEvent) {
      if (details.current?.open && !details.current.contains(event.target as Node)) details.current.open = false;
    }
    function closeOnEscape(event: KeyboardEvent) {
      if (event.key !== "Escape" || !details.current?.open) return;
      details.current.open = false;
      details.current.querySelector("summary")?.focus();
    }
    window.addEventListener("pointerdown", closeOutside);
    window.addEventListener("keydown", closeOnEscape);
    return () => {
      window.removeEventListener("pointerdown", closeOutside);
      window.removeEventListener("keydown", closeOnEscape);
    };
  }, []);

  const rows: { label: string; amount: number; isDiscount?: boolean }[] = [
    { label: t("ui.cart.itemsSubtotal"), amount: totals.subtotal },
    { label: t("ui.cart.vendorVoucherTotal", { count: vendorVouchers.length }), amount: sum(vendorVouchers), isDiscount: true },
    { label: t("ui.cart.platformVoucher"), amount: platformDiscount, isDiscount: true },
  ];

  return (
    <div data-cart-bar="" className="fixed inset-x-0 bottom-0 z-30 rounded-t-2xl border border-border bg-card pb-[env(safe-area-inset-bottom)] text-foreground shadow-[0_-8px_24px_rgba(1,0,102,0.08)] max-[85.99rem]:border-x-0 min-[86rem]:sticky">
      {voucherRow && <div className="border-b border-dashed border-border"><div className={PAGE_FRAME}>{voucherRow}</div></div>}
      <div className={PAGE_FRAME}>
        <div className="flex min-h-20 items-center justify-between gap-2 px-4 py-2 lg:gap-4 lg:pl-10 lg:pr-5">
          {selectAll}
          <div className="flex min-w-0 items-center justify-end gap-3 lg:gap-5">
            <details ref={details} className="group min-w-0 lg:relative">
              <summary className="flex min-h-10 cursor-pointer list-none flex-col items-end justify-center rounded-[8px] outline-none focus-visible:ring-2 focus-visible:ring-primary/50 [&::-webkit-details-marker]:hidden">
                <span className="flex items-center gap-1.5">
                  <span className="whitespace-nowrap text-sm max-lg:sr-only">{t("ui.cart.totalItems", { count })}</span>
                  <ReferencePrice amountMYR={totals.total} showSettlementMYR className="whitespace-nowrap text-base font-bold tabular-nums text-primary lg:text-[22px]" />
                  <ChevronUp size={16} aria-hidden="true" className="shrink-0 transition-transform group-open:rotate-180 motion-reduce:transition-none" />
                </span>
                {totals.discount > 0 && (
                  <span className="whitespace-nowrap text-[13px] tabular-nums text-emerald-700 dark:text-emerald-300">{t("ui.cart.savedAmount", { amount: formatMYRNumber(totals.discount) })}</span>
                )}
              </summary>
              <dl className="absolute inset-x-4 bottom-[calc(100%+0.5rem)] rounded-xl border border-border bg-card px-5 py-4 text-sm shadow-[0_12px_32px_rgba(1,0,102,0.14)] lg:inset-x-auto lg:right-0 lg:w-[360px]">
                {rows.map((row) => (
                  <div key={row.label} className="flex items-baseline justify-between gap-6 py-1.5">
                    <dt className="text-muted-foreground">{row.label}</dt>
                    <dd className="whitespace-nowrap tabular-nums">{row.isDiscount && row.amount > 0 && <span aria-hidden="true">−</span>}<ReferencePrice amountMYR={row.amount} /></dd>
                  </div>
                ))}
                <div className="flex items-center justify-between gap-6 pt-1.5">
                  <dt className="text-muted-foreground">{t("ui.cart.total")}</dt>
                  <dd><ReferencePrice amountMYR={totals.total} className="whitespace-nowrap text-2xl font-bold tabular-nums text-primary" /></dd>
                </div>
              </dl>
            </details>
            {count > 0 ? (
              <Button asChild size="lg" className="h-11 px-4 lg:h-12 lg:min-w-50">
                <Link href={checkoutHref} transitionTypes={[NAV_FORWARD]}>
                  <span className="max-lg:hidden">{t("ui.cart.checkOut")}</span>
                  <span className="lg:hidden">{t("ui.cart.checkOutCount", { count })}</span>
                </Link>
              </Button>
            ) : (
              <Button type="button" size="lg" disabled className="h-11 px-4 lg:h-12 lg:min-w-50">{t("ui.cart.checkOut")}</Button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
