"use client";

import Image from "next/image";
import Link from "next/link";
import { useEffect, useState } from "react";
import type { MouseEvent, ReactNode } from "react";
import { Star } from "lucide-react";
import { useTranslation } from "react-i18next";
import { isOptimizableImageUrl, storageImageLoader } from "@/lib/storage/optimizable-image";

/**
 * The look shared by every customer card. The whole card links through the title (a stretched link); the action buttons
 * sit above it, so save and share never navigate. No box and no lines: the text sits on the page beside or under a
 * rounded photo. Desktop hover zooms the photo to 1.04.
 * tile is the upright card (products, hotels, vendors, outlets, stalls); place is the wide one (events and places).
 * Wrappers (ProductCard, VendorCard, OutletCard, PlaceActivityCard, EventCard) own their data, links and actions.
 */
export function CardFrame({
  href,
  onNavigate,
  layout = "tile",
  imageUrl,
  imageAlt,
  fallback,
  topLeft,
  photoBottom,
  actions,
  meta,
  title,
  fullTitle,
  titleControl,
  line,
  description,
  footer,
  className = "",
  ...dataProps
}: {
  /** Left out for items with no detail page (the card is then not a link). */
  href?: string;
  onNavigate?: (event: MouseEvent<HTMLAnchorElement>) => void;
  /** tile: square photo on top. place: photo left (45%, 4:3) from md up, stacked below. */
  layout?: "tile" | "place";
  imageUrl?: string | null;
  imageAlt: string;
  /** Shown when there is no photo or it fails to load. */
  fallback?: ReactNode;
  /** A static tag on the photo's top-left corner (e.g. Free Entry, Event partner). */
  topLeft?: ReactNode;
  /** Static content along the photo's bottom edge (e.g. a place card's nearest event); it sits under the photo actions. */
  photoBottom?: ReactNode;
  actions?: ReactNode;
  /** One muted line above the title. */
  meta?: ReactNode;
  /** The title text (plain text keeps the native tooltip). */
  title: ReactNode;
  /** The tooltip when the title shows a shortened name. */
  fullTitle?: string;
  /** Sits directly below the title above the card link, e.g. the translation toggle. */
  titleControl?: ReactNode;
  /** One muted line under the title. */
  line?: ReactNode;
  /** place only; the caller clamps it to two lines where the full text is not wanted. */
  description?: ReactNode;
  footer?: ReactNode;
  className?: string;
} & { [key: `data-${string}`]: string | undefined }) {
  const [imageFailed, setImageFailed] = useState(false);
  const src = imageUrl?.trim();
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => setImageFailed(false), [src]);
  const place = layout === "place";

  return (
    <article
      {...dataProps}
      data-card-frame={layout}
      className={`group/card relative isolate flex min-w-0 flex-col rounded-[8px] text-foreground has-[[data-card-link]:focus-visible]:outline-[3px] has-[[data-card-link]:focus-visible]:outline-offset-[3px] has-[[data-card-link]:focus-visible]:outline-primary ${place ? "md:grid md:grid-cols-[45%_minmax(0,1fr)] md:items-center" : ""} ${className}`}
    >
      <div className={`relative overflow-hidden rounded-[8px] bg-secondary ${place ? "aspect-[4/3]" : "aspect-square"}`}>
        {src && !imageFailed
          ? <Image src={src} alt={imageAlt} fill sizes={place ? "(min-width: 768px) 45vw, 100vw" : "(min-width: 1280px) 300px, (min-width: 1024px) 33vw, 50vw"} unoptimized={!isOptimizableImageUrl(src)} loader={storageImageLoader(src)} onError={() => setImageFailed(true)} className={`h-full w-full object-cover ${href ? "transition-transform duration-[450ms] ease-out motion-reduce:transition-none [@media(hover:hover)_and_(pointer:fine)]:group-hover/card:scale-[1.04] motion-reduce:group-hover/card:scale-100" : ""}`} />
          : fallback ?? <div role="img" aria-label={imageAlt} className="h-full w-full bg-secondary" />}
        {photoBottom && <div className="pointer-events-none absolute inset-x-0 bottom-0 z-10">{photoBottom}</div>}
        {topLeft && <div className="pointer-events-none absolute left-3 top-3 z-10">{topLeft}</div>}
        {actions && <div className="absolute right-3 top-3 z-20 flex flex-col gap-2 max-sm:right-2.5">{actions}</div>}
      </div>
      <div className={`flex min-w-0 flex-1 flex-col pt-2.5 ${place ? "md:pl-6 md:pt-0" : ""}`}>
        {meta && <p className={`mb-1 truncate ${LINE_TEXT}`}>{meta}</p>}
        <h3
          className={`line-clamp-2 min-w-0 text-base font-semibold text-primary [overflow-wrap:anywhere] ${place ? "md:text-xl md:leading-[26px]" : "h-12"}`}
          title={fullTitle ?? (typeof title === "string" ? title : undefined)}
        >
          {href ? (
            <Link href={href} onClick={onNavigate} data-card-link="" className={`bg-[linear-gradient(currentColor,currentColor)] bg-[length:0_2px] bg-[position:0_100%] bg-no-repeat transition-[background-size] duration-[250ms] after:absolute after:inset-0 after:z-[1] after:rounded-[8px] after:content-[''] hover:bg-[length:100%_2px] focus-visible:bg-[length:100%_2px] focus-visible:outline-none motion-reduce:transition-none`}>
              {title}
            </Link>
          ) : title}
        </h3>
        {titleControl && (
          <div className="relative z-20 mt-1 flex w-fit max-w-full flex-wrap items-baseline gap-x-1.5 gap-y-0.5 leading-tight [&>*]:ml-0">
            {titleControl}
          </div>
        )}
        {line && <p className={`mt-0.5 truncate ${LINE_TEXT} ${place ? "md:mt-1.5" : ""}`}>{line}</p>}
        {description && place && <div className={`mt-0.5 ${LINE_TEXT} md:mt-1.5`}>{description}</div>}
        {footer && <div className={`mt-0.5 flex flex-wrap items-baseline text-sm ${place ? "gap-x-4 md:mt-2 md:justify-between md:gap-x-2" : "justify-between gap-x-2"}`}>{footer}</div>}
      </div>
    </article>
  );
}

const LINE_TEXT = "text-[13px] leading-5 text-muted-foreground";

/** A card's rating: yellow star, one decimal and the count. Render it only when there are reviews. */
export function CardRating({ rating, reviews }: { rating: number; reviews: number }) {
  const { t } = useTranslation("customer");
  return (
    <span className="shrink-0 whitespace-nowrap tabular-nums text-muted-foreground">
      <Star size={14} aria-hidden="true" className="mr-1 inline-block fill-accent align-[-1.5px] text-accent" />
      <span aria-hidden="true">{`${rating.toFixed(1)} (${reviews})`}</span>
      <span className="sr-only">{t("ui.shop.reviewCount", { rating: rating.toFixed(1), count: reviews })}</span>
    </span>
  );
}

/** The status word in a card's footer: green for open or live, red for closed, muted otherwise. */
export function CardStatus({ tone, children }: { tone?: "open" | "closed"; children: ReactNode }) {
  const color = tone === "open" ? "text-emerald-700 dark:text-emerald-300" : tone === "closed" ? "text-red-700 dark:text-red-300" : "text-muted-foreground";
  return <span className={`text-[13px] font-semibold ${color}`}>{children}</span>;
}
