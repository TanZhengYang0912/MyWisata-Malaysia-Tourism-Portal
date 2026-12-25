"use client";

import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";

/** Tab row on the bottom edge of the shop header panel. Sticky under the customer header; the active link follows the section in view. */
export function VendorSectionNav({ items }: { items: Array<{ id: string; label: string }> }) {
  const { t } = useTranslation("customer");
  const [active, setActive] = useState(items[0]?.id);
  const ids = items.map((item) => item.id).join(" ");

  useEffect(() => {
    if (typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver((entries) => {
      const visible = entries.filter((entry) => entry.isIntersecting).sort((left, right) => left.boundingClientRect.top - right.boundingClientRect.top)[0];
      if (visible) setActive(visible.target.id);
    }, { rootMargin: "-140px 0px -55% 0px" });
    for (const id of ids.split(" ")) {
      const section = document.getElementById(id);
      if (section) observer.observe(section);
    }
    return () => observer.disconnect();
  }, [ids]);

  if (items.length < 2) return null;
  return (
    <nav aria-label={t("ui.vendor.sectionNav")} className="sticky top-[var(--customer-header-h,4.25rem)] z-20 mb-12 rounded-b-2xl border border-border bg-card px-2 sm:px-6">
      <div className="hide-scrollbar flex overflow-x-auto">
        {items.map((item) => (
          <a
            key={item.id}
            href={`#${item.id}`}
            aria-current={active === item.id ? "true" : undefined}
            onClick={() => setActive(item.id)}
            className={`flex-1 whitespace-nowrap border-b-2 px-1 py-3.5 text-center text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary/30 ${active === item.id ? "border-primary font-semibold text-primary" : "border-transparent font-medium text-muted-foreground hover:text-foreground"}`}
          >
            {item.label}
          </a>
        ))}
      </div>
    </nav>
  );
}
