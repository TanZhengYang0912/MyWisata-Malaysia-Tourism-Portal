"use client";

import { useTranslation } from "react-i18next";
import { ChevronDown } from "lucide-react";
import { SHOP_PANEL_CLASS, SHOP_PANEL_TITLE_CLASS } from "@/components/customer/photo-gallery";
import { cn } from "@/components/utils";
import type { OutletBlockFaqItem } from "@/lib/vendor/outlet-page-schema";

export function OutletFaq({ items, className }: { items: readonly OutletBlockFaqItem[]; className?: string }) {
  const { t } = useTranslation("customer");
  if (!items.length) return null;
  return (
    <section aria-labelledby="outlet-faq-title" className={cn(SHOP_PANEL_CLASS, className)}>
      <h2 id="outlet-faq-title" className={SHOP_PANEL_TITLE_CLASS}>{t("ui.shop.faq")}</h2>
      {/* A row is 48px to touch: the letters plus this padding. The first row's padding is cancelled above it, and the last row's below it while closed. */}
      <div className="mt-6 divide-y divide-border text-[15px]">
        {items.map((item) => (
          <details key={item.id} className="group first:-mt-[calc((3rem-1cap)/2)] last:not-open:-mb-[calc((3rem-1cap)/2)]">
            <summary className="flex min-h-12 cursor-pointer list-none items-center justify-between gap-3 py-[calc((3rem-1cap)/2)] font-semibold text-primary [&::-webkit-details-marker]:hidden">
              <span className="trim-text min-w-0 break-words">{item.question}</span>
              <ChevronDown size={16} aria-hidden="true" className="-my-1 shrink-0 transition-transform group-open:rotate-180 motion-reduce:transition-none" />
            </summary>
            <p className="whitespace-pre-line break-words pb-4 text-sm leading-6 text-muted-foreground">{item.answer}</p>
          </details>
        ))}
      </div>
    </section>
  );
}
