"use client";

import { ArrowLeft } from "lucide-react";
import { usePathname } from "next/navigation";
import { useTranslation } from "react-i18next";
import { CUSTOMER_ROW_CLASS } from "@/components/customer/customer-page-shell";
import { BackLink } from "@/components/shared/back-link";
import { Breadcrumbs } from "@/components/shared/breadcrumbs";
import { getCustomerBreadcrumbModel } from "@/lib/customer/breadcrumbs";

/** Same height as a trail. The block around the link is trimmed, so the link keeps its tap height and focus ring. */
export function CustomerBackLink({ fallbackHref }: { fallbackHref: string }) {
  const { t } = useTranslation("common");
  return (
    <div className="trim-text text-xs">
      <BackLink fallbackHref={fallbackHref} className="py-px font-medium text-muted-foreground hover:text-foreground">
        <ArrowLeft size={12} aria-hidden="true" className="mr-1 inline align-[-2px]" />{t("actions.back")}
      </BackLink>
    </div>
  );
}

export function CustomerBreadcrumbs() {
  const pathname = usePathname();
  const { t } = useTranslation("customer");
  const model = getCustomerBreadcrumbModel(pathname);
  if (model.mode === "back") return <div className={`${CUSTOMER_ROW_CLASS} print:hidden`}><CustomerBackLink fallbackHref={model.fallbackHref} /></div>;
  if (model.mode !== "automatic") return null;
  return <div className={`${CUSTOMER_ROW_CLASS} print:hidden`}>
    <Breadcrumbs label={t("ui.place.breadcrumb")} items={model.items.map((item) => ({ ...item, label: t(item.labelKey) }))} />
  </div>;
}
