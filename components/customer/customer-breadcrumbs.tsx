"use client";

import { ArrowLeft } from "lucide-react";
import { usePathname } from "next/navigation";
import { useTranslation } from "react-i18next";
import { CUSTOMER_ROW_CLASS } from "@/components/customer/customer-page-shell";
import { BackLink } from "@/components/shared/back-link";
import { Breadcrumbs } from "@/components/shared/breadcrumbs";
import { getCustomerBreadcrumbModel } from "@/lib/customer/breadcrumbs";

/** Same height as a trail. `flex`, not `inline-flex`: an inline link takes the parent's taller line. */
export function CustomerBackLink({ fallbackHref }: { fallbackHref: string }) {
  const { t } = useTranslation("common");
  return (
    <BackLink fallbackHref={fallbackHref} className="flex w-fit items-center gap-1 text-xs font-medium text-muted-foreground hover:text-foreground">
      <ArrowLeft size={12} aria-hidden="true" /> {t("actions.back")}
    </BackLink>
  );
}

export function CustomerBreadcrumbs() {
  const pathname = usePathname();
  const { t } = useTranslation("customer");
  const model = getCustomerBreadcrumbModel(pathname);
  if (model.mode === "back") return <div className={CUSTOMER_ROW_CLASS}><CustomerBackLink fallbackHref={model.fallbackHref} /></div>;
  if (model.mode !== "automatic") return null;
  return <div className={CUSTOMER_ROW_CLASS}>
    <Breadcrumbs label={t("ui.place.breadcrumb")} items={model.items.map((item) => ({ ...item, label: t(item.labelKey) }))} />
  </div>;
}
