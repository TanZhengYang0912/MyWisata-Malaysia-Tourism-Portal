"use client";

import Image from "next/image";
import Link from "next/link";
import { useEffect, useState } from "react";
import type { MouseEvent, ReactNode } from "react";
import { MapPin, Star } from "lucide-react";
import { useTranslation } from "react-i18next";
import { isOptimizableImageUrl, storageImageLoader } from "@/lib/storage/optimizable-image";

/**
 * The look shared by every discovery card (product, vendor, outlet, place activity): photo with
 * top-right actions and a rating, a meta line, a two-line title and a footer. The whole card links
 * through the title (a stretched link); the action buttons sit above it, so save and share never
 * navigate. No box: the text sits on the page under a 6px-rounded photo, and the last row sits under a hairline.
 * Desktop hover zooms the photo to 1.04; there is no drawer.
 * The tile layout (shop pages) is the compact form: square photo, one-line title, plain footer row, no hairline.
 * Wrappers (ProductCard, VendorCard, OutletCard, PlaceActivityCard) own their data, links and actions.
 */
export function CardFrame({
  href,
  onNavigate,
  layout = "grid",
  imageUrl,
  imageAlt,
  fallback,
  topLeft,
  photoBottom,
  brandMark,
  actions,
  rating,
  meta,
  title,
  fullTitle,
  titleControl,
  description,
  info,
  footer,
  className = "",
  ...dataProps
}: {
  /** Left out for items with no detail page (the card is then not a link). */
  href?: string;
  onNavigate?: (event: MouseEvent<HTMLAnchorElement>) => void;
  /** grid: photo on top. place: photo left (45%, 4:3) from md up, stacked below. tile: square photo, one-line title (footer only, no meta, description or info). */
  layout?: "grid" | "place" | "tile";
  imageUrl?: string | null;
  imageAlt: string;
  /** Shown when there is no photo or it fails to load. */
  fallback?: ReactNode;
  /** A static tag on the photo's top-left corner (e.g. Free Entry, Event partner). */
  topLeft?: ReactNode;
  /** Static content along the photo's bottom edge (e.g. a place card's nearest event); it sits under the photo actions. */
  photoBottom?: ReactNode;
  /** A vendor's logo or initials on the photo's bottom-left corner. */
  brandMark?: ReactNode;
  actions?: ReactNode;
  rating?: ReactNode;
  meta?: ReactNode;
  /** The title text (plain text keeps the native tooltip). */
  title: ReactNode;
  /** The tooltip when the title shows a shortened name. */
  fullTitle?: string;
  /** Sits directly below the title above the card link, e.g. the translation toggle. */
  titleControl?: ReactNode;
  description?: ReactNode;
  info?: ReactNode;
  footer?: ReactNode;
  className?: string;
} & { [key: `data-${string}`]: string | undefined }) {
  const [imageFailed, setImageFailed] = useState(false);
  const src = imageUrl?.trim();
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => setImageFailed(false), [src]);
  const place = layout === "place";
  const tile = layout === "tile";

  return (
    <article
      {...dataProps}
      data-card-frame={layout}
      className={`group/card relative isolate flex min-w-0 flex-col ${tile ? "rounded-[8px]" : "rounded-[6px]"} text-foreground has-[[data-card-link]:focus-visible]:outline-[3px] has-[[data-card-link]:focus-visible]:outline-offset-[3px] has-[[data-card-link]:focus-visible]:outline-primary ${place ? "md:grid md:grid-cols-[45%_minmax(0,1fr)] md:items-start" : ""} ${className}`}
    >
      <div className={`relative overflow-hidden ${tile ? "rounded-[8px]" : "rounded-[6px]"} bg-secondary ${tile ? "aspect-square" : place ? "aspect-[4/3]" : "aspect-[1.3]"}`}>
        {src && !imageFailed
          ? <Image src={src} alt={imageAlt} fill sizes={tile ? "(min-width: 1280px) 300px, 50vw" : place ? "(min-width: 768px) 45vw, 100vw" : "(min-width: 1280px) 300px, (min-width: 1024px) 33vw, 50vw"} unoptimized={!isOptimizableImageUrl(src)} loader={storageImageLoader(src)} onError={() => setImageFailed(true)} className={`h-full w-full object-cover ${href ? "transition-transform duration-[450ms] ease-out motion-reduce:transition-none [@media(hover:hover)_and_(pointer:fine)]:group-hover/card:scale-[1.04] motion-reduce:group-hover/card:scale-100" : ""}`} />
          : fallback ?? <div role="img" aria-label={imageAlt} className="h-full w-full bg-secondary" />}
        {photoBottom && <div className="pointer-events-none absolute inset-x-0 bottom-0 z-10">{photoBottom}</div>}
        {topLeft && <div className="pointer-events-none absolute left-3 top-3 z-10">{topLeft}</div>}
        {brandMark && <div aria-hidden="true" className="pointer-events-none absolute bottom-[11px] left-3 z-10 grid size-[38px] place-items-center overflow-hidden rounded-[10px] border-[3px] border-background bg-primary text-xs font-bold text-primary-foreground">{brandMark}</div>}
        {actions && <div className="absolute right-3 top-3 z-20 flex flex-col gap-2 max-sm:right-2.5">{actions}</div>}
        {rating && <div className="pointer-events-none absolute bottom-3 right-3 z-10">{rating}</div>}
      </div>
      <div className={`flex min-w-0 flex-1 flex-col ${tile ? "pt-2.5" : "pt-3.5"} ${place ? "max-sm:pt-3.5 md:pl-6 md:pt-0" : ""}`}>
        {meta && !tile && <p className="mb-1 truncate text-xs text-muted-foreground max-sm:text-[11px]">{meta}</p>}
        <h3
          className={tile ? "min-w-0 truncate text-base font-semibold" : "line-clamp-2 h-[2.36em] min-w-0 font-[family-name:var(--font-display)] text-[21px] font-semibold leading-[1.18] tracking-[-0.01em] text-primary max-sm:text-base"}
          title={fullTitle ?? (typeof title === "string" ? title : undefined)}
        >
          {href ? (
            <Link href={href} onClick={onNavigate} data-card-link="" className={`bg-[linear-gradient(currentColor,currentColor)] bg-[length:0_2px] bg-[position:0_100%] bg-no-repeat transition-[background-size] duration-[250ms] after:absolute after:inset-0 after:z-[1] ${tile ? "after:rounded-[8px]" : "after:rounded-[6px]"} after:content-[''] hover:bg-[length:100%_2px] focus-visible:bg-[length:100%_2px] focus-visible:outline-none motion-reduce:transition-none`}>
              {title}
            </Link>
          ) : title}
        </h3>
        {titleControl && (
          <div className="relative z-20 mt-1 flex w-fit max-w-full flex-wrap items-baseline gap-x-1.5 gap-y-0.5 leading-tight [&>*]:ml-0">
            {titleControl}
          </div>
        )}
        {description && !tile && <div className={`mt-2 text-xs leading-[1.65] text-muted-foreground ${place ? "max-sm:text-sm max-sm:leading-[1.7]" : "max-sm:text-[11px]"}`}>{description}</div>}
        {info && !tile && (footer ? <div className={`mt-2.5 ${INFO_TEXT}`}>{info}</div> : <LastRow className={INFO_TEXT}>{info}</LastRow>)}
        {footer && (tile
          ? <div className="mt-0.5 flex flex-wrap items-baseline justify-between gap-x-2 text-sm">{footer}</div>
          : <LastRow>{footer}</LastRow>)}
      </div>
    </article>
  );
}

const INFO_TEXT = "min-w-0 text-[13px] text-muted-foreground max-sm:text-[11px]";

/** The card's bottom row (footer, or info when there is none): pinned to the bottom under a hairline, so a row of cards lines up. */
function LastRow({ children, className = "" }: { children: ReactNode; className?: string }) {
  return <div className="mt-auto pt-3"><div className={`border-t border-border pt-3 ${className}`}>{children}</div></div>;
}

/** The one-line text left of the rating in a tile's footer row, e.g. an outlet's city. */
export const TILE_TEXT_CLASS = "min-w-0 flex-1 truncate text-muted-foreground";

/** A tile card's rating: yellow star, one decimal and the count. Render it only when there are reviews. */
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

/** An icon + text line for locations. The pin is for an exact place ("George Town, Penang"); a count of places ("2 Locations") passes the lucide Map icon. */
export function CardLocation({ children, icon = <MapPin size={13} aria-hidden="true" /> }: { children: ReactNode; icon?: ReactNode }) {
  return <span className="flex min-w-0 items-center gap-[5px]"><span className="shrink-0">{icon}</span><span className="truncate">{children}</span></span>;
}

/** Location and Open now / Closed now on one row (vendor and outlet cards); the status is left out when unknown. */
export function CardLocationStatus({ location, icon, open, openLabel, closedLabel }: { location: ReactNode; icon?: ReactNode; open?: boolean; openLabel: string; closedLabel: string }) {
  return (
    <div className="flex min-w-0 items-center justify-between gap-2 max-sm:gap-1">
      <CardLocation icon={icon}>{location}</CardLocation>
      {open !== undefined && (
        <span className={`flex shrink-0 items-center gap-[5px] whitespace-nowrap font-semibold max-sm:text-[9px] ${open ? "text-emerald-700 dark:text-emerald-300" : "text-red-700 dark:text-red-300"}`}>
          <span aria-hidden="true" className="size-[5px] rounded-full bg-current" />
          {open ? openLabel : closedLabel}
        </span>
      )}
    </div>
  );
}
