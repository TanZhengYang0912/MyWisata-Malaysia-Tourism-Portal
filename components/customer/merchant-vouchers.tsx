"use client";

import Link from "next/link";
import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Ticket } from "lucide-react";
import { useActionFeedback } from "@/components/providers/action-feedback";
import { CustomerSectionHeader } from "@/components/customer/customer-page-shell";
import { Button } from "@/components/ui/button";
import type { OutletRendererVoucher } from "@/components/outlet/outlet-block-types";
import { formatDate, formatMYRNumber } from "@/lib/i18n/format";
import { DEFAULT_LOCALE, isAppLocale } from "@/lib/i18n/locale";

/** Offers a customer can claim. */
export function MerchantVouchers({ vouchers, className = "mx-auto my-6 w-full max-w-7xl px-4 sm:px-6" }: {
  vouchers: OutletRendererVoucher[];
  /** The page gutter; pass "" where the page already has one. */
  className?: string;
}) {
  const { t, i18n } = useTranslation("customer");
  const locale = isAppLocale(i18n.resolvedLanguage) ? i18n.resolvedLanguage : DEFAULT_LOCALE;
  const { showFeedback } = useActionFeedback();
  const pending = useRef(false);
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState<string[]>([]);

  async function claim(id: string) {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    try {
      const response = await fetch("/api/customer/vouchers/claim", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ voucherId: id }),
      });
      const payload = await response.json();
      if (!response.ok) {
        showFeedback("error", payload.error?.message ?? t("ui.voucherHub.claimFailed"));
        return;
      }
      setSaved((current) => [...current, id]);
      showFeedback("success", t("ui.voucherHub.claimSuccess"));
    } catch {
      showFeedback("error", t("ui.voucherHub.claimFailed"));
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }

  if (!vouchers.length) return null;
  return (
    <section aria-labelledby="merchant-vouchers-title" className={className}>
      <CustomerSectionHeader id="merchant-vouchers-title" title={t("ui.voucherHub.title")} />
      <ul className="grid gap-3 md:grid-cols-2 lg:grid-cols-3 lg:gap-4">
        {vouchers.map((offer) => (
          <li className="flex items-center gap-3 rounded-2xl border border-border bg-card p-4" key={offer.id}>
            <Ticket size={20} aria-hidden="true" className="shrink-0 text-primary" />
            <div className="min-w-0 flex-1 break-words text-[13px] leading-[1.4] text-muted-foreground">
              <p className="text-base font-bold text-primary">
                {offer.voucher_type === "fixed" ? t("ui.voucherHub.fixedOff", { value: formatMYRNumber(offer.discount_value ?? 0) })
                  : offer.voucher_type === "percent" ? t("ui.voucherHub.percentOff", { value: offer.discount_value }) : t("ui.voucherHub.freebie")}
              </p>
              <p>{offer.name}</p>
              {Number(offer.min_spend) > 0 && <p>{t("ui.voucherHub.minSpend", { value: formatMYRNumber(offer.min_spend ?? 0) })}</p>}
              {offer.valid_until && <p>{t("ui.voucherHub.ends", { date: formatDate(offer.valid_until, locale, { timeZone: "Asia/Kuala_Lumpur" }) })}</p>}
            </div>
            {saved.includes(offer.id)
              ? <Link href="/customer/vouchers?tab=mine" className="inline-flex min-h-10 shrink-0 items-center text-sm font-semibold text-primary underline">{t("ui.voucherHub.viewMine")}</Link>
              : <Button variant="outline" className="h-10" disabled={busy} onClick={() => void claim(offer.id)}>{t("ui.voucherHub.actions.claim")}</Button>}
          </li>
        ))}
      </ul>
    </section>
  );
}
