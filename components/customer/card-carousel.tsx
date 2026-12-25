"use client";

import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { useTranslation } from "react-i18next";
import { HomeDestinationWormIndicator } from "@/components/customer/home-destination-worm-indicator";
import { useHomeDestinationPager } from "@/components/customer/use-home-destination-pager";
import { Pagination } from "@/components/shared/pagination";

export const ARROW_CLASS = "inline-flex h-10 w-8 items-center justify-center text-primary transition-[color,transform] duration-150 hover:text-accent active:scale-[0.85] active:text-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/25 disabled:cursor-not-allowed disabled:text-primary/20 disabled:active:scale-100";
// From 1360px the arrows sit outside the cards at the photo's middle: one card is (100cqw - 5rem) / 4 wide and its photo is
// --cc-photo-aspect (width / height, square unless the caller's cards are another shape).
const SIDE_ARROW_CLASS = "min-[1360px]:absolute min-[1360px]:top-[calc((100cqw-5rem)/4/var(--cc-photo-aspect,1)/2)] min-[1360px]:-translate-y-1/2";
// Above 8 pages the dot row would crowd narrow viewports, so switch to the centered editorial pager.
const MAX_WORM_DOTS = 8;
const WINDOW_THRESHOLD = 16;

type CardCarouselProps = {
  /** Accessible name of the scroll area and the worm group (pass the section title). */
  label: string;
  /** Called once a page has stayed put for 300ms (and on mount): first visible index and how many fit on a page. */
  onPageView?: (firstIndex: number, perPage: number) => void;
  /** The cards' photo width / height, so the side arrows sit at its middle. Left out: square (CardFrame's tile). */
  photoAspect?: number;
} & (
  | { children: ReactNode[]; itemCount?: never; renderItem?: never; itemKey?: never }
  | { children?: never; itemCount: number; renderItem: (index: number) => ReactNode; itemKey?: (index: number) => string | number }
);

/**
 * A row of CardFrame cards paged 2 (phone/tablet) or 4 (desktop) at a time, with < > arrows and the dots worm.
 * The track styles live in globals.css (.mw-card-carousel); a page is exactly the track's width, as the pager expects.
 */
export function CardCarousel(props: CardCarouselProps) {
  const { label, onPageView, photoAspect } = props;
  const { t } = useTranslation("customer");
  const trackRef = useRef<HTMLDivElement>(null);
  const { page, pageCount, progress, goToPage } = useHomeDestinationPager(trackRef, { verticalWheel: false });
  const [perPage, setPerPage] = useState(4);
  const onPageViewRef = useRef(onPageView);
  useEffect(() => {
    onPageViewRef.current = onPageView;
  });
  useEffect(() => {
    if (typeof window.matchMedia !== "function") return;
    const query = window.matchMedia("(min-width: 1024px)");
    const syncPerPage = () => setPerPage(query.matches ? 4 : 2);
    syncPerPage();
    query.addEventListener?.("change", syncPerPage);
    return () => query.removeEventListener?.("change", syncPerPage);
  }, []);
  // A page only counts as seen once scrolling has stopped on it, so pages passed on the way are not recorded.
  useEffect(() => {
    const id = window.setTimeout(() => {
      const currentPerPage = typeof window.matchMedia === "function" && window.matchMedia("(min-width: 1024px)").matches ? 4 : 2;
      onPageViewRef.current?.(page * currentPerPage, currentPerPage);
    }, 300);
    return () => window.clearTimeout(id);
  }, [page]);

  const paged = pageCount > 1;
  const totalItems = "children" in props && props.children !== undefined ? props.children.length : props.itemCount;
  let slides: ReactNode[];
  if ("children" in props && props.children !== undefined) {
    slides = props.children.map((child, index) => <div key={index}>{child}</div>);
  } else {
    const total = props.itemCount;
    const windowed = total > WINDOW_THRESHOLD;
    const windowStart = windowed ? Math.max(0, (page - 1) * perPage) : 0;
    const windowEnd = windowed ? Math.min(total - 1, (page + 2) * perPage - 1) : total - 1;
    slides = Array.from({ length: total }, (_, index) => {
      const key = props.itemKey ? props.itemKey(index) : index;
      const mounted = index >= windowStart && index <= windowEnd;
      return (
        <div key={key}>
          {mounted ? props.renderItem(index) : <div aria-hidden="true" className="w-full" />}
        </div>
      );
    });
  }

  return (
    <div className="relative @container" style={photoAspect ? { "--cc-photo-aspect": photoAspect } as CSSProperties : undefined}>
      <div ref={trackRef} className="mw-card-carousel" tabIndex={0} aria-label={label}>
        {slides}
      </div>
      {paged && (pageCount <= MAX_WORM_DOTS ? (
        <div className="mt-3 flex items-center justify-center gap-2">
          <button
            type="button"
            onClick={() => goToPage(page - 1)}
            disabled={page <= 0}
            aria-label={t("accessibility.previousPage", { ns: "common" })}
            className={`${ARROW_CLASS} ${SIDE_ARROW_CLASS} min-[1360px]:-left-11`}
          >
            <ChevronLeft size={24} aria-hidden="true" />
          </button>
          <HomeDestinationWormIndicator
            appearance="dots"
            count={pageCount}
            progress={progress}
            current={page}
            sizes={{ dot: 6, pill: 14, gap: 18 }}
            label={label}
            pageLabel={(p, c) => t("ui.home.destinationPage", { page: p, total: c })}
            onSelect={goToPage}
          />
          <button
            type="button"
            onClick={() => goToPage(page + 1)}
            disabled={page >= pageCount - 1}
            aria-label={t("accessibility.nextPage", { ns: "common" })}
            className={`${ARROW_CLASS} ${SIDE_ARROW_CLASS} min-[1360px]:-right-11`}
          >
            <ChevronRight size={24} aria-hidden="true" />
          </button>
        </div>
      ) : (
        <Pagination
          currentPage={page + 1}
          totalPages={pageCount}
          totalItems={totalItems}
          pageSize={perPage}
          onPageChange={(nextPage) => goToPage(nextPage - 1)}
          ariaLabel={label}
          showSummary={false}
          centered
          className="mt-4"
        />
      ))}
    </div>
  );
}
