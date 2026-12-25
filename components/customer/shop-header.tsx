"use client";

import Image from "next/image";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { VendorSectionNav } from "@/components/customer/vendor-section-nav";
import { Button } from "@/components/ui/button";
import { cn } from "@/components/utils";
import { getVendorVisual } from "@/lib/customer/vendor-visual";
import { isOptimizableImageUrl, storageImageLoader } from "@/lib/storage/optimizable-image";

/** `icon` is an element, because a server page cannot pass a component to a client one. */
export type ShopFact = { icon: ReactNode; label: string; value: ReactNode };

export const SHOP_COVER_TITLE_CLASS = "line-clamp-3 break-words font-[family-name:var(--font-display)] text-xl font-bold leading-[1.2] sm:line-clamp-2 sm:text-[28px] sm:leading-[1.2]";

/**
 * Header of the vendor and outlet pages: cover with logo, name and actions, About, facts and the tab row.
 * Facts fill row by row. It returns the panel and the tab row as siblings: a sticky row stops at its parent's edge,
 * so the page must put this straight into the block that also holds the sections, not into a gap stack.
 */
export function ShopHeader({ coverUrl, logoUrl, name, plainName, vendorName, meta, about, facts, actions, tabs, phoneFacts = 1 }: {
  coverUrl: string | null;
  logoUrl: string | null;
  name: ReactNode;
  /** The untranslated name, for the tooltip and the initials. */
  plainName: string;
  /** An outlet shows its vendor's initials, the same as the vendor and product pages. */
  vendorName?: string | null;
  meta: ReactNode;
  about?: ReactNode;
  facts: ShopFact[];
  actions?: ReactNode;
  tabs: Array<{ id: string; label: string }>;
  /** Fact columns on a phone. */
  phoneFacts?: 1 | 2;
}) {
  const { t } = useTranslation("customer");
  const hasTabs = tabs.length > 1;

  return (
    <>
      <div className={cn("border border-border bg-card", hasTabs ? "rounded-t-2xl border-b-0" : "mb-12 rounded-2xl")}>
        <ShopCover
          coverUrl={coverUrl}
          logoUrl={logoUrl}
          plainName={vendorName || plainName}
          title={<h1 title={plainName} className={SHOP_COVER_TITLE_CLASS}>{name}</h1>}
          meta={meta}
          actions={actions}
          className={cn("rounded-t-[15px]", !about && !facts.length && !hasTabs && "rounded-b-[15px]")}
        />
        {about && <ShopAbout readMore={t("ui.shop.readMore")} readLess={t("ui.shop.readLess")}>{about}</ShopAbout>}
        {facts.length > 0 && (
          <dl className={cn("grid gap-x-3 gap-y-3.5 p-4 text-sm sm:px-6 sm:py-5 lg:grid-cols-2 lg:gap-x-10 lg:text-[15px]", phoneFacts === 2 && "grid-cols-[minmax(0,5fr)_minmax(0,7fr)]")}>
            {facts.map((fact, index) => (
              <div key={fact.label} data-shop-fact="" className={cn("flex min-w-0 gap-2 lg:gap-3", index === 0 && facts.length % 2 === 1 && (phoneFacts === 2 ? "col-span-2" : "lg:col-span-2"))}>
                <span aria-hidden="true" className="mt-0.5 shrink-0 text-muted-foreground [&>svg]:size-[18px]">{fact.icon}</span>
                <div className="min-w-0 break-words">
                  <dt className="inline">{t("common:format.label", { text: fact.label })}</dt>{" "}
                  <dd className="inline font-bold text-primary">{fact.value}</dd>
                </div>
              </div>
            ))}
          </dl>
        )}
      </div>
      <VendorSectionNav items={tabs} />
    </>
  );
}

/** Navy panel with the cover photo, logo, name, a line under it and the buttons. `title` is a heading with SHOP_COVER_TITLE_CLASS. */
export function ShopCover({ coverUrl, logoUrl, plainName, title, meta, actions, className }: {
  coverUrl: string | null;
  logoUrl: string | null;
  plainName: string;
  title: ReactNode;
  meta: ReactNode;
  actions?: ReactNode;
  className?: string;
}) {
  const [failedLogo, setFailedLogo] = useState<string | null>(null);

  return (
    // Dark mode's primary is a light blue, too light for the white text and buttons.
    <div className={cn("relative isolate flex min-h-32 flex-wrap items-center gap-3 overflow-hidden bg-primary p-4 text-white dark:bg-secondary sm:min-h-[168px] sm:flex-nowrap sm:gap-5 sm:p-6", className)}>
      {coverUrl && <Image src={coverUrl} alt="" fill sizes="(min-width: 1280px) 1232px, 100vw" unoptimized={!isOptimizableImageUrl(coverUrl)} loader={storageImageLoader(coverUrl)} className="-z-10 object-cover opacity-30" />}
      <div className="relative grid size-14 shrink-0 place-items-center overflow-hidden rounded-full border-2 border-card bg-secondary text-[22px] font-bold text-primary sm:size-20 sm:border-[3px] sm:text-[28px]">
        {logoUrl && logoUrl !== failedLogo
          ? <Image src={logoUrl} alt="" fill sizes="80px" unoptimized={!isOptimizableImageUrl(logoUrl)} loader={storageImageLoader(logoUrl)} onError={() => setFailedLogo(logoUrl)} className="object-cover" />
          : <span aria-hidden="true">{getVendorVisual({ name: plainName, coverUrl: null, logoUrl: null }).initials}</span>}
      </div>
      <div className="min-w-0 flex-1">
        {title}
        <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-2 text-[13px] empty:hidden sm:mt-2.5 sm:text-sm">{meta}</div>
      </div>
      {actions && <div className="grid w-full shrink-0 gap-2 empty:hidden sm:w-[148px]">{actions}</div>}
    </div>
  );
}

/** Two lines of text; the button shows only when there is more to read. */
function ShopAbout({ children, readMore, readLess }: { children: ReactNode; readMore: string; readLess: string }) {
  const id = useId();
  const textRef = useRef<HTMLDivElement>(null);
  const [isExpanded, setIsExpanded] = useState(false);
  const [isLong, setIsLong] = useState(false);

  useEffect(() => {
    const text = textRef.current;
    // Unclamped text always fits, so the last answer stays while it is open.
    if (!text || isExpanded) return;
    const measure = () => setIsLong(text.scrollHeight > text.clientHeight);
    measure();
    if (typeof ResizeObserver === "undefined" || typeof MutationObserver === "undefined") return;
    // A translation can arrive later and change the length without changing the two-line height.
    const resized = new ResizeObserver(measure);
    const translated = new MutationObserver(measure);
    resized.observe(text);
    translated.observe(text, { childList: true, characterData: true, subtree: true });
    return () => { resized.disconnect(); translated.disconnect(); };
  }, [children, isExpanded]);

  return (
    <div className={cn("px-4 pt-4 text-sm leading-relaxed sm:px-6 sm:pt-5 lg:text-[15px]", !isExpanded && "sm:flex sm:items-end sm:gap-4")}>
      <div id={id} ref={textRef} className={cn("min-w-0 break-words sm:flex-1", !isExpanded && "line-clamp-2")}>{children}</div>
      {(isLong || isExpanded) && (
        <Button variant="link" aria-expanded={isExpanded} aria-controls={id} onClick={() => setIsExpanded((value) => !value)} className="-mb-2 h-10 px-0 font-semibold">
          {isExpanded ? readLess : readMore}
        </Button>
      )}
    </div>
  );
}
