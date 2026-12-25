"use client";

import { ChevronRight, Ticket } from "lucide-react";
import { useTranslation } from "react-i18next";
import { cn } from "@/components/utils";
import type { Activity, Outlet, PricedVoucher, Voucher, VoucherProblem } from "@/backend/core/types";
import { formatMYRNumber } from "@/lib/i18n/format";

type CustomerTranslator = ReturnType<typeof useTranslation>["t"];

export function voucherDiscountLabel(voucher: Voucher, t: CustomerTranslator) {
  if (voucher.type === "percent") return t("ui.cart.discountPercent", { value: voucher.value, ns: "customer" });
  if (voucher.type === "fixed") return t("ui.cart.discountFixed", { value: formatMYRNumber(voucher.value), ns: "customer" });
  if (voucher.buyQuantity && voucher.freeQuantity) return t("ui.voucherHub.buyGet", { buy: voucher.buyQuantity, free: voucher.freeQuantity, ns: "customer" });
  return t("ui.cart.buyOneGetOne", { ns: "customer" });
}

export function resolveVoucherScopeLabel(voucher: Voucher, outlets: Map<string, Outlet>, activities: Activity[], t: CustomerTranslator) {
  if (!voucher.vendorId) return t("ui.cart.scopeEligible", { ns: "customer" });
  const outletName = voucher.outletId ? outlets.get(voucher.outletId)?.name : undefined;
  const partnerName = [...outlets.values()].find((outlet) => outlet.vendorId === voucher.vendorId)?.vendorName;
  const productName = voucher.productId ? activities.find((activity) => activity.id === voucher.productId)?.name : undefined;

  if (productName && outletName) return t("ui.cart.scopeProductOutlet", { product: productName, outlet: outletName, ns: "customer" });
  if (productName) return t("ui.cart.scopeProduct", { product: productName, ns: "customer" });
  if (outletName) return t("ui.cart.scopeOutlet", { outlet: outletName, ns: "customer" });
  if (partnerName) return t("ui.cart.scopePartner", { partner: partnerName, ns: "customer" });
  return t("ui.cart.scopeEligible", { ns: "customer" });
}

export function voucherProblemLabel(problem: VoucherProblem, t: CustomerTranslator) {
  if (problem.code === "minSpend" && problem.missingRm !== undefined) {
    return t("ui.cart.voucherProblem.minSpend", { amount: formatMYRNumber(problem.missingRm), ns: "customer" });
  }
  if (problem.code === "minSpend" || problem.code === "duplicate") return t("ui.cart.voucherProblem.unavailable", { ns: "customer" });
  return t(`ui.cart.voucherProblem.${problem.code}`, { ns: "customer" });
}

/** One voucher slot. The whole row is the button: it says what is applied and opens the list. */
export function CartVoucherRow({ slot, name, choices, applied, hasItems, scopeLabel, onOpen, variant = "vendor" }: {
  slot: string;
  name: string;
  choices: PricedVoucher[];
  applied?: PricedVoucher;
  /** Whether an item this slot could apply to is ticked. */
  hasItems: boolean;
  scopeLabel: (voucher: Voucher) => string;
  onOpen: () => void;
  variant?: "vendor" | "platform";
}) {
  const { t } = useTranslation("customer");
  const best = choices[0]?.discount ?? 0;
  const isPlatform = variant === "platform";
  const saving = "shrink-0 whitespace-nowrap font-semibold tabular-nums text-emerald-700 dark:text-emerald-300";

  return (
    <button
      type="button"
      data-slot={`voucher-${slot}`}
      aria-haspopup="dialog"
      disabled={!hasItems}
      onClick={onOpen}
      className={cn(
        "flex w-full cursor-pointer items-center gap-2 text-left text-[13px] outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary/50 disabled:cursor-default lg:gap-3 lg:text-sm",
        isPlatform ? "min-h-11 px-4 py-1 lg:justify-end lg:px-5" : "min-h-15 px-3 py-2 lg:pl-10 lg:pr-5",
      )}
    >
      <Ticket size={18} aria-hidden="true" className="shrink-0 text-primary" />
      {isPlatform ? <span className="shrink-0 whitespace-nowrap font-semibold text-foreground">{name}</span> : <span className="sr-only">{name}</span>}
      <span className={cn("flex min-w-0 flex-1 items-center gap-x-2 lg:gap-x-3", isPlatform ? "justify-end lg:ml-4 lg:flex-none" : "flex-wrap gap-y-0.5")}>
        {!hasItems ? (
          <span className="text-muted-foreground">{t("ui.cart.selectItemsForVoucher")}</span>
        ) : applied ? (
          <>
            <span className={cn("shrink-0 whitespace-nowrap", applied.problem ? "text-muted-foreground" : "rounded-[4px] border border-primary px-2 py-0.5 font-semibold text-primary", isPlatform && "max-[360px]:hidden")}>
              {voucherDiscountLabel(applied.voucher, t)}
            </span>
            {applied.problem ? (
              <span className="font-semibold text-amber-700 dark:text-amber-300">{voucherProblemLabel(applied.problem, t)}</span>
            ) : (
              <>
                {!isPlatform && <span className="min-w-0 break-words text-muted-foreground max-lg:order-last max-lg:basis-full">{scopeLabel(applied.voucher)}</span>}
                <span className={cn(saving, !isPlatform && "ml-auto lg:w-23 lg:text-center")}>{t("strictMigration.cart.discountValue", { amount: `RM${formatMYRNumber(applied.discount)}` })}</span>
              </>
            )}
          </>
        ) : (
          <>
            <span className="whitespace-nowrap font-semibold text-primary">{t("ui.cart.selectVoucher")}</span>
            {best > 0 && <span className={cn(saving, !isPlatform && "max-lg:ml-auto")}>{t("ui.cart.saveUpTo", { amount: formatMYRNumber(best) })}</span>}
          </>
        )}
      </span>
      {hasItems && <ChevronRight size={18} aria-hidden="true" className="shrink-0 text-primary" />}
    </button>
  );
}
