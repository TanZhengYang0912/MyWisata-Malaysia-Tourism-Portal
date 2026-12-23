import { useTranslation } from "react-i18next";
import { CalendarDays, Ticket } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { CustomerVoucher } from "@/lib/customer/voucher-claims";
import { formatMYRNumber } from "@/lib/i18n/format";

export function PlatformTicket({ voucher, featured = false, onClaim, busy }: {
  voucher: CustomerVoucher;
  featured?: boolean;
  onClaim: (voucher: CustomerVoucher) => void;
  busy: boolean;
}) {
  const { t, i18n } = useTranslation("customer");
  if (!voucher.platformCap || voucher.claim) return null;

  const percent = voucher.voucherType === "percent";
  const date = new Date(voucher.validUntil ?? "").toLocaleDateString(i18n.resolvedLanguage ?? "en-MY", {
    timeZone: "Asia/Kuala_Lumpur",
    month: "short",
    day: "numeric",
    year: "numeric",
  });

  const terms = [
    percent && t("ui.voucherHub.cap", { value: formatMYRNumber(voucher.platformCap) }),
    voucher.minSpend > 0 && t("ui.voucherHub.minSpend", { value: formatMYRNumber(voucher.minSpend) }),
  ].filter(Boolean).join(" · ");

  const remainingCount = voucher.maxUses === null
    ? null
    : Math.max(0, voucher.maxUses - voucher.usesCount - (voucher.reservedUses ?? 0));

  const remaining = remainingCount === null
    ? t("ui.voucherHub.limitedTime")
    : t("ui.voucherHub.remaining", { count: remainingCount });

  return (
    <article
      className={`group relative flex min-w-0 flex-col overflow-hidden rounded-2xl border border-border/80 bg-card transition-[border-color,box-shadow] duration-200 hover:border-primary/25 hover:shadow-[0_12px_32px_-16px_rgba(1,0,102,0.14)] before:pointer-events-none before:absolute before:inset-y-0 before:left-0 before:w-1 before:bg-primary ${featured ? "md:col-span-full md:flex-row" : ""}`}
    >
      <div className={`flex min-w-0 flex-1 flex-col justify-center [overflow-wrap:anywhere] ${featured ? "px-6 py-6 sm:px-8 sm:py-7 md:py-8 lg:px-10" : "px-6 py-6 sm:px-7"}`}>
        <p className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[0.14em] text-primary/75">
          <Ticket size={14} strokeWidth={1.75} aria-hidden="true" />
          <span>{t("ui.voucherHub.eyebrow")}</span>
        </p>

        <h2
          className={`mt-2.5 font-[family-name:var(--font-display)] font-bold leading-[1.08] tracking-tight text-primary tabular-nums ${featured ? "text-4xl sm:text-[2.75rem]" : "text-3xl sm:text-[2.125rem]"}`}
        >
          {percent
            ? t("ui.voucherHub.percentOff", { value: voucher.discountValue })
            : t("ui.voucherHub.fixedOff", { value: formatMYRNumber(voucher.discountValue) })}
        </h2>

        <p className="mt-2 text-base font-semibold leading-snug text-foreground sm:text-[1.0625rem]">
          {voucher.name}
        </p>

        <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1.5 text-xs text-muted-foreground sm:text-[13px]">
          {terms && <span>{terms}</span>}
          {terms && <span aria-hidden="true" className="text-border">·</span>}
          <span className="inline-flex items-center gap-1.5">
            <CalendarDays size={13.5} strokeWidth={1.75} aria-hidden="true" className="shrink-0 text-muted-foreground/80" />
            <span>{voucher.validUntil ? t("ui.voucherHub.ends", { date }) : t("ui.voucherHub.noExpiry")}</span>
          </span>
        </div>
      </div>

      <div
        className={`flex shrink-0 flex-wrap items-center justify-between gap-3 border-dashed border-border/90 bg-muted/25 px-6 py-4 dark:bg-secondary/20 ${featured ? "border-t md:w-64 md:flex-col md:justify-center md:gap-3.5 md:border-l md:border-t-0 md:px-7 md:py-6 lg:w-72" : "border-t sm:px-7"}`}
      >
        <span className="inline-flex items-center gap-2 text-xs font-medium text-muted-foreground tabular-nums">
          <span aria-hidden="true" className="size-1.5 rounded-full bg-emerald-500" />
          {remaining}
        </span>
        <Button
          disabled={busy}
          aria-label={t("ui.voucherHub.claimNamed", { name: voucher.name })}
          className={`min-h-10 px-6 text-sm font-semibold shadow-[0_1px_2px_rgba(1,0,102,0.14)] ${featured ? "md:w-full" : ""}`}
          onClick={() => onClaim(voucher)}
        >
          {t("ui.voucherHub.actions.claim")}
        </Button>
      </div>
    </article>
  );
}
