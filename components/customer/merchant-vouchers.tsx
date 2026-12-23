"use client";

import Link from "next/link";
import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Ticket } from "lucide-react";
import { useActionFeedback } from "@/components/providers/action-feedback";
import { Button } from "@/components/ui/button";
import type { OutletRendererVoucher } from "@/components/outlet/outlet-block-types";
import { formatMYRNumber } from "@/lib/i18n/format";

export function MerchantVouchers({ vouchers }: { vouchers: OutletRendererVoucher[] }) {
  const { t } = useTranslation("customer");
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
    <section className="mx-auto my-6 max-w-7xl px-4 sm:px-6">
      <h2 className="mb-3 flex items-center gap-2 text-lg font-bold"><Ticket size={20} />{t("ui.voucherHub.shopOffers")}</h2>
      <div className="grid gap-3 md:grid-cols-2">
        {vouchers.map((offer) => (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-dashed border-primary/30 bg-card p-4" key={offer.id}>
            <div className="min-w-0">
              <strong className="break-words">{offer.name}</strong>
              <p className="text-sm text-muted-foreground">
                {offer.voucher_type === "fixed" ? t("ui.voucherHub.fixedOff", { value: formatMYRNumber(offer.discount_value ?? 0) })
                  : offer.voucher_type === "percent" ? t("ui.voucherHub.percentOff", { value: offer.discount_value }) : t("ui.voucherHub.freebie")}
                {Number(offer.min_spend) > 0 && <span className="ms-2">{t("ui.voucherHub.minSpend", { value: formatMYRNumber(offer.min_spend ?? 0) })}</span>}
              </p>
            </div>
            {saved.includes(offer.id)
              ? <Link href="/customer/vouchers?tab=mine" className="text-sm font-semibold text-primary underline">{t("ui.voucherHub.viewMine")}</Link>
              : <Button disabled={busy} onClick={() => void claim(offer.id)}>{t("ui.voucherHub.actions.claim")}</Button>}
          </div>
        ))}
      </div>
    </section>
  );
}
